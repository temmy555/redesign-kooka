import { NextResponse } from "next/server";

import { getDatabase } from "../../../../src/db";
import {
  resolveActivePaymentInstructions,
  toPublicPaymentInstruction,
} from "../../../../src/modules/booking/payment-instructions";
import { toErrorResponse } from "../../../../src/platform/errors";
import { getActivePropertyId } from "../../../../src/platform/property";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function GET(request: Request) {
  const headers = { "cache-control": "no-store" };
  try {
    const locale = new URL(request.url).searchParams.get("locale") === "en" ? "en" : "id";
    const rows = await resolveActivePaymentInstructions(getDatabase(), await getActivePropertyId());
    const instructions = rows
      .filter((row) => row.method === "QRIS")
      .map((row) => toPublicPaymentInstruction(row, locale, () => ""));
    return NextResponse.json({ instructions }, { headers });
  } catch (error) {
    const response = toErrorResponse(error);
    return NextResponse.json(response.body, { status: response.status, headers });
  }
}
