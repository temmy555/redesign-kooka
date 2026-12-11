import { and, eq, isNull, ne } from "drizzle-orm";
import { NextResponse } from "next/server";
import { z } from "zod";

import { getDatabase } from "../../../../../src/db";
import {
  employeeProfiles,
  roles,
  userRoles,
  users,
} from "../../../../../src/db/schema";
import { AppError, toErrorResponse } from "../../../../../src/platform/errors";
import { recordAuditEvent } from "../../../../../src/platform/audit";
import {
  getAuth,
  getStaffProvisioningAuth,
} from "../../../../../src/platform/auth";
import { recordSecurityEvent } from "../../../../../src/platform/security-events";
import { getActivePropertyId } from "../../../../../src/platform/property";
import {
  AuthorizationError,
  requirePermission,
} from "../../../../../src/platform/authorization";
import { requireCurrentSession } from "../../../../../src/platform/session";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

const roleCodeSchema = z.string().trim().min(2).max(64).optional();

const createSchema = z.object({
  action: z.literal("CREATE_STAFF"),
  name: z.string().trim().min(2).max(160),
  email: z.email().max(320),
  password: z.string().min(12).max(128),
  employeeCode: z.string().trim().min(1).max(40),
  displayName: z.string().trim().max(160).optional(),
  roleCode: roleCodeSchema,
  reason: z.string().trim().min(3).max(500).default("Provisioning user"),
});

const updateSchema = z.object({
  action: z.literal("UPDATE_STAFF"),
  targetUserId: z.uuid(),
  name: z.string().trim().min(2).max(160),
  email: z.email().max(320),
  displayName: z.string().trim().max(160).optional(),
  employeeCode: z.string().trim().min(1).max(40),
  employmentStatus: z.enum(["ACTIVE", "INACTIVE"]),
  reason: z.string().trim().min(3).max(500).default("Perubahan data staf"),
});

const resetPasswordSchema = z.object({
  action: z.literal("RESET_STAFF_PASSWORD"),
  targetUserId: z.uuid(),
  password: z.string().min(12).max(128),
  reason: z.string().trim().min(3).max(500).default("Reset kata sandi staf"),
});

const bodySchema = z.discriminatedUnion("action", [
  createSchema,
  updateSchema,
  resetPasswordSchema,
]);

async function findStaffInProperty(targetUserId: string, propertyId: string) {
  const [staff] = await getDatabase()
    .select({ userId: employeeProfiles.userId })
    .from(employeeProfiles)
    .where(
      and(
        eq(employeeProfiles.userId, targetUserId),
        eq(employeeProfiles.propertyId, propertyId),
      ),
    )
    .limit(1);
  if (!staff) throw new AppError("VALIDATION_ERROR", "Staf tidak ditemukan.");
  return staff;
}

async function resetStaffPassword(params: {
  body: z.infer<typeof resetPasswordSchema>;
  propertyId: string;
  actorUserId: string;
}) {
  const { body, propertyId, actorUserId } = params;
  await findStaffInProperty(body.targetUserId, propertyId);
  const context = await getAuth().$context;
  const hash = await context.password.hash(body.password);
  await context.internalAdapter.updatePassword(body.targetUserId, hash);
  const self = body.targetUserId === actorUserId;
  // Staf lain dikeluarkan dari semua perangkat agar sandi lama tidak bisa
  // dipakai lewat sesi yang masih terbuka. Sesi Owner sendiri dipertahankan.
  if (!self) await context.internalAdapter.deleteUserSessions(body.targetUserId);
  await recordAuditEvent({
    propertyId,
    actorUserId,
    actorType: "user",
    action: "identity.staff.password.reset",
    targetType: "user",
    targetId: body.targetUserId,
    before: {},
    after: { sessionsRevoked: !self },
    reason: body.reason,
    result: "SUCCESS",
  });
  await recordSecurityEvent({
    actorUserId,
    category: "AUTH_PASSWORD_RESET_BY_ADMIN",
    result: "SUCCESS",
    targetType: "user",
    targetId: body.targetUserId,
  });
  return { userId: body.targetUserId, sessionsRevoked: !self };
}

