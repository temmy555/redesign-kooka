import { NextResponse } from "next/server";
import { z } from "zod";

import { searchAvailability } from "../../../../src/modules/booking/availability";
import { getOnlineBookingSettings } from "../../../../src/modules/booking/online-booking";
import { isOnlineStayClosed } from "../../../../src/modules/booking/online-booking-dates";
import { AppError, toErrorResponse } from "../../../../src/platform/errors";
import { getLogger } from "../../../../src/platform/logger";
import { getActivePropertyId } from "../../../../src/platform/property";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

const schema = z.object({
  checkInDate: z.string(),
  checkoutDate: z.string(),
  rooms: z.coerce.number().int().min(1).max(15),
  adults: z.coerce.number().int().min(1).max(60),
  children: z.coerce.number().int().min(0).max(60).default(0),
  infants: z.coerce.number().int().min(0).max(60).default(0),
});

export async function GET(request: Request) {
  try {
    const url = new URL(request.url);
    const input = schema.parse(Object.fromEntries(url.searchParams));
    const propertyId = await getActivePropertyId();
    const { enabled, limitToOne, closures } = await getOnlineBookingSettings(propertyId);
    const bookingDatesClosed = isOnlineStayClosed(input, closures);
    const availability = await searchAvailability(propertyId, input, enabled && limitToOne && !bookingDatesClosed);
    const roomTypes = bookingDatesClosed
      ? availability.roomTypes.map((room) => ({
          ...room,
          available: false,
          availableRooms: 0,
          offer: null,
          contactForAvailability: true,
        }))
      : availability.roomTypes;
    return NextResponse.json(
      { ...availability, roomTypes, bookingPaused: !enabled, bookingDatesClosed },
      { headers: { "Cache-Control": "no-store" } },
    );
  } catch (error) {
    if (!(error instanceof AppError) && !(error instanceof z.ZodError)) {
      const cause =
        error instanceof Error && "cause" in error ? error.cause : undefined;
      getLogger().error(
        {
          errorName: error instanceof Error ? error.name : typeof error,
          errorMessage:
            error instanceof Error ? error.message : "Non-Error thrown",
          causeName: cause instanceof Error ? cause.name : undefined,
          causeMessage: cause instanceof Error ? cause.message : undefined,
          causeCode:
            cause && typeof cause === "object" && "code" in cause
              ? String(cause.code)
              : undefined,
        },
        "Public availability search failed",
      );
    }
    const response = toErrorResponse(
      error instanceof z.ZodError
        ? new AppError("VALIDATION_ERROR", "Invalid availability search")
        : error,
    );
    return NextResponse.json(response.body, { status: response.status });
  }
}
