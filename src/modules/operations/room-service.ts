import "server-only";

import {
  and,
  asc,
  eq,
  gte,
  inArray,
  isNull,
  lt,
  lte,
  or,
  sql,
} from "drizzle-orm";

import {
  bookingVoucherRedemptions,
  cleaningTasks,
  folioEntries,
  folios,
  inventoryClaims,
  inventoryDays,
  reservationRooms,
  reservations,
  roomAssignmentNights,
  roomAssignments,
  roomBlockNights,
  roomBlocks,
  roomMoves,
  roomMoveEvents,
  roomStays,
  roomUnitNightClaims,
  roomUnits,
  roomUnitStates,
  roomUnitTypePeriods,
} from "../../db/schema";
import { getDatabase } from "../../db";
import { recordAuditEvent } from "../../platform/audit";
import { hasPermission, requirePermission } from "../../platform/authorization";
import { AppError } from "../../platform/errors";
import { withIdempotency } from "../../platform/idempotency";
import type { IdempotencyTransaction } from "../../platform/idempotency";
import { enumerateStayDates, stableRequestHash } from "../booking/domain";
import {
  ensureInventoryDays,
  readInventoryAvailability,
} from "../booking/availability";
import type { StaffSessionLike } from "./contracts";
import { releaseStayMoveHold } from "./stay-extension";
import { jakartaBusinessTimestamp, maskGuestName } from "./contracts";

