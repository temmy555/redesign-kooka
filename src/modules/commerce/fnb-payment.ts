export const fnbPaymentMethods = ["CASH", "QRIS", "EDC"] as const;
export type FnbPaymentMethod = (typeof fnbPaymentMethods)[number];

const paymentLabels: Record<string, { id: string; en: string }> = {
  CASH: { id: "Tunai", en: "Cash" },
  QRIS: { id: "QRIS", en: "QRIS" },
  EDC: { id: "EDC", en: "EDC" },
  BANK_TRANSFER: { id: "Transfer bank", en: "Bank transfer" },
  OTHER: { id: "Lainnya", en: "Other" },
};

export const edcBankNameMaxLength = 80;
export const cardLast4Pattern = /^[0-9]{4}$/u;

export function fnbPaymentLabel(method: string, locale: "id" | "en" = "id") {
  return paymentLabels[method]?.[locale] ?? method.replaceAll("_", " ");
}
