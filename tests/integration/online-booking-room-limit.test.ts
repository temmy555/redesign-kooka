import { randomUUID } from "node:crypto";
import { eq, like } from "drizzle-orm";
import { afterAll, expect, it, vi } from "vitest";

import { getDatabase, getDatabasePool } from "../../src/db";
import {
  inventoryClaims,
  paymentInstructionSets,
  paymentInstructionVersions,
  payments,
  properties,
  reservations,
  ratePlans,
  ratePlanVersions,
  rateRules,
  roomTypes,
  roomTypeVersions,
  roomUnits,
  roomUnitTypePeriods,
  users,
} from "../../src/db/schema";
import { searchAvailability } from "../../src/modules/booking/availability";
import { createPlatformBooking } from "../../src/modules/booking/platform-booking";
import {
  recordAndVerifyPayment,
  recordPaymentForReview,
  reviewPayment,
} from "../../src/modules/booking/payment-service";
import { createBookingQuote } from "../../src/modules/booking/quote-service";
import {
  cancelReservation,
  createReservation,
} from "../../src/modules/booking/reservation-service";
import { changeOnlineBookingClosure, setOnlineBookingLimit } from "../../src/modules/configuration/property-settings";

vi.mock("../../src/platform/authorization", () => ({
  requirePermission: vi.fn(),
}));
vi.mock("../../src/platform/encryption", () => ({
  decryptSensitiveValue: () => "1234567890",
}));

const testDatabase = process.env.ONLINE_QUOTA_TEST_DATABASE_URL;

afterAll(async () => {
  if (testDatabase && process.env.DATABASE_URL === testDatabase) {
    await getDatabasePool().end();
  }
});

