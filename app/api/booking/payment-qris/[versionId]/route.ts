import { NextResponse } from "next/server";
import { z } from "zod";

import { readPaymentQrisImage } from "../../../../../src/modules/configuration/payment-qris";
import { AppError, toErrorResponse } from "../../../../../src/platform/errors";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function GET(
  _request: Request,
  context: { params: Promise<{ versionId: string }> },
) {
  try {
    const { versionId } = await context.params;
    if (!z.string().uuid().safeParse(versionId).success) {
      throw new AppError("NOT_FOUND", "QRIS image not found");
    }
    const { file, bytes } = await readPaymentQrisImage(versionId);
    return new NextResponse(new Uint8Array(bytes), {
      headers: {
        "content-type": file.mimeType,
        "content-length": String(bytes.byteLength),
        "content-disposition": `inline; filename="KOOKA-QRIS${file.mimeType === "image/png" ? ".png" : ".jpg"}"`,
        "cache-control": "no-store",
        "x-content-type-options": "nosniff",
      },
    });
  } catch (error) {
    const response = toErrorResponse(error);
    return NextResponse.json(response.body, {
      status: response.status,
      headers: { "cache-control": "no-store" },
    });
  }
}
