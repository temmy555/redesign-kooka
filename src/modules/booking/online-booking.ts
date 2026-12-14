import "server-only";

import { eq } from "drizzle-orm";

import { getDatabase } from "../../db";
import { properties } from "../../db/schema";
import { AppError } from "../../platform/errors";
import type { IdempotencyTransaction } from "../../platform/idempotency";

export async function getOnlineBookingSettings(
  propertyId: string,
  transaction?: IdempotencyTransaction,
) {
  const query = (transaction ?? getDatabase())
    .select({
      enabled: properties.onlineBookingEnabled,
      limitToOne: properties.onlineBookingLimitToOne,
      closures: properties.onlineBookingClosures,
    })
    .from(properties)
    .where(eq(properties.id, propertyId));
  const [property] = await (transaction ? query.for("share") : query);
  return property ?? { enabled: false, limitToOne: false, closures: [] };
}

export async function isOnlineBookingEnabled(propertyId: string) {
  return (await getOnlineBookingSettings(propertyId)).enabled;
}

export async function requireOnlineBooking(
  propertyId: string,
  transaction?: IdempotencyTransaction,
) {
  const settings = await getOnlineBookingSettings(propertyId, transaction);
  if (!settings.enabled)
    throw new AppError(
      "ONLINE_BOOKING_PAUSED",
      "Booking online sedang ditutup sementara. Silakan coba lagi nanti.",
    );
  return settings;
}
