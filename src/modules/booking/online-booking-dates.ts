import { AppError } from "../../platform/errors";

export interface OnlineBookingClosure {
  id: string;
  start: string;
  end: string;
  reason: string;
}

export function isOnlineStayClosed(
  { checkInDate, checkoutDate }: { checkInDate: string; checkoutDate: string },
  closures: readonly Pick<OnlineBookingClosure, "start" | "end">[] = [],
) {
  return checkoutDate > checkInDate && closures.some(
    ({ start, end }) => checkInDate <= end && checkoutDate > start,
  );
}

export function requireOpenOnlineStay(
  stay: Parameters<typeof isOnlineStayClosed>[0],
  closures: Parameters<typeof isOnlineStayClosed>[1],
) {
  if (isOnlineStayClosed(stay, closures))
    throw new AppError(
      "ONLINE_BOOKING_DATES_CLOSED",
      "Tanyakan ketersediaan kamar untuk tanggal ini.",
    );
}
