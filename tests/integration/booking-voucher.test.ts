import { randomUUID } from "node:crypto";

import { eq } from "drizzle-orm";
import { afterAll, expect, it, vi } from "vitest";

import {
  GET as getVouchers,
  POST as changeVoucher,
} from "../../app/api/staff/admin/vouchers/route";
import { requireCurrentSession } from "../../src/platform/session";
import { reconcileExpiredReservationHolds } from "../../scripts/lib/reservation-expiry.mjs";
import { getDatabase, getDatabasePool } from "../../src/db";
import {
  bookingVoucherRedemptions,
  bookingVouchers,
  paymentInstructionSets,
  paymentInstructionVersions,
  properties,
  ratePlans,
  ratePlanVersions,
  rateRules,
  reservations,
  roomTypes,
  roomTypeVersions,
  roomUnits,
  roomUnitTypePeriods,
  users,
} from "../../src/db/schema";
import {
  recordPaymentForReview,
  reviewPayment,
} from "../../src/modules/booking/payment-service";
import { createBookingQuote } from "../../src/modules/booking/quote-service";
import {
  cancelReservation,
  createReservation,
} from "../../src/modules/booking/reservation-service";

vi.mock("../../src/platform/authorization", () => ({
  requirePermission: vi.fn(),
}));
vi.mock("../../src/platform/encryption", () => ({
  decryptSensitiveValue: () => "1234567890",
}));

vi.mock("../../src/platform/session", () => ({
  requireCurrentSession: vi.fn(),
}));

const testDatabase = process.env.VOUCHER_TEST_DATABASE_URL;

afterAll(async () => {
  if (testDatabase && process.env.DATABASE_URL === testDatabase)
    await getDatabasePool().end();
});