export async function getRoomBoard(params: {
  propertyId: string;
  session: StaffSessionLike;
  sharedDisplay: boolean;
  asOf?: Date;
}) {
  const canViewGuestDetails = await hasPermission(
    params.session.user.id,
    params.propertyId,
    "stay.manage",
  );
  await requirePermission(
    params.session,
    params.propertyId,
    canViewGuestDetails ? "stay.manage" : "room.board.view",
  );
  const db = getDatabase();
  const at = params.asOf ?? new Date();
  const sharedDisplay = params.sharedDisplay || !canViewGuestDetails;
  const result = await db.execute<{
    roomUnitId: string;
    roomNumber: string;
    roomTypeId: string | null;
    roomTypeName: string | null;
    occupancyStatus: string;
    housekeepingStatus: string;
    serviceabilityStatus: string;
    assignmentId: string | null;
    roomStayId: string | null;
    stayStatus: string | null;
    bookingCode: string | null;
    guestName: string | null;
    departureAt: Date | null;
    otherOccupantGuestName: string | null;
    otherOccupantBookingCode: string | null;
    nextArrivalAt: Date | null;
    nextArrivalBookingCode: string | null;
    nextArrivalGuestName: string | null;
    updatedAt: Date;
  }>(sql`
    select
      u.id as "roomUnitId", u.room_number as "roomNumber",
      tp.room_type_id as "roomTypeId",
      coalesce(room_type_version.name_id, room_type_version.name_en, room_type.code)
        as "roomTypeName",
      case when current_assignment.id is not null then 'OCCUPIED'
           else coalesce(s.occupancy_status, 'VACANT') end as "occupancyStatus",
      coalesce(s.housekeeping_status, 'DIRTY') as "housekeepingStatus",
      coalesce(s.serviceability_status, 'IN_SERVICE') as "serviceabilityStatus",
      current_assignment.id as "assignmentId",
      current_assignment.room_stay_id as "roomStayId",
      current_assignment.stay_status as "stayStatus",
      current_assignment.booking_code as "bookingCode",
      current_assignment.guest_name as "guestName",
      current_assignment.planned_departure_at as "departureAt",
      other_occupant.guest_name as "otherOccupantGuestName",
      other_occupant.booking_code as "otherOccupantBookingCode",
      next_arrival.planned_arrival_at as "nextArrivalAt",
      next_arrival.booking_code as "nextArrivalBookingCode",
      next_arrival.guest_name as "nextArrivalGuestName",
      greatest(u.updated_at, coalesce(s.changed_at, u.updated_at)) as "updatedAt"
    from room_units u
    left join room_unit_states s on s.room_unit_id = u.id
    left join lateral (
      select p.room_type_id
      from room_unit_type_periods p
      where p.room_unit_id = u.id
        and p.effective_from <= ${at}
        and (p.effective_to is null or p.effective_to > ${at})
      order by p.effective_from desc limit 1
    ) tp on true
    left join room_types room_type on room_type.id = tp.room_type_id
    left join lateral (
      select v.name_id, v.name_en
      from room_type_versions v
      where v.room_type_id = tp.room_type_id
        and v.lifecycle_status in ('ACTIVE', 'SCHEDULED')
        and v.approval_status in ('APPROVED', 'NOT_REQUIRED')
        and v.effective_from <= ${at}
        and (v.effective_to is null or v.effective_to > ${at})
      order by v.effective_from desc, v.version_number desc limit 1
    ) room_type_version on true
    left join lateral (
      select a.id, a.room_stay_id, st.status as stay_status,
             st.planned_departure_at,
             r.booking_code, coalesce(g.full_name, r.booker_name) as guest_name
      from room_assignments a
      join room_stays st on st.id = a.room_stay_id
      join reservation_rooms rr on rr.id = st.reservation_room_id
      join reservations r on r.id = rr.reservation_id
      left join guests g on g.id = st.lead_guest_id
      where a.room_unit_id = u.id
        and a.status = 'ACTIVE'
        and st.status in ('IN_HOUSE', 'DUE_OUT')
        and rr.line_status = 'ACTIVE'
        and r.status = 'CONFIRMED'
        and a.effective_from <= ${at}
        and (a.effective_to is null or a.effective_to > ${at})
      -- The guest who has been in the room longest is the one physically
      -- there and the next to check out.
      order by a.effective_from asc, st.planned_departure_at asc limit 1
    ) current_assignment on true
    left join lateral (
      select r.booking_code, coalesce(g.full_name, r.booker_name) as guest_name
      from room_assignments a
      join room_stays st on st.id = a.room_stay_id
      join reservation_rooms rr on rr.id = st.reservation_room_id
      join reservations r on r.id = rr.reservation_id
      left join guests g on g.id = st.lead_guest_id
      where a.room_unit_id = u.id
        and a.id <> current_assignment.id
        and a.status = 'ACTIVE'
        and st.status in ('IN_HOUSE', 'DUE_OUT')
        and rr.line_status = 'ACTIVE'
        and r.status = 'CONFIRMED'
        and a.effective_from <= ${at}
        and (a.effective_to is null or a.effective_to > ${at})
      order by a.effective_from asc limit 1
    ) other_occupant on true
    left join lateral (
      select st.planned_arrival_at,
             r.booking_code,
             coalesce(g.full_name, r.booker_name) as guest_name
      from room_assignments a
      join room_stays st on st.id = a.room_stay_id
      join reservation_rooms rr on rr.id = st.reservation_room_id
      join reservations r on r.id = rr.reservation_id
      left join guests g on g.id = st.lead_guest_id
      where a.room_unit_id = u.id and a.status = 'PLANNED'
        and st.status in ('NOT_STARTED', 'DUE_IN')
        and rr.line_status = 'ACTIVE'
        and r.status in ('ON_HOLD', 'CONFIRMED')
        and coalesce(st.planned_departure_at, a.effective_to) > ${at}
      order by st.planned_arrival_at asc, r.booking_code asc limit 1
    ) next_arrival on true
    where u.property_id = ${params.propertyId} and u.status = 'ACTIVE'
    order by u.sort_order, u.room_number
  `);

  return {
    generatedAt: at.toISOString(),
    staleAfterSeconds: 60,
    sharedDisplay,
    rooms: result.rows.map((room) => ({
      ...room,
      guestName: sharedDisplay ? maskGuestName(room.guestName) : room.guestName,
      bookingCode: sharedDisplay
        ? (room.bookingCode?.slice(-4) ?? null)
        : room.bookingCode,
      otherOccupantGuestName: sharedDisplay
        ? maskGuestName(room.otherOccupantGuestName)
        : room.otherOccupantGuestName,
      otherOccupantBookingCode: sharedDisplay
        ? (room.otherOccupantBookingCode?.slice(-4) ?? null)
        : room.otherOccupantBookingCode,
      nextArrivalGuestName: sharedDisplay
        ? maskGuestName(room.nextArrivalGuestName)
        : room.nextArrivalGuestName,
      nextArrivalBookingCode: sharedDisplay
        ? (room.nextArrivalBookingCode?.slice(-4) ?? null)
        : room.nextArrivalBookingCode,
    })),
  };
}

async function ensureStay(
  tx: IdempotencyTransaction,
  propertyId: string,
  reservationRoomId: string,
  actorUserId: string,
) {
  const [line] = await tx
    .select({
      id: reservationRooms.id,
      checkInDate: reservationRooms.checkInDate,
      checkoutDate: reservationRooms.checkoutDate,
      reservationId: reservationRooms.reservationId,
      status: reservations.status,
      hasVoucher: sql<boolean>`exists (
        select 1 from ${bookingVoucherRedemptions}
         where ${bookingVoucherRedemptions.reservationId} = ${reservations.id}
      )`,
    })
    .from(reservationRooms)
    .innerJoin(
      reservations,
      eq(reservations.id, reservationRooms.reservationId),
    )
    .where(and(
      eq(reservationRooms.id, reservationRoomId),
      eq(reservationRooms.lineStatus, "ACTIVE"),
      eq(reservations.propertyId, propertyId),
    ))
    .limit(1)
    .for("update");
  if (!line || !["CONFIRMED", "ON_HOLD"].includes(line.status)) {
    throw new AppError("CONFLICT", "Reservation room is not assignable");
  }
  if (line.hasVoucher && line.status === "ON_HOLD") {
    throw new AppError("CONFLICT", "Konfirmasi pembayaran booking voucher sebelum mengalokasikan kamar.");
  }
  const [existing] = await tx
    .select()
    .from(roomStays)
    .where(eq(roomStays.reservationRoomId, reservationRoomId))
    .limit(1);
  if (existing) return { stay: existing, line };
  const [stay] = await tx
    .insert(roomStays)
    .values({
      reservationRoomId,
      status: "DUE_IN",
      plannedArrivalAt: jakartaBusinessTimestamp(line.checkInDate, "14:00"),
      plannedDepartureAt: jakartaBusinessTimestamp(line.checkoutDate, "12:00"),
      createdByUserId: actorUserId,
      updatedByUserId: actorUserId,
    })
    .returning();
  if (!stay) throw new Error("Failed to create room stay");
  return { stay, line };
}

