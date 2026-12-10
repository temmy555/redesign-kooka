export type JsonRecord = Record<string, unknown>;

export function key(action: string) {
  return `${action}:${crypto.randomUUID()}`;
}

export function internalCode(prefix: string, maximumLength = 80) {
  const suffix = crypto
    .randomUUID()
    .replaceAll("-", "")
    .slice(0, 12)
    .toUpperCase();
  const prefixLimit = Math.max(1, maximumLength - suffix.length - 1);
  const normalized = prefix
    .normalize("NFKD")
    .replace(/[^a-zA-Z0-9]+/gu, "-")
    .replace(/^-+|-+$/gu, "")
    .toUpperCase()
    .slice(0, prefixLimit);
  return `${normalized || "I"}-${suffix}`;
}

export function messageFrom(value: unknown) {
  if (
    value &&
    typeof value === "object" &&
    "error" in value &&
    value.error &&
    typeof value.error === "object" &&
    "message" in value.error
  )
    return String(value.error.message);
  return "Permintaan belum dapat diproses.";
}

export async function post(
  endpoint: string,
  body: JsonRecord,
  method = "POST",
  idempotencyKey = key(String(body.action ?? "admin")),
) {
  const response = await fetch(endpoint, {
    method,
    headers: {
      "Content-Type": "application/json",
      "Idempotency-Key": idempotencyKey,
    },
    body: JSON.stringify(body),
  });
  const result: unknown = await response.json();
  if (!response.ok) throw new Error(messageFrom(result));
  return result as JsonRecord;
}

export function human(value: string) {
  return value.replaceAll("_", " ").toLocaleLowerCase("id-ID");
}

export function latestBy(items: JsonRecord[], parentKey: string) {
  const seen = new Set<string>();
  return items.filter((item) => {
    const parentId = String(item[parentKey] ?? "");
    if (!parentId || seen.has(parentId)) return false;
    seen.add(parentId);
    return true;
  });
}

export function rowsOf(value: unknown): JsonRecord[] {
  return Array.isArray(value) ? (value as JsonRecord[]) : [];
}

export function activeVersion(item: JsonRecord) {
  return ["ACTIVE", "SCHEDULED"].includes(String(item.lifecycleStatus));
}

export function recordOf(value: unknown): JsonRecord {
  return value && typeof value === "object" ? (value as JsonRecord) : {};
}

export function percent(value: unknown) {
  return `${new Intl.NumberFormat("id-ID", { maximumFractionDigits: 2 }).format(Number(value ?? 0) * 100)}%`;
}

export function dateLabel(value: unknown) {
  const date = new Date(String(value ?? ""));
  if (Number.isNaN(date.getTime())) return "—";
  return new Intl.DateTimeFormat("id-ID", {
    timeZone: "Asia/Jakarta",
    day: "numeric",
    month: "short",
    year: "numeric",
  }).format(date);
}

export function idr(value: unknown) {
  return new Intl.NumberFormat("id-ID", {
    style: "currency",
    currency: "IDR",
    maximumFractionDigits: 0,
  }).format(Number(value ?? 0));
}
