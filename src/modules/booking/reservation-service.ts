import "server-only";

import { and, asc, desc, eq, inArray, isNotNull, sql } from "drizzle-orm";

import {
  bookingQuoteNights,
  bookingQuoteRooms,
  bookingQuotes,
  bookingVoucherRedemptions,
  folioBillingBuckets,
  folioEntries,
  folioStatusEvents,
  folios,
  guests,
  inventoryClaimEvents,
  inventoryClaims,
  notificationMessages,
  policyAcknowledgements,
  policySets,
  policyVersions,
  propertySettingSets,
  propertySettingVersions,
  ratePlanVersions,
  resourceClaims,
  resourceInventoryDays,
  reservationGuests,
  reservationAddons,
  reservationRoomNights,
  reservationRooms,
  reservationPaymentInstructions,
  reservations,
  reservationStatusEvents,
} from "../../db/schema";
import { recordAuditEvent } from "../../platform/audit";
import { requirePermission } from "../../platform/authorization";
import { toJakartaDateString } from "../../platform/clock";
import { decryptSensitiveValue } from "../../platform/encryption";
import { AppError } from "../../platform/errors";
import { withIdempotency } from "../../platform/idempotency";
import type { IdempotencyTransaction } from "../../platform/idempotency";
import { enqueueOutboxEvent } from "../../platform/outbox";
import type { CreateReservationRequest, StaffSessionLike } from "./contracts";
import { requireAvailableVoucher } from "./vouchers";
import { requireOnlineBooking } from "./online-booking";
import { requireOpenOnlineStay } from "./online-booking-dates";
import { buildBookingCreatedEmail } from "./customer-email";
import { queueBookingEmail } from "./queue-booking-email";
import { normalizeManualDeal, postManualDealAdjustment } from "./manual-booking-deal";
import {
  assertInventoryAvailable,
  ensureInventoryDays,
  readInventoryAvailability,
} from "./availability";
import {
  calculateRequiredPayment,
  generateBookingCode,
  normalizeEmail,
  stableRequestHash,
} from "./domain";
import {
  publicPaymentInstruction,
  resolveActivePaymentInstructions,
} from "./payment-instructions";

const ONLINE_PAYMENT_MS = 60 * 60 * 1000;
const SAME_DAY_PAYMENT_MS = 60 * 60 * 1000;

interface ExtraBedSnapshot extends Record<string, unknown> {
  resourcePoolId: string | null;
  quantity: number;
  unitPriceIdr: number;
  netAmountIdr: number;
  serviceChargeIdr: number;
  taxIdr: number;
  totalIdr: number;
  settingVersionId: string;
  taxConfiguration: Record<string, unknown>;
}

function readExtraBedSnapshot(
  priceSnapshot: Record<string, unknown>,
): ExtraBedSnapshot | null {
  const value = priceSnapshot.extraBed;
  if (!value || typeof value !== "object") return null;
  const snapshot = value as Record<string, unknown>;
  if (
    typeof snapshot.quantity !== "number" ||
    typeof snapshot.unitPriceIdr !== "number" ||
    typeof snapshot.netAmountIdr !== "number" ||
    typeof snapshot.serviceChargeIdr !== "number" ||
    typeof snapshot.taxIdr !== "number" ||
    typeof snapshot.totalIdr !== "number" ||
    typeof snapshot.settingVersionId !== "string"
  ) {
    throw new AppError("CONFLICT", "Extra-bed price snapshot is invalid");
  }
  return {
    resourcePoolId:
      typeof snapshot.resourcePoolId === "string"
        ? snapshot.resourcePoolId
        : null,
    quantity: snapshot.quantity,
    unitPriceIdr: snapshot.unitPriceIdr,
    netAmountIdr: snapshot.netAmountIdr,
    serviceChargeIdr: snapshot.serviceChargeIdr,
    taxIdr: snapshot.taxIdr,
    totalIdr: snapshot.totalIdr,
    settingVersionId: snapshot.settingVersionId,
    taxConfiguration:
      snapshot.taxConfiguration && typeof snapshot.taxConfiguration === "object"
        ? (snapshot.taxConfiguration as Record<string, unknown>)
        : {},
  };
}

function isEffective(
  row: {
    effectiveFrom: Date;
    effectiveTo: Date | null;
    lifecycleStatus: string;
  },
  at: Date,
) {
  return (
    ["ACTIVE", "SCHEDULED"].includes(row.lifecycleStatus) &&
    row.effectiveFrom <= at &&
    (!row.effectiveTo || row.effectiveTo > at)
  );
}

