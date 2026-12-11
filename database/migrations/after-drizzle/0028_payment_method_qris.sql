-- Guest payments received through QRIS are recorded as their own method,
-- separate from bank transfer, while still naming the KOOKA QRIS that
-- received them.

ALTER TABLE payments DROP CONSTRAINT IF EXISTS ck_payment_method;
ALTER TABLE payments
  ADD CONSTRAINT ck_payment_method
  CHECK (method IN ('BANK_TRANSFER', 'QRIS', 'CASH', 'PAY_AT_CHECKIN', 'PAY_AT_CHECKOUT', 'OTHER'));
