import "server-only";

import { and, asc, desc, eq, gte, inArray, isNull, lte, or } from "drizzle-orm";

import { getDatabase } from "../../db";
import {
  folioBillingBuckets,
  folioEntries,
  folios,
  inventoryClaimEvents,
  inventoryClaims,
  ratePlans,
  ratePlanVersions,
  reservationRoomNights,
  reservationRooms,
  reservations,
  roomAssignmentNights,
  roomAssignments,
  roomBlockNights,
  roomBlocks,
  roomStays,
  roomUnitNightClaims,
  roomUnits,
  roomUnitStates,
  roomUnitTypePeriods,
  stayStatusEvents,
} from "../../db/schema";
import { recordAuditEvent } from "../../platform/audit";
import { requirePermission } from "../../platform/authorization";
import { AppError } from "../../platform/errors";
import {
  withIdempotency,
  type IdempotencyTransaction,
} from "../../platform/idempotency";
import {
  ensureInventoryDays,
  readInventoryAvailability,
} from "../booking/availability";
import { enumerateStayDates, stableRequestHash } from "../booking/domain";
import { resolveNightPrice } from "../booking/pricing";
import type { StaffSessionLike } from "./contracts";
import { jakartaBusinessTimestamp } from "./contracts";

/** A room block that holds the room a guest moves to partway through an extension. */
export const STAY_MOVE_BLOCK = "STAY_MOVE";

type Db = IdempotencyTransaction;

export type ExtensionRoomRequest = {
  reservationRoomId: string;
  newCheckoutDate: string;
  /** Room the guest moves to from the first night their own room is taken. */
  moveToRoomUnitId?: string;
  /** Charge the moved nights at the new room type's rate instead of the old one. */
  chargeNewType?: boolean;
};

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
 * Split a deal total evenly over every extended room-night; the rupiah left by
 * rounding goes on the last night of the last room.
 */
export function splitExtensionDeal(dealTotalIdr: number, nightsPerRoom: number[]) {
  const slots = nightsPerRoom.reduce((sum, nights) => sum + nights, 0);
  if (!slots) return nightsPerRoom.map(() => []);
  const base = Math.floor(dealTotalIdr / slots);
  const remainder = dealTotalIdr - base * slots;
  return nightsPerRoom.map((nights, room) =>
    Array.from({ length: nights }, (_, night) =>
      room === nightsPerRoom.length - 1 && night === nights - 1
        ? base + remainder
        : base,
    ),
  );
}

async function loadStayRoom(
  tx: Db,
  propertyId: string,
  reservationRoomId: string,
  lock: boolean,
) {
  const query = tx
    .select({
      reservationRoomId: reservationRooms.id,
      reservationId: reservationRooms.reservationId,
      reservationStatus: reservations.status,
      checkInDate: reservationRooms.checkInDate,
      checkoutDate: reservationRooms.checkoutDate,
      roomTypeId: reservationRooms.fulfilledRoomTypeId,
      ratePlanVersionId: reservationRooms.ratePlanVersionId,
      lineStatus: reservationRooms.lineStatus,
      roomStayId: roomStays.id,
      stayStatus: roomStays.status,
    })
    .from(reservationRooms)
    .innerJoin(reservations, eq(reservations.id, reservationRooms.reservationId))
    .innerJoin(roomStays, eq(roomStays.reservationRoomId, reservationRooms.id))
    .where(
      and(
        eq(reservationRooms.id, reservationRoomId),
        eq(reservations.propertyId, propertyId),
      ),
    )
    .limit(1);
  const [room] = await (lock ? query.for("update", { of: reservationRooms }) : query);
  if (!room) throw new AppError("NOT_FOUND", "Kamar booking tidak ditemukan");
  if (
    room.lineStatus !== "ACTIVE" ||
    !["IN_HOUSE", "DUE_OUT"].includes(room.stayStatus)
  )
    throw new AppError(
      "CONFLICT",
      "Hanya kamar yang sedang menginap yang dapat diperpanjang.",
    );
  const [assignment] = await tx
    .select({
      id: roomAssignments.id,
      roomUnitId: roomAssignments.roomUnitId,
      roomNumber: roomUnits.roomNumber,
    })
    .from(roomAssignments)
    .innerJoin(roomUnits, eq(roomUnits.id, roomAssignments.roomUnitId))
    .where(
      and(
        eq(roomAssignments.roomStayId, room.roomStayId),
        eq(roomAssignments.status, "ACTIVE"),
      ),
    )
    .orderBy(desc(roomAssignments.effectiveFrom))
    .limit(1);
  if (!assignment)
    throw new AppError("CONFLICT", "Kamar ini belum memiliki nomor kamar aktif.");
  return { ...room, assignment };
}

