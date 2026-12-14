ALTER TABLE properties
  ADD COLUMN IF NOT EXISTS online_booking_closures jsonb NOT NULL DEFAULT '[]'::jsonb
    CHECK (jsonb_typeof(online_booking_closures) = 'array');