async function paymentDeadline(
  tx: IdempotencyTransaction,
  propertyId: string,
  checkInDate: string,
  now: Date,
) {
  const rows = await tx
    .select({
      lifecycleStatus: propertySettingVersions.lifecycleStatus,
      effectiveFrom: propertySettingVersions.effectiveFrom,
      effectiveTo: propertySettingVersions.effectiveTo,
      values: propertySettingVersions.values,
    })
    .from(propertySettingSets)
    .innerJoin(
      propertySettingVersions,
      eq(propertySettingVersions.settingSetId, propertySettingSets.id),
    )
    .where(
      and(
        eq(propertySettingSets.propertyId, propertyId),
        eq(propertySettingSets.code, "BOOKING_PAYMENT"),
      ),
    )
    .orderBy(desc(propertySettingVersions.effectiveFrom));
  const setting = rows.find((row) => isEffective(row, now));
  const sameDay = checkInDate === toJakartaDateString(now);
  const defaultMinutes = 60;
  const configured = Number(
    setting?.values[
      sameDay ? "sameDayDeadlineMinutes" : "onlineDeadlineMinutes"
    ] ?? defaultMinutes,
  );
  const duration =
    Number.isFinite(configured) && configured >= 15 && configured <= 1_440
      ? configured * 60_000
      : sameDay
        ? SAME_DAY_PAYMENT_MS
        : ONLINE_PAYMENT_MS;
  return new Date(now.getTime() + duration);
}

