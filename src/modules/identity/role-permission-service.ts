import "server-only";

import { and, asc, eq, gt, inArray, isNull, or } from "drizzle-orm";

import { getDatabase } from "../../db";
import { permissions, rolePermissions, roles, userRoles } from "../../db/schema";
import { recordAuditEvent } from "../../platform/audit";
import { requirePermission } from "../../platform/authorization";
import { AppError } from "../../platform/errors";
import { lockedRoleCodes } from "./access-catalog";

type StaffSession = { user: { id: string } };

export async function getRolePermissionMatrix(params: {
  propertyId: string;
  session: StaffSession;
}) {
  await requirePermission(
    params.session,
    params.propertyId,
    "identity.permission.manage",
  );
  const db = getDatabase();
  const [roleRows, permissionRows, grantRows, memberRows] = await Promise.all([
    db
      .select({
        id: roles.id,
        code: roles.code,
        name: roles.name,
        description: roles.description,
      })
      .from(roles)
      .where(eq(roles.status, "ACTIVE"))
      .orderBy(asc(roles.createdAt)),
    db
      .select({
        code: permissions.code,
        module: permissions.module,
        description: permissions.description,
        sensitive: permissions.sensitive,
      })
      .from(permissions)
      .orderBy(asc(permissions.code)),
    db
      .select({ roleId: rolePermissions.roleId, code: permissions.code })
      .from(rolePermissions)
      .innerJoin(permissions, eq(permissions.id, rolePermissions.permissionId)),
    db
      .select({ roleId: userRoles.roleId, userId: userRoles.userId })
      .from(userRoles)
      .where(
        and(
          eq(userRoles.propertyId, params.propertyId),
          or(isNull(userRoles.effectiveTo), gt(userRoles.effectiveTo, new Date())),
        ),
      ),
  ]);
  return {
    permissions: permissionRows,
    roles: roleRows.map((role) => ({
      ...role,
      locked: lockedRoleCodes.has(role.code),
      permissionCodes: grantRows
        .filter((grant) => grant.roleId === role.id)
        .map((grant) => grant.code)
        .sort(),
      memberCount: new Set(
        memberRows
          .filter((member) => member.roleId === role.id)
          .map((member) => member.userId),
      ).size,
    })),
  };
}

function sameSet(left: Iterable<string>, right: Iterable<string>) {
  const a = new Set(left);
  const b = new Set(right);
  return a.size === b.size && [...a].every((code) => b.has(code));
}

export async function updateRolePermissions(params: {
  propertyId: string;
  session: StaffSession;
  roleCode: string;
  permissionCodes: string[];
  expectedPermissionCodes: string[];
  reason: string;
}) {
  await requirePermission(
    params.session,
    params.propertyId,
    "identity.permission.manage",
  );
  if (lockedRoleCodes.has(params.roleCode))
    throw new AppError(
      "VALIDATION_ERROR",
      "Akses Owner terkunci dan tidak dapat diubah.",
    );
  const desired = new Set(params.permissionCodes);

  return getDatabase().transaction(async (tx) => {
    const [role] = await tx
      .select({ id: roles.id, code: roles.code, name: roles.name })
      .from(roles)
      .where(and(eq(roles.code, params.roleCode), eq(roles.status, "ACTIVE")))
      .limit(1)
      .for("update");
    if (!role) throw new AppError("VALIDATION_ERROR", "Role tidak ditemukan.");

    const known = desired.size
      ? await tx
          .select({ id: permissions.id, code: permissions.code })
          .from(permissions)
          .where(inArray(permissions.code, [...desired]))
      : [];
    if (known.length !== desired.size)
      throw new AppError("VALIDATION_ERROR", "Ada kode izin yang tidak dikenal.");

    const current = await tx
      .select({ id: permissions.id, code: permissions.code })
      .from(rolePermissions)
      .innerJoin(permissions, eq(permissions.id, rolePermissions.permissionId))
      .where(eq(rolePermissions.roleId, role.id));
    const currentCodes = current.map((row) => row.code);
    if (!sameSet(currentCodes, params.expectedPermissionCodes))
      throw new AppError(
        "CONFLICT",
        "Akses role ini baru saja diubah orang lain. Muat ulang data lalu coba lagi.",
      );

    const added = known.filter((row) => !currentCodes.includes(row.code));
    const removed = current.filter((row) => !desired.has(row.code));
    if (!added.length && !removed.length)
      return { roleCode: role.code, added: [], removed: [] };

    if (removed.length)
      await tx.delete(rolePermissions).where(
        and(
          eq(rolePermissions.roleId, role.id),
          inArray(
            rolePermissions.permissionId,
            removed.map((row) => row.id),
          ),
        ),
      );
    if (added.length)
      await tx
        .insert(rolePermissions)
        .values(
          added.map((row) => ({
            roleId: role.id,
            permissionId: row.id,
            createdByUserId: params.session.user.id,
          })),
        )
        .onConflictDoNothing();

    const result = {
      roleCode: role.code,
      added: added.map((row) => row.code).sort(),
      removed: removed.map((row) => row.code).sort(),
    };
    await recordAuditEvent(
      {
        propertyId: params.propertyId,
        actorUserId: params.session.user.id,
        actorType: "user",
        action: "identity.role_permission.update",
        targetType: "role",
        targetId: role.id,
        before: { roleCode: role.code, permissionCodes: currentCodes.sort() },
        after: {
          roleCode: role.code,
          added: result.added,
          removed: result.removed,
        },
        reason: params.reason,
        result: "SUCCESS",
      },
      tx,
    );
    return result;
  });
}
