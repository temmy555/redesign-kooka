ALTER TABLE properties
  ADD COLUMN IF NOT EXISTS online_booking_limit_to_one boolean NOT NULL DEFAULT false;
