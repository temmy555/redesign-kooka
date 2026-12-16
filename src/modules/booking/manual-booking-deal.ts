import "server-only";

import { randomUUID } from "node:crypto";
import { and, asc, eq, sql } from "drizzle-orm";

import {
  bookingQuotes,
  folioBillingBuckets,
  folioEntries,
  folios,
  reservationRooms,
  reservations,
} from "../../db/schema";
import { recordAuditEvent } from "../../platform/audit";
import { requirePermission } from "../../platform/authorization";
import { AppError } from "../../platform/errors";
import {
  withIdempotency,
  type IdempotencyTransaction,
} from "../../platform/idempotency";
import type { StaffSessionLike } from "./contracts";
import { calculateRequiredPayment, stableRequestHash } from "./domain";

export function normalizeManualDeal(value: number | null | undefined) {
  if (value == null || value === 0) return null;
  if (
    !Number.isSafeInteger(value) ||
    value < 0 ||
    value > 999_999_999_999_999
  ) {
    throw new AppError(
      "VALIDATION_ERROR",
      "Harga deal harus berupa nominal rupiah yang valid.",
    );
  }
  return value;
}

export async function postManualDealAdjustment(
  tx: IdempotencyTransaction,
  params: {
    reservationId: string;
    folioId: string;
    billingBucketId: string | null;
    serviceDate: string;
    actorId: string;
    systemTotalIdr: number;
    previousTotalIdr: number;
    totalIdr: number;
  },
) {
  const difference = params.totalIdr - params.previousTotalIdr;
  if (!difference) return;
  const amount = String(Math.abs(difference));
  await tx.insert(folioEntries).values({
    folioId: params.folioId,
    billingBucketId: params.billingBucketId,
    entryType: difference > 0 ? "DEBIT" : "CREDIT",
    category: "ROOM",
    description: "Penyesuaian harga deal booking",
    sourceType: "MANUAL_BOOKING_DEAL",
    sourceId: params.reservationId,
    serviceDate: params.serviceDate,
    unitAmountIdr: amount,
    netAmountIdr: amount,
    totalAmountIdr: amount,
    pricingSnapshot: {
      systemTotalIdr: params.systemTotalIdr,
      previousTotalIdr: params.previousTotalIdr,
      totalIdr: params.totalIdr,
    },
    idempotencyKey: `manual-booking-deal:${randomUUID()}`,
    postedByUserId: params.actorId,
    createdByUserId: params.actorId,
  });
}

