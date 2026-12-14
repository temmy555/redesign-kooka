import type { Metadata } from "next";

import BookingResults from "./BookingResults";
import { getPublicLandingPage } from "../../src/modules/content/cms-service";
import { LANDING_ROOM_FALLBACK_IMAGES } from "../../src/modules/content/landing-photos";
import { getActivePropertyId } from "../../src/platform/property";
import { toJakartaDateString } from "../../src/platform/clock";
import { isOnlineBookingEnabled } from "../../src/modules/booking/online-booking";
import type {
  LandingRoomType,
  PublicDisplayCurrency,
  PublicLocale,
} from "../../src/modules/content/contracts";

export const metadata: Metadata = {
  title: "Cari Kamar",
  robots: { index: false, follow: false },
};

export const dynamic = "force-dynamic";

export function nonNegativeInteger(
  value: string | string[] | undefined,
  fallback: number,
) {
  const parsed = Number(Array.isArray(value) ? value[0] : value);
  return Number.isInteger(parsed) && parsed >= 0 ? parsed : fallback;
}

function readBookingDate(value: string | string[] | undefined) {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value))
    return undefined;
  const date = new Date(`${value}T00:00:00Z`);
  return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === value
    ? value
    : undefined;
}

export default async function BookingPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const query = await searchParams;
  const locale: PublicLocale = query.locale === "en" ? "en" : "id";
  const propertyId = await getActivePropertyId();
  const initiallyPaused = !(await isOnlineBookingEnabled(propertyId));
  const checkInDate = readBookingDate(query.checkInDate) ?? toJakartaDateString();
  const requestedCheckout = readBookingDate(query.checkoutDate);
  const nextDay = new Date(`${checkInDate}T00:00:00Z`);
  nextDay.setUTCDate(nextDay.getUTCDate() + 1);
  const checkoutDate = requestedCheckout && requestedCheckout > checkInDate
    ? requestedCheckout
    : nextDay.toISOString().slice(0, 10);
  const currency: PublicDisplayCurrency =
    query.currency === "USD" || query.currency === "AUD"
      ? query.currency
      : "IDR";
  // Same room photos as the landing page (Pengaturan → Landing page & menu).
  let roomDetails: Record<string, LandingRoomType> = {};
  try {
    const landing = await getPublicLandingPage({
      propertyId,
      locale,
    });
    roomDetails = Object.fromEntries(
      landing.rooms.map((room, index) => [
        room.id,
        room.media.length
          ? room
          : {
              ...room,
              media: [{
                id: `fallback-${room.id}`,
                url: LANDING_ROOM_FALLBACK_IMAGES[index % LANDING_ROOM_FALLBACK_IMAGES.length]!,
                alt: room.name,
                caption: null,
                sortOrder: 0,
              }],
            },
      ]),
    );
  } catch {
    // Fall back to the bundled photos when content is not configured yet.
  }
  return (
    <BookingResults
      initiallyPaused={initiallyPaused}
      roomDetails={roomDetails}
      search={{
        checkInDate,
        checkoutDate,
        rooms: Math.max(1, nonNegativeInteger(query.rooms, 1)),
        adults: Math.max(1, nonNegativeInteger(query.adults, 2)),
        children: nonNegativeInteger(query.children, 0),
        infants: nonNegativeInteger(query.infants, 0),
        locale,
        currency,
      }}
    />
  );
}
