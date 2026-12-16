ALTER TABLE reservations
  ADD COLUMN manual_deal_total_idr numeric(18, 2),
  ADD COLUMN manual_deposit_value numeric,
  ADD CONSTRAINT ck_reservation_manual_deal CHECK (
    manual_deal_total_idr IS NULL OR (
      source = 'ADMIN_MANUAL' AND booking_platform IS NULL
      AND manual_deal_total_idr > 0
      AND manual_deal_total_idr = trunc(manual_deal_total_idr)
    )
  );
