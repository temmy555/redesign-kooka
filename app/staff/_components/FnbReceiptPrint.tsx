"use client";

import { useEffect, useState } from "react";

import pos from "../fnb-pos.module.css";
import FnbDialog from "./FnbDialog";

const rawBtPackage = "ru.a402d.rawbtprinter";
const rawBtStore = `https://play.google.com/store/apps/details?id=${rawBtPackage}`;

export default function FnbReceiptPrint({
  orderId,
  onClose,
}: {
  orderId: string;
  onClose: () => void;
}) {
  const [receipt, setReceipt] = useState<{
    preview: string;
    base64: string;
  } | null>(null);
  const [error, setError] = useState("");

  useEffect(() => {
    const controller = new AbortController();
    void fetch(`/api/staff/fnb/orders/${orderId}/receipt`, {
      cache: "no-store",
      signal: controller.signal,
    })
      .then(async (response) => {
        const result = await response.json().catch(() => null);
        if (!response.ok || !result)
          throw new Error(
            result?.error?.message ?? "Unable to load the receipt.",
          );
        setReceipt(result);
      })
      .catch((failure: unknown) => {
        if (!controller.signal.aborted)
          setError(
            failure instanceof Error
              ? failure.message
              : "Unable to load the receipt.",
          );
      });
    return () => controller.abort();
  }, [orderId]);

  return (
    <FnbDialog onClose={onClose} title="Receipt Preview (58 mm)">
      {!receipt && !error ? <p role="status">Preparing the receipt…</p> : null}
      {error ? <p role="alert">{error}</p> : null}
      {receipt ? (
        <>
          <pre className={pos.receiptPreview}>{receipt.preview}</pre>
          <div className={pos.receiptActions}>
            <a
              className={pos.save}
              href={`intent:base64,${receipt.base64}#Intent;scheme=rawbt;package=${rawBtPackage};S.browser_fallback_url=${encodeURIComponent(rawBtStore)};end;`}
            >
              Cetak Nota
            </a>
            <a
              className={pos.printButton}
              href={`/api/staff/fnb/orders/${orderId}/invoice`}
              rel="noreferrer"
              target="_blank"
            >
              PDF Invoice
            </a>
          </div>
        </>
      ) : null}
    </FnbDialog>
  );
}
