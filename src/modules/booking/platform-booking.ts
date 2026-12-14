import "server-only";

import { and, desc, eq, gt, inArray, isNull, lte, or } from "drizzle-orm";

import {
  folioBillingBuckets,
  folios,
  guests,
  inventoryClaimEvents,
  inventoryClaims,
  reservationGuests,
  reservationRoomNights,
  reservationRooms,
  reservations,
  reservationStatusEvents,
  roomTypes,
  roomTypeVersions,
} from "../../db/schema";
import { recordAuditEvent } from "../../platform/audit";
import { requirePermission } from "../../platform/authorization";
import { AppError } from "../../platform/errors";
import { withIdempotency } from "../../platform/idempotency";
import {
  assertInventoryAvailable,
  ensureInventoryDays,
  readInventoryAvailability,
} from "./availability";
import type { StaffSessionLike } from "./contracts";
import {
  enumerateStayDates,
  generateBookingCode,
  stableRequestHash,
} from "./domain";
import {
  bookingPlatformLabels,
  type BookingPlatform,
} from "./platform-channels";

export async function createPlatformBooking(params: {
  propertyId: string;
  idempotencyKey: string;
  session: StaffSessionLike;
  input: {
    platform: BookingPlatform;
    guestName: string;
    roomTypeId: string;
    checkInDate: string;
    checkoutDate: string;
    reference?: string;
    dealTotalIdr?: number;
  };
}) {
  const { propertyId, session, input } = params;
  await requirePermission(session, propertyId, "booking.manage");
  const nights = enumerateStayDates(input.checkInDate, input.checkoutDate);
  const actor = {
    createdByUserId: session.user.id,
    updatedByUserId: session.user.id,
  };
  const channel = bookingPlatformLabels[input.platform];
  const reference = input.reference?.trim() || null;
  const dealTotal =
    input.dealTotalIdr === undefined ? null : String(input.dealTotalIdr);

  return withIdempotency(
    {
      scope: "booking.reservation.create.platform",
      key: params.idempotencyKey,
      requestHash: stableRequestHash({ propertyId, input }),
      ownerUserId: session.user.id,
    },
    async (tx) => {
      const now = new Date();
      const [type] = await tx
        .select({ id: roomTypes.id })
        .from(roomTypes)
        .innerJoin(
          roomTypeVersions,
          eq(roomTypeVersions.roomTypeId, roomTypes.id),
        )
        .where(
          and(
            eq(roomTypes.id, input.roomTypeId),
            eq(roomTypes.propertyId, propertyId),
            eq(roomTypes.status, "ACTIVE"),
            inArray(roomTypeVersions.lifecycleStatus, ["ACTIVE", "SCHEDULED"]),
            lte(roomTypeVersions.effectiveFrom, now),
            or(
              isNull(roomTypeVersions.effectiveTo),
              gt(roomTypeVersions.effectiveTo, now),
            ),
          ),
        )
        .orderBy(desc(roomTypeVersions.effectiveFrom))
        .limit(1);
      if (!type) throw new AppError("NOT_FOUND", "Tipe kamar tidak tersedia.");

      await ensureInventoryDays(tx, propertyId, [type.id], nights);
      const inventory = await readInventoryAvailability(
        tx,
        propertyId,
        [type.id],
        nights,
        { lock: true, now },
      );
      assertInventoryAvailable(inventory, new Map([[type.id, 1]]), nights);

      const bookingCode = generateBookingCode(now);
      const [booking] = await tx
        .insert(reservations)
        .values({
          propertyId,
          bookingCode,
          source: "ADMIN_MANUAL",
          status: "CONFIRMED",
          bookingPlatform: input.platform,
          platformReference: reference,
          platformDealTotalIdr: dealTotal,
          bookerName: input.guestName,
          bookerEmail: "",
          bookerEmailNormalized: "",
          requiredPaymentIdr: "0",
          guaranteed: true,
          ...actor,
        })
        .onConflictDoNothing()
        .returning({ id: reservations.id });
      if (!booking)
        throw new AppError(
          "CONFLICT",
          reference
            ? "Nomor reservasi platform tersebut sudah terdaftar."
            : "Kode booking bentrok. Silakan coba lagi.",
        );

      const [guest] = await tx
        .insert(guests)
        .values({
          propertyId,
          fullName: input.guestName,
          ...actor,
        })
        .returning({ id: guests.id });
      if (!guest) throw new Error("Failed to create platform guest");
      await tx.insert(reservationGuests).values({
        reservationId: booking.id,
        guestId: guest.id,
        role: "BOOKER",
        ...actor,
      });

      const [room] = await tx
        .insert(reservationRooms)
        .values({
          reservationId: booking.id,
          lineNumber: 1,
          bookedRoomTypeId: type.id,
          fulfilledRoomTypeId: type.id,
          checkInDate: input.checkInDate,
          checkoutDate: input.checkoutDate,
          adults: 1,
          ...actor,
        })
        .returning({ id: reservationRooms.id });
      if (!room) throw new Error("Failed to create platform reservation room");

      // The platform collects the room price. Only extras are billed on the guest folio.
      await tx.insert(reservationRoomNights).values(
        nights.map((stayDate) => ({
          reservationRoomId: room.id,
          stayDate,
          roomRateIdr: "0",
          totalIdr: "0",
          priceSnapshot: { source: "PLATFORM", platform: input.platform },
          ...actor,
        })),
      );
      const claims = await tx
        .insert(inventoryClaims)
        .values(
          inventory.map((day) => ({
            inventoryDayId: day.inventoryDayId,
            claimType: "COMMITTED",
            sourceType: "RESERVATION",
            sourceId: booking.id,
            reservationRoomId: room.id,
            idempotencyKey: `reservation:${booking.id}:${room.id}:${day.stayDate}`,
            ...actor,
          })),
        )
        .returning({ id: inventoryClaims.id });
      await tx.insert(inventoryClaimEvents).values(
        claims.map((claim) => ({
          inventoryClaimId: claim.id,
          action: "COMMIT",
          toStatus: "ACTIVE",
          reason: `Reservation ${bookingCode}`,
          createdByUserId: session.user.id,
        })),
      );

      const [folio] = await tx
        .insert(folios)
        .values({
          reservationId: booking.id,
          ...actor,
        })
        .returning({ id: folios.id });
      if (!folio) throw new Error("Failed to create platform folio");
      await tx.insert(folioBillingBuckets).values({
        folioId: folio.id,
        code: "MASTER",
        name: "Master Folio",
        payerGuestId: guest.id,
        ...actor,
      });
      await tx.insert(reservationStatusEvents).values({
        reservationId: booking.id,
        action: "CREATE",
        toStatus: "CONFIRMED",
        actorUserId: session.user.id,
        reason: `Booking via ${channel}`,
      });
      await recordAuditEvent(
        {
          propertyId,
          actorUserId: session.user.id,
          actorType: "user",
          action: "booking.reservation.create",
          targetType: "reservation",
          targetId: booking.id,
          after: {
            bookingCode,
            platform: input.platform,
            reference,
            dealTotalIdr: dealTotal,
          },
          reason: `Front Office recorded a prepaid ${channel} booking`,
          result: "SUCCESS",
        },
        tx,
      );

      return {
        resultType: "reservation",
        resultId: booking.id,
        response: {
          bookingCode,
          reservationId: booking.id,
          reservationRoomId: room.id,
        },
      };
    },
  );
}
