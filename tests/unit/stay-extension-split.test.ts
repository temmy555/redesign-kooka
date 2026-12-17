import { describe, expect, it } from "vitest";

import { splitExtensionDeal } from "../../src/modules/operations/stay-extension";

describe("stay extension deal split", () => {
  it("spreads the deal over every extended room-night and keeps the exact total", () => {
    const split = splitExtensionDeal(1_000_000, [2, 1]);
    expect(split).toEqual([[333_333, 333_333], [333_334]]);
    expect(split.flat().reduce((a, b) => a + b, 0)).toBe(1_000_000);
  });
});