async function updateStaff(params: {
  body: z.infer<typeof updateSchema>;
  propertyId: string;
  actorUserId: string;
}) {
  const { body, propertyId, actorUserId } = params;
  if (body.targetUserId === actorUserId && body.employmentStatus !== "ACTIVE")
    throw new AppError(
      "VALIDATION_ERROR",
      "Akun Anda sendiri tidak bisa dinonaktifkan.",
    );
  return getDatabase().transaction(async (tx) => {
    const [current] = await tx
      .select({
        profileId: employeeProfiles.id,
        name: users.name,
        email: users.email,
        displayName: employeeProfiles.displayName,
        employeeCode: employeeProfiles.employeeCode,
        employmentStatus: employeeProfiles.employmentStatus,
      })
      .from(employeeProfiles)
      .innerJoin(users, eq(users.id, employeeProfiles.userId))
      .where(
        and(
          eq(employeeProfiles.userId, body.targetUserId),
          eq(employeeProfiles.propertyId, propertyId),
        ),
      )
      .limit(1)
      .for("update");
    if (!current)
      throw new AppError("VALIDATION_ERROR", "Staf tidak ditemukan.");

    const [codeTaken] = await tx
      .select({ id: employeeProfiles.id })
      .from(employeeProfiles)
      .where(
        and(
          eq(employeeProfiles.propertyId, propertyId),
          eq(employeeProfiles.employeeCode, body.employeeCode),
          ne(employeeProfiles.id, current.profileId),
        ),
      )
      .limit(1);
    if (codeTaken)
      throw new AppError(
        "CONFLICT",
        `Kode staf ${body.employeeCode} sudah dipakai staf lain.`,
      );

    const emailNormalized = normalizeEmail(body.email);
    const [emailTaken] = await tx
      .select({ id: users.id })
      .from(users)
      .where(
        and(
          eq(users.emailNormalized, emailNormalized),
          ne(users.id, body.targetUserId),
        ),
      )
      .limit(1);
    if (emailTaken)
      throw new AppError(
        "CONFLICT",
        "Email ini sudah dipakai akun lain.",
      );

    const now = new Date();
    const displayName = body.displayName?.trim() || body.name;
    await tx
      .update(users)
      .set({
        name: body.name,
        // Better Auth mencari akun lewat email huruf kecil.
        email: emailNormalized,
        emailNormalized,
        updatedAt: now,
        updatedByUserId: actorUserId,
      })
      .where(eq(users.id, body.targetUserId));
    await tx
      .update(employeeProfiles)
      .set({
        displayName,
        employeeCode: body.employeeCode,
        employmentStatus: body.employmentStatus,
        updatedAt: now,
        updatedByUserId: actorUserId,
      })
      .where(eq(employeeProfiles.id, current.profileId));

    await recordAuditEvent(
      {
        propertyId,
        actorUserId,
        actorType: "user",
        action: "identity.staff.update",
        targetType: "user",
        targetId: body.targetUserId,
        before: {
          name: current.name,
          email: current.email,
          displayName: current.displayName,
          employeeCode: current.employeeCode,
          employmentStatus: current.employmentStatus,
        },
        after: {
          name: body.name,
          email: emailNormalized,
          displayName,
          employeeCode: body.employeeCode,
          employmentStatus: body.employmentStatus,
        },
        reason: body.reason,
        result: "SUCCESS",
      },
      tx,
    );
    return { userId: body.targetUserId };
  });
}

function normalizeEmail(value: string) {
  return value.trim().toLowerCase();
}

function isSameUserProfileConflict(
  existingProfile: { propertyId: string | null } | undefined | null,
  propertyId: string,
) {
  if (!existingProfile?.propertyId) return false;
  return existingProfile.propertyId !== propertyId;
}

function failure(error: unknown) {
  if (error instanceof z.ZodError)
    return NextResponse.json({ error: "invalid_request" }, { status: 400 });
  if (error instanceof AuthorizationError)
    return NextResponse.json({ error: "forbidden" }, { status: 403 });
  if (
    error instanceof AppError &&
    ["VALIDATION_ERROR", "CONFLICT", "INTERNAL_ERROR"].includes(error.code)
  ) {
    const response = toErrorResponse(error);
    return NextResponse.json(response.body, { status: response.status });
  }
  if (
    error instanceof Error &&
    error.message === "No authenticated staff session"
  ) {
    return NextResponse.json({ error: "unauthenticated" }, { status: 401 });
  }
  const response = toErrorResponse(
    error instanceof AppError
      ? error
      : new AppError("INTERNAL_ERROR", "An unexpected error occurred"),
  );
  return NextResponse.json(response.body, { status: response.status });
}