export async function assignRoom(params: {
  propertyId: string;
  reservationRoomId: string;
  roomUnitId: string;
  reason: string;
  idempotencyKey: string;
  session: StaffSessionLike;
}) {
  await requirePermission(params.session, params.propertyId, "stay.manage");
  return withIdempotency(
    {
      scope: "operations.room.assign",
      key: params.idempotencyKey,
      requestHash: stableRequestHash(params),
      ownerUserId: params.session.user.id,
    },
    async (tx) => {
      const { stay, line } = await ensureStay(
        tx,
        params.propertyId,
        params.reservationRoomId,
        params.session.user.id,
      );
      const [unit] = await tx
        .select({
          id: roomUnits.id,
          serviceability: roomUnitStates.serviceabilityStatus,
        })
        .from(roomUnits)
        .leftJoin(roomUnitStates, eq(roomUnitStates.roomUnitId, roomUnits.id))
        .where(
          and(
            eq(roomUnits.id, params.roomUnitId),
            eq(roomUnits.propertyId, params.propertyId),
            eq(roomUnits.status, "ACTIVE"),
          ),
        )
        .limit(1)
        .for("update", { of: roomUnits });
      if (
        !unit ||
        (unit.serviceability && unit.serviceability !== "IN_SERVICE")
      ) {
        throw new AppError("CONFLICT", "Room unit is not in service");
      }
      const [period] = await tx
        .select({ roomTypeId: roomUnitTypePeriods.roomTypeId })
        .from(roomUnitTypePeriods)
        .where(
          and(
            eq(roomUnitTypePeriods.roomUnitId, params.roomUnitId),
            lt(
              roomUnitTypePeriods.effectiveFrom,
              jakartaBusinessTimestamp(line.checkoutDate, "12:00"),
            ),
            or(
              isNull(roomUnitTypePeriods.effectiveTo),
              gte(
                roomUnitTypePeriods.effectiveTo,
                jakartaBusinessTimestamp(line.checkInDate, "14:00"),
              ),
            ),
          ),
        )
        .orderBy(asc(roomUnitTypePeriods.effectiveFrom))
        .limit(1);
      const [roomLine] = await tx
        .select({ roomTypeId: reservationRooms.fulfilledRoomTypeId })
        .from(reservationRooms)
        .where(eq(reservationRooms.id, line.id))
        .limit(1);
      if (!period || !roomLine || period.roomTypeId !== roomLine.roomTypeId) {
        throw new AppError(
          "CONFLICT",
          "Physical room type does not match the booked room type",
        );
      }
      const [active] = await tx
        .select({ id: roomAssignments.id })
        .from(roomAssignments)
        .where(
          and(
            eq(roomAssignments.roomStayId, stay.id),
            or(
              eq(roomAssignments.status, "PLANNED"),
              eq(roomAssignments.status, "ACTIVE"),
            ),
          ),
        )
        .limit(1);
      if (active)
        throw new AppError(
          "CONFLICT",
          "Stay already has an active room assignment",
        );

      const plannedArrivalAt =
        stay.plannedArrivalAt ??
        jakartaBusinessTimestamp(line.checkInDate, "14:00");
      const plannedDepartureAt =
        stay.plannedDepartureAt ??
        jakartaBusinessTimestamp(line.checkoutDate, "12:00");
      const overlappingAssignment = await tx.execute<{ id: string }>(sql`
        select a.id
        from room_assignments a
        join room_stays existing_stay on existing_stay.id = a.room_stay_id
        join reservation_rooms existing_line
          on existing_line.id = existing_stay.reservation_room_id
        join reservations existing_reservation
          on existing_reservation.id = existing_line.reservation_id
        where a.room_unit_id = ${params.roomUnitId}
          and a.room_stay_id <> ${stay.id}
          and a.status in ('PLANNED', 'ACTIVE')
          and existing_stay.status not in ('CHECKED_OUT', 'NO_SHOW')
          and existing_line.line_status = 'ACTIVE'
          and existing_reservation.status in ('ON_HOLD', 'CONFIRMED')
          and a.effective_from < ${plannedDepartureAt}
          and coalesce(
            a.effective_to,
            existing_stay.planned_departure_at,
            'infinity'::timestamptz
          ) > ${plannedArrivalAt}
        order by a.effective_from
        limit 1
        for update of a
      `);
      if (overlappingAssignment.rows.length)
        throw new AppError(
          "CONFLICT",
          "Room already has another booking for the selected stay period",
        );

      const stayDates = enumerateStayDates(line.checkInDate, line.checkoutDate);
      const [conflictingClaim] = await tx
        .select({ id: roomUnitNightClaims.id })
        .from(roomUnitNightClaims)
        .where(
          and(
            eq(roomUnitNightClaims.roomUnitId, params.roomUnitId),
            inArray(roomUnitNightClaims.stayDate, stayDates),
            eq(roomUnitNightClaims.claimStatus, "ACTIVE"),
          ),
        )
        .limit(1);
      if (conflictingClaim)
        throw new AppError(
          "CONFLICT",
          "Room is not available for the complete stay period",
        );

      const [assignment] = await tx
        .insert(roomAssignments)
        .values({
          roomStayId: stay.id,
          roomUnitId: params.roomUnitId,
          effectiveFrom: plannedArrivalAt,
          effectiveTo: plannedDepartureAt,
          status: "PLANNED",
          assignedByUserId: params.session.user.id,
          reason: params.reason,
          createdByUserId: params.session.user.id,
          updatedByUserId: params.session.user.id,
        })
        .returning({ id: roomAssignments.id });
      if (!assignment) throw new Error("Failed to create room assignment");
      for (const stayDate of stayDates) {
        const [claim] = await tx
          .insert(roomUnitNightClaims)
          .values({
            roomUnitId: params.roomUnitId,
            stayDate,
            claimType: "ASSIGNMENT",
            sourceId: assignment.id,
          })
          .returning({ id: roomUnitNightClaims.id });
        if (!claim) throw new Error("Failed to claim physical room-night");
        await tx.insert(roomAssignmentNights).values({
          roomAssignmentId: assignment.id,
          roomUnitNightClaimId: claim.id,
          roomUnitId: params.roomUnitId,
          stayDate,
        });
      }
      await recordAuditEvent(
        {
          propertyId: params.propertyId,
          actorUserId: params.session.user.id,
          actorType: "user",
          action: "ROOM_ASSIGNED",
          targetType: "room_assignment",
          targetId: assignment.id,
          after: {
            reservationRoomId: params.reservationRoomId,
            roomUnitId: params.roomUnitId,
          },
          reason: params.reason,
          result: "SUCCESS",
        },
        tx,
      );
      return {
        resultType: "room_assignment",
        resultId: assignment.id,
        response: {
          assignmentId: assignment.id,
          roomStayId: stay.id,
          status: "PLANNED",
        },
      };
    },
  );
}

