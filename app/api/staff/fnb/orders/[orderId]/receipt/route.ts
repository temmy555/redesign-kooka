import { NextResponse } from "next/server";
import { z } from "zod";

import { formatFnbThermalReceipt } from "../../../../../../../src/modules/commerce/fnb-receipt";
import { getStandaloneFoodInvoice } from "../../../../../../../src/modules/commerce/fnb-service";
import { AuthorizationError } from "../../../../../../../src/platform/authorization";
import { databaseDate } from "../../../../../../../src/platform/database-values";
import {
  AppError,
  toErrorResponse,
} from "../../../../../../../src/platform/errors";
import { getActivePropertyId } from "../../../../../../../src/platform/property";
import { requireCurrentSession } from "../../../../../../../src/platform/session";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function GET(
  _request: Request,
  { params }: { params: Promise<{ orderId: string }> },
) {
  try {
    const session = await requireCurrentSession();
    const propertyId = await getActivePropertyId();
    const { orderId } = await params;
    if (!z.string().uuid().safeParse(orderId).success)
      throw new AppError("VALIDATION_ERROR", "ID pesanan F&B tidak valid");
    const invoice = await getStandaloneFoodInvoice({
      propertyId,
      foodOrderId: orderId,
      session,
    });
    const receipt = formatFnbThermalReceipt({
      ...invoice,
      date: databaseDate(invoice.issuedAt),
    });
    return NextResponse.json(receipt, {
      headers: { "Cache-Control": "private, no-store" },
    });
  } catch (error) {
    if (error instanceof AuthorizationError)
      return NextResponse.json(
        { error: { message: "Akses cetak dibatasi." } },
        { status: 403 },
      );
    if (
      error instanceof Error &&
      error.message === "No authenticated staff session"
    )
      return NextResponse.json(
        { error: { message: "Silakan masuk kembali." } },
        { status: 401 },
      );
    const response = toErrorResponse(error);
    return NextResponse.json(response.body, { status: response.status });
  }
}
