ALTER TABLE menu_item_stock_movements
  DROP CONSTRAINT ck_menu_stock_movement_delta,
  ADD CONSTRAINT ck_menu_stock_movement_delta CHECK (
    quantity_delta <> 0 AND (food_order_id IS NOT NULL OR quantity_delta > 0)
  );

DROP INDEX uq_menu_stock_movement_order_item;

CREATE UNIQUE INDEX uq_menu_stock_movement_order_item
  ON menu_item_stock_movements (food_order_id, menu_item_id)
  WHERE quantity_delta < 0;

CREATE UNIQUE INDEX uq_menu_stock_return_order_item
  ON menu_item_stock_movements (food_order_id, menu_item_id)
  WHERE food_order_id IS NOT NULL AND quantity_delta > 0;
