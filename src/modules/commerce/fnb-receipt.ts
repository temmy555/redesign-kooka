import { fnbPaymentLabel } from "./fnb-payment";

const columns = 32;
const divider = "-".repeat(columns);
const jakartaDate = new Intl.DateTimeFormat("en-GB", {
  timeZone: "Asia/Jakarta",
  dateStyle: "short",
  timeStyle: "short",
});
type ThermalReceipt = {
  propertyName: string;
  propertyAddress: string | null;
  orderCode: string;
  date: Date | null;
  receiptCode: string;
  paymentMethod: string;
  items: ReadonlyArray<{
    name: string;
    quantity: string;
    unitPriceIdr: string;
    totalIdr: string;
  }>;
  subtotalIdr: number;
  taxIdr: number;
  serviceChargeIdr: number;
  discountIdr: number;
  totalIdr: number;
};

function printable(value: string) {
  return value
    .normalize("NFKD")
    .replace(/\p{Mark}/gu, "")
    .replace(/[–—−]/gu, "-")
    .replace(/[‘’]/gu, "'")
    .replace(/[“”]/gu, '"')
    .replace(/[\p{Cc}\p{Cf}]/gu, " ")
    .replace(/[^ -~]/gu, "?")
    .replace(/\s+/gu, " ")
    .trim();
}

function wrap(value: string) {
  const lines: string[] = [];
  let rest = printable(value);
  while (rest.length > columns) {
    const space = rest.lastIndexOf(" ", columns);
    const split = space > 0 ? space : columns;
    lines.push(rest.slice(0, split));
    rest = rest.slice(split).trimStart();
  }
  if (rest) lines.push(rest);
  return lines;
}

function center(value: string) {
  return wrap(value).map((line) =>
    line.padStart(line.length + Math.floor((columns - line.length) / 2)),
  );
}

function idr(value: string | number) {
  const number = Number(value);
  return `${number < 0 ? "-" : ""}Rp${Math.abs(number).toLocaleString("id-ID")}`;
}

function amount(label: string, value: string | number) {
  const formatted = idr(value);
  const available = columns - formatted.length;
  return label.length < available
    ? [label.padEnd(available) + formatted]
    : [...wrap(label), formatted.padStart(columns)];
}

export function formatFnbThermalReceipt(receipt: ThermalReceipt) {
  const lines = [
    ...center(receipt.propertyName),
    ...center(receipt.propertyAddress ?? ""),
    divider,
    ...wrap(`Order: ${receipt.orderCode}`),
    ...wrap(`Receipt: ${receipt.receiptCode}`),
    ...(receipt.date ? wrap(jakartaDate.format(receipt.date)) : []),
    divider,
    ...receipt.items.flatMap((item) => [
      ...wrap(item.name),
      ...amount(
        `${Number(item.quantity)} x ${idr(item.unitPriceIdr)}`,
        item.totalIdr,
      ),
    ]),
    divider,
    ...amount("Subtotal", receipt.subtotalIdr),
    ...(receipt.serviceChargeIdr
      ? amount("Service charge", receipt.serviceChargeIdr)
      : []),
    ...(receipt.taxIdr ? amount("Tax", receipt.taxIdr) : []),
    ...(receipt.discountIdr ? amount("Discount", -receipt.discountIdr) : []),
    ...amount("TOTAL PAID", receipt.totalIdr),
    ...wrap(`Payment: ${fnbPaymentLabel(receipt.paymentMethod, "en")}`),
    divider,
    ...center("Thank you"),
  ];
  const preview = lines.join("\n");
  // ESC @ resets the printer. ESC ! selects normal Font A (32 columns).
  // Feed paper for manual tear-off on printers without a cutter.
  const base64 = Buffer.from(
    `\x1b@\x1b!\x00${preview}\n\n\n\n`,
    "ascii",
  ).toString("base64");
  return { preview, base64 };
}