export async function createReservation(params: {
  propertyId: string;
  input: CreateReservationRequest;
  idempotencyKey: string;
  session?: StaffSessionLike;
}) {
  const { input } = params;
  const manualDealTotalIdr =
    input.source === "ADMIN_MANUAL"
      ? normalizeManualDeal(input.manualDealTotalIdr)
      : null;
  if (input.source === "ADMIN_MANUAL") {
    if (!params.session) throw new AppError("UNAUTHORIZED", "Unauthenticated");
    await requirePermission(
      params.session,
      params.propertyId,
      "booking.manage",
    );
  }
  if (
    input.source === "ONLINE" &&
    input.paymentMode &&
    input.paymentMode !== "FULL"
  ) {
    throw new AppError(
      "VALIDATION_ERROR",
      "Online booking requires full payment",
    );
  }
  const bookerEmail = input.booker.email?.trim() ?? "";
  const email = normalizeEmail(bookerEmail);
  if (
    ((input.source === "ONLINE" || email) && !email.includes("@")) ||
    input.booker.name.trim().length < 2
  ) {
    throw new AppError("VALIDATION_ERROR", "Invalid booker details");
  }
  return withIdempotency(
    {
      scope: `booking.reservation.create.${input.source.toLowerCase()}`,
      key: params.idempotencyKey,
      requestHash: stableRequestHash({ propertyId: params.propertyId, input }),
      ownerUserId: params.session?.user.id ?? null,
      ttlMs: 24 * 60 * 60 * 1000,
    },
    async (tx) => {
      const online = input.source === "ONLINE"
        ? await requireOnlineBooking(params.propertyId, tx)
        : null;
      const limitOnline = online?.limitToOne ?? false;
      const now = new Date();
      const [quote] = await tx
        .select()
        .from(bookingQuotes)
        .where(
          and(
            eq(bookingQuotes.id, input.quoteId),
            eq(bookingQuotes.propertyId, params.propertyId),
          ),
        )
        .limit(1)
        .for("update");
      if (!quote || quote.status !== "ACTIVE" || quote.expiresAt <= now) {
        throw new AppError("CONFLICT", "Quote has expired or is unavailable");
      }
      const reservationLanguage: "id" | "en" =
        quote.language === "en" ? "en" : "id";
      const quoteRooms = await tx
        .select()
        .from(bookingQuoteRooms)
        .where(eq(bookingQuoteRooms.quoteId, quote.id))
        .orderBy(asc(bookingQuoteRooms.createdAt), asc(bookingQuoteRooms.id));
      if (quoteRooms.length === 0)
        throw new AppError("CONFLICT", "Quote has no rooms");
      if (online)
        for (const stay of quoteRooms) requireOpenOnlineStay(stay, online.closures);
      const quoteNights = await tx
        .select()
        .from(bookingQuoteNights)
        .where(
          inArray(
            bookingQuoteNights.quoteRoomId,
            quoteRooms.map((room) => room.id),
          ),
        )
        .orderBy(bookingQuoteNights.stayDate);
      const roomTypeIds = [
        ...new Set(quoteRooms.map((room) => room.roomTypeId)),
      ];
      const stayDates = [
        ...new Set(quoteNights.map((night) => night.stayDate)),
      ].sort();
      await ensureInventoryDays(tx, params.propertyId, roomTypeIds, stayDates);
      const liveInventory = await readInventoryAvailability(
        tx,
        params.propertyId,
        roomTypeIds,
        stayDates,
        { lock: true, now, limitOnline },
      );
      const quantities = new Map<string, number>();
      for (const room of quoteRooms) {
        quantities.set(
          room.roomTypeId,
          (quantities.get(room.roomTypeId) ?? 0) + 1,
        );
      }
      assertInventoryAvailable(liveInventory, quantities, stayDates);
      const inventoryByTypeDate = new Map(
        liveInventory.map((row) => [
          `${row.roomTypeId}:${row.stayDate}`,
          row.inventoryDayId,
        ]),
      );

      const extraBedNeeds = new Map<string, number>();
      const extraBedPoolIds = new Set<string>();
      for (const night of quoteNights) {
        const extraBed = readExtraBedSnapshot(night.priceSnapshot);
        if (!extraBed?.resourcePoolId || extraBed.quantity < 1) continue;
        const key = `${extraBed.resourcePoolId}:${night.stayDate}`;
        extraBedPoolIds.add(extraBed.resourcePoolId);
        extraBedNeeds.set(
          key,
          (extraBedNeeds.get(key) ?? 0) + extraBed.quantity,
        );
      }
      const extraBedInventoryByPoolDate = new Map<string, string>();
      if (extraBedPoolIds.size > 0) {
        const resourceDays = await tx
          .select()
          .from(resourceInventoryDays)
          .where(
            and(
              inArray(resourceInventoryDays.resourcePoolId, [
                ...extraBedPoolIds,
              ]),
              inArray(resourceInventoryDays.stayDate, stayDates),
            ),
          )
          .orderBy(
            resourceInventoryDays.resourcePoolId,
            resourceInventoryDays.stayDate,
          )
          .for("update");
        const activeResourceClaims = resourceDays.length
          ? await tx
              .select({
                resourceInventoryDayId: resourceClaims.resourceInventoryDayId,
                quantity: resourceClaims.quantity,
              })
              .from(resourceClaims)
              .where(
                and(
                  inArray(
                    resourceClaims.resourceInventoryDayId,
                    resourceDays.map((day) => day.id),
                  ),
                  eq(resourceClaims.claimStatus, "ACTIVE"),
                  isNotNull(resourceClaims.reservationRoomId),
                  sql`(${resourceClaims.expiresAt} is null or ${resourceClaims.expiresAt} > ${now})`,
                ),
              )
          : [];
        const usedByDay = new Map<string, number>();
        for (const claim of activeResourceClaims) {
          usedByDay.set(
            claim.resourceInventoryDayId,
            (usedByDay.get(claim.resourceInventoryDayId) ?? 0) + claim.quantity,
          );
        }
        for (const day of resourceDays) {
          const key = `${day.resourcePoolId}:${day.stayDate}`;
          const requested = extraBedNeeds.get(key) ?? 0;
          if (requested > day.physicalCapacity - (usedByDay.get(day.id) ?? 0)) {
            throw new AppError(
              "CONFLICT",
              "Requested extra beds are no longer available",
            );
          }
          extraBedInventoryByPoolDate.set(key, day.id);
        }
        if (
          [...extraBedNeeds.keys()].some(
            (key) => !extraBedInventoryByPoolDate.has(key),
          )
        ) {
          throw new AppError(
            "CONFLICT",
            "Extra-bed inventory is not configured for the selected dates",
          );
        }
      }

      const [ratePlan] = await tx
        .select()
        .from(ratePlanVersions)
        .where(eq(ratePlanVersions.id, quoteRooms[0]!.ratePlanVersionId))
        .limit(1);
      if (!ratePlan)
        throw new AppError("CONFLICT", "Rate plan snapshot is missing");
      const paymentInstructions = await resolveActivePaymentInstructions(
        tx,
        params.propertyId,
        now,
      );
      if (
        input.source === "ONLINE" &&
        Number(quote.totalIdr) > 0 &&
        paymentInstructions.length === 0
      ) {
        throw new AppError("CONFLICT", "Payment instruction is not configured");
      }
      let cancellationPolicy: typeof policyVersions.$inferSelect | undefined;
      if (ratePlan.cancellationPolicySetId) {
        const versions = await tx
          .select()
          .from(policyVersions)
          .where(
            and(
              eq(policyVersions.policySetId, ratePlan.cancellationPolicySetId),
              inArray(policyVersions.lifecycleStatus, ["ACTIVE", "SCHEDULED"]),
            ),
          )
          .orderBy(desc(policyVersions.effectiveFrom));
        cancellationPolicy = versions.find((version) =>
          isEffective(version, now),
        );
      }
      if (
        cancellationPolicy &&
        !input.acknowledgedPolicyVersionIds.includes(cancellationPolicy.id)
      ) {
        throw new AppError(
          "VALIDATION_ERROR",
          "The active cancellation policy must be acknowledged",
        );
      }
      const houseRuleRows = await tx
        .select({
          id: policyVersions.id,
          lifecycleStatus: policyVersions.lifecycleStatus,
          effectiveFrom: policyVersions.effectiveFrom,
          effectiveTo: policyVersions.effectiveTo,
        })
        .from(policySets)
        .innerJoin(
          policyVersions,
          eq(policyVersions.policySetId, policySets.id),
        )
        .where(
          and(
            eq(policySets.propertyId, params.propertyId),
            eq(policySets.policyType, "HOUSE_RULES"),
            inArray(policyVersions.lifecycleStatus, ["ACTIVE", "SCHEDULED"]),
          ),
        )
        .orderBy(desc(policyVersions.effectiveFrom));
      const houseRules = houseRuleRows.find((row) => isEffective(row, now));
      if (
        houseRules &&
        !input.acknowledgedPolicyVersionIds.includes(houseRules.id)
      ) {
        throw new AppError(
          "VALIDATION_ERROR",
          "The active house rules must be acknowledged",
        );
      }

      const systemTotalIdr = Number(quote.totalIdr);
      const totalIdr = manualDealTotalIdr ?? systemTotalIdr;
      const paymentMode =
        input.source === "ONLINE" ? "FULL" : (input.paymentMode ?? "FULL");
      if (
        quote.voucherId &&
        totalIdr > 0 &&
        paymentMode.includes("DEPOSIT") &&
        (!input.depositValue ||
          input.depositValue < 1 ||
          (paymentMode === "PERCENTAGE_DEPOSIT" && input.depositValue > 100))
      ) {
        throw new AppError(
          "VALIDATION_ERROR",
          "Masukkan nilai deposit yang valid untuk booking ini.",
        );
      }
      const requiredPaymentIdr = calculateRequiredPayment(
        input.source,
        totalIdr,
        paymentMode,
        input.depositValue,
      );
      const awaitingPayment =
        (input.source === "ONLINE" || Boolean(quote.voucherId)) &&
        requiredPaymentIdr > 0;
      const deadline = awaitingPayment
        ? await paymentDeadline(
            tx,
            params.propertyId,
            quoteRooms[0]!.checkInDate,
            now,
          )
        : null;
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
      const reservationStatus = awaitingPayment ? "ON_HOLD" : "CONFIRMED";
      if (quote.voucherId) {
        await requireAvailableVoucher(
          tx,
          params.propertyId,
          { id: quote.voucherId },
          reservationLanguage,
        );
      }
      const [reservation] = await tx
        .insert(reservations)
        .values({
          propertyId: params.propertyId,
          bookingCode,
          source: input.source,
          status: reservationStatus,
          bookerName: input.booker.name.trim(),
          bookerEmail,
          bookerEmailNormalized: email,
          bookerPhone: input.booker.phone?.trim() || null,
          language: quote.language,
          displayCurrency: quote.displayCurrency,
          exchangeRateSnapshotId: quote.exchangeRateSnapshotId,
          exchangeRate: null,
          quoteId: quote.id,
          // Retained as a compatibility pointer for existing reports. The
          // authoritative booking snapshot is the multi-row table below.
          paymentInstructionVersionId: paymentInstructions[0]?.id ?? null,
          cancellationPolicyVersionId: cancellationPolicy?.id ?? null,
          houseRulesVersionId: houseRules?.id ?? null,
          paymentDeadlineAt: deadline,
          paymentMode,
          requiredPaymentIdr: String(requiredPaymentIdr),
          ...(input.source === "ADMIN_MANUAL" ? {
            manualDealTotalIdr: manualDealTotalIdr === null ? null : String(manualDealTotalIdr),
            manualDepositValue: paymentMode.endsWith("_DEPOSIT") ? String(input.depositValue ?? 0) : null,
          } : {}),
          guaranteed: false,
          internalNotes:
            input.source === "ADMIN_MANUAL"
              ? input.internalNotes?.trim() || null
              : null,
          createdByUserId: params.session?.user.id ?? null,
          updatedByUserId: params.session?.user.id ?? null,
        })
        .returning({ id: reservations.id });
      if (!reservation) throw new Error("Failed to create reservation");
      if (quote.voucherId) {
        await tx.insert(bookingVoucherRedemptions).values({
          voucherId: quote.voucherId,
          reservationId: reservation.id,
          discountIdr: quote.voucherDiscountIdr,
          status: awaitingPayment ? "HELD" : "USED",
          resolvedAt: awaitingPayment ? null : now,
        });
      }
      if (paymentInstructions.length) {
        await tx.insert(reservationPaymentInstructions).values(
          paymentInstructions.map((instruction, index) => ({
            reservationId: reservation.id,
            paymentInstructionVersionId: instruction.id,
            displayOrder: index + 1,
            createdByUserId: params.session?.user.id ?? null,
          })),
        );
      }
      await tx.insert(reservationStatusEvents).values({
        reservationId: reservation.id,
        action: "CREATE",
        toStatus: reservationStatus,
        actorUserId: params.session?.user.id ?? null,
        reason: awaitingPayment
          ? "Awaiting required payment verification"
          : input.source === "ADMIN_MANUAL"
            ? "Front Office manual booking"
            : "No payment required",
        guardResult: { source: input.source, requiredPaymentIdr },
      });
      const [guest] = await tx
        .insert(guests)
        .values({
          propertyId: params.propertyId,
          fullName: input.booker.name.trim(),
          email: bookerEmail || null,
          phone: input.booker.phone?.trim() || null,
          createdByUserId: params.session?.user.id ?? null,
          updatedByUserId: params.session?.user.id ?? null,
        })
        .returning({ id: guests.id });
      if (!guest) throw new Error("Failed to create booker guest");
      await tx.insert(reservationGuests).values({
        reservationId: reservation.id,
        guestId: guest.id,
        role: "BOOKER",
        createdByUserId: params.session?.user.id ?? null,
        updatedByUserId: params.session?.user.id ?? null,
      });
      for (const policyVersionId of input.acknowledgedPolicyVersionIds) {
        await tx.insert(policyAcknowledgements).values({
          reservationId: reservation.id,
          guestId: guest.id,
          policyVersionId,
          language: quote.language,
          channel: input.source === "ONLINE" ? "WEB_BOOKING" : "FRONT_OFFICE",
          outcome: "ACCEPTED",
          acknowledgedAt: now,
          actorUserId: params.session?.user.id ?? null,
          createdByUserId: params.session?.user.id ?? null,
        });
      }

      const reservationRoomResults = [];
      const extraBedAddonByRoom = new Map<string, string>();
      for (const [index, quoteRoom] of quoteRooms.entries()) {
        const [reservationRoom] = await tx
          .insert(reservationRooms)
          .values({
            reservationId: reservation.id,
            lineNumber: index + 1,
            bookedRoomTypeId: quoteRoom.roomTypeId,
            fulfilledRoomTypeId: quoteRoom.roomTypeId,
            ratePlanVersionId: quoteRoom.ratePlanVersionId,
            checkInDate: quoteRoom.checkInDate,
            checkoutDate: quoteRoom.checkoutDate,
            adults: quoteRoom.adults,
            children: quoteRoom.children,
            infants: quoteRoom.infants,
            extraBedQuantity: quoteRoom.extraBedQuantity,
            createdByUserId: params.session?.user.id ?? null,
            updatedByUserId: params.session?.user.id ?? null,
          })
          .returning({ id: reservationRooms.id });
        if (!reservationRoom)
          throw new Error("Failed to create reservation room");
        const nights = quoteNights.filter(
          (night) => night.quoteRoomId === quoteRoom.id,
        );
        for (const night of nights) {
          const extraBed = readExtraBedSnapshot(night.priceSnapshot);
          if (!extraBed?.resourcePoolId || extraBed.quantity < 1) continue;
          const resourceInventoryDayId = extraBedInventoryByPoolDate.get(
            `${extraBed.resourcePoolId}:${night.stayDate}`,
          );
          if (!resourceInventoryDayId) {
            throw new AppError(
              "CONFLICT",
              "Extra-bed inventory is not configured for the selected dates",
            );
          }
          await tx.insert(resourceClaims).values({
            resourceInventoryDayId,
            reservationRoomId: reservationRoom.id,
            quantity: extraBed.quantity,
            expiresAt: deadline,
            idempotencyKey: `reservation-resource:${reservation.id}:${reservationRoom.id}:${night.stayDate}`,
          });
        }
        const nightlyExtraBeds = nights
          .map((night) => readExtraBedSnapshot(night.priceSnapshot))
          .filter((snapshot): snapshot is ExtraBedSnapshot =>
            Boolean(snapshot),
          );
        if (nightlyExtraBeds.length > 0) {
          const first = nightlyExtraBeds[0]!;
          const [addon] = await tx
            .insert(reservationAddons)
            .values({
              reservationRoomId: reservationRoom.id,
              resourcePoolId: first.resourcePoolId,
              addonType: "EXTRA_BED",
              quantity: String(first.quantity),
              chargeBasis: "PER_NIGHT",
              unitPriceIdr: String(first.unitPriceIdr),
              totalIdr: String(
                nightlyExtraBeds.reduce(
                  (total, snapshot) => total + snapshot.totalIdr,
                  0,
                ),
              ),
              taxSnapshot: {
                settingVersionId: first.settingVersionId,
                taxConfiguration: first.taxConfiguration,
              },
              createdByUserId: params.session?.user.id ?? null,
              updatedByUserId: params.session?.user.id ?? null,
            })
            .returning({ id: reservationAddons.id });
          if (!addon) throw new Error("Failed to create extra-bed add-on");
          extraBedAddonByRoom.set(reservationRoom.id, addon.id);
        }
        await tx.insert(reservationRoomNights).values(
          nights.map((night) => ({
            reservationRoomId: reservationRoom.id,
            stayDate: night.stayDate,
            roomRateIdr: night.roomRateIdr,
            discountIdr: night.discountIdr,
            taxIdr: night.taxIdr,
            serviceChargeIdr: night.serviceChargeIdr,
            totalIdr: night.totalIdr,
            taxProfileVersionId:
              typeof night.taxSnapshot?.versionId === "string"
                ? night.taxSnapshot.versionId
                : null,
            priceSnapshot: {
              ...night.priceSnapshot,
              quoteId: quote.id,
              quoteNightId: night.id,
              taxSnapshot: night.taxSnapshot,
            },
            createdByUserId: params.session?.user.id ?? null,
            updatedByUserId: params.session?.user.id ?? null,
          })),
        );
        for (const night of nights) {
          const inventoryDayId = inventoryByTypeDate.get(
            `${quoteRoom.roomTypeId}:${night.stayDate}`,
          );
          if (!inventoryDayId)
            throw new AppError("CONFLICT", "Inventory is no longer available");
          const [claim] = await tx
            .insert(inventoryClaims)
            .values({
              inventoryDayId,
              claimType: awaitingPayment ? "PAYMENT_HOLD" : "COMMITTED",
              sourceType: "RESERVATION",
              sourceId: reservation.id,
              reservationRoomId: reservationRoom.id,
              quantity: 1,
              expiresAt: deadline,
              idempotencyKey: `reservation:${reservation.id}:${reservationRoom.id}:${night.stayDate}`,
            })
            .returning({ id: inventoryClaims.id });
          if (!claim)
            throw new Error("Failed to create reservation inventory claim");
          await tx.insert(inventoryClaimEvents).values({
            inventoryClaimId: claim.id,
            action: awaitingPayment ? "CREATE_PAYMENT_HOLD" : "COMMIT",
            toStatus: "ACTIVE",
            reason: `Reservation ${bookingCode}`,
          });
        }
        reservationRoomResults.push({
          id: reservationRoom.id,
          lineNumber: index + 1,
        });
      }
      await tx
        .update(bookingQuotes)
        .set({ status: "CONVERTED", updatedAt: now })
        .where(eq(bookingQuotes.id, quote.id));

      const [folio] = await tx
        .insert(folios)
        .values({
          reservationId: reservation.id,
          createdByUserId: params.session?.user.id ?? null,
          updatedByUserId: params.session?.user.id ?? null,
        })
        .returning({ id: folios.id });
      if (!folio) throw new Error("Failed to create reservation folio");
      const [bucket] = await tx
        .insert(folioBillingBuckets)
        .values({
          folioId: folio.id,
          code: "MASTER",
          name: "Master Folio",
          payerGuestId: guest.id,
          createdByUserId: params.session?.user.id ?? null,
          updatedByUserId: params.session?.user.id ?? null,
        })
        .returning({ id: folioBillingBuckets.id });
      if (!bucket) throw new Error("Failed to create master billing bucket");
      const reservationRoomByLine = new Map(
        reservationRoomResults.map((room) => [room.lineNumber, room.id]),
      );
      for (const [roomIndex, quoteRoom] of quoteRooms.entries()) {
        const reservationRoomId = reservationRoomByLine.get(roomIndex + 1)!;
        for (const night of quoteNights.filter(
          (candidate) => candidate.quoteRoomId === quoteRoom.id,
        )) {
          const extraBed = readExtraBedSnapshot(night.priceSnapshot);
          const roomServiceCharge =
            Number(night.serviceChargeIdr) - (extraBed?.serviceChargeIdr ?? 0);
          const roomTax = Number(night.taxIdr) - (extraBed?.taxIdr ?? 0);
          const roomTotal = Number(night.totalIdr) - (extraBed?.totalIdr ?? 0);
          await tx.insert(folioEntries).values({
            folioId: folio.id,
            billingBucketId: bucket.id,
            entryType: "DEBIT",
            category: "ROOM",
            description: `Room charge ${night.stayDate}`,
            sourceType: "RESERVATION_ROOM_NIGHT",
            sourceId: reservation.id,
            sourceLineId: night.id,
            reservationRoomId,
            serviceDate: night.stayDate,
            quantity: "1",
            unitAmountIdr: night.roomRateIdr,
            netAmountIdr: String(
              quote.voucherId
                ? roomTotal - roomServiceCharge - roomTax
                : Number(night.roomRateIdr) - Number(night.discountIdr),
            ),
            discountAmountIdr: night.discountIdr,
            serviceChargeAmountIdr: String(roomServiceCharge),
            taxAmountIdr: String(roomTax),
            totalAmountIdr: String(roomTotal),
            pricingSnapshot: {
              quoteNightId: night.id,
              price: night.priceSnapshot,
              tax: night.taxSnapshot,
            },
            idempotencyKey: `room-night:${reservation.id}:${reservationRoomId}:${night.stayDate}`,
            postedByUserId: params.session?.user.id ?? null,
            createdByUserId: params.session?.user.id ?? null,
          });
          if (extraBed) {
            const addonId = extraBedAddonByRoom.get(reservationRoomId);
            if (!addonId) throw new Error("Extra-bed folio source is missing");
            await tx.insert(folioEntries).values({
              folioId: folio.id,
              billingBucketId: bucket.id,
              entryType: "DEBIT",
              category: "EXTRA_BED",
              description: `Extra bed ${night.stayDate}`,
              sourceType: "RESERVATION_ADDON",
              sourceId: addonId,
              sourceLineId: night.id,
              reservationRoomId,
              serviceDate: night.stayDate,
              quantity: String(extraBed.quantity),
              unitAmountIdr: String(extraBed.unitPriceIdr),
              netAmountIdr: String(extraBed.netAmountIdr),
              serviceChargeAmountIdr: String(extraBed.serviceChargeIdr),
              taxAmountIdr: String(extraBed.taxIdr),
              totalAmountIdr: String(extraBed.totalIdr),
              pricingSnapshot: extraBed,
              idempotencyKey: `extra-bed:${reservation.id}:${reservationRoomId}:${night.stayDate}`,
              postedByUserId: params.session?.user.id ?? null,
              createdByUserId: params.session?.user.id ?? null,
            });
          }
        }
      }

      if (manualDealTotalIdr !== null && params.session) {
        await postManualDealAdjustment(tx, {
          reservationId: reservation.id,
          folioId: folio.id,
          billingBucketId: bucket.id,
          serviceDate: quoteRooms[0]!.checkInDate,
          actorId: params.session.user.id,
          systemTotalIdr,
          previousTotalIdr: systemTotalIdr,
          totalIdr,
        });
      }
      if (deadline) {
        await enqueueOutboxEvent(
          {
            topic: "booking.reservation-expire",
            aggregateType: "reservation",
            aggregateId: reservation.id,
            payload: { reservationId: reservation.id },
            availableAt: deadline,
          },
          tx,
        );
      }
      if (input.source === "ONLINE") {
        const emailContent = buildBookingCreatedEmail({
          language: reservationLanguage,
          bookingCode,
          totalIdr,
          deadline,
          paymentMethods: paymentInstructions.map(({ method }) =>
            method === "QRIS" ? "QRIS" : "BANK_TRANSFER",
          ),
        });
        await queueBookingEmail(tx, {
          propertyId: params.propertyId,
          reservationId: reservation.id,
          recipient: email,
          subject: emailContent.subject,
          body: emailContent.text,
          html: emailContent.html,
          emailType: "BOOKING_CREATED",
          key: "reservation:" + reservation.id + ":created",
        });
      }
      await recordAuditEvent(
        {
          propertyId: params.propertyId,
          actorUserId: params.session?.user.id ?? null,
          actorType: input.source === "ONLINE" ? "customer" : "user",
          action: "booking.reservation.create",
          targetType: "reservation",
          targetId: reservation.id,
          after: {
            bookingCode,
            source: input.source,
            status: reservationStatus,
            roomCount: quoteRooms.length,
            totalIdr,
            ...(manualDealTotalIdr === null ? {} : { manualDealTotalIdr, systemTotalIdr }),
            requiredPaymentIdr,
            paymentInstructionCount: paymentInstructions.length,
          },
          reason:
            input.source === "ONLINE"
              ? "Public online booking"
              : "Front Office manual booking",
          result: "SUCCESS",
        },
        tx,
      );
      return {
        resultType: "reservation",
        resultId: reservation.id,
        response: {
          reservationId: reservation.id,
          bookingCode,
          status: reservationStatus,
          totalIdr,
          requiredPaymentIdr,
          paymentDeadlineAt: deadline?.toISOString() ?? null,
          paymentInstructions: paymentInstructions.map((instruction) =>
            publicPaymentInstruction(
              instruction,
              reservationLanguage,
              decryptSensitiveValue,
            ),
          ),
          paymentInstruction: paymentInstructions[0]
            ? publicPaymentInstruction(
                paymentInstructions[0],
                reservationLanguage,
                decryptSensitiveValue,
              )
            : null,
          rooms: reservationRoomResults,
        },
      };
    },
  );
}

