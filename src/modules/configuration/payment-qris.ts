import "server-only";

import { and, eq, inArray } from "drizzle-orm";

import { getDatabase } from "../../db";
import { paymentInstructionVersions } from "../../db/schema";
import { requirePermission } from "../../platform/authorization";
import { AppError } from "../../platform/errors";
import {
  noopMalwareScanner,
  purgeStoredFile,
  readPublicStoredFile,
  runMalwareScan,
  saveStoredFile,
} from "../../platform/file-storage";
import type { StaffSession } from "./contracts";

const QRIS_MIME_TYPES = new Set(["image/png", "image/jpeg"]);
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
  mimeType: string;
  bytes: Buffer;
}) {
  await requirePermission(
    params.session,
    params.propertyId,
    "commercial.manage",
  );
  if (!QRIS_MIME_TYPES.has(params.mimeType)) {
    throw new AppError("VALIDATION_ERROR", "Gunakan gambar PNG atau JPG.");
  }
  if (params.bytes.byteLength > QRIS_MAX_BYTES) {
    throw new AppError("VALIDATION_ERROR", "Ukuran gambar QRIS maksimal 5 MB.");
  }
  const file = await saveStoredFile({
    propertyId: params.propertyId,
    mimeType: params.mimeType,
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
 * Public delivery of a QRIS image by payment instruction version. Old
 * bookings keep the version they were offered, so a retired version still
 * serves its image; drafts that were never approved do not.
 */
export async function readPaymentQrisImage(versionId: string) {
  const [version] = await getDatabase()
    .select({
      qrisFileId: paymentInstructionVersions.qrisFileId,
    })
    .from(paymentInstructionVersions)
    .where(
      and(
        eq(paymentInstructionVersions.id, versionId),
        eq(paymentInstructionVersions.method, "QRIS"),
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
