"use client";

import { useEffect, useId, useMemo, useRef, useState } from "react";

import {
  parseQrisPayload,
  type QrisPayloadSummary,
} from "../../../src/modules/configuration/qris-payload";
import settingsStyles from "../settings-workspace.module.css";

type BarcodeDetectorLike = {
  detect(source: ImageBitmap): Promise<Array<{ rawValue: string }>>;
};
type BarcodeDetectorConstructor = new (options: {
  formats: string[];
}) => BarcodeDetectorLike;

export type QrisReadState =
  | { status: "idle" }
  | { status: "reading" }
  | { status: "unsupported" }
  | { status: "unreadable" }
  | { status: "read"; summary: QrisPayloadSummary };

/** Decode a QR image in the browser where the platform offers it. */
async function readQrisImage(file: File): Promise<QrisReadState> {
  const Detector = (
    globalThis as unknown as { BarcodeDetector?: BarcodeDetectorConstructor }
  ).BarcodeDetector;
  if (!Detector || typeof createImageBitmap !== "function") {
    return { status: "unsupported" };
  }
  try {
    const bitmap = await createImageBitmap(file);
    const codes = await new Detector({ formats: ["qr_code"] }).detect(bitmap);
    bitmap.close();
    const raw = codes[0]?.rawValue;
    if (!raw) return { status: "unreadable" };
    return { status: "read", summary: parseQrisPayload(raw) };
  } catch {
    return { status: "unsupported" };
  }
}

export default function PaymentQrisField({
  file,
  existingImageUrl,
  merchantName,
  onFile,
  onRead,
}: {
  file: File | null;
  existingImageUrl: string | null;
  merchantName: string;
  onFile: (file: File | null) => void;
  onRead: (state: QrisReadState) => void;
}) {
  const inputId = useId();
  const input = useRef<HTMLInputElement>(null);
  const [read, setRead] = useState<QrisReadState>({ status: "idle" });
  const previewUrl = useMemo(
    () => (file ? URL.createObjectURL(file) : null),
    [file],
  );

  useEffect(
    () => () => {
      if (previewUrl) URL.revokeObjectURL(previewUrl);
    },
    [previewUrl],
  );

  async function choose(next: File | null) {
    onFile(next);
    if (!next) {
      setRead({ status: "idle" });
      onRead({ status: "idle" });
      return;
    }
    setRead({ status: "reading" });
    const result = await readQrisImage(next);
    setRead(result);
    onRead(result);
  }

  const shownUrl = previewUrl ?? existingImageUrl;
  const summary = read.status === "read" ? read.summary : null;
  const nameMismatch =
    summary?.merchantName &&
    merchantName.trim() &&
    summary.merchantName.toUpperCase() !== merchantName.trim().toUpperCase();

  return (
    <div className={settingsStyles.qrisField}>
      <span id={`${inputId}-label`}>Gambar QRIS</span>
      <input
        ref={input}
        accept="image/png,image/jpeg"
        aria-labelledby={`${inputId}-label`}
        className={settingsStyles.qrisInput}
        id={inputId}
        onChange={(event) => void choose(event.target.files?.[0] ?? null)}
        type="file"
      />
      {shownUrl ? (
        <div className={settingsStyles.qrisPreview}>
          {/* eslint-disable-next-line @next/next/no-img-element -- local object URL or private API image */}
          <img alt="Pratinjau QRIS" src={shownUrl} />
          <div>
            {read.status === "reading" ? <p>Membaca QR…</p> : null}
            {summary?.isQris ? (
              <p className={settingsStyles.qrisOk}>QRIS valid terbaca</p>
            ) : null}
            {summary && !summary.isQris ? (
              <p className={settingsStyles.qrisWarn}>
                QR terbaca, tetapi bukan kode QRIS. Periksa kembali gambarnya.
              </p>
            ) : null}
            {read.status === "unreadable" ? (
              <p className={settingsStyles.qrisWarn}>
                QR belum terbaca. Gunakan gambar yang lebih jelas dan tidak
                terpotong.
              </p>
            ) : null}
            {summary?.merchantName ? (
              <p>Merchant di QR: {summary.merchantName}</p>
            ) : null}
            {summary?.nmid ? <p>NMID di QR: {summary.nmid}</p> : null}
            {summary?.isDynamic ? (
              <p className={settingsStyles.qrisWarn}>
                Ini QRIS dinamis. Untuk booking, gunakan QRIS statis dari
                aplikasi merchant.
              </p>
            ) : null}
            {nameMismatch ? (
              <p className={settingsStyles.qrisWarn}>
                Nama merchant berbeda dengan nama di QR.
              </p>
            ) : null}
            {!file && existingImageUrl ? <p>Gambar yang sedang aktif.</p> : null}
            <button
              className={settingsStyles.secondary}
              onClick={() => input.current?.click()}
              type="button"
            >
              Ganti gambar
            </button>
          </div>
        </div>
      ) : (
        <button
          className={settingsStyles.qrisDrop}
          onClick={() => input.current?.click()}
          type="button"
        >
          <strong>Unggah gambar QRIS</strong>
          <small>PNG atau JPG dari bank atau aplikasi merchant, maks 5 MB</small>
        </button>
      )}
    </div>
  );
}
