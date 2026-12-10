export const fnbStockUnits = ["kaleng", "botol", "buah", "porsi"] as const;
export const fnbStockReceiptLimit = 9_999;
export const fnbStockMaximum = 2_147_483_647;

export type FnbStockUnit = (typeof fnbStockUnits)[number];

export type FnbStock = {
  quantity: number;
  unit: FnbStockUnit;
};
