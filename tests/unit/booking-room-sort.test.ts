import { describe, expect, it } from "vitest";

import {
  type AvailabilityRoom,
  sortRoomsByPrice,
} from "../../app/booking/BookingResults";

function room(id: string, nightly: number | null): AvailabilityRoom {
  return {
    id,
    code: id,
    nameId: id,
    nameEn: id,
    maximumAdults: 2,
    maximumChildren: 1,
    maximumTotalGuests: 3,
    extraBedAllowed: false,
    maximumExtraBeds: 0,
    extraBedCapacityIncrement: 0,
    availableRooms: nightly === null ? 0 : 1,
    available: nightly !== null,
    offer:
      nightly === null
        ? null
        : {
            ratePlanCode: "R",
            ratePlanNameId: "R",
            ratePlanNameEn: "R",
            nightlyFromIdr: nightly,
            estimatedStayIdr: nightly,
          },
  } as AvailabilityRoom;
}

describe("booking room order", () => {
  it("lists the cheapest room first and rooms without a price last", () => {
    const sorted = sortRoomsByPrice([
      room("villa", 950_000),
      room("closed", null),
      room("garden", 395_000),
      room("mezzanine", 550_000),
    ]);
    expect(sorted.map((entry) => entry.id)).toEqual([
      "garden",
      "mezzanine",
      "villa",
      "closed",
    ]);
  });
});
