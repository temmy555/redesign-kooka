export const bookingPlatformLabels = {
  AGODA: "Agoda",
  AIRBNB: "Airbnb",
  TRIP_COM: "Trip.com",
  BOOKING_COM: "Booking.com",
  TRAVELOKA: "Traveloka",
} as const;

export type BookingPlatform = keyof typeof bookingPlatformLabels;

export const bookingPlatforms = Object.keys(
  bookingPlatformLabels,
) as BookingPlatform[];
