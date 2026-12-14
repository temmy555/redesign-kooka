import { describe, expect, it } from "vitest";

import { splitDealTotal } from "../../src/modules/booking/platform-booking";

describe("platform deal split", () => {
  it("puts the rounding remainder on the last night of the last room", () => {
    expect(splitDealTotal(1_000_000, 1, 3)).toEqual([[333_333, 333_333, 333_334]]);
  });

  it("splits evenly across rooms and nights and keeps the exact total", () => {
    const split = splitDealTotal(2_950_000, 2, 2);
    expect(split).toEqual([
      [737_500, 737_500],
      [737_500, 737_500],
    ]);
    const odd = splitDealTotal(1_000_001, 2, 3);
    expect(odd.flat().reduce((a, b) => a + b, 0)).toBe(1_000_001);
    expect(odd[1]![2]).toBe(166_666 + 5);
  });
});
