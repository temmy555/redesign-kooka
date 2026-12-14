import { describe, expect, it } from "vitest";

import { parseQrisPayload } from "../../src/modules/configuration/qris-payload";

function tlv(tag: string, value: string) {
  return `${tag}${String(value.length).padStart(2, "0")}${value}`;
}

describe("parseQrisPayload", () => {
  it("reads merchant name and NMID from a static QRIS", () => {
    const payload =
      tlv("00", "01") +
      tlv("01", "11") +
      tlv("26", tlv("00", "ID.CO.BANK.WWW") + tlv("01", "936000000000000001")) +
      tlv(
        "51",
        tlv("00", "ID.CO.QRIS.WWW") +
          tlv("02", "ID1025123456789") +
          tlv("03", "UMI"),
      ) +
      tlv("52", "7011") +
      tlv("53", "360") +
      tlv("58", "ID") +
      tlv("59", "KOOKA RESIDENCE") +
      tlv("60", "MALANG") +
      tlv("63", "ABCD");
    expect(parseQrisPayload(payload)).toEqual({
      isQris: true,
      merchantName: "KOOKA RESIDENCE",
      nmid: "ID1025123456789",
      isDynamic: false,
    });
  });

  it("rejects text that is not a QRIS payload", () => {
    expect(parseQrisPayload("https://example.com").isQris).toBe(false);
  });

  it("recognizes Panin Merchant QRIS and rejects a damaged payload", () => {
    const payload =
      tlv("00", "01") +
      tlv("01", "11") +
      tlv(
        "51",
        tlv("00", "COM.PANINMERCHANT.WWW") + tlv("02", "ID1025123456789"),
      ) +
      tlv("52", "5812") +
      tlv("53", "360") +
      tlv("58", "ID") +
      tlv("59", "CAFE DEMO") +
      tlv("60", "SURABAYA") +
      tlv("63", "49CE");

    expect(parseQrisPayload(payload)).toEqual({
      isQris: true,
      merchantName: "CAFE DEMO",
      nmid: "ID1025123456789",
      isDynamic: false,
    });
    expect(
      parseQrisPayload(payload.replace("CAFE DEMO", "CAFE HACK")).isQris,
    ).toBe(false);
  });
});
