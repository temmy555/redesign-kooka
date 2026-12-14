import { and, desc, eq, sql } from "drizzle-orm";
import { NextResponse } from "next/server";
import { z } from "zod";

import { getDatabase } from "../../../../../src/db";
import {
  bookingVoucherRedemptions,
  bookingVouchers,
  reservations,
} from "../../../../../src/db/schema";
import { stableRequestHash } from "../../../../../src/modules/booking/domain";
import { normalizeVoucherCode } from "../../../../../src/modules/booking/vouchers";
import { recordAuditEvent } from "../../../../../src/platform/audit";
import {
  AuthorizationError,
  requirePermission,
} from "../../../../../src/platform/authorization";
import { toJakartaDateString } from "../../../../../src/platform/clock";
import { AppError, toErrorResponse } from "../../../../../src/platform/errors";
import { withIdempotency } from "../../../../../src/platform/idempotency";
import { getActivePropertyId } from "../../../../../src/platform/property";
import { requireCurrentSession } from "../../../../../src/platform/session";

export const dynamic = "force-dynamic";

const historyPageSize = 15;
const changes = z.discriminatedUnion("action", [
  z.object({
    action: z.literal("CREATE"),
    code: z
      .string()
      .trim()
      .regex(/^[A-Z0-9-]{1,24}$/i)
      .transform(normalizeVoucherCode),
    name: z.string().trim().min(1).max(100),
    kind: z.enum(["FIXED", "PERCENT"]),
    value: z.number().int().min(1).max(2_147_483_647),
    quota: z.number().int().min(1).max(2_147_483_647),
    startsOn: z.iso.date(),
    endsOn: z.iso.date(),
    enabled: z.boolean(),
  }),
  z.object({
    action: z.literal("SET_ENABLED"),
    id: z.uuid(),
    enabled: z.boolean(),
  }),
]);

function failure(error: unknown) {
  const result = toErrorResponse(
    error instanceof AuthorizationError
      ? new AppError("FORBIDDEN", "Akses ditolak.")
      : error instanceof z.ZodError
        ? new AppError("VALIDATION_ERROR", "Periksa isian voucher.")
        : error instanceof Error &&
            error.message === "No authenticated staff session"
          ? new AppError("UNAUTHORIZED", "Silakan login kembali.")
          : error,
  );
  return NextResponse.json(result.body, { status: result.status });
}

export async function GET(request: Request) {
  try {
    const session = await requireCurrentSession();
    const propertyId = await getActivePropertyId();
    await requirePermission(session, propertyId, "commercial.view");
    const db = getDatabase();
    const query = new URL(request.url).searchParams;
    const voucherId = query.get("voucherId");

    if (voucherId !== null) {
      const id = z.uuid().parse(voucherId);
      const page = z.coerce
        .number()
        .int()
        .min(1)
        .max(100_000)
        .parse(query.get("page") ?? "1");
      const rows = await db
        .select({
          bookingCode: reservations.bookingCode,
          source: reservations.source,
          status: bookingVoucherRedemptions.status,
          discountIdr: bookingVoucherRedemptions.discountIdr,
          createdAt: bookingVoucherRedemptions.createdAt,
          resolvedAt: bookingVoucherRedemptions.resolvedAt,
        })
        .from(bookingVoucherRedemptions)
        .innerJoin(
          bookingVouchers,
          eq(bookingVouchers.id, bookingVoucherRedemptions.voucherId),
        )
        .innerJoin(
          reservations,
          eq(reservations.id, bookingVoucherRedemptions.reservationId),
        )
        .where(
          and(
            eq(bookingVouchers.propertyId, propertyId),
            eq(bookingVoucherRedemptions.voucherId, id),
          ),
        )
        .orderBy(
          desc(bookingVoucherRedemptions.createdAt),
          desc(bookingVoucherRedemptions.reservationId),
        )
        .limit(historyPageSize + 1)
        .offset((page - 1) * historyPageSize);
      return NextResponse.json({
        history: rows.slice(0, historyPageSize),
        hasNext: rows.length > historyPageSize,
      });
    }

    const rows = await db
      .select({
        id: bookingVouchers.id,
        code: bookingVouchers.code,
        name: bookingVouchers.name,
        kind: bookingVouchers.kind,
        value: bookingVouchers.value,
        quota: bookingVouchers.quota,
        startsOn: bookingVouchers.startsOn,
        endsOn: bookingVouchers.endsOn,
        enabled: bookingVouchers.enabled,
        held: sql<number>`(count(*) filter (where ${bookingVoucherRedemptions.status} = 'HELD'))::int`,
        used: sql<number>`(count(*) filter (where ${bookingVoucherRedemptions.status} = 'USED'))::int`,
      })
      .from(bookingVouchers)
      .leftJoin(
        bookingVoucherRedemptions,
        eq(bookingVoucherRedemptions.voucherId, bookingVouchers.id),
      )
      .where(eq(bookingVouchers.propertyId, propertyId))
      .groupBy(bookingVouchers.id)
      .orderBy(desc(bookingVouchers.createdAt), bookingVouchers.code);

    return NextResponse.json({
      today: toJakartaDateString(),
      vouchers: rows.map((row) => ({
        ...row,
        available: row.quota - row.held - row.used,
      })),
    });
  } catch (error) {
    return failure(error);
  }
}

