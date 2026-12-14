/**
 * Minimal EMVCo/QRIS payload reader used to sanity-check the QR image an
 * Owner uploads. It only reads public fields (merchant name, NMID); the
 * payload itself is never stored.
 */
export interface QrisPayloadSummary {
  isQris: boolean;
  merchantName: string | null;
  nmid: string | null;
  isDynamic: boolean;
}

function readTlv(payload: string): Map<string, string> {
  const fields = new Map<string, string>();
  let offset = 0;
  while (offset + 4 <= payload.length) {
    const tag = payload.slice(offset, offset + 2);
    const length = Number(payload.slice(offset + 2, offset + 4));
    if (!/^\d{2}$/u.test(tag) || !Number.isInteger(length)) break;
    const value = payload.slice(offset + 4, offset + 4 + length);
    if (value.length !== length) break;
    if (!fields.has(tag)) fields.set(tag, value);
    offset += 4 + length;
  }
  return fields;
}

function hasValidChecksum(payload: string): boolean {
  const checksum = /6304([0-9a-f]{4})$/iu.exec(payload);
  if (!checksum) return false;

  let crc = 0xffff;
  for (const byte of new TextEncoder().encode(payload.slice(0, -4))) {
    crc ^= byte << 8;
    for (let bit = 0; bit < 8; bit += 1) {
      crc = ((crc << 1) ^ (crc & 0x8000 ? 0x1021 : 0)) & 0xffff;
    }
  }
  return crc === Number.parseInt(checksum[1], 16);
}

export function parseQrisPayload(raw: string): QrisPayloadSummary {
  const payload = raw.trim();
  const fields = readTlv(payload);
  let nmid: string | null = null;
  let qrisDomain = false;
  for (let tag = 26; tag <= 51; tag += 1) {
    const template = fields.get(String(tag));
    if (!template) continue;
    const inner = readTlv(template);
    const domain = inner.get("00") ?? "";
    const merchantId = inner.get("02");
    // Panin uses its own identifier in the QRIS merchant account template.
    const isPaninQris =
      tag === 51 &&
      domain.toUpperCase() === "COM.PANINMERCHANT.WWW" &&
      /^ID\d{13}$/u.test(merchantId ?? "") &&
      fields.get("53") === "360" &&
      fields.get("58") === "ID" &&
      hasValidChecksum(payload);
    if (/ID\.CO\.QRIS/iu.test(domain) || isPaninQris) {
      qrisDomain = true;
      if (tag === 51 && merchantId) nmid = merchantId;
    }
  }
  return {
    isQris: payload.startsWith("000201") && qrisDomain,
    merchantName: fields.get("59")?.trim() || null,
    nmid,
    isDynamic: fields.get("01") === "12",
  };
}
