import "server-only";

import { and, eq, sql } from "drizzle-orm";

import { bookingVoucherRedemptions, bookingVouchers } from "../../db/schema";
import { toJakartaDateString } from "../../platform/clock";
import { AppError } from "../../platform/errors";
import type { IdempotencyTransaction } from "../../platform/idempotency";

export function normalizeVoucherCode(code: string) {
  return code.trim().toUpperCase();
}

export async function requireAvailableVoucher(
  tx: IdempotencyTransaction,
  propertyId: string,
  lookup: { code: string } | { id: string },
  language: string,
) {
  const query = tx
    .select()
    .from(bookingVouchers)
    .where(
      and(
        eq(bookingVouchers.propertyId, propertyId),
        "code" in lookup
          ? eq(bookingVouchers.code, normalizeVoucherCode(lookup.code))
          : eq(bookingVouchers.id, lookup.id),
      ),
    )
    .limit(1);
  // Only reservation creation serializes on the voucher. A quote never claims quota.
  const [voucher] = "id" in lookup ? await query.for("update") : await query;
  const indonesian = language === "id";
  const today = toJakartaDateString();
  if (!voucher || !voucher.enabled || voucher.startsOn > today) {
    throw new AppError(
      "CONFLICT",
      indonesian
        ? "Kode voucher tidak ditemukan atau belum aktif."
        : "This discount code was not found or is inactive.",
    );
  }
  if (voucher.endsOn < today) {
    throw new AppError(
      "CONFLICT",
      indonesian
        ? "Voucher sudah kedaluwarsa."
        : "This discount code has expired.",
    );
  }
  const [usage] = await tx
    .select({ count: sql<number>`count(*)::int` })
    .from(bookingVoucherRedemptions)
    .where(
      and(
        eq(bookingVoucherRedemptions.voucherId, voucher.id),
        sql`${bookingVoucherRedemptions.status} in ('HELD', 'USED')`,
      ),
    );
  if ((usage?.count ?? 0) >= voucher.quota) {
    throw new AppError(
      "CONFLICT",
      indonesian
        ? "Kuota voucher sudah habis atau sedang ditahan."
        : "This discount code is fully used or reserved.",
    );
  }
  return voucher;
}