it.skipIf(!testDatabase)(
  "shares a voucher across manual and online quotes and settles each hold exactly once",
  async () => {
    if (!testDatabase) throw new Error("Missing voucher test database");
    const url = new URL(testDatabase);
    if (
      process.env.APP_ENV !== "test" ||
      url.hostname !== "localhost" ||
      url.pathname !== "/kooka_voucher_test"
    ) {
      throw new Error(
        "Voucher integration test requires a disposable local database named kooka_voucher_test",
      );
    }
    process.env.DATABASE_URL = testDatabase;
    const db = getDatabase();
    const [property] = await db
      .insert(properties)
      .values({ code: "VOUCHER-TEST", name: "Voucher Test" })
      .returning();
    const [user] = await db
      .insert(users)
      .values({
        name: "Test Staff",
        email: "staff@example.invalid",
        emailNormalized: "staff@example.invalid",
      })
      .returning();
    const propertyId = property!.id;
    const session = { user: { id: user!.id } };
    vi.mocked(requireCurrentSession).mockResolvedValue(
      session as Awaited<ReturnType<typeof requireCurrentSession>>,
    );
    const adminUrl = "http://localhost:3000/api/staff/admin/vouchers";
    const change = (body: Record<string, unknown>) =>
      changeVoucher(
        new Request(adminUrl, {
          method: "POST",
          headers: { "Idempotency-Key": randomUUID() },
          body: JSON.stringify(body),
        }),
      );
    const created = await change({
      action: "CREATE",
      code: "staff-test",
      name: "Staff promo",
      kind: "PERCENT",
      value: 10,
      quota: 2,
      startsOn: "2020-01-01",
      endsOn: "2099-12-31",
      enabled: true,
    });
    expect(created.status).toBe(201);
    const adminId = (await created.json()).id;
    const deactivated = await change({
      action: "SET_ENABLED",
      id: adminId,
      enabled: false,
    });
    expect(deactivated.status).toBe(200);
    const effectiveFrom = new Date("2020-01-01T00:00:00Z");
    const [type] = await db
      .insert(roomTypes)
      .values({ propertyId, code: "GARDEN" })
      .returning();
    const roomTypeId = type!.id;
    await db.insert(roomTypeVersions).values({
      roomTypeId,
      versionNumber: 1,
      lifecycleStatus: "ACTIVE",
      nameId: "Garden",
      nameEn: "Garden",
      maximumAdults: 2,
      maximumTotalGuests: 2,
      effectiveFrom,
    });
    const units = await db
      .insert(roomUnits)
      .values([
        { propertyId, roomNumber: "1" },
        { propertyId, roomNumber: "2" },
      ])
      .returning();
    await db.insert(roomUnitTypePeriods).values(
      units.map((unit) => ({
        roomUnitId: unit.id,
        roomTypeId,
        effectiveFrom,
        reason: "Voucher fixture",
      })),
    );
    const [plan] = await db
      .insert(ratePlans)
      .values({ propertyId, code: "STANDARD" })
      .returning();
    const [version] = await db
      .insert(ratePlanVersions)
      .values({
        ratePlanId: plan!.id,
        versionNumber: 1,
        lifecycleStatus: "ACTIVE",
        approvalStatus: "NOT_REQUIRED",
        nameId: "Harga Standar",
        nameEn: "Standard Rate",
        effectiveFrom,
      })
      .returning();
    await db.insert(rateRules).values({
      ratePlanVersionId: version!.id,
      roomTypeId,
      name: "Standard rate",
      startsOn: "2099-01-01",
      endsOn: "2099-12-31",
      nightlyRateIdr: "395000",
    });
    const [instructions] = await db
      .insert(paymentInstructionSets)
      .values({
        propertyId,
        code: "TEST-BANK",
        name: "Test bank",
      })
      .returning();
    await db.insert(paymentInstructionVersions).values({
      instructionSetId: instructions!.id,
      versionNumber: 1,
      lifecycleStatus: "ACTIVE",
      approvalStatus: "NOT_REQUIRED",
      bankName: "Test Bank",
      accountHolder: "Test",
      accountNumberCiphertext: "synthetic",
      accountNumberLast4: "7890",
      instructionId: "Test",
      instructionEn: "Test",
      effectiveFrom,
    });
    const [voucher] = await db
      .insert(bookingVouchers)
      .values([
        {
          propertyId,
          code: "DEAL-ANDI",
          name: "Deal",
          kind: "FIXED",
          value: 45000,
          quota: 1,
          startsOn: "2020-01-01",
          endsOn: "2099-12-31",
        },
        {
          propertyId,
          code: "EXPIRED",
          name: "Expired",
          kind: "PERCENT",
          value: 10,
          quota: 2,
          startsOn: "2020-01-01",
          endsOn: "2020-01-02",
        },
        {
          propertyId,
          code: "FREE",
          name: "Free stay",
          kind: "PERCENT",
          value: 100,
          quota: 1,
          startsOn: "2020-01-01",
          endsOn: "2099-12-31",
        },
      ])
      .returning();

    const quote = (
      source: "ONLINE" | "ADMIN_MANUAL",
      date: number,
      voucherCode = "deal-andi",
    ) =>
      createBookingQuote({
        propertyId,
        session,
        source,
        idempotencyKey: randomUUID(),
        input: {
          ratePlanCode: "STANDARD",
          language: "id",
          displayCurrency: "IDR",
          voucherCode,
          checkInDate: "2099-08-" + date,
          checkoutDate: "2099-08-" + (date + 1),
          rooms: [
            {
              roomTypeId,
              adults: 1,
              children: 0,
              infants: 0,
              extraBedQuantity: 0,
            },
          ],
        },
      });
    const book = (
      quoteId: string,
      source: "ONLINE" | "ADMIN_MANUAL",
      paymentMode: "FULL" | "FIXED_DEPOSIT" = "FULL",
    ) =>
      createReservation({
        propertyId,
        session,
        idempotencyKey: randomUUID(),
        input: {
          quoteId,
          source,
          paymentMode,
          depositValue: paymentMode === "FIXED_DEPOSIT" ? 100000 : undefined,
          booker: { name: "Andi Test", email: "andi@example.invalid" },
          acknowledgedPolicyVersionIds: [],
        },
      });
    const redemptionStatus = async (reservationId: string) => {
      const [row] = await db
        .select()
        .from(bookingVoucherRedemptions)
        .where(eq(bookingVoucherRedemptions.reservationId, reservationId));
      return row?.status;
    };
    await expect(quote("ONLINE", 10, "EXPIRED")).rejects.toThrow("kedaluwarsa");
    await expect(quote("ONLINE", 10, "staff-test")).rejects.toThrow(
      "belum aktif",
    );
    const online = await quote("ONLINE", 11);
    const manual = await quote("ADMIN_MANUAL", 12);
    for (const offer of [online, manual])
      expect(offer).toMatchObject({
        totalIdr: 350000,
        voucher: { code: "DEAL-ANDI", discountIdr: 45000 },
      });
    expect(await db.select().from(bookingVoucherRedemptions)).toHaveLength(0);
    const attempts = await Promise.allSettled([
      book(online.quoteId, "ONLINE"),
      book(manual.quoteId, "ADMIN_MANUAL"),
    ]);
    const booked = attempts.flatMap((result) =>
      result.status === "fulfilled" ? [result.value] : [],
    );
    expect(booked).toHaveLength(1);
    expect(
      attempts.find((result) => result.status === "rejected"),
    ).toMatchObject({
      reason: { message: expect.stringContaining("Kuota voucher") },
    });
    expect(await redemptionStatus(booked[0]!.reservationId)).toBe("HELD");
    const overview = await getVouchers(new Request(adminUrl));
    expect(overview.status).toBe(200);
    expect((await overview.json()).vouchers).toContainEqual(
      expect.objectContaining({
        code: "DEAL-ANDI",
        quota: 1,
        held: 1,
        used: 0,
        available: 0,
      }),
    );
    const usage = await getVouchers(
      new Request(adminUrl + "?voucherId=" + voucher!.id),
    );
    expect((await usage.json()).history).toEqual([
      expect.objectContaining({
        bookingCode: booked[0]!.bookingCode,
        status: "HELD",
        discountIdr: "45000.00",
      }),
    ]);
    await cancelReservation({
      propertyId,
      session,
      reservationId: booked[0]!.reservationId,
      reason: "Test cancellation",
      idempotencyKey: randomUUID(),
    });
    expect(await redemptionStatus(booked[0]!.reservationId)).toBe("RELEASED");

    const due = await book(
      (await quote("ADMIN_MANUAL", 13)).quoteId,
      "ADMIN_MANUAL",
    );
    await db
      .update(reservations)
      .set({ paymentDeadlineAt: new Date(Date.now() - 60_000) })
      .where(eq(reservations.id, due.reservationId));
    await reconcileExpiredReservationHolds(getDatabasePool());
    expect(await redemptionStatus(due.reservationId)).toBe("RELEASED");

    const deposit = await book(
      (await quote("ADMIN_MANUAL", 14)).quoteId,
      "ADMIN_MANUAL",
      "FIXED_DEPOSIT",
    );
    expect(deposit).toMatchObject({
      status: "ON_HOLD",
      totalIdr: 350000,
      requiredPaymentIdr: 100000,
    });
    const verify = async (amountIdr: number) => {
      const payment = await recordPaymentForReview({
        propertyId,
        session,
        reservationId: deposit.reservationId,
        amountIdr,
        method: "CASH",
        receivedAt: new Date(),
        idempotencyKey: randomUUID(),
      });
      await reviewPayment({
        propertyId,
        session,
        paymentId: payment.paymentId,
        decision: "VERIFY",
        reason: "Verified in test",
        idempotencyKey: randomUUID(),
      });
    };
    await verify(40000);
    expect(await redemptionStatus(deposit.reservationId)).toBe("HELD");
    await verify(60000);
    expect(await redemptionStatus(deposit.reservationId)).toBe("USED");
    await cancelReservation({
      propertyId,
      session,
      reservationId: deposit.reservationId,
      reason: "Test confirmed cancellation",
      idempotencyKey: randomUUID(),
    });
    expect(await redemptionStatus(deposit.reservationId)).toBe("USED");
    expect(
      await db
        .select()
        .from(bookingVoucherRedemptions)
        .where(eq(bookingVoucherRedemptions.voucherId, voucher!.id)),
    ).toHaveLength(3);

    const free = await book(
      (await quote("ONLINE", 15, "FREE")).quoteId,
      "ONLINE",
    );
    expect(free).toMatchObject({
      status: "CONFIRMED",
      totalIdr: 0,
      requiredPaymentIdr: 0,
    });
    expect(await redemptionStatus(free.reservationId)).toBe("USED");
  },
  20000,
);
