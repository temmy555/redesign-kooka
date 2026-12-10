ALTER TABLE menu_item_stock_movements
  ADD COLUMN is_correction boolean NOT NULL DEFAULT false,
  DROP CONSTRAINT ck_menu_stock_movement_delta,
  ADD CONSTRAINT ck_menu_stock_movement_delta CHECK (
    quantity_delta <> 0
    AND (
      (is_correction AND food_order_id IS NULL)
      OR (NOT is_correction AND (food_order_id IS NOT NULL OR quantity_delta > 0))
    )
  );
