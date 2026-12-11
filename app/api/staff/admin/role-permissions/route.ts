import { NextResponse } from "next/server";
import { z } from "zod";

import {
  getRolePermissionMatrix,
  updateRolePermissions,
} from "../../../../../src/modules/identity/role-permission-service";
import { AuthorizationError } from "../../../../../src/platform/authorization";
import { AppError, toErrorResponse } from "../../../../../src/platform/errors";
import { getActivePropertyId } from "../../../../../src/platform/property";
import { requireCurrentSession } from "../../../../../src/platform/session";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

const permissionCode = z.string().trim().min(3).max(120);
const schema = z.object({
  action: z.literal("SET_ROLE_PERMISSIONS"),
  roleCode: z.string().trim().min(2).max(64),
  permissionCodes: z.array(permissionCode).max(500),
  expectedPermissionCodes: z.array(permissionCode).max(500),
  reason: z.string().trim().min(3).max(500).default("Perubahan hak akses role"),
});

function failure(error: unknown) {
  if (error instanceof AuthorizationError)
    return NextResponse.json(
      { error: { code: "FORBIDDEN", message: "Forbidden" } },
      { status: 403 },
    );
  if (
    error instanceof Error &&
    error.message === "No authenticated staff session"
  )
    return NextResponse.json(
      { error: { code: "UNAUTHORIZED", message: "Unauthenticated" } },
      { status: 401 },
    );
  const response = toErrorResponse(
    error instanceof z.ZodError
      ? new AppError("VALIDATION_ERROR", "Permintaan perubahan akses tidak valid")
      : error,
  );
  return NextResponse.json(response.body, { status: response.status });
}

async function context() {
  return {
    session: await requireCurrentSession(),
    propertyId: await getActivePropertyId(),
  };
}

export async function GET() {
  try {
    return NextResponse.json(await getRolePermissionMatrix(await context()));
  } catch (error) {
    return failure(error);
  }
}

export async function POST(request: Request) {
  try {
    const requestContext = await context();
    const body = schema.parse(await request.json());
    return NextResponse.json(
      await updateRolePermissions({
        ...requestContext,
        roleCode: body.roleCode,
        permissionCodes: body.permissionCodes,
        expectedPermissionCodes: body.expectedPermissionCodes,
        reason: body.reason,
      }),
    );
  } catch (error) {
    return failure(error);
  }
}
