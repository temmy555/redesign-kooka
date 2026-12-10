ALTER TABLE menu_items
  ADD COLUMN stock_tracked boolean NOT NULL DEFAULT false,
  ADD COLUMN stock_quantity integer NOT NULL DEFAULT 0,
  ADD COLUMN stock_unit varchar(12) NOT NULL DEFAULT 'buah',
  ADD CONSTRAINT ck_menu_item_stock_quantity CHECK (stock_quantity >= 0),
  ADD CONSTRAINT ck_menu_item_stock_unit
    CHECK (stock_unit IN ('kaleng', 'botol', 'buah', 'porsi'));

CREATE TABLE menu_item_stock_movements (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  menu_item_id uuid NOT NULL REFERENCES menu_items(id) ON DELETE RESTRICT,
  food_order_id uuid REFERENCES food_orders(id) ON DELETE RESTRICT,
  quantity_delta integer NOT NULL,
  stock_unit varchar(12) NOT NULL,
  note varchar(120),
  created_at timestamptz NOT NULL DEFAULT now(),
  created_by_user_id uuid REFERENCES users(id) ON DELETE RESTRICT,
  CONSTRAINT ck_menu_stock_movement_delta CHECK (
    (food_order_id IS NULL AND quantity_delta > 0)
    OR (food_order_id IS NOT NULL AND quantity_delta < 0)
  ),
  CONSTRAINT ck_menu_stock_movement_unit
    CHECK (stock_unit IN ('kaleng', 'botol', 'buah', 'porsi'))
);

CREATE INDEX ix_menu_stock_movement_item
  ON menu_item_stock_movements (menu_item_id, created_at);
CREATE UNIQUE INDEX uq_menu_stock_movement_order_item
  ON menu_item_stock_movements (menu_item_id, food_order_id);
