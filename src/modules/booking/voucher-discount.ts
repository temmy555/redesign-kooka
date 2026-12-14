/** Allocate a booking-level voucher across room nights in whole rupiah. */
export function allocateVoucherDiscount(
  voucher: { kind: "FIXED" | "PERCENT"; value: number },
  roomNetAmounts: number[],
) {
  const subtotal = roomNetAmounts.reduce((sum, amount) => sum + amount, 0);
  if (subtotal <= 0) return { total: 0, nights: roomNetAmounts.map(() => 0) };
  const total =
    voucher.kind === "PERCENT"
      ? Math.round((subtotal * voucher.value) / 100)
      : Math.min(voucher.value, subtotal);
  let counted = 0;
  let allocated = 0;
  const nights = roomNetAmounts.map((amount) => {
    counted += amount;
    const next = Math.round((counted / subtotal) * total);
    const discount = next - allocated;
    allocated = next;
    return discount;
  });
  return { total, nights };
}