export async function POST(request: Request) {
  try {
    const session = await requireCurrentSession();
    const propertyId = await getActivePropertyId();
    await requirePermission(session, propertyId, "commercial.manage");
    const input = changes.parse(await request.json());
    if (
      input.action === "CREATE" &&
      (input.endsOn < input.startsOn ||
        (input.kind === "PERCENT" && input.value > 100))
    ) {
      throw new AppError(
        "VALIDATION_ERROR",
        "Periksa masa berlaku dan nilai diskon voucher.",
      );
    }
    const key = request.headers.get("idempotency-key")?.trim();
    if (!key || key.length > 160)
      throw new AppError("VALIDATION_ERROR", "Idempotency-Key tidak valid.");
    const actor = session.user.id;
    const result = await withIdempotency(
      {
        scope: "booking.voucher.manage",
        key,
        requestHash: stableRequestHash({ propertyId, input }),
        ownerUserId: actor,
      },
      async (tx) => {
        let voucher: typeof bookingVouchers.$inferSelect | undefined;
        if (input.action === "CREATE") {
          [voucher] = await tx
            .insert(bookingVouchers)
            .values({
              code: input.code,
              name: input.name,
              kind: input.kind,
              value: input.value,
              quota: input.quota,
              startsOn: input.startsOn,
              endsOn: input.endsOn,
              enabled: input.enabled,
              propertyId,
              createdByUserId: actor,
              updatedByUserId: actor,
            })
            .onConflictDoNothing({
              target: [bookingVouchers.propertyId, bookingVouchers.code],
            })
            .returning();
          if (!voucher)
            throw new AppError("CONFLICT", "Kode voucher sudah digunakan.");
        } else {
          [voucher] = await tx
            .update(bookingVouchers)
            .set({
              enabled: input.enabled,
              updatedAt: new Date(),
              updatedByUserId: actor,
              version: sql`${bookingVouchers.version} + 1`,
            })
            .where(
              and(
                eq(bookingVouchers.id, input.id),
                eq(bookingVouchers.propertyId, propertyId),
              ),
            )
            .returning();
          if (!voucher)
            throw new AppError("NOT_FOUND", "Voucher tidak ditemukan.");
        }
        await recordAuditEvent(
          {
            propertyId,
            actorUserId: actor,
            actorType: "user",
            action:
              input.action === "CREATE"
                ? "booking.voucher.create"
                : "booking.voucher.set_enabled",
            targetType: "booking_voucher",
            targetId: voucher.id,
            after: { code: voucher.code, enabled: voucher.enabled },
            reason:
              input.action === "CREATE"
                ? "Membuat voucher booking"
                : "Mengubah status voucher booking",
            result: "SUCCESS",
          },
          tx,
        );
        return {
          resultType: "booking_voucher",
          resultId: voucher.id,
          response: { id: voucher.id },
        };
      },
    );
    return NextResponse.json(result, {
      status: input.action === "CREATE" ? 201 : 200,
    });
  } catch (error) {
    return failure(error);
  }
}