export async function cancelReservation(params: {
  propertyId: string;
  reservationId: string;
  reason: string;
  session: StaffSessionLike;
  idempotencyKey: string;
}) {
  await requirePermission(params.session, params.propertyId, "booking.manage");
  const reason = params.reason.trim();
  if (reason.length < 3) {
    throw new AppError("VALIDATION_ERROR", "A cancellation reason is required");
  }
  return withIdempotency(
    {
      scope: "booking.reservation.cancel",
      key: params.idempotencyKey,
      requestHash: stableRequestHash({
        reservationId: params.reservationId,
        reason,
      }),
      ownerUserId: params.session.user.id,
    },
    async (tx) => {
      const [reservation] = await tx
        .select()
        .from(reservations)
        .where(
          and(
            eq(reservations.id, params.reservationId),
            eq(reservations.propertyId, params.propertyId),
          ),
        )
        .limit(1)
        .for("update");
      if (
        !reservation ||
        !["DRAFT", "ON_HOLD", "CONFIRMED"].includes(reservation.status)
      ) {
        throw new AppError("CONFLICT", "Reservation cannot be cancelled");
      }
      const now = new Date();
      const activeStay = await tx.execute<{ id: string }>(sql`
        select st.id
        from room_stays st
        join reservation_rooms rr on rr.id = st.reservation_room_id
        where rr.reservation_id = ${reservation.id}
          and st.status in ('IN_HOUSE', 'DUE_OUT')
        limit 1
        for update of st
      `);
      if (activeStay.rows.length)
        throw new AppError(
          "CONFLICT",
          "Checked-in stays cannot be cancelled; use checkout and manual refund instead",
        );
      await tx
        .update(reservations)
        .set({
          status: "CANCELLED",
          cancelledAt: now,
          updatedAt: now,
          updatedByUserId: params.session.user.id,
        })
        .where(eq(reservations.id, reservation.id));
      await tx.insert(reservationStatusEvents).values({
        reservationId: reservation.id,
        action: "CANCEL",
        fromStatus: reservation.status,
        toStatus: "CANCELLED",
        actorUserId: params.session.user.id,
        reason,
        createdByUserId: params.session.user.id,
      });
      const claims = await tx
        .update(inventoryClaims)
        .set({
          claimStatus: "RELEASED",
          releasedAt: now,
          updatedAt: now,
          updatedByUserId: params.session.user.id,
        })
        .where(
          and(
            eq(inventoryClaims.sourceType, "RESERVATION"),
            eq(inventoryClaims.sourceId, reservation.id),
            eq(inventoryClaims.claimStatus, "ACTIVE"),
          ),
        )
        .returning({ id: inventoryClaims.id });
      if (claims.length) {
        await tx.insert(inventoryClaimEvents).values(
          claims.map((claim) => ({
            inventoryClaimId: claim.id,
            action: "RELEASE_AFTER_CANCELLATION",
            fromStatus: "ACTIVE",
            toStatus: "RELEASED",
            reason,
            createdByUserId: params.session.user.id,
          })),
        );
      }
      await tx.execute(sql`
        update resource_claims
        set claim_status = 'RELEASED', released_at = ${now}, updated_at = ${now},
            updated_by_user_id = ${params.session.user.id}::uuid,
            version = version + 1
        where reservation_room_id in (
          select id from reservation_rooms where reservation_id = ${reservation.id}
        ) and claim_status = 'ACTIVE'
      `);
      const closedFolios = await tx
        .update(folios)
        .set({
          status: "CLOSED",
          closedAt: now,
          closedByUserId: params.session.user.id,
          updatedAt: now,
          updatedByUserId: params.session.user.id,
        })
        .where(
          and(
            eq(folios.reservationId, reservation.id),
            eq(folios.status, "OPEN"),
          ),
        )
        .returning({ id: folios.id });
      if (closedFolios[0]) {
        await tx.insert(folioStatusEvents).values({
          folioId: closedFolios[0].id,
          action: "CLOSE_AFTER_RESERVATION_CANCELLATION",
          fromStatus: "OPEN",
          toStatus: "CLOSED",
          reason,
          actorUserId: params.session.user.id,
          createdByUserId: params.session.user.id,
        });
      }
      const physicalRelease = await tx.execute<{
        assignment_count: number;
        night_count: number;
        claim_count: number;
      }>(sql`
        with target_assignments as materialized (
          select a.id
          from room_assignments a
          join room_stays st on st.id = a.room_stay_id
          join reservation_rooms rr on rr.id = st.reservation_room_id
          where rr.reservation_id = ${reservation.id}
            and a.status in ('PLANNED', 'ACTIVE')
        ), released_nights as (
          update room_assignment_nights n
          set released_at = ${now}
          where n.room_assignment_id in (select id from target_assignments)
            and n.released_at is null
          returning n.id
        ), released_claims as (
          update room_unit_night_claims c
          set claim_status = 'RELEASED', released_at = ${now}
          where c.claim_type = 'ASSIGNMENT'
            and c.source_id in (select id from target_assignments)
            and c.claim_status = 'ACTIVE'
          returning c.id
        ), cancelled_assignments as (
          update room_assignments a
          set status = 'CANCELLED', updated_at = ${now},
              updated_by_user_id = ${params.session.user.id}::uuid,
              version = version + 1
          where a.id in (select id from target_assignments)
          returning a.id
        ), cancelled_lines as (
          update reservation_rooms rr
          set line_status = 'CANCELLED', updated_at = ${now},
              updated_by_user_id = ${params.session.user.id}::uuid,
              version = version + 1
          where rr.reservation_id = ${reservation.id}
            and rr.line_status = 'ACTIVE'
          returning rr.id
        )
        select
          (select count(*)::int from cancelled_assignments) as assignment_count,
          (select count(*)::int from released_nights) as night_count,
          (select count(*)::int from released_claims) as claim_count
      `);
      await tx
        .update(notificationMessages)
        .set({
          status: "CANCELLED",
          updatedAt: now,
          updatedByUserId: params.session.user.id,
        })
        .where(
          and(
            eq(notificationMessages.reservationId, reservation.id),
            eq(notificationMessages.status, "QUEUED"),
          ),
        );
      await recordAuditEvent(
        {
          propertyId: params.propertyId,
          actorUserId: params.session.user.id,
          actorType: "user",
          action: "booking.reservation.cancel",
          targetType: "reservation",
          targetId: reservation.id,
          before: { status: reservation.status },
          after: {
            status: "CANCELLED",
            folioClosed: Boolean(closedFolios[0]),
            releasedClaimCount: claims.length,
            releasedPhysicalAssignments:
              physicalRelease.rows[0]?.assignment_count ?? 0,
            releasedPhysicalNights: physicalRelease.rows[0]?.night_count ?? 0,
            releasedPhysicalClaims: physicalRelease.rows[0]?.claim_count ?? 0,
          },
          reason,
          result: "SUCCESS",
        },
        tx,
      );
      return {
        resultType: "reservation",
        resultId: reservation.id,
        response: { reservationId: reservation.id, status: "CANCELLED" },
      };
    },
  );
}
