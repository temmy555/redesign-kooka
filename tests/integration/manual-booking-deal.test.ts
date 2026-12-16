import { randomUUID } from "node:crypto";
import { afterAll, expect, it, vi } from "vitest";
import { GET, POST } from "../../app/api/staff/bookings/route";
import { getDatabase, getDatabasePool } from "../../src/db";
import {
  properties,
  ratePlans,
  ratePlanVersions,
  rateRules,
  roomTypes,
  roomTypeVersions,
  roomUnits,
  roomUnitTypePeriods,
  users,
} from "../../src/db/schema";
import { recordAndVerifyPayment } from "../../src/modules/booking/payment-service";
import { getActivePropertyId } from "../../src/platform/property";
import { requireCurrentSession } from "../../src/platform/session";

vi.mock("../../src/platform/authorization", async (loadModule) => ({
  ...(await loadModule<typeof import("../../src/platform/authorization")>()),
  requirePermission: vi.fn(),
}));
vi.mock("../../src/platform/property", () => ({
  getActivePropertyId: vi.fn(),
}));
vi.mock("../../src/platform/session", () => ({
  requireCurrentSession: vi.fn(),
}));

const databaseUrl = process.env.MANUAL_BOOKING_TEST_DATABASE_URL;

afterAll(async () => {
  if (databaseUrl && process.env.DATABASE_URL === databaseUrl)
    await getDatabasePool().end();
});

it.skipIf(!databaseUrl)(
  "sets, edits and clears a booking deal until its first verified payment",
  async () => {
    const url = new URL(databaseUrl!);
    if (
      process.env.APP_ENV !== "test" ||
      url.hostname !== "localhost" ||
      !/^\/kooka_manual_deal_test(?:_[a-z0-9]+)?$/u.test(url.pathname)
    )
      throw new Error(
        "Manual deal test requires a disposable local test database",
      );
    process.env.DATABASE_URL = databaseUrl;
    const db = getDatabase();
    const [property] = await db
      .insert(properties)
      .values({ code: "MANUAL-DEAL-TEST", name: "Manual deal test" })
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
    vi.mocked(getActivePropertyId).mockResolvedValue(propertyId);
    vi.mocked(requireCurrentSession).mockResolvedValue(
      session as Awaited<ReturnType<typeof requireCurrentSession>>,
    );

    const [type] = await db
      .insert(roomTypes)
      .values({ propertyId, code: "GARDEN" })
      .returning();
    const roomTypeId = type!.id;
    const effectiveFrom = new Date("2020-01-01T00:00:00Z");
    await db.insert(roomTypeVersions).values({
      roomTypeId,
      effectiveFrom,
      versionNumber: 1,
      lifecycleStatus: "ACTIVE",
      nameId: "Garden",
      nameEn: "Garden",
      maximumAdults: 2,
      maximumTotalGuests: 2,
    });
    const units = await db
      .insert(roomUnits)
      .values([
        { propertyId, roomNumber: "1" },
        { propertyId, roomNumber: "2" },
      ])
      .returning();
    await db.insert(roomUnitTypePeriods).values(
      units.map(({ id }) => ({
        roomUnitId: id,
        roomTypeId,
        effectiveFrom,
        reason: "Test fixture",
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
        effectiveFrom,
        versionNumber: 1,
        lifecycleStatus: "ACTIVE",
        approvalStatus: "NOT_REQUIRED",
        nameId: "Standar",
        nameEn: "Standard",
      })
      .returning();
    await db.insert(rateRules).values({
      ratePlanVersionId: version!.id,
      roomTypeId,
      name: "Standard",
      startsOn: "2099-01-01",
      endsOn: "2099-12-31",
      nightlyRateIdr: "550000",
    });

    const endpoint = "http://localhost/api/staff/bookings";
    const post = (body: Record<string, unknown>, key = randomUUID()) =>
      POST(
        new Request(endpoint, {
          method: "POST",
          headers: { "Idempotency-Key": key },
          body: JSON.stringify(body),
        }),
      );
    const quoteResponse = await post({
      action: "QUOTE",
      checkInDate: "2099-08-14",
      checkoutDate: "2099-08-15",
      language: "id",
      displayCurrency: "IDR",
      ratePlanCode: "STANDARD",
      rooms: [
        { roomTypeId, adults: 1 },
        { roomTypeId, adults: 1 },
      ],
    });
    expect(quoteResponse.status).toBe(201);
    const quote = await quoteResponse.json();
    expect(quote.totalIdr).toBe(1_100_000);

    const created = await post({
      action: "RESERVE",
      quoteId: quote.quoteId,
      booker: { name: "Test Guest" },
      acknowledgedPolicyVersionIds: [],
      paymentMode: "FULL",
      dealTotalIdr: 950_000,
    });
    expect(created.status).toBe(201);
    const booking = await created.json();
    expect(booking).toMatchObject({
      totalIdr: 950_000,
      requiredPaymentIdr: 950_000,
    });

    const getBooking = async () => {
      const list = await GET(
        new Request(endpoint + "?q=" + booking.bookingCode),
      );
      expect(list.status).toBe(200);
      return (await list.json()).bookings[0];
    };
    expect(await getBooking()).toMatchObject({
      systemTotalIdr: "1100000.00",
      manualDealTotalIdr: "950000.00",
      folioChargeTotalIdr: "950000.00",
      canEditManualDeal: true,
    });

    const edit = (
      dealTotalIdr: number | null,
      key?: ReturnType<typeof randomUUID>,
    ) =>
      post(
        {
          action: "EDIT_MANUAL_DEAL",
          reservationId: booking.reservationId,
          dealTotalIdr,
        },
        key,
      );
    const editKey = randomUUID();
    expect((await edit(1_200_000, editKey)).status).toBe(200);
    expect((await edit(1_200_000, editKey)).status).toBe(200);
    expect(await getBooking()).toMatchObject({
      manualDealTotalIdr: "1200000.00",
      folioChargeTotalIdr: "1200000.00",
    });

    expect((await edit(0)).status).toBe(200);
    expect(await getBooking()).toMatchObject({
      manualDealTotalIdr: null,
      folioChargeTotalIdr: "1100000.00",
      requiredPaymentIdr: "1100000.00",
    });
    await recordAndVerifyPayment({
      propertyId,
      session,
      reservationId: booking.reservationId,
      amountIdr: 1_100_000,
      method: "CASH",
      receivedAt: new Date(),
      idempotencyKey: randomUUID(),
    });
    expect((await edit(950_000)).status).toBe(409);
    expect(await getBooking()).toMatchObject({
      canEditManualDeal: false,
      folioBalanceIdr: "0.00",
      verifiedPaymentIdr: "1100000.00",
    });

    const regularQuote = await post({
      action: "QUOTE",
      checkInDate: "2099-08-15",
      checkoutDate: "2099-08-16",
      language: "id",
      displayCurrency: "IDR",
      ratePlanCode: "STANDARD",
      rooms: [{ roomTypeId, adults: 1 }],
    });
    expect(regularQuote.status).toBe(201);
    const regularBooking = await post({
      action: "RESERVE",
      quoteId: (await regularQuote.json()).quoteId,
      booker: { name: "Test Guest" },
      acknowledgedPolicyVersionIds: [],
      paymentMode: "FULL",
      dealTotalIdr: 0,
    });
    expect(regularBooking.status).toBe(201);
    expect(await regularBooking.json()).toMatchObject({
      totalIdr: 550_000,
      requiredPaymentIdr: 550_000,
    });
  },
  20000,
);