export async function blockRoom(params: {
  propertyId: string;
  roomUnitId: string;
  blockType: "MAINTENANCE" | "OUT_OF_ORDER" | "OWNER" | "OTHER";
  startsOn: string;
  endsOn: string;
  reason: string;
  sourceType?: string;
  sourceId?: string;
  idempotencyKey: string;
  session: StaffSessionLike;
}) {
  await requirePermission(params.session, params.propertyId, "stay.manage");
  return withIdempotency(
    {
      scope: "operations.room.block",
      key: params.idempotencyKey,
      requestHash: stableRequestHash(params),
      ownerUserId: params.session.user.id,
    },
    async (tx) => {
      const dates = enumerateStayDates(params.startsOn, params.endsOn, 365);
      const [unit] = await tx
        .select({ id: roomUnits.id })
        .from(roomUnits)
        .where(
          and(
            eq(roomUnits.id, params.roomUnitId),
            eq(roomUnits.propertyId, params.propertyId),
          ),
        )
        .limit(1)
        .for("update", { of: roomUnits });
      if (!unit) throw new AppError("NOT_FOUND", "Room unit not found");
      const [block] = await tx
        .insert(roomBlocks)
        .values({
          roomUnitId: params.roomUnitId,
          blockType: params.blockType,
          status: "ACTIVE",
          startsAt: jakartaBusinessTimestamp(params.startsOn, "00:00"),
          endsAt: jakartaBusinessTimestamp(params.endsOn, "00:00"),
          reason: params.reason,
          sourceType: params.sourceType,
          sourceId: params.sourceId,
          createdByUserId: params.session.user.id,
          updatedByUserId: params.session.user.id,
        })
        .returning({ id: roomBlocks.id });
      if (!block) throw new Error("Failed to create room block");
      for (const stayDate of dates) {
        const [claim] = await tx
          .insert(roomUnitNightClaims)
          .values({
            roomUnitId: params.roomUnitId,
            stayDate,
            claimType: "BLOCK",
            sourceId: block.id,
          })
          .returning({ id: roomUnitNightClaims.id });
        if (!claim) throw new Error("Failed to claim blocked room-night");
        await tx.insert(roomBlockNights).values({
          roomBlockId: block.id,
          roomUnitNightClaimId: claim.id,
          roomUnitId: params.roomUnitId,
          stayDate,
        });
      }
      await tx
        .insert(roomUnitStates)
        .values({
          roomUnitId: params.roomUnitId,
          occupancyStatus: "VACANT",
          housekeepingStatus: "DIRTY",
          serviceabilityStatus:
            params.blockType === "OUT_OF_ORDER" ? "OUT_OF_ORDER" : "BLOCKED",
          createdByUserId: params.session.user.id,
          updatedByUserId: params.session.user.id,
        })
        .onConflictDoUpdate({
          target: roomUnitStates.roomUnitId,
          set: {
            serviceabilityStatus:
              params.blockType === "OUT_OF_ORDER" ? "OUT_OF_ORDER" : "BLOCKED",
            changedAt: new Date(),
            updatedByUserId: params.session.user.id,
          },
        });
      await recordAuditEvent(
        {
          propertyId: params.propertyId,
          actorUserId: params.session.user.id,
          actorType: "user",
          action: "ROOM_BLOCKED",
          targetType: "room_block",
          targetId: block.id,
          after: {
            roomUnitId: params.roomUnitId,
            dates,
            blockType: params.blockType,
          },
          reason: params.reason,
          result: "SUCCESS",
        },
        tx,
      );
      return {
        resultType: "room_block",
        resultId: block.id,
        response: {
          roomBlockId: block.id,
          status: "ACTIVE",
          nights: dates.length,
        },
      };
    },
  );
}

