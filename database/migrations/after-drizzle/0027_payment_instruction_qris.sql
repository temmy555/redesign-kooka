-- QRIS as a payment method next to bank transfer. A QRIS entry reuses the
-- versioned payment-instruction master: bank_name = 'QRIS', account_holder =
-- merchant name, the encrypted account field holds the NMID (or 'QRIS'), and
-- the uploaded QR image is a public stored file shown to guests after booking.

ALTER TABLE payment_instruction_versions
  ADD COLUMN IF NOT EXISTS method varchar(20) NOT NULL DEFAULT 'BANK_TRANSFER',
  ADD COLUMN IF NOT EXISTS qris_file_id uuid REFERENCES stored_files(id) ON DELETE RESTRICT,
  ADD COLUMN IF NOT EXISTS qris_nmid varchar(40);

ALTER TABLE payment_instruction_versions
  DROP CONSTRAINT IF EXISTS ck_payment_instruction_method;
ALTER TABLE payment_instruction_versions
  ADD CONSTRAINT ck_payment_instruction_method
  CHECK (method IN ('BANK_TRANSFER', 'QRIS'));

ALTER TABLE payment_instruction_versions
  DROP CONSTRAINT IF EXISTS ck_payment_instruction_qris_file;
ALTER TABLE payment_instruction_versions
  ADD CONSTRAINT ck_payment_instruction_qris_file
  CHECK ((method = 'QRIS') = (qris_file_id IS NOT NULL));
