import { NextResponse } from "next/server";

import { uploadPaymentQrisImage } from "../../../../../src/modules/configuration/payment-qris";
import { AuthorizationError } from "../../../../../src/platform/authorization";
import { AppError, toErrorResponse } from "../../../../../src/platform/errors";
import { InvalidFileError } from "../../../../../src/platform/file-storage";
import { getActivePropertyId } from "../../../../../src/platform/property";
import { requireCurrentSession } from "../../../../../src/platform/session";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function POST(request: Request) {
  try {
    const session = await requireCurrentSession();
    const propertyId = await getActivePropertyId();
    const form = await request.formData();
    const file = form.get("file");
    if (!(file instanceof File)) {
      throw new AppError("VALIDATION_ERROR", "Pilih gambar QRIS.");
    }
    return NextResponse.json(
      await uploadPaymentQrisImage({
        session,
        propertyId,
        originalName: file.name,
        mimeType: file.type,
        bytes: Buffer.from(await file.arrayBuffer()),
      }),
      { status: 201 },
    );
  } catch (error) {
    if (error instanceof AuthorizationError) {
      return NextResponse.json(
        { error: { code: "FORBIDDEN", message: "Forbidden" } },
        { status: 403 },
      );
    }
    const response = toErrorResponse(
      error instanceof InvalidFileError
        ? new AppError("VALIDATION_ERROR", "Gambar QRIS tidak valid.")
        : error,
    );
    return NextResponse.json(response.body, { status: response.status });
  }
}