export async function moveRoom(params: {
  propertyId: string;
  roomStayId: string;
  toRoomUnitId: string;
  effectiveOn: string;
  reason: string;
  priceTreatment: "NO_CHANGE" | "CHARGE" | "CREDIT";
  priceAdjustmentIdr: number;
  incidentalNoCharge: boolean;
  idempotencyKey: string;
  session: StaffSessionLike;
}) {
  await requirePermission(params.session, params.propertyId, "stay.manage");
  return withIdempotency(
    {
      scope: "operations.room.move",
      key: params.idempotencyKey,
      requestHash: stableRequestHash(params),
      ownerUserId: params.session.user.id,
    },
    async (tx) => {
      const [current] = await tx
        .select({
          assignmentId: roomAssignments.id,
          fromUnitId: roomAssignments.roomUnitId,
          reservationRoomId: roomStays.reservationRoomId,
          status: roomStays.status,
          actualCheckInAt: roomStays.actualCheckInAt,
          effectiveFrom: roomAssignments.effectiveFrom,
          checkoutDate: reservationRooms.checkoutDate,
          reservationId: reservationRooms.reservationId,
          roomTypeId: reservationRooms.fulfilledRoomTypeId,
          reservationStatus: reservations.status,
          paymentDeadlineAt: reservations.paymentDeadlineAt,
        })
        .from(roomAssignments)
        .innerJoin(roomStays, eq(roomStays.id, roomAssignments.roomStayId))
        .innerJoin(
          reservationRooms,
          eq(reservationRooms.id, roomStays.reservationRoomId),
        )
        .innerJoin(
          reservations,
          eq(reservations.id, reservationRooms.reservationId),
        )
        .where(
          and(
            eq(roomAssignments.roomStayId, params.roomStayId),
            eq(reservations.propertyId, params.propertyId),
            or(
              eq(roomAssignments.status, "PLANNED"),
              eq(roomAssignments.status, "ACTIVE"),
            ),
          ),
        )
        .limit(1)
        .for("update");
      if (
        !current ||
        !["DUE_IN", "IN_HOUSE", "DUE_OUT"].includes(current.status)
      )
        throw new AppError("CONFLICT", "Stay cannot be moved");
      if (current.fromUnitId === params.toRoomUnitId)
        throw new AppError(
          "VALIDATION_ERROR",
          "Destination must be a different room",
        );
      const [destination] = await tx
        .select({
          id: roomUnits.id,
          serviceability: roomUnitStates.serviceabilityStatus,
        })
        .from(roomUnits)
        .leftJoin(roomUnitStates, eq(roomUnitStates.roomUnitId, roomUnits.id))
        .where(
          and(
            eq(roomUnits.id, params.toRoomUnitId),
            eq(roomUnits.propertyId, params.propertyId),
            eq(roomUnits.status, "ACTIVE"),
          ),
        )
        .limit(1)
        .for("update", { of: roomUnits });
      if (
        !destination ||
        (destination.serviceability &&
          destination.serviceability !== "IN_SERVICE")
      )
        throw new AppError("CONFLICT", "Destination room is not in service");
      const inHouse = current.status !== "DUE_IN";
      const moveDates =
        inHouse && params.effectiveOn >= current.checkoutDate
          ? []
          : enumerateStayDates(params.effectiveOn, current.checkoutDate);
      const [period] = moveDates.length
        ? await tx
            .select({ roomTypeId: roomUnitTypePeriods.roomTypeId })
            .from(roomUnitTypePeriods)
            .where(
              and(
                eq(roomUnitTypePeriods.roomUnitId, params.toRoomUnitId),
                lte(
                  roomUnitTypePeriods.effectiveFrom,
                  jakartaBusinessTimestamp(params.effectiveOn, "12:00"),
                ),
                or(
                  isNull(roomUnitTypePeriods.effectiveTo),
                  gte(
                    roomUnitTypePeriods.effectiveTo,
                    jakartaBusinessTimestamp(current.checkoutDate, "00:00"),
                  ),
                ),
              ),
            )
            .limit(1)
        : [];
      if (moveDates.length && !period)
        throw new AppError(
          "CONFLICT",
          "Kamar tujuan belum memiliki tipe aktif untuk sisa masa inap.",
        );
      const occupied =
        inHouse &&
        (await tx.execute<{ occupied: boolean }>(sql`
        select exists(
          select 1 from room_unit_states s
          where s.room_unit_id = ${params.toRoomUnitId} and s.occupancy_status = 'OCCUPIED'
          union all
          select 1 from room_assignments a
          join room_stays s on s.id = a.room_stay_id
          where a.room_unit_id = ${params.toRoomUnitId} and a.status = 'ACTIVE'
            and s.status in ('IN_HOUSE', 'DUE_OUT')
        ) as occupied
      `));
      if (occupied && occupied.rows[0]?.occupied)
        throw new AppError(
          "CONFLICT",
          "Kamar tujuan sedang ditempati. Pilih kamar yang kosong.",
        );
      // A move planned by a stay extension held this room for the stay; use it.
      if (moveDates.length)
        await releaseStayMoveHold(tx, {
          roomStayId: params.roomStayId,
          roomUnitId: params.toRoomUnitId,
          actorUserId: params.session.user.id,
        });
      const [conflictingClaim] = moveDates.length
        ? await tx
            .select({ id: roomUnitNightClaims.id })
            .from(roomUnitNightClaims)
            .where(
              and(
                eq(roomUnitNightClaims.roomUnitId, params.toRoomUnitId),
                inArray(roomUnitNightClaims.stayDate, moveDates),
                eq(roomUnitNightClaims.claimStatus, "ACTIVE"),
              ),
            )
            .limit(1)
        : [];
      if (conflictingClaim)
        throw new AppError(
          "CONFLICT",
          "Kamar tujuan sudah digunakan atau dialokasikan untuk sisa masa inap. Pilih kamar lain.",
        );
      const requestedEffectiveAt = jakartaBusinessTimestamp(
        params.effectiveOn,
        "12:00",
      );
      const moveNow = new Date();
      const assignmentEffectiveFrom =
        current.status !== "DUE_IN" &&
        current.actualCheckInAt &&
        current.actualCheckInAt < current.effectiveFrom
          ? current.actualCheckInAt
          : current.effectiveFrom;
      const requestedMoveAt =
        current.status === "DUE_IN" ? requestedEffectiveAt : moveNow;
      const effectiveAt =
        requestedMoveAt <= assignmentEffectiveFrom
          ? new Date(assignmentEffectiveFrom.getTime() + 1)
          : requestedMoveAt;
      const plannedDeparture = jakartaBusinessTimestamp(
        current.checkoutDate,
        "12:00",
      );
      const destinationType = period?.roomTypeId;
      if (destinationType && destinationType !== current.roomTypeId) {
        await ensureInventoryDays(
          tx,
          params.propertyId,
          [destinationType],
          moveDates,
        );
        const inventory = await readInventoryAvailability(
          tx,
          params.propertyId,
          [destinationType],
          moveDates,
          { lock: true },
        );
        // Nights the extension already counted against the destination type.
        const ownDays = new Set(
          (
            await tx
              .select({ inventoryDayId: inventoryClaims.inventoryDayId })
              .from(inventoryClaims)
              .where(
                and(
                  eq(inventoryClaims.reservationRoomId, current.reservationRoomId),
                  eq(inventoryClaims.claimStatus, "ACTIVE"),
                  inArray(
                    inventoryClaims.inventoryDayId,
                    inventory.map((day) => day.inventoryDayId),
                  ),
                ),
              )
          ).map((row) => row.inventoryDayId),
        );
        if (
          inventory.length !== moveDates.length ||
          inventory.some(
            (day) => day.available < 1 && !ownDays.has(day.inventoryDayId),
          )
        )
          throw new AppError(
            "CONFLICT",
            "Sisa stok tipe kamar tujuan sudah terpesan pada salah satu malam.",
          );

        for (const day of inventory) {
          const [claim] = await tx
            .update(inventoryClaims)
            .set({
              inventoryDayId: day.inventoryDayId,
              updatedAt: moveNow,
              updatedByUserId: params.session.user.id,
            })
            .where(
              and(
                eq(
                  inventoryClaims.reservationRoomId,
                  current.reservationRoomId,
                ),
                eq(inventoryClaims.sourceType, "RESERVATION"),
                eq(inventoryClaims.claimStatus, "ACTIVE"),
                inArray(
                  inventoryClaims.inventoryDayId,
                  tx
                    .select({ id: inventoryDays.id })
                    .from(inventoryDays)
                    .where(
                      and(
                        eq(inventoryDays.propertyId, params.propertyId),
                        eq(inventoryDays.stayDate, day.stayDate),
                      ),
                    ),
                ),
              ),
            )
            .returning({ id: inventoryClaims.id });
          if (!claim) {
            const onHold = current.reservationStatus === "ON_HOLD";
            await tx.insert(inventoryClaims).values({
              inventoryDayId: day.inventoryDayId,
              reservationRoomId: current.reservationRoomId,
              sourceType: "RESERVATION",
              sourceId: current.reservationId,
              claimType: onHold ? "PAYMENT_HOLD" : "COMMITTED",
              expiresAt: onHold ? current.paymentDeadlineAt : null,
              idempotencyKey: `room-move-inventory:${current.assignmentId}:${day.stayDate}`,
            });
          }
        }
        await tx
          .update(reservationRooms)
          .set({
            fulfilledRoomTypeId: destinationType,
            updatedByUserId: params.session.user.id,
          })
          .where(eq(reservationRooms.id, current.reservationRoomId));
      }
      const [toAssignment] = await tx
        .insert(roomAssignments)
        .values({
          roomStayId: params.roomStayId,
          roomUnitId: params.toRoomUnitId,
          effectiveFrom: effectiveAt,
          effectiveTo: plannedDeparture > effectiveAt ? plannedDeparture : null,
          status: inHouse ? "ACTIVE" : "PLANNED",
          assignedByUserId: params.session.user.id,
          reason: params.reason,
          createdByUserId: params.session.user.id,
          updatedByUserId: params.session.user.id,
        })
        .returning({ id: roomAssignments.id });
      if (!toAssignment)
        throw new Error("Failed to create destination assignment");
      for (const stayDate of moveDates) {
        const [claim] = await tx
          .insert(roomUnitNightClaims)
          .values({
            roomUnitId: params.toRoomUnitId,
            stayDate,
            claimType: "ASSIGNMENT",
            sourceId: toAssignment.id,
          })
          .returning({ id: roomUnitNightClaims.id });
        if (!claim) throw new Error("Failed to claim destination room-night");
        await tx.insert(roomAssignmentNights).values({
          roomAssignmentId: toAssignment.id,
          roomUnitNightClaimId: claim.id,
          roomUnitId: params.toRoomUnitId,
          stayDate,
        });
      }
      const oldNights = await tx
        .select({
          id: roomAssignmentNights.id,
          claimId: roomAssignmentNights.roomUnitNightClaimId,
        })
        .from(roomAssignmentNights)
        .where(
          and(
            eq(roomAssignmentNights.roomAssignmentId, current.assignmentId),
            gte(roomAssignmentNights.stayDate, params.effectiveOn),
            isNull(roomAssignmentNights.releasedAt),
          ),
        );
      const now = new Date();
      for (const night of oldNights) {
        await tx
          .update(roomAssignmentNights)
          .set({ releasedAt: now })
          .where(eq(roomAssignmentNights.id, night.id));
        await tx
          .update(roomUnitNightClaims)
          .set({ claimStatus: "RELEASED", releasedAt: now })
          .where(eq(roomUnitNightClaims.id, night.claimId));
      }
      await tx
        .update(roomAssignments)
        .set({
          status: "RELEASED",
          ...(current.status === "DUE_IN"
            ? {}
            : {
                effectiveFrom: assignmentEffectiveFrom,
                effectiveTo: effectiveAt,
              }),
          updatedByUserId: params.session.user.id,
        })
        .where(eq(roomAssignments.id, current.assignmentId));
      const [move] = await tx
        .insert(roomMoves)
        .values({
          roomStayId: params.roomStayId,
          fromAssignmentId: current.assignmentId,
          toAssignmentId: toAssignment.id,
          status: "APPLIED",
          effectiveAt,
          reason: params.reason,
          priceTreatment: params.priceTreatment,
          priceAdjustmentIdr: String(params.priceAdjustmentIdr),
          incidentalNoCharge: params.incidentalNoCharge,
          requestedByUserId: params.session.user.id,
          createdByUserId: params.session.user.id,
          updatedByUserId: params.session.user.id,
        })
        .returning({ id: roomMoves.id });
      if (!move) throw new Error("Failed to record room move");
      await tx.insert(roomMoveEvents).values({
        roomMoveId: move.id,
        action: "APPLY",
        fromStatus: "PREPARED",
        toStatus: "APPLIED",
        reason: params.reason,
      });
      if (current.status !== "DUE_IN") {
        await tx.insert(cleaningTasks).values({
          propertyId: params.propertyId,
          roomUnitId: current.fromUnitId,
          roomStayId: params.roomStayId,
          roomMoveId: move.id,
          taskType: "ROOM_MOVE",
          priority: "HIGH",
          status: "REQUESTED",
          requestedEntryPermission: "GRANTED",
          notes: "Automatic cleaning task for vacated room after room move",
          createdByUserId: params.session.user.id,
          updatedByUserId: params.session.user.id,
        });
        await tx
          .insert(roomUnitStates)
          .values({
            roomUnitId: current.fromUnitId,
            occupancyStatus: "VACANT",
            housekeepingStatus: "DIRTY",
            serviceabilityStatus: "IN_SERVICE",
            createdByUserId: params.session.user.id,
            updatedByUserId: params.session.user.id,
          })
          .onConflictDoUpdate({
            target: roomUnitStates.roomUnitId,
            set: {
              occupancyStatus: "VACANT",
              housekeepingStatus: "DIRTY",
              changedAt: now,
              updatedByUserId: params.session.user.id,
            },
          });
      }
      await tx
        .insert(roomUnitStates)
        .values({
          roomUnitId: params.toRoomUnitId,
          occupancyStatus: inHouse ? "OCCUPIED" : "VACANT",
          housekeepingStatus: "INSPECTED",
          serviceabilityStatus: "IN_SERVICE",
          createdByUserId: params.session.user.id,
          updatedByUserId: params.session.user.id,
        })
        .onConflictDoUpdate({
          target: roomUnitStates.roomUnitId,
          set: {
            ...(inHouse ? { occupancyStatus: "OCCUPIED" } : {}),
            changedAt: now,
            updatedByUserId: params.session.user.id,
          },
        });
      if (
        params.priceTreatment !== "NO_CHANGE" &&
        params.priceAdjustmentIdr > 0
      ) {
        const [folio] = await tx
          .select({ id: folios.id })
          .from(folios)
          .where(eq(folios.reservationId, current.reservationId))
          .limit(1);
        if (!folio)
          throw new AppError(
            "CONFLICT",
            "Data tagihan booking tidak ditemukan",
          );
        await tx.insert(folioEntries).values({
          folioId: folio.id,
          entryType: params.priceTreatment === "CHARGE" ? "DEBIT" : "CREDIT",
          category: "ROOM_MOVE_ADJUSTMENT",
          description: params.reason,
          sourceType: "ROOM_MOVE",
          sourceId: move.id,
          reservationRoomId: current.reservationRoomId,
          roomUnitId: params.toRoomUnitId,
          serviceDate: params.effectiveOn,
          quantity: "1",
          unitAmountIdr: String(params.priceAdjustmentIdr),
          netAmountIdr: String(params.priceAdjustmentIdr),
          totalAmountIdr: String(params.priceAdjustmentIdr),
          pricingSnapshot: {
            priceTreatment: params.priceTreatment,
            incidentalNoCharge: params.incidentalNoCharge,
          },
          postedByUserId: params.session.user.id,
          idempotencyKey: `${params.idempotencyKey}:folio`,
        });
      }
      await recordAuditEvent(
        {
          propertyId: params.propertyId,
          actorUserId: params.session.user.id,
          actorType: "user",
          action: "ROOM_MOVED",
          targetType: "room_move",
          targetId: move.id,
          before: {
            roomUnitId: current.fromUnitId,
            roomTypeId: current.roomTypeId,
          },
          after: {
            roomUnitId: params.toRoomUnitId,
            roomTypeId: destinationType,
            priceTreatment: params.priceTreatment,
            priceAdjustmentIdr: params.priceAdjustmentIdr,
            incidentalNoCharge: params.incidentalNoCharge,
          },
          reason: params.reason,
          result: "SUCCESS",
        },
        tx,
      );
      return {
        resultType: "room_move",
        resultId: move.id,
        response: {
          roomMoveId: move.id,
          toAssignmentId: toAssignment.id,
          status: "APPLIED",
        },
      };
    },
  );
}
