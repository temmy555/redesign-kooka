ALTER TABLE food_order_payments
  ADD COLUMN edc_bank_name varchar(80),
  ADD COLUMN edc_card_last4 varchar(4),
  DROP CONSTRAINT ck_food_order_payment_method,
  ADD CONSTRAINT ck_food_order_payment_method
    CHECK (method IN ('CASH', 'QRIS', 'EDC', 'BANK_TRANSFER', 'OTHER')),
  ADD CONSTRAINT ck_food_order_payment_edc_details
    CHECK (
      (method = 'EDC'
        AND edc_bank_name IS NOT NULL AND btrim(edc_bank_name) <> ''
        AND edc_card_last4 IS NOT NULL AND edc_card_last4 ~ '^[0-9]{4}$')
      OR (method <> 'EDC' AND edc_bank_name IS NULL AND edc_card_last4 IS NULL)
    );