export async function POST(request: Request) {
  try {
    const session = await requireCurrentSession();
    const propertyId = await getActivePropertyId();
    await requirePermission(session, propertyId, "identity.employee.manage");

    const parsed = bodySchema.parse(await request.json());
    if (parsed.action === "UPDATE_STAFF") {
      const result = await updateStaff({
        body: parsed,
        propertyId,
        actorUserId: session.user.id,
      });
      return NextResponse.json({ status: "updated", ...result });
    }
    if (parsed.action === "RESET_STAFF_PASSWORD") {
      const result = await resetStaffPassword({
        body: parsed,
        propertyId,
        actorUserId: session.user.id,
      });
      return NextResponse.json({ status: "password_reset", ...result });
    }
    const body = parsed;
    const emailNormalized = normalizeEmail(body.email);

    const db = getDatabase();

    const [existingUser] = await db
      .select({ id: users.id, status: users.status })
      .from(users)
      .where(eq(users.emailNormalized, emailNormalized))
      .limit(1);

    let userId: string;
    if (existingUser) {
      if (existingUser.status !== "ACTIVE") {
        throw new AppError(
          "CONFLICT",
          "Akun dengan email ini tidak aktif dan tidak bisa dipakai lagi",
        );
      }
      userId = existingUser.id;
    } else {
      await getStaffProvisioningAuth().api.signUpEmail({
        body: {
          name: body.name,
          email: body.email,
          emailNormalized,
          password: body.password,
        } as never,
      });

      const [createdUser] = await db
        .select({ id: users.id, status: users.status })
        .from(users)
        .where(eq(users.emailNormalized, emailNormalized))
        .limit(1);
      if (!createdUser) throw new Error("Staff account provisioning failed");
      userId = createdUser.id;
    }

    const result = await db.transaction(async (tx) => {
      const [existingProfile] = await tx
        .select({
          id: employeeProfiles.id,
          propertyId: employeeProfiles.propertyId,
        })
        .from(employeeProfiles)
        .where(eq(employeeProfiles.userId, userId))
        .limit(1);

      if (existingProfile) {
        if (isSameUserProfileConflict(existingProfile, propertyId))
          throw new AppError(
            "CONFLICT",
            "Pengguna ini sudah terikat ke properti lain.",
          );
        throw new AppError(
          "CONFLICT",
          "Pengguna ini sudah terdaftar sebagai staf.",
        );
      }

      await tx.insert(employeeProfiles).values({
        userId,
        propertyId,
        employeeCode: body.employeeCode,
        displayName: body.displayName?.trim() || body.name,
        employmentStatus: "ACTIVE",
        defaultAttendanceMode: "FREE",
        createdByUserId: session.user.id,
      });

      let roleAssigned = false;
      if (body.roleCode) {
        await requirePermission(session, propertyId, "identity.role.manage");
        const [roleRow] = await tx
          .select({ id: roles.id })
          .from(roles)
          .where(and(eq(roles.code, body.roleCode), eq(roles.status, "ACTIVE")))
          .limit(1);
        if (!roleRow)
          throw new AppError("VALIDATION_ERROR", "Role tidak valid");
        const [activeRole] = await tx
          .select({ roleId: userRoles.roleId })
          .from(userRoles)
          .where(
            and(
              eq(userRoles.userId, userId),
              eq(userRoles.propertyId, propertyId),
              eq(userRoles.roleId, roleRow.id),
              isNull(userRoles.effectiveTo),
            ),
          )
          .limit(1);
        if (activeRole) {
          throw new AppError(
            "CONFLICT",
            `Staf sudah memiliki role ${body.roleCode}.`,
          );
        }
        await tx.insert(userRoles).values({
          userId,
          roleId: roleRow.id,
          propertyId,
          effectiveFrom: new Date(),
          grantedByUserId: session.user.id,
        });
        roleAssigned = true;
      }

      await recordAuditEvent(
        {
          propertyId,
          actorUserId: session.user.id,
          actorType: "user",
          action: "identity.staff.create",
          targetType: "user",
          targetId: userId,
          before: {},
          after: {
            email: emailNormalized,
            name: body.name,
            employeeCode: body.employeeCode,
            roleCode: body.roleCode ?? null,
            roleAssigned,
          },
          reason: body.reason,
          result: "SUCCESS",
        },
        tx,
      );

      return { userId, roleAssigned };
    });

    return NextResponse.json({ status: "created", ...result }, { status: 201 });
  } catch (error) {
    return failure(error);
  }
}
