import "server-only";

import { and, eq, gt, inArray, isNull, lte, or } from "drizzle-orm";

import { getDatabase } from "../../db";
import { paymentInstructionVersions } from "../../db/schema";
import { requirePermission } from "../../platform/authorization";
import { AppError } from "../../platform/errors";
import {
  detectPngOrJpegMimeType,
  noopMalwareScanner,
  purgeStoredFile,
  readPublicStoredFile,
  runMalwareScan,
  saveStoredFile,
} from "../../platform/file-storage";
import type { StaffSession } from "./contracts";

const QRIS_MAX_BYTES = 5 * 1024 * 1024;

/**
 * Stores the QRIS image an Owner uploads in Pengaturan → Metode pembayaran.
 * The image is public by nature (every guest sees it after booking), so it is
 * classified as public content, but it is only served through a payment
 * instruction version that references it.
 */
export async function uploadPaymentQrisImage(params: {
  session: StaffSession;
  propertyId: string;
  originalName?: string | null;
  bytes: Buffer;
}) {
  await requirePermission(
    params.session,
    params.propertyId,
    "commercial.manage",
  );
  if (params.bytes.byteLength > QRIS_MAX_BYTES) {
    throw new AppError("VALIDATION_ERROR", "Ukuran gambar QRIS maksimal 5 MB.");
  }
  const mimeType = detectPngOrJpegMimeType(params.bytes);
  if (!mimeType) {
    throw new AppError("VALIDATION_ERROR", "Gunakan gambar PNG atau JPG.");
  }
  const file = await saveStoredFile({
    propertyId: params.propertyId,
    mimeType,
    bytes: params.bytes,
    originalName: params.originalName ?? null,
    classification: "PUBLIC_CONTENT",
    purpose: "PAYMENT_QRIS",
    retentionCategory: "PAYMENT_QRIS_IMAGE",
    actorUserId: params.session.user.id,
  });
  const scanStatus = await runMalwareScan(file.id, noopMalwareScanner);
  if (scanStatus !== "CLEAN") {
    await purgeStoredFile(file.id, params.session.user.id).catch(
      () => undefined,
    );
    throw new AppError("CONFLICT", "Gambar QRIS tidak lolos pemeriksaan file.");
  }
  return { fileId: file.id };
}

/**
 * Only currently effective QRIS versions may be used to collect payment.
 */
export async function readPaymentQrisImage(versionId: string) {
  const now = new Date();
  const [version] = await getDatabase()
    .select({
      qrisFileId: paymentInstructionVersions.qrisFileId,
    })
    .from(paymentInstructionVersions)
    .where(
      and(
        eq(paymentInstructionVersions.id, versionId),
        eq(paymentInstructionVersions.method, "QRIS"),
        inArray(paymentInstructionVersions.lifecycleStatus, ["ACTIVE", "SCHEDULED"]),
        lte(paymentInstructionVersions.effectiveFrom, now),
        or(
          isNull(paymentInstructionVersions.effectiveTo),
          gt(paymentInstructionVersions.effectiveTo, now),
        ),
        inArray(paymentInstructionVersions.approvalStatus, [
          "APPROVED",
          "NOT_REQUIRED",
        ]),
      ),
    )
    .limit(1);
  if (!version?.qrisFileId) {
    throw new AppError("NOT_FOUND", "QRIS image not found");
  }
  return readPublicStoredFile(version.qrisFileId, "PAYMENT_QRIS");
}

export function paymentQrisImageUrl(versionId: string) {
  return `/api/booking/payment-qris/${versionId}`;
}