it.skipIf(!testDatabase)(
  "serializes website room holds by type and night while leaving manual stock available",
  async () => {
    const url = new URL(testDatabase!);
    if (
      process.env.APP_ENV !== "test" ||
      url.hostname !== "localhost" ||
      url.pathname !== "/kooka_online_quota_test"
    ) {
      throw new Error(
        "Online quota test requires its disposable local database",
      );
    }
    process.env.DATABASE_URL = testDatabase;
    const db = getDatabase();
    await db
      .update(properties)
      .set({ status: "ARCHIVED" })
      .where(like(properties.code, "QUOTA-%"));
    const suffix = randomUUID().slice(0, 8);
    const effectiveFrom = new Date("2020-01-01T00:00:00Z");
    const [property] = await db
      .insert(properties)
      .values({ code: "QUOTA-" + suffix, name: "Quota test" })
      .returning();
    const propertyId = property!.id;
    expect(property!.onlineBookingLimitToOne).toBe(false);
    const email = "quota-" + suffix + "@example.invalid";
    const [user] = await db
      .insert(users)
      .values({ name: "Test Staff", email, emailNormalized: email })
      .returning();
    const session = { user: { id: user!.id } };
    const [plan] = await db
      .insert(ratePlans)
      .values({ propertyId, code: "STANDARD" })
      .returning();
    const [rate] = await db
      .insert(ratePlanVersions)
      .values({
        ratePlanId: plan!.id,
        versionNumber: 1,
        lifecycleStatus: "ACTIVE",
        approvalStatus: "NOT_REQUIRED",
        nameId: "Standar",
        nameEn: "Standard",
        effectiveFrom,
      })
      .returning();

    async function addRoomType(code: string, capacity: number) {
      const [type] = await db
        .insert(roomTypes)
        .values({ propertyId, code })
        .returning();
      const roomTypeId = type!.id;
      await db.insert(roomTypeVersions).values({
        roomTypeId,
        versionNumber: 1,
        lifecycleStatus: "ACTIVE",
        nameId: code,
        nameEn: code,
        maximumAdults: 2,
        maximumTotalGuests: 2,
        effectiveFrom,
      });
      const units = await db
        .insert(roomUnits)
        .values(
          Array.from({ length: capacity }, (_, index) => ({
            propertyId,
            roomNumber: code + (index + 1),
          })),
        )
        .returning();
      await db.insert(roomUnitTypePeriods).values(
        units.map(({ id }) => ({
          roomUnitId: id,
          roomTypeId,
          effectiveFrom,
          reason: "Quota fixture",
        })),
      );
      await db.insert(rateRules).values({
        ratePlanVersionId: rate!.id,
        roomTypeId,
        name: "Standard",
        startsOn: "2099-01-01",
        endsOn: "2099-12-31",
        nightlyRateIdr: "395000",
      });
      return roomTypeId;
    }

    const garden = await addRoomType("GARDEN", 3);
    const loft = await addRoomType("LOFT", 2);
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

    const stay = { checkInDate: "2099-08-12", checkoutDate: "2099-08-14" };
    const oneNight = { ...stay, checkInDate: "2099-08-13" };
    const nextNight = { checkInDate: "2099-08-14", checkoutDate: "2099-08-15" };
    const quote = (
      roomTypes: string[],
      source: "ONLINE" | "ADMIN_MANUAL" = "ONLINE",
      dates = stay,
    ) =>
      createBookingQuote({
        propertyId,
        session,
        source,
        idempotencyKey: randomUUID(),
        input: {
          ...dates,
          ratePlanCode: "STANDARD",
          language: "id",
          displayCurrency: "IDR",
          rooms: roomTypes.map((roomTypeId) => ({
            roomTypeId,
            adults: 1,
            children: 0,
            infants: 0,
            extraBedQuantity: 0,
          })),
        },
      });
    const book = (
      quoteId: string,
      source: "ONLINE" | "ADMIN_MANUAL" = "ONLINE",
    ) =>
      createReservation({
        propertyId,
        session,
        idempotencyKey: randomUUID(),
        input: {
          quoteId,
          source,
          booker: { name: "Customer Test", email: "guest@example.invalid" },
          acknowledgedPolicyVersionIds: [],
        },
      });
    const availability = async (dates = stay, limitOnline = true) =>
      (
        await searchAvailability(
          propertyId,
          {
            ...dates,
            rooms: 1,
            adults: 1,
            children: 0,
            infants: 0,
          },
          limitOnline,
        )
      ).roomTypes;
    const enable = (enabled: boolean) =>
      setOnlineBookingLimit({ propertyId, session, enabled });

    const oldQuote = await quote([garden, garden]);
    await enable(true);
    await expect(book(oldQuote.quoteId)).rejects.toMatchObject({
      code: "ONLINE_ROOM_LIMIT",
    });
    await expect(quote([garden, garden])).rejects.toMatchObject({
      code: "ONLINE_ROOM_LIMIT",
    });
    await expect(quote([garden, loft])).resolves.toHaveProperty("quoteId");
    expect(await availability()).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ id: garden, availableRooms: 1 }),
        expect.objectContaining({ id: loft, availableRooms: 1 }),
      ]),
    );

    const first = await quote([garden]);
    const second = await quote([garden], "ONLINE", oneNight);
    const attempts = await Promise.allSettled([
      book(first.quoteId),
      book(second.quoteId),
    ]);
    const succeeded = attempts.flatMap((result) =>
      result.status === "fulfilled" ? [result.value] : [],
    );
    expect(succeeded).toHaveLength(1);
    expect(attempts).toContainEqual(
      expect.objectContaining({
        status: "rejected",
        reason: expect.objectContaining({ code: "ONLINE_ROOM_LIMIT" }),
      }),
    );
    expect(await availability(oneNight)).toContainEqual(
      expect.objectContaining({
        id: garden,
        availableRooms: 0,
        contactForAvailability: true,
      }),
    );
    expect(await availability(nextNight)).toContainEqual(
      expect.objectContaining({
        id: garden,
        availableRooms: 1,
      }),
    );

    const winner = succeeded[0]!;
    const paymentParams = {
      propertyId,
      session,
      reservationId: winner.reservationId,
      amountIdr: 100000,
      method: "CASH" as const,
      receivedAt: new Date(),
      idempotencyKey: randomUUID(),
    };
    const legacy = await recordPaymentForReview(paymentParams);
    await expect(
      recordAndVerifyPayment({
        ...paymentParams,
        idempotencyKey: randomUUID(),
      }),
    ).rejects.toMatchObject({ code: "CONFLICT" });
    await reviewPayment({
      propertyId,
      session,
      paymentId: legacy.paymentId,
      decision: "VERIFY",
      reason: "Verify legacy payment",
      idempotencyKey: randomUUID(),
    });
    const readReservation = async () =>
      (
        await db
          .select()
          .from(reservations)
          .where(eq(reservations.id, winner.reservationId))
      )[0]!;
    expect((await readReservation()).status).toBe("ON_HOLD");
    const remaining = {
      ...paymentParams,
      amountIdr: winner.totalIdr - paymentParams.amountIdr,
      idempotencyKey: randomUUID(),
    };
    const verified = await recordAndVerifyPayment(remaining);
    expect(verified.status).toBe("VERIFIED");
    expect(await recordAndVerifyPayment(remaining)).toEqual(verified);
    expect((await readReservation()).status).toBe("CONFIRMED");
    expect(
      await db
        .select()
        .from(payments)
        .where(eq(payments.id, verified.paymentId)),
    ).toEqual([
      expect.objectContaining({
        status: "VERIFIED",
        folioEntryId: expect.any(String),
      }),
    ]);
    expect(await availability(oneNight)).toContainEqual(
      expect.objectContaining({
        id: garden,
        availableRooms: 0,
        contactForAvailability: true,
      }),
    );

    const manual = await quote([garden, garden], "ADMIN_MANUAL", oneNight);
    await book(manual.quoteId, "ADMIN_MANUAL");
    expect(await availability(oneNight)).toContainEqual(
      expect.objectContaining({
        id: garden,
        availableRooms: 0,
        contactForAvailability: false,
      }),
    );
    await cancelReservation({
      propertyId,
      session,
      reservationId: succeeded[0]!.reservationId,
      reason: "Cancel local quota test",
      idempotencyKey: randomUUID(),
    });
    const replacement = await book(
      (await quote([garden], "ONLINE", oneNight)).quoteId,
    );
    await db
      .update(inventoryClaims)
      .set({ expiresAt: new Date("2000-01-01T00:00:00Z") })
      .where(eq(inventoryClaims.sourceId, replacement.reservationId));
    expect(await availability(oneNight)).toContainEqual(
      expect.objectContaining({
        id: garden,
        availableRooms: 1,
        contactForAvailability: false,
      }),
    );

    await enable(false);
    await expect(
      quote([garden, garden], "ONLINE", nextNight),
    ).resolves.toHaveProperty("quoteId");

    const beforeClosure = await quote([garden], "ONLINE", nextNight);
    const changeClosure = (change: Parameters<typeof changeOnlineBookingClosure>[0]["change"]) =>
      changeOnlineBookingClosure({ propertyId, session, change });
    const [{ id: closureId }] = (await changeClosure({
      start: nextNight.checkInDate,
      end: nextNight.checkInDate,
      reason: "Private event",
    })).closures;
    await expect(changeClosure({ start: "2099-08-13", end: "2099-08-14" }))
      .rejects.toMatchObject({ code: "CONFLICT" });
    await expect(quote([garden], "ONLINE", oneNight)).resolves.toHaveProperty("quoteId");
    await expect(quote([garden], "ONLINE", nextNight)).rejects.toMatchObject({
      code: "ONLINE_BOOKING_DATES_CLOSED",
    });
    await expect(book(beforeClosure.quoteId)).rejects.toMatchObject({
      code: "ONLINE_BOOKING_DATES_CLOSED",
    });
    const manualQuote = await quote([garden], "ADMIN_MANUAL", nextNight);
    await expect(book(manualQuote.quoteId, "ADMIN_MANUAL")).resolves.toHaveProperty("reservationId");
    await expect(createPlatformBooking({
      propertyId,
      session,
      idempotencyKey: randomUUID(),
      input: {
        ...nextNight,
        platform: "AGODA",
        guestName: "Platform Test",
        rooms: [{ roomTypeId: garden, adults: 1, children: 0 }],
        dealTotalIdr: 395000,
      },
    })).resolves.toHaveProperty("reservationId");
    await changeClosure({ id: closureId, start: nextNight.checkoutDate, end: nextNight.checkoutDate });
    await expect(quote([garden], "ONLINE", nextNight)).resolves.toHaveProperty("quoteId");
    await expect(changeClosure({ reopenId: closureId })).resolves.toEqual({ closures: [] });
  },
);
