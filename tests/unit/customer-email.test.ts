import { describe, expect, it } from "vitest";

import {
  buildBookingConfirmationEmail,
  buildBookingCreatedEmail,
} from "../../src/modules/booking/customer-email";

describe("customer booking email templates", () => {
  it("renders Indonesian payment instructions with the Jakarta deadline", () => {
    const email = buildBookingCreatedEmail({
      language: "id",
      bookingCode: "KR-260803-3F5632B2A6",
      totalIdr: 395000,
      deadline: new Date("2026-08-03T02:15:00.000Z"),
      paymentMethods: ["BANK_TRANSFER", "QRIS"],
    });
    expect(email.subject).toBe("Booking diterima KR-260803-3F5632B2A6");
    expect(email.text).toMatch(/Total tagihan: Rp\s?395\.000/u);
    expect(email.text).toContain("transfer bank atau QRIS");
    expect(email.text).toMatch(/09[.:]15 WIB/u);
    expect(email.html).toContain("/booking/lookup?code=KR-260803-3F5632B2A6");
  });

  it("renders the English confirmed email as branded HTML", () => {
    const email = buildBookingConfirmationEmail({
      language: "en",
      bookingCode: "KR-260803-3F5632B2A6",
    });

    expect(email.text).toBe(
      "Payment has been verified and booking KR-260803-3F5632B2A6 is confirmed.",
    );
    expect(email.html).toContain("BOOKING CONFIRMED");
    expect(email.html).toContain("Your stay is confirmed.");
  });
});
