ALTER TABLE reservations
  ADD COLUMN booking_platform varchar(24),
  ADD COLUMN platform_reference varchar(100),
  ADD COLUMN platform_deal_total_idr numeric(18, 2),
  ADD CONSTRAINT ck_reservation_platform CHECK (
    booking_platform IS NULL OR (
      source = 'ADMIN_MANUAL' AND booking_platform IN ('AGODA', 'AIRBNB', 'TRIP_COM', 'BOOKING_COM')
    )
  ),
  ADD CONSTRAINT ck_reservation_platform_deal CHECK (
    platform_deal_total_idr IS NULL OR (
      platform_deal_total_idr >= 0 AND platform_deal_total_idr = trunc(platform_deal_total_idr)
    )
  );

CREATE UNIQUE INDEX uq_reservation_platform_reference
  ON reservations (property_id, booking_platform, upper(platform_reference))
  WHERE booking_platform IS NOT NULL AND platform_reference IS NOT NULL;

ALTER TABLE reservation_rooms ALTER COLUMN rate_plan_version_id DROP NOT NULL;