export async function editManualBookingDeal(params: {
  propertyId: string;
  reservationId: string;
  dealTotalIdr: number | null;
  idempotencyKey: string;
  session: StaffSessionLike;
}) {
  await requirePermission(params.session, params.propertyId, "booking.manage");
  const dealTotalIdr = normalizeManualDeal(params.dealTotalIdr);
  const actorId = params.session.user.id;
  return withIdempotency(
    {
      scope: "booking.reservation.manual_deal",
      key: params.idempotencyKey,
      requestHash: stableRequestHash({
        propertyId: params.propertyId,
        reservationId: params.reservationId,
        dealTotalIdr,
      }),
      ownerUserId: actorId,
    },
    async (tx) => {
      // Payment recording and verification take the same reservation lock first.
      const [reservation] = await tx
        .select({
          reservation: reservations,
          systemTotalIdr: bookingQuotes.totalIdr,
        })
        .from(reservations)
        .leftJoin(bookingQuotes, eq(bookingQuotes.id, reservations.quoteId))
        .where(
          and(
            eq(reservations.id, params.reservationId),
            eq(reservations.propertyId, params.propertyId),
          ),
        )
        .for("update", { of: reservations });
      if (!reservation)
        throw new AppError("NOT_FOUND", "Booking tidak ditemukan.");

      const { reservation: booking, systemTotalIdr } = reservation;
      const now = new Date();
      if (
        booking.source !== "ADMIN_MANUAL" ||
        booking.bookingPlatform ||
        systemTotalIdr === null ||
        !["ON_HOLD", "CONFIRMED"].includes(booking.status) ||
        (booking.status === "ON_HOLD" &&
          booking.paymentDeadlineAt &&
          booking.paymentDeadlineAt <= now)
      ) {
        throw new AppError(
          "CONFLICT",
          "Harga deal tidak dapat diubah untuk booking ini.",
        );
      }
      const [folio] = await tx
        .select({ id: folios.id, status: folios.status })
        .from(folios)
        .where(eq(folios.reservationId, booking.id))
        .for("update");
      if (!folio || folio.status !== "OPEN")
        throw new AppError("CONFLICT", "Tagihan booking tidak terbuka.");

      const pricing = await tx.execute<{
        hasVerifiedPayment: boolean;
        balanceIdr: string;
        pendingIdr: string;
      }>(sql`
        select coalesce(bool_or(entry.category = 'PAYMENT' and entry.entry_type = 'CREDIT'), false)
                 as "hasVerifiedPayment",
               coalesce(sum(case when entry.entry_type = 'DEBIT' then entry.total_amount_idr
                 else -entry.total_amount_idr end), 0)::text as "balanceIdr",
               (select coalesce(sum(p.amount_idr), 0)::text from payments p
                 where p.folio_id = ${folio.id} and p.status = 'PENDING_VERIFICATION') as "pendingIdr"
        from folio_entries entry where entry.folio_id = ${folio.id}
      `);
      const payment = pricing.rows[0]!;
      if (payment.hasVerifiedPayment)
        throw new AppError(
          "CONFLICT",
          "Harga deal tidak dapat diubah setelah pembayaran terverifikasi.",
        );

      const systemTotal = Number(systemTotalIdr);
      const previousTotal = Number(
        booking.manualDealTotalIdr ?? systemTotalIdr,
      );
      const totalIdr = dealTotalIdr ?? systemTotal;
      const response = { reservationId: booking.id, dealTotalIdr, totalIdr };
      const result = {
        resultType: "reservation",
        resultId: booking.id,
        response,
      };
      if (
        dealTotalIdr ===
        (booking.manualDealTotalIdr === null ? null : previousTotal)
      )
        return result;
      if (
        Number(payment.pendingIdr) > 0 &&
        Number(payment.balanceIdr) + totalIdr - previousTotal <
          Number(payment.pendingIdr)
      ) {
        throw new AppError(
          "CONFLICT",
          "Harga baru lebih rendah dari pembayaran yang sedang diperiksa.",
        );
      }

      const [room] = await tx
        .select({ checkInDate: reservationRooms.checkInDate })
        .from(reservationRooms)
        .where(eq(reservationRooms.reservationId, booking.id))
        .orderBy(asc(reservationRooms.checkInDate))
        .limit(1);
      if (!room)
        throw new AppError("CONFLICT", "Data kamar booking tidak ditemukan.");
      const [bucket] = await tx
        .select({ id: folioBillingBuckets.id })
        .from(folioBillingBuckets)
        .where(
          and(
            eq(folioBillingBuckets.folioId, folio.id),
            eq(folioBillingBuckets.code, "MASTER"),
          ),
        );

      await postManualDealAdjustment(tx, {
        reservationId: booking.id,
        folioId: folio.id,
        billingBucketId: bucket?.id ?? null,
        serviceDate: room.checkInDate,
        actorId,
        systemTotalIdr: systemTotal,
        previousTotalIdr: previousTotal,
        totalIdr,
      });

      // Older bookings store the required deposit but lack the original input.
      const priorRequired = Number(booking.requiredPaymentIdr);
      const depositValue =
        booking.manualDepositValue ??
        (booking.paymentMode === "PERCENTAGE_DEPOSIT"
          ? previousTotal > 0
            ? (priorRequired / previousTotal) * 100
            : 0
          : priorRequired);
      await tx
        .update(reservations)
        .set({
          manualDealTotalIdr:
            dealTotalIdr === null ? null : String(dealTotalIdr),
          manualDepositValue: booking.paymentMode.endsWith("_DEPOSIT")
            ? String(depositValue)
            : null,
          requiredPaymentIdr: String(
            calculateRequiredPayment(
              "ADMIN_MANUAL",
              totalIdr,
              booking.paymentMode,
              Number(depositValue),
            ),
          ),
          updatedAt: now,
          updatedByUserId: actorId,
        })
        .where(eq(reservations.id, booking.id));

      await recordAuditEvent(
        {
          propertyId: params.propertyId,
          actorUserId: actorId,
          actorType: "user",
          action: "booking.reservation.manual_deal",
          targetType: "reservation",
          targetId: booking.id,
          before: {
            dealTotalIdr: booking.manualDealTotalIdr,
            totalIdr: previousTotal,
          },
          after: { dealTotalIdr, totalIdr },
          result: "SUCCESS",
        },
        tx,
      );
      return result;
    },
  );
}
