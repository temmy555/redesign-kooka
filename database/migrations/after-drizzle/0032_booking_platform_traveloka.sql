ALTER TABLE reservations
  DROP CONSTRAINT ck_reservation_platform,
  ADD CONSTRAINT ck_reservation_platform CHECK (
    booking_platform IS NULL OR (
      source = 'ADMIN_MANUAL'
      AND booking_platform IN ('AGODA', 'AIRBNB', 'TRIP_COM', 'BOOKING_COM', 'TRAVELOKA')
    )
  );
