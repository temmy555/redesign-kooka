import "server-only";

import { randomUUID } from "node:crypto";

import { and, eq, gt, inArray, isNull, lte, or } from "drizzle-orm";

import {
  folioBillingBuckets,
  folioEntries,
  folios,
  payments,
  paymentStatusEvents,
  ratePlans,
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
import { resolveNightPrice } from "./pricing";
import {
  enumerateStayDates,
  generateBookingCode,
  stableRequestHash,
} from "./domain";
import {
  bookingPlatformLabels,
  type BookingPlatform,
} from "./platform-channels";

type NightPrice = {
  stayDate: string;
  roomRateIdr: number;
  taxIdr: number;
  serviceChargeIdr: number;
  totalIdr: number;
  taxProfileVersionId: string | null;
  snapshot: Record<string, unknown>;
};

/**
 * Split a platform deal total evenly over every room-night. The rupiah left
 * over by rounding goes on the last night of the last room, so the nights add
 * up to exactly the deal total.
 */
export function splitDealTotal(
  dealTotalIdr: number,
  roomCount: number,
  nightCount: number,
): number[][] {
  const slots = roomCount * nightCount;
  const base = Math.floor(dealTotalIdr / slots);
  const remainder = dealTotalIdr - base * slots;
  return Array.from({ length: roomCount }, (_, room) =>
    Array.from({ length: nightCount }, (_, night) =>
      room === roomCount - 1 && night === nightCount - 1 ? base + remainder : base,
    ),
  );
}

export async function createPlatformBooking(params: {
  propertyId: string;
  idempotencyKey: string;
  session: StaffSessionLike;
  input: {
    platform: BookingPlatform;
    guestName: string;
    /** One entry per booked room; the same dates apply to every room. */
    rooms: Array<{ roomTypeId: string; adults: number; children: number }>;
    checkInDate: string;
    checkoutDate: string;
    reference?: string;
    dealTotalIdr?: number;
  };
}) {
  const { propertyId, session, input } = params;
  await requirePermission(session, propertyId, "booking.manage");
  const nights = enumerateStayDates(input.checkInDate, input.checkoutDate);
  if (!input.rooms.length || input.rooms.length > 10)
    throw new AppError("VALIDATION_ERROR", "Isi 1 sampai 10 kamar.");
  const requested = new Map<string, number>();
  for (const line of input.rooms)
    requested.set(line.roomTypeId, (requested.get(line.roomTypeId) ?? 0) + 1);
  const typeIds = [...requested.keys()];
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
      const types = await tx
        .selectDistinct({ id: roomTypes.id })
        .from(roomTypes)
        .innerJoin(
          roomTypeVersions,
          eq(roomTypeVersions.roomTypeId, roomTypes.id),
        )
        .where(
          and(
            inArray(roomTypes.id, typeIds),
            eq(roomTypes.propertyId, propertyId),
            eq(roomTypes.status, "ACTIVE"),
            inArray(roomTypeVersions.lifecycleStatus, ["ACTIVE", "SCHEDULED"]),
            lte(roomTypeVersions.effectiveFrom, now),
            or(
              isNull(roomTypeVersions.effectiveTo),
              gt(roomTypeVersions.effectiveTo, now),
            ),
          ),
        );
      if (types.length !== typeIds.length)
        throw new AppError("NOT_FOUND", "Tipe kamar tidak tersedia.");

      // Lock stock for every room together: if one type is full nothing is saved.
      await ensureInventoryDays(tx, propertyId, typeIds, nights);
      const inventory = await readInventoryAvailability(
        tx,
        propertyId,
        typeIds,
        nights,
        { lock: true, now },
      );
      assertInventoryAvailable(inventory, requested, nights);

      // Deal total filled in: use it. Left empty: use the system rate.
      const pricesByRoom: NightPrice[][] = [];
      if (input.dealTotalIdr !== undefined) {
        const split = splitDealTotal(
          input.dealTotalIdr,
          input.rooms.length,
          nights.length,
        );
        for (const roomSplit of split)
          pricesByRoom.push(
            roomSplit.map((amount, index) => ({
              stayDate: nights[index]!,
              roomRateIdr: amount,
              taxIdr: 0,
              serviceChargeIdr: 0,
              totalIdr: amount,
              taxProfileVersionId: null,
              snapshot: { basis: "PLATFORM_DEAL", dealTotalIdr: input.dealTotalIdr },
            })),
          );
      } else {
        const plans = await tx
          .select({ code: ratePlans.code })
          .from(ratePlans)
          .where(
            and(eq(ratePlans.propertyId, propertyId), eq(ratePlans.status, "ACTIVE")),
          )
          .orderBy(ratePlans.code);
        const systemPrices = new Map<string, NightPrice[]>();
        for (const typeId of typeIds) {
          let found: NightPrice[] | null = null;
          for (const plan of plans) {
            try {
              const resolved: NightPrice[] = [];
              for (const stayDate of nights) {
                const price = await resolveNightPrice(tx, {
                  propertyId,
                  ratePlanCode: plan.code,
                  roomTypeId: typeId,
                  stayDate,
                  checkInDate: input.checkInDate,
                  checkoutDate: input.checkoutDate,
                  at: now,
                  source: "ADMIN_MANUAL",
                });
                resolved.push({
                  stayDate,
                  roomRateIdr: price.roomRateIdr,
                  taxIdr: price.taxIdr,
                  serviceChargeIdr: price.serviceChargeIdr,
                  totalIdr: price.totalIdr,
                  taxProfileVersionId: price.taxProfileVersionId,
                  snapshot: {
                    basis: "SYSTEM_RATE",
                    ratePlanCode: plan.code,
                    ratePlanVersionId: price.ratePlanVersionId,
                    rateRuleId: price.rateRuleId,
                    taxSnapshot: price.taxSnapshot,
                  },
                });
              }
              found = resolved;
              break;
            } catch (error) {
              if (!(error instanceof AppError)) throw error;
            }
          }
          if (!found)
            throw new AppError(
              "CONFLICT",
              "Harga sistem untuk tipe kamar ini belum tersedia pada tanggal tersebut. Isi harga deal dari platform.",
            );
          systemPrices.set(typeId, found);
        }
        for (const line of input.rooms)
          pricesByRoom.push(systemPrices.get(line.roomTypeId)!);
      }
      const grandTotal = pricesByRoom
        .flat()
        .reduce((sum, night) => sum + night.totalIdr, 0);

      let bookingCode = generateBookingCode(now);
      for (let attempt = 0; attempt < 20; attempt += 1) {
        const [collision] = await tx
          .select({ id: reservations.id })
          .from(reservations)
          .where(eq(reservations.bookingCode, bookingCode))
          .limit(1);
        if (!collision) break;
        bookingCode = generateBookingCode(now);
      }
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
          requiredPaymentIdr: String(grandTotal),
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

      const roomIds: string[] = [];
      for (const [index, line] of input.rooms.entries()) {
        const [room] = await tx
          .insert(reservationRooms)
          .values({
            reservationId: booking.id,
            lineNumber: index + 1,
            bookedRoomTypeId: line.roomTypeId,
            fulfilledRoomTypeId: line.roomTypeId,
            checkInDate: input.checkInDate,
            checkoutDate: input.checkoutDate,
            adults: line.adults,
            children: line.children,
            ...actor,
          })
          .returning({ id: reservationRooms.id });
        if (!room) throw new Error("Failed to create platform reservation room");
        roomIds.push(room.id);

        const roomPrices = pricesByRoom[index]!;
        await tx.insert(reservationRoomNights).values(
          roomPrices.map((night) => ({
            reservationRoomId: room.id,
            stayDate: night.stayDate,
            roomRateIdr: String(night.roomRateIdr),
            taxIdr: String(night.taxIdr),
            serviceChargeIdr: String(night.serviceChargeIdr),
            totalIdr: String(night.totalIdr),
            taxProfileVersionId: night.taxProfileVersionId,
            priceSnapshot: {
              source: "PLATFORM",
              platform: input.platform,
              ...night.snapshot,
            },
            ...actor,
          })),
        );
        const days = inventory.filter((day) => day.roomTypeId === line.roomTypeId);
        const claims = await tx
          .insert(inventoryClaims)
          .values(
            days.map((day) => ({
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
      }

      const [folio] = await tx
        .insert(folios)
        .values({
          reservationId: booking.id,
          ...actor,
        })
        .returning({ id: folios.id });
      if (!folio) throw new Error("Failed to create platform folio");
      const [bucket] = await tx
        .insert(folioBillingBuckets)
        .values({
          folioId: folio.id,
          code: "MASTER",
          name: "Master Folio",
          payerGuestId: guest.id,
          ...actor,
        })
        .returning({ id: folioBillingBuckets.id });
      if (!bucket) throw new Error("Failed to create platform billing bucket");

      // Room charges at the agreed price, settled at once by the platform payout.
      for (const [index, roomId] of roomIds.entries()) {
        for (const night of pricesByRoom[index]!) {
          if (night.totalIdr <= 0) continue;
          await tx.insert(folioEntries).values({
            folioId: folio.id,
            billingBucketId: bucket.id,
            entryType: "DEBIT",
            category: "ROOM",
            description: `Room charge ${night.stayDate}`,
            sourceType: "RESERVATION_ROOM_NIGHT",
            sourceId: booking.id,
            reservationRoomId: roomId,
            serviceDate: night.stayDate,
            quantity: "1",
            unitAmountIdr: String(night.roomRateIdr),
            netAmountIdr: String(
              night.totalIdr - night.taxIdr - night.serviceChargeIdr,
            ),
            serviceChargeAmountIdr: String(night.serviceChargeIdr),
            taxAmountIdr: String(night.taxIdr),
            totalAmountIdr: String(night.totalIdr),
            pricingSnapshot: { platform: input.platform, ...night.snapshot },
            idempotencyKey: `room-night:${booking.id}:${roomId}:${night.stayDate}`,
            postedByUserId: session.user.id,
            createdByUserId: session.user.id,
          });
        }
      }
      if (grandTotal > 0) {
        const code = `PAY-${now.toISOString().slice(2, 10).replaceAll("-", "")}-${randomUUID().slice(0, 8).toUpperCase()}`;
        const [payment] = await tx
          .insert(payments)
          .values({
            folioId: folio.id,
            paymentCode: code,
            method: "OTHER",
            amountIdr: String(grandTotal),
            status: "PENDING_VERIFICATION",
            receivedAt: now,
            reference: reference ? `${channel} ${reference}` : channel,
            destinationSnapshot: {
              reservationId: booking.id,
              collectedBy: input.platform,
            },
            idempotencyKey: `platform-payment:${booking.id}`,
            ...actor,
          })
          .returning({ id: payments.id });
        if (!payment) throw new Error("Failed to record platform payment");
        const [credit] = await tx
          .insert(folioEntries)
          .values({
            folioId: folio.id,
            entryType: "CREDIT",
            category: "PAYMENT",
            description: `Payment ${code} via ${channel}`,
            sourceType: "PAYMENT",
            sourceId: payment.id,
            serviceDate: input.checkInDate,
            quantity: "1",
            unitAmountIdr: String(grandTotal),
            netAmountIdr: String(grandTotal),
            totalAmountIdr: String(grandTotal),
            pricingSnapshot: {
              method: "OTHER",
              platform: input.platform,
              verifiedAt: now.toISOString(),
            },
            idempotencyKey: `payment-verify:${payment.id}`,
            postedByUserId: session.user.id,
            createdByUserId: session.user.id,
          })
          .returning({ id: folioEntries.id });
        if (!credit) throw new Error("Failed to post platform payment");
        await tx
          .update(payments)
          .set({
            status: "VERIFIED",
            verifiedAt: now,
            verifiedByUserId: session.user.id,
            folioEntryId: credit.id,
            updatedByUserId: session.user.id,
          })
          .where(eq(payments.id, payment.id));
        await tx.insert(paymentStatusEvents).values([
          {
            paymentId: payment.id,
            action: "RECORD_FOR_REVIEW",
            toStatus: "PENDING_VERIFICATION",
            reason: `Dibayar tamu melalui ${channel}`,
            actorUserId: session.user.id,
            createdByUserId: session.user.id,
          },
          {
            paymentId: payment.id,
            action: "VERIFY",
            fromStatus: "PENDING_VERIFICATION",
            toStatus: "VERIFIED",
            reason: `Biaya kamar ditagih dan diterima oleh ${channel}`,
            actorUserId: session.user.id,
            createdByUserId: session.user.id,
          },
        ]);
      }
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
            roomCount: roomIds.length,
            roomTotalIdr: grandTotal,
            priceBasis:
              input.dealTotalIdr !== undefined ? "PLATFORM_DEAL" : "SYSTEM_RATE",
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
          reservationRoomId: roomIds[0],
          reservationRoomIds: roomIds,
        },
      };
    },
  );
}
