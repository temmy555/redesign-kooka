import { NextResponse } from "next/server";
import { z } from "zod";

import {
  extendStays,
  previewStayExtension,
} from "../../../../src/modules/operations/stay-extension";
import { AuthorizationError } from "../../../../src/platform/authorization";
import { AppError, toErrorResponse } from "../../../../src/platform/errors";
import { getActivePropertyId } from "../../../../src/platform/property";
import { requireCurrentSession } from "../../../../src/platform/session";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

const room = z.object({
  reservationRoomId: z.string().uuid(),
  newCheckoutDate: z.iso.date(),
});

const schema = z.discriminatedUnion("action", [
  z.object({
    action: z.literal("PREVIEW"),
    reservationId: z.string().uuid(),
    rooms: z.array(room).min(1).max(20),
  }),
  z.object({
    action: z.literal("EXTEND"),
    reservationId: z.string().uuid(),
    rooms: z
      .array(
        room.extend({
          moveToRoomUnitId: z.string().uuid().optional(),
          chargeNewType: z.boolean().optional(),
        }),
      )
      .min(1)
      .max(20),
    dealTotalIdr: z.number().int().positive().max(999_999_999_999_999).nullable().optional(),
  }),
]);

function responseFor(error: unknown) {
  if (error instanceof AuthorizationError)
    return NextResponse.json(
      { error: { code: "FORBIDDEN", message: "Forbidden" } },
      { status: 403 },
    );
  if (error instanceof Error && error.message === "No authenticated staff session")
    return NextResponse.json(
      { error: { code: "UNAUTHORIZED", message: "Unauthenticated" } },
      { status: 401 },
    );
  const response = toErrorResponse(
    error instanceof z.ZodError
      ? new AppError("VALIDATION_ERROR", "Data perpanjangan tidak valid")
      : error,
  );
  return NextResponse.json(response.body, { status: response.status });
}

export async function POST(request: Request) {
  try {
    const session = await requireCurrentSession();
    const propertyId = await getActivePropertyId();
    const body = schema.parse(await request.json());
    if (body.action === "PREVIEW")
      return NextResponse.json(
        await previewStayExtension({
          propertyId,
          reservationId: body.reservationId,
          rooms: body.rooms,
          session,
        }),
      );
    const idempotencyKey = request.headers.get("idempotency-key")?.trim();
    if (!idempotencyKey || idempotencyKey.length > 160)
      throw new AppError("VALIDATION_ERROR", "A valid Idempotency-Key header is required");
    return NextResponse.json(
      await extendStays({
        propertyId,
        reservationId: body.reservationId,
        rooms: body.rooms,
        dealTotalIdr: body.dealTotalIdr ?? null,
        idempotencyKey,
        session,
      }),
      { status: 201 },
    );
  } catch (error) {
    return responseFor(error);
  }
}
