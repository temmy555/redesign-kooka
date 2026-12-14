ALTER TABLE properties
  ADD COLUMN IF NOT EXISTS online_booking_enabled boolean NOT NULL DEFAULT true;