async function claimedDates(tx: Db, roomUnitId: string, dates: string[]) {
  if (!dates.length) return new Set<string>();
  const rows = await tx
    .select({ stayDate: roomUnitNightClaims.stayDate })
    .from(roomUnitNightClaims)
    .where(
      and(
        eq(roomUnitNightClaims.roomUnitId, roomUnitId),
        inArray(roomUnitNightClaims.stayDate, dates),
        eq(roomUnitNightClaims.claimStatus, "ACTIVE"),
      ),
    );
  return new Set(rows.map((row) => row.stayDate));
}

async function unitTypeOn(tx: Db, roomUnitId: string, fromDate: string, toDate: string) {
  const [period] = await tx
    .select({ roomTypeId: roomUnitTypePeriods.roomTypeId })
    .from(roomUnitTypePeriods)
    .where(
      and(
        eq(roomUnitTypePeriods.roomUnitId, roomUnitId),
        lte(roomUnitTypePeriods.effectiveFrom, jakartaBusinessTimestamp(fromDate, "12:00")),
        or(
          isNull(roomUnitTypePeriods.effectiveTo),
          gte(roomUnitTypePeriods.effectiveTo, jakartaBusinessTimestamp(toDate, "00:00")),
        ),
      ),
    )
    .orderBy(desc(roomUnitTypePeriods.effectiveFrom))
    .limit(1);
  return period?.roomTypeId ?? null;
}

/** System nightly prices for a room type, trying the room's own rate plan first. */
async function systemPrices(
  tx: Db,
  params: {
    propertyId: string;
    roomTypeId: string;
    dates: string[];
    checkInDate: string;
    checkoutDate: string;
    preferredPlanCode: string | null;
    now: Date;
  },
): Promise<NightPrice[] | null> {
  if (!params.dates.length) return [];
  const plans = await tx
    .select({ code: ratePlans.code })
    .from(ratePlans)
    .where(and(eq(ratePlans.propertyId, params.propertyId), eq(ratePlans.status, "ACTIVE")))
    .orderBy(asc(ratePlans.code));
  const codes = [
    ...(params.preferredPlanCode ? [params.preferredPlanCode] : []),
    ...plans.map((plan) => plan.code).filter((code) => code !== params.preferredPlanCode),
  ];
  for (const code of codes) {
    try {
      const resolved: NightPrice[] = [];
      for (const stayDate of params.dates) {
        const price = await resolveNightPrice(tx, {
          propertyId: params.propertyId,
          ratePlanCode: code,
          roomTypeId: params.roomTypeId,
          stayDate,
          checkInDate: params.checkInDate,
          checkoutDate: params.checkoutDate,
          at: params.now,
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
            ratePlanCode: code,
            ratePlanVersionId: price.ratePlanVersionId,
            rateRuleId: price.rateRuleId,
            taxSnapshot: price.taxSnapshot,
          },
        });
      }
      return resolved;
    } catch (error) {
      if (!(error instanceof AppError)) throw error;
    }
  }
  return null;
}

async function planCodeFor(tx: Db, ratePlanVersionId: string | null) {
  if (!ratePlanVersionId) return null;
  const [plan] = await tx
    .select({ code: ratePlans.code })
    .from(ratePlanVersions)
    .innerJoin(ratePlans, eq(ratePlans.id, ratePlanVersions.ratePlanId))
    .where(eq(ratePlanVersions.id, ratePlanVersionId))
    .limit(1);
  return plan?.code ?? null;
}

