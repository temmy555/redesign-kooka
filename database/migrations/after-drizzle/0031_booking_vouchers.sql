CREATE TABLE booking_vouchers (
  id uuid PRIMARY KEY DEFAULT uuidv7(),
  property_id uuid NOT NULL REFERENCES properties(id) ON DELETE RESTRICT,
  code varchar(24) NOT NULL,
  name varchar(100) NOT NULL,
  kind varchar(12) NOT NULL,
  value integer NOT NULL,
  quota integer NOT NULL,
  starts_on date NOT NULL,
  ends_on date NOT NULL,
  enabled boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  created_by_user_id uuid,
  updated_by_user_id uuid,
  version integer NOT NULL DEFAULT 1,
  CONSTRAINT ck_booking_voucher_code CHECK (code ~ '^[A-Z0-9-]{1,24}$'),
  CONSTRAINT ck_booking_voucher_value CHECK (value > 0 AND (kind = 'FIXED' OR (kind = 'PERCENT' AND value <= 100))),
  CONSTRAINT ck_booking_voucher_quota CHECK (quota > 0),
  CONSTRAINT ck_booking_voucher_period CHECK (ends_on >= starts_on)
);
CREATE UNIQUE INDEX uq_booking_vouchers_property_code ON booking_vouchers (property_id, code);

ALTER TABLE booking_quotes
  ADD COLUMN voucher_id uuid REFERENCES booking_vouchers(id) ON DELETE RESTRICT,
  ADD COLUMN voucher_discount_idr numeric(18, 2) NOT NULL DEFAULT 0,
  ADD CONSTRAINT ck_booking_quote_voucher CHECK (
    (voucher_id IS NULL AND voucher_discount_idr = 0)
    OR (voucher_id IS NOT NULL AND voucher_discount_idr > 0)
  );

CREATE TABLE booking_voucher_redemptions (
  reservation_id uuid PRIMARY KEY REFERENCES reservations(id) ON DELETE CASCADE,
  voucher_id uuid NOT NULL REFERENCES booking_vouchers(id) ON DELETE RESTRICT,
  status varchar(12) NOT NULL,
  discount_idr numeric(18, 2) NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  resolved_at timestamptz,
  CONSTRAINT ck_booking_voucher_redemption CHECK (
    discount_idr > 0 AND (
      (status = 'HELD' AND resolved_at IS NULL)
      OR (status IN ('USED', 'RELEASED') AND resolved_at IS NOT NULL)
    )
  )
);
CREATE INDEX ix_booking_voucher_redemptions_status ON booking_voucher_redemptions (voucher_id, status);

-- Staff actions and the expiration worker settle the hold with the booking.
CREATE FUNCTION settle_booking_voucher_redemption() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  UPDATE booking_voucher_redemptions
     SET status = CASE WHEN NEW.status = 'CONFIRMED' THEN 'USED' ELSE 'RELEASED' END,
         resolved_at = now()
   WHERE reservation_id = NEW.id AND status = 'HELD';
  RETURN NEW;
END;
$$;

CREATE TRIGGER settle_booking_voucher_on_reservation_status
  AFTER UPDATE OF status ON reservations
  FOR EACH ROW
  WHEN (OLD.status IS DISTINCT FROM NEW.status AND NEW.status IN ('CONFIRMED', 'CANCELLED', 'EXPIRED'))
  EXECUTE FUNCTION settle_booking_voucher_redemption();