function splitAtConflict(extraDates: string[], taken: Set<string>) {
  const first = extraDates.findIndex((date) => taken.has(date));
  return first < 0
    ? { sameDates: extraDates, moveDates: [] as string[], conflictFrom: null }
    : {
        sameDates: extraDates.slice(0, first),
        moveDates: extraDates.slice(first),
        conflictFrom: extraDates[first]!,
      };
}

function validateNewCheckout(current: string, next: string) {
  const extraDates = enumerateStayDates(current, next, 30);
  if (next <= current || !extraDates.length)
    throw new AppError(
      "VALIDATION_ERROR",
      "Tanggal checkout baru harus setelah tanggal checkout sekarang.",
    );
  return extraDates;
}

/** What extending each room would mean: same room or a move, and system prices. */
export async function previewStayExtension(params: {
  propertyId: string;
  reservationId: string;
  rooms: Array<{ reservationRoomId: string; newCheckoutDate: string }>;
  session: StaffSessionLike;
}) {
  await requirePermission(params.session, params.propertyId, "stay.manage");
  return getDatabase().transaction(async (db) => {
    const tx = db as unknown as Db;
    const now = new Date();
    const result = [];
    const typeCache = new Map<string, Promise<NightPrice[] | null>>();
    const units = await tx
      .select({
        id: roomUnits.id,
        roomNumber: roomUnits.roomNumber,
        serviceability: roomUnitStates.serviceabilityStatus,
      })
      .from(roomUnits)
      .leftJoin(roomUnitStates, eq(roomUnitStates.roomUnitId, roomUnits.id))
      .where(and(eq(roomUnits.propertyId, params.propertyId), eq(roomUnits.status, "ACTIVE")))
      .orderBy(asc(roomUnits.roomNumber));
    for (const request of params.rooms) {
      const room = await loadStayRoom(tx, params.propertyId, request.reservationRoomId, false);
      if (room.reservationId !== params.reservationId)
        throw new AppError("VALIDATION_ERROR", "Kamar tidak termasuk booking ini.");
      const extraDates = validateNewCheckout(room.checkoutDate, request.newCheckoutDate);
      const taken = await claimedDates(tx, room.assignment.roomUnitId, extraDates);
      const split = splitAtConflict(extraDates, taken);
      const planCode = await planCodeFor(tx, room.ratePlanVersionId);
      const priceKey = (typeId: string) => `${typeId}:${extraDates.join(",")}`;
      const pricesFor = (typeId: string) => {
        const key = priceKey(typeId);
        if (!typeCache.has(key))
          typeCache.set(
            key,
            systemPrices(tx, {
              propertyId: params.propertyId,
              roomTypeId: typeId,
              dates: extraDates,
              checkInDate: room.checkInDate,
              checkoutDate: request.newCheckoutDate,
              preferredPlanCode: planCode,
              now,
            }),
          );
        return typeCache.get(key)!;
      };
      const own = await pricesFor(room.roomTypeId);
      const spare: Array<{
        roomUnitId: string;
        roomNumber: string;
        roomTypeId: string;
        nightly: Array<{ stayDate: string; totalIdr: number }> | null;
      }> = [];
      if (split.moveDates.length) {
        const lastMove = split.moveDates[split.moveDates.length - 1]!;
        for (const unit of units) {
          if (unit.id === room.assignment.roomUnitId) continue;
          if (unit.serviceability && unit.serviceability !== "IN_SERVICE") continue;
          const busy = await claimedDates(tx, unit.id, split.moveDates);
          if (busy.size) continue;
          const typeId = await unitTypeOn(tx, unit.id, split.moveDates[0]!, lastMove);
          if (!typeId) continue;
          await ensureInventoryDays(tx, params.propertyId, [typeId], split.moveDates);
          const inventory = await readInventoryAvailability(
            tx,
            params.propertyId,
            [typeId],
            split.moveDates,
          );
          if (
            typeId !== room.roomTypeId &&
            (inventory.length !== split.moveDates.length ||
              inventory.some((day) => day.available < 1))
          )
            continue;
          const prices = await pricesFor(typeId);
          spare.push({
            roomUnitId: unit.id,
            roomNumber: unit.roomNumber,
            roomTypeId: typeId,
            nightly: prices
              ? prices
                  .filter((night) => split.moveDates.includes(night.stayDate))
                  .map((night) => ({ stayDate: night.stayDate, totalIdr: night.totalIdr }))
              : null,
          });
        }
      }
      result.push({
        reservationRoomId: room.reservationRoomId,
        roomStayId: room.roomStayId,
        roomUnitId: room.assignment.roomUnitId,
        roomNumber: room.assignment.roomNumber,
        roomTypeId: room.roomTypeId,
        currentCheckoutDate: room.checkoutDate,
        newCheckoutDate: request.newCheckoutDate,
        extraDates,
        conflictFrom: split.conflictFrom,
        nightly: own
          ? own.map((night) => ({ stayDate: night.stayDate, totalIdr: night.totalIdr }))
          : null,
        spare,
      });
    }
    return { rooms: result };
  });
}

export async function extendStays(params: {
  propertyId: string;
  reservationId: string;
  rooms: ExtensionRoomRequest[];
  dealTotalIdr?: number | null;
  idempotencyKey: string;
  session: StaffSessionLike;
}) {
  await requirePermission(params.session, params.propertyId, "stay.manage");
  if (!params.rooms.length || params.rooms.length > 20)
    throw new AppError("VALIDATION_ERROR", "Pilih kamar yang diperpanjang.");
  if (new Set(params.rooms.map((room) => room.reservationRoomId)).size !== params.rooms.length)
    throw new AppError("VALIDATION_ERROR", "Kamar yang sama dipilih dua kali.");
  const moveTargets = params.rooms.flatMap((room) => room.moveToRoomUnitId ?? []);
  if (new Set(moveTargets).size !== moveTargets.length)
    throw new AppError("VALIDATION_ERROR", "Satu kamar pengganti hanya untuk satu kamar.");
  const actorId = params.session.user.id;
  return withIdempotency(
    {
      scope: "operations.stay.extend",
      key: params.idempotencyKey,
      requestHash: stableRequestHash({
        propertyId: params.propertyId,
        reservationId: params.reservationId,
        rooms: params.rooms,
        dealTotalIdr: params.dealTotalIdr ?? null,
      }),
      ownerUserId: actorId,
    },
    async (tx) => {
      const now = new Date();
      const [reservation] = await tx
        .select({
          id: reservations.id,
          status: reservations.status,
          bookingCode: reservations.bookingCode,
        })
        .from(reservations)
        .where(
          and(
            eq(reservations.id, params.reservationId),
            eq(reservations.propertyId, params.propertyId),
          ),
        )
        .limit(1)
        .for("update");
      if (!reservation) throw new AppError("NOT_FOUND", "Booking tidak ditemukan");
      if (reservation.status !== "CONFIRMED")
        throw new AppError("CONFLICT", "Booking ini tidak dapat diperpanjang.");
      const [folio] = await tx
        .select({ id: folios.id, status: folios.status })
        .from(folios)
        .where(eq(folios.reservationId, reservation.id))
        .limit(1)
        .for("update");
      if (!folio || folio.status !== "OPEN")
        throw new AppError("CONFLICT", "Tagihan booking ini sudah ditutup.");
      const [bucket] = await tx
        .select({ id: folioBillingBuckets.id })
        .from(folioBillingBuckets)
        .where(and(eq(folioBillingBuckets.folioId, folio.id), eq(folioBillingBuckets.code, "MASTER")))
        .limit(1);

      type Plan = Awaited<ReturnType<typeof loadStayRoom>> & {
        request: ExtensionRoomRequest;
        extraDates: string[];
        sameDates: string[];
        moveDates: string[];
        conflictFrom: string | null;
        moveUnit: { id: string; roomNumber: string; roomTypeId: string } | null;
        prices: NightPrice[];
      };
      const plans: Plan[] = [];
      const need = new Map<string, number>();
      const addNeed = (typeId: string, date: string) =>
        need.set(`${typeId}|${date}`, (need.get(`${typeId}|${date}`) ?? 0) + 1);

      for (const request of params.rooms) {
        const room = await loadStayRoom(tx, params.propertyId, request.reservationRoomId, true);
        if (room.reservationId !== reservation.id)
          throw new AppError("VALIDATION_ERROR", "Kamar tidak termasuk booking ini.");
        const extraDates = validateNewCheckout(room.checkoutDate, request.newCheckoutDate);
        const taken = await claimedDates(tx, room.assignment.roomUnitId, extraDates);
        const split = splitAtConflict(extraDates, taken);
        let moveUnit: Plan["moveUnit"] = null;
        if (split.moveDates.length) {
          if (!request.moveToRoomUnitId)
            throw new AppError(
              "CONFLICT",
              `Kamar ${room.assignment.roomNumber} sudah dipesan mulai ${split.conflictFrom}. Pilih kamar pengganti.`,
            );
          if (request.moveToRoomUnitId === room.assignment.roomUnitId)
            throw new AppError("VALIDATION_ERROR", "Kamar pengganti harus berbeda.");
          const [unit] = await tx
            .select({
              id: roomUnits.id,
              roomNumber: roomUnits.roomNumber,
              serviceability: roomUnitStates.serviceabilityStatus,
            })
            .from(roomUnits)
            .leftJoin(roomUnitStates, eq(roomUnitStates.roomUnitId, roomUnits.id))
            .where(
              and(
                eq(roomUnits.id, request.moveToRoomUnitId),
                eq(roomUnits.propertyId, params.propertyId),
                eq(roomUnits.status, "ACTIVE"),
              ),
            )
            .limit(1)
            .for("update", { of: roomUnits });
          if (!unit || (unit.serviceability && unit.serviceability !== "IN_SERVICE"))
            throw new AppError("CONFLICT", "Kamar pengganti tidak dapat digunakan.");
          const busy = await claimedDates(tx, unit.id, split.moveDates);
          if (busy.size)
            throw new AppError(
              "CONFLICT",
              `Kamar ${unit.roomNumber} sudah terpakai pada malam yang dipilih. Pilih kamar lain.`,
            );
          const typeId = await unitTypeOn(
            tx,
            unit.id,
            split.moveDates[0]!,
            split.moveDates[split.moveDates.length - 1]!,
          );
          if (!typeId)
            throw new AppError("CONFLICT", `Kamar ${unit.roomNumber} belum memiliki tipe aktif.`);
          moveUnit = { id: unit.id, roomNumber: unit.roomNumber, roomTypeId: typeId };
        } else if (request.moveToRoomUnitId) {
          throw new AppError(
            "VALIDATION_ERROR",
            `Kamar ${room.assignment.roomNumber} tersedia untuk seluruh perpanjangan; tidak perlu pindah.`,
          );
        }
        for (const date of split.sameDates) addNeed(room.roomTypeId, date);
        for (const date of split.moveDates) addNeed(moveUnit!.roomTypeId, date);
        plans.push({
          ...room,
          request,
          extraDates,
          sameDates: split.sameDates,
          moveDates: split.moveDates,
          conflictFrom: split.conflictFrom,
          moveUnit,
          prices: [],
        });
      }

      // Lock and check room-type stock for every extra night together.
      const typeIds = [...new Set([...need.keys()].map((key) => key.split("|")[0]!))];
      const allDates = [...new Set([...need.keys()].map((key) => key.split("|")[1]!))].sort();
      await ensureInventoryDays(tx, params.propertyId, typeIds, allDates);
      const inventory = await readInventoryAvailability(
        tx,
        params.propertyId,
        typeIds,
        allDates,
        { lock: true, now },
      );
      const dayFor = new Map(inventory.map((day) => [`${day.roomTypeId}|${day.stayDate}`, day]));
      for (const [key, quantity] of need) {
        const day = dayFor.get(key);
        if (!day || day.available < quantity)
          throw new AppError(
            "CONFLICT",
            `Stok tipe kamar sudah habis pada ${key.split("|")[1]}. Pilih tanggal atau kamar lain.`,
          );
      }

      // Prices: deal total split evenly, or the system rate per night.
      if (params.dealTotalIdr != null && params.dealTotalIdr > 0) {
        const split = splitExtensionDeal(
          params.dealTotalIdr,
          plans.map((plan) => plan.extraDates.length),
        );
        plans.forEach((plan, index) => {
          plan.prices = plan.extraDates.map((stayDate, night) => ({
            stayDate,
            roomRateIdr: split[index]![night]!,
            taxIdr: 0,
            serviceChargeIdr: 0,
            totalIdr: split[index]![night]!,
            taxProfileVersionId: null,
            snapshot: { basis: "EXTENSION_DEAL", dealTotalIdr: params.dealTotalIdr },
          }));
        });
      } else {
        for (const plan of plans) {
          const planCode = await planCodeFor(tx, plan.ratePlanVersionId);
          const own = await systemPrices(tx, {
            propertyId: params.propertyId,
            roomTypeId: plan.roomTypeId,
            dates: plan.extraDates,
            checkInDate: plan.checkInDate,
            checkoutDate: plan.request.newCheckoutDate,
            preferredPlanCode: planCode,
            now,
          });
          if (!own)
            throw new AppError(
              "CONFLICT",
              `Harga sistem untuk Kamar ${plan.assignment.roomNumber} belum tersedia pada tanggal tersebut. Isi harga deal perpanjangan.`,
            );
          let moved: NightPrice[] | null = null;
          if (plan.moveUnit && plan.request.chargeNewType && plan.moveUnit.roomTypeId !== plan.roomTypeId) {
            moved = await systemPrices(tx, {
              propertyId: params.propertyId,
              roomTypeId: plan.moveUnit.roomTypeId,
              dates: plan.moveDates,
              checkInDate: plan.checkInDate,
              checkoutDate: plan.request.newCheckoutDate,
              preferredPlanCode: null,
              now,
            });
            if (!moved)
              throw new AppError(
                "CONFLICT",
                `Harga sistem untuk tipe Kamar ${plan.moveUnit.roomNumber} belum tersedia. Pilih harga kamar lama.`,
              );
          }
          plan.prices = own.map(
            (night) => moved?.find((entry) => entry.stayDate === night.stayDate) ?? night,
          );
        }
      }

      let grandTotal = 0;
      const summary = [];
      for (const plan of plans) {
        const newCheckout = plan.request.newCheckoutDate;
        const departure = jakartaBusinessTimestamp(newCheckout, "12:00");
        await tx
          .update(reservationRooms)
          .set({ checkoutDate: newCheckout, updatedByUserId: actorId })
          .where(eq(reservationRooms.id, plan.reservationRoomId));
        await tx
          .update(roomStays)
          .set({
            plannedDepartureAt: departure,
            status: "IN_HOUSE",
            updatedByUserId: actorId,
          })
          .where(eq(roomStays.id, plan.roomStayId));
        await tx.insert(stayStatusEvents).values({
          roomStayId: plan.roomStayId,
          action: "EXTEND_STAY",
          fromStatus: plan.stayStatus,
          toStatus: "IN_HOUSE",
          actorUserId: actorId,
          reason: `Perpanjang sampai ${newCheckout}`,
          guardResult: {
            previousCheckoutDate: plan.checkoutDate,
            newCheckoutDate: newCheckout,
            moveToRoomUnitId: plan.moveUnit?.id ?? null,
            moveFrom: plan.conflictFrom,
          },
        });

        // Same physical room for the nights it is still free.
        for (const stayDate of plan.sameDates) {
          const [claim] = await tx
            .insert(roomUnitNightClaims)
            .values({
              roomUnitId: plan.assignment.roomUnitId,
              stayDate,
              claimType: "ASSIGNMENT",
              sourceId: plan.assignment.id,
            })
            .returning({ id: roomUnitNightClaims.id });
          if (!claim) throw new Error("Failed to claim extended room-night");
          await tx.insert(roomAssignmentNights).values({
            roomAssignmentId: plan.assignment.id,
            roomUnitNightClaimId: claim.id,
            roomUnitId: plan.assignment.roomUnitId,
            stayDate,
          });
        }
        await tx
          .update(roomAssignments)
          .set({
            effectiveTo: plan.conflictFrom
              ? jakartaBusinessTimestamp(plan.conflictFrom, "12:00")
              : departure,
            updatedByUserId: actorId,
          })
          .where(eq(roomAssignments.id, plan.assignment.id));

        // Hold the replacement room from the first night the own room is taken.
        if (plan.moveUnit && plan.conflictFrom) {
          const [block] = await tx
            .insert(roomBlocks)
            .values({
              roomUnitId: plan.moveUnit.id,
              blockType: STAY_MOVE_BLOCK,
              status: "ACTIVE",
              startsAt: jakartaBusinessTimestamp(plan.conflictFrom, "00:00"),
              endsAt: jakartaBusinessTimestamp(newCheckout, "00:00"),
              reason: `Pindah dari Kamar ${plan.assignment.roomNumber} (${reservation.bookingCode}) mulai ${plan.conflictFrom}`,
              sourceType: "room_stay",
              sourceId: plan.roomStayId,
              createdByUserId: actorId,
              updatedByUserId: actorId,
            })
            .returning({ id: roomBlocks.id });
          if (!block) throw new Error("Failed to hold replacement room");
          for (const stayDate of plan.moveDates) {
            const [claim] = await tx
              .insert(roomUnitNightClaims)
              .values({
                roomUnitId: plan.moveUnit.id,
                stayDate,
                claimType: "BLOCK",
                sourceId: block.id,
              })
              .returning({ id: roomUnitNightClaims.id });
            if (!claim) throw new Error("Failed to hold replacement room-night");
            await tx.insert(roomBlockNights).values({
              roomBlockId: block.id,
              roomUnitNightClaimId: claim.id,
              roomUnitId: plan.moveUnit.id,
              stayDate,
            });
          }
        }

        // Room-type stock, priced nights and folio charges.
        for (const night of plan.prices) {
          const typeId = plan.moveDates.includes(night.stayDate)
            ? plan.moveUnit!.roomTypeId
            : plan.roomTypeId;
          const day = dayFor.get(`${typeId}|${night.stayDate}`)!;
          const [claim] = await tx
            .insert(inventoryClaims)
            .values({
              inventoryDayId: day.inventoryDayId,
              claimType: "COMMITTED",
              sourceType: "RESERVATION",
              sourceId: reservation.id,
              reservationRoomId: plan.reservationRoomId,
              idempotencyKey: `reservation:${reservation.id}:${plan.reservationRoomId}:${night.stayDate}:extend`,
              createdByUserId: actorId,
              updatedByUserId: actorId,
            })
            .returning({ id: inventoryClaims.id });
          if (claim)
            await tx.insert(inventoryClaimEvents).values({
              inventoryClaimId: claim.id,
              action: "COMMIT",
              toStatus: "ACTIVE",
              reason: `Perpanjang ${reservation.bookingCode}`,
              createdByUserId: actorId,
            });
          const unitNumber = plan.moveDates.includes(night.stayDate)
            ? plan.moveUnit!.roomNumber
            : plan.assignment.roomNumber;
          const [roomNight] = await tx
            .insert(reservationRoomNights)
            .values({
              reservationRoomId: plan.reservationRoomId,
              stayDate: night.stayDate,
              roomRateIdr: String(night.roomRateIdr),
              taxIdr: String(night.taxIdr),
              serviceChargeIdr: String(night.serviceChargeIdr),
              totalIdr: String(night.totalIdr),
              taxProfileVersionId: night.taxProfileVersionId,
              priceSnapshot: {
                source: "STAY_EXTENSION",
                roomNumber: unitNumber,
                ...night.snapshot,
              },
              createdByUserId: actorId,
              updatedByUserId: actorId,
            })
            .returning({ id: reservationRoomNights.id });
          if (!roomNight) throw new Error("Failed to record extended night");
          grandTotal += night.totalIdr;
          if (night.totalIdr <= 0) continue;
          await tx.insert(folioEntries).values({
            folioId: folio.id,
            billingBucketId: bucket?.id ?? null,
            entryType: "DEBIT",
            category: "ROOM",
            description: `Perpanjangan Kamar ${unitNumber} ${night.stayDate}`,
            sourceType: "RESERVATION_ROOM_NIGHT",
            sourceId: reservation.id,
            sourceLineId: roomNight.id,
            reservationRoomId: plan.reservationRoomId,
            serviceDate: night.stayDate,
            quantity: "1",
            unitAmountIdr: String(night.roomRateIdr),
            netAmountIdr: String(night.totalIdr - night.taxIdr - night.serviceChargeIdr),
            serviceChargeAmountIdr: String(night.serviceChargeIdr),
            taxAmountIdr: String(night.taxIdr),
            totalAmountIdr: String(night.totalIdr),
            pricingSnapshot: { source: "STAY_EXTENSION", roomNumber: unitNumber, ...night.snapshot },
            idempotencyKey: `room-night:${reservation.id}:${plan.reservationRoomId}:${night.stayDate}`,
            postedByUserId: actorId,
            createdByUserId: actorId,
          });
        }
        summary.push({
          reservationRoomId: plan.reservationRoomId,
          roomNumber: plan.assignment.roomNumber,
          previousCheckoutDate: plan.checkoutDate,
          newCheckoutDate: newCheckout,
          nights: plan.extraDates.length,
          moveTo: plan.moveUnit?.roomNumber ?? null,
          moveFrom: plan.conflictFrom,
          totalIdr: plan.prices.reduce((sum, night) => sum + night.totalIdr, 0),
        });
      }

      await recordAuditEvent(
        {
          propertyId: params.propertyId,
          actorUserId: actorId,
          actorType: "user",
          action: "STAY_EXTENDED",
          targetType: "reservation",
          targetId: reservation.id,
          after: {
            rooms: summary,
            totalIdr: grandTotal,
            priceBasis: params.dealTotalIdr ? "EXTENSION_DEAL" : "SYSTEM_RATE",
          },
          result: "SUCCESS",
        },
        tx,
      );
      return {
        resultType: "reservation",
        resultId: reservation.id,
        response: { reservationId: reservation.id, totalIdr: grandTotal, rooms: summary },
      };
    },
  );
}

/**
 * Release a stay's own STAY_MOVE hold on a room so the planned move can use it.
 * Returns true when a hold was released.
 */
export async function releaseStayMoveHold(
  tx: Db,
  params: { roomStayId: string; roomUnitId?: string; actorUserId: string },
) {
  const blocks = await tx
    .select({ id: roomBlocks.id })
    .from(roomBlocks)
    .where(
      and(
        ...(params.roomUnitId ? [eq(roomBlocks.roomUnitId, params.roomUnitId)] : []),
        eq(roomBlocks.blockType, STAY_MOVE_BLOCK),
        eq(roomBlocks.status, "ACTIVE"),
        eq(roomBlocks.sourceType, "room_stay"),
        eq(roomBlocks.sourceId, params.roomStayId),
      ),
    )
    .for("update");
  if (!blocks.length) return false;
  const now = new Date();
  for (const block of blocks) {
    const nights = await tx
      .select({ id: roomBlockNights.id, claimId: roomBlockNights.roomUnitNightClaimId })
      .from(roomBlockNights)
      .where(eq(roomBlockNights.roomBlockId, block.id));
    for (const night of nights) {
      await tx
        .update(roomBlockNights)
        .set({ releasedAt: now })
        .where(and(eq(roomBlockNights.id, night.id), isNull(roomBlockNights.releasedAt)));
      await tx
        .update(roomUnitNightClaims)
        .set({ claimStatus: "RELEASED", releasedAt: now })
        .where(and(eq(roomUnitNightClaims.id, night.claimId), eq(roomUnitNightClaims.claimStatus, "ACTIVE")));
    }
    await tx
      .update(roomBlocks)
      .set({ status: "ENDED", updatedByUserId: params.actorUserId })
      .where(eq(roomBlocks.id, block.id));
  }
  return true;
}
