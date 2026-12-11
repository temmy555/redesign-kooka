"use client";

import { type ReactNode, useId, useState } from "react";

export type GuestPaymentInstruction = {
  paymentInstructionVersionId?: string;
  method?: "BANK_TRANSFER" | "QRIS";
  bankName: string;
  accountHolder: string;
  accountNumber: string;
  accountNumberLast4?: string;
  qrisNmid?: string | null;
  qrisImageUrl?: string | null;
  instruction: string;
};

export function isQrisInstruction(instruction: GuestPaymentInstruction) {
  return instruction.method === "QRIS" && Boolean(instruction.qrisImageUrl);
}

type Method = "BANK_TRANSFER" | "QRIS";

/**
 * Bank transfer and QRIS side by side on the guest pages. When only one kind
 * is configured the tabs disappear and that panel is shown directly.
 */
export default function PaymentMethodTabs({
  instructions,
  amountLabel,
  bookingCode,
  locale,
  renderBankList,
}: {
  instructions: GuestPaymentInstruction[];
  amountLabel: string;
  bookingCode: string;
  locale: "id" | "en";
  renderBankList: (banks: GuestPaymentInstruction[]) => ReactNode;
}) {
  const tabsId = useId();
  const banks = instructions.filter((item) => !isQrisInstruction(item));
  const qris = instructions.filter(isQrisInstruction);
  const [method, setMethod] = useState<Method>(
    banks.length ? "BANK_TRANSFER" : "QRIS",
  );
  const id = locale === "id";

  if (!qris.length) return <>{renderBankList(banks)}</>;

  const tabs: Array<[Method, string, string]> = [];
  if (banks.length)
    tabs.push([
      "BANK_TRANSFER",
      id ? "Transfer bank" : "Bank transfer",
      banks.map((bank) => bank.bankName).join(", "),
    ]);
  tabs.push([
    "QRIS",
    "QRIS",
    id ? "Semua bank & e-wallet" : "All banks & e-wallets",
  ]);
  const active = tabs.some(([value]) => value === method) ? method : tabs[0][0];

  return (
    <div className="payment-methods">
      {tabs.length > 1 ? (
        <>
          <p className="transfer-choice-label">
            {id
              ? "Pilih cara pembayaran:"
              : "Choose how you would like to pay:"}
          </p>
          <div
            aria-label={id ? "Metode pembayaran" : "Payment method"}
            className="payment-method-tabs"
            role="tablist"
          >
            {tabs.map(([value, label, hint]) => (
              <button
                aria-controls={`${tabsId}-${value}`}
                aria-selected={active === value}
                id={`${tabsId}-${value}-tab`}
                key={value}
                onClick={() => setMethod(value)}
                role="tab"
                type="button"
              >
                <strong>{label}</strong>
                <span>{hint}</span>
              </button>
            ))}
          </div>
        </>
      ) : null}
      {active === "BANK_TRANSFER" ? (
        <div
          aria-labelledby={`${tabsId}-BANK_TRANSFER-tab`}
          id={`${tabsId}-BANK_TRANSFER`}
          role={tabs.length > 1 ? "tabpanel" : undefined}
        >
          {renderBankList(banks)}
        </div>
      ) : (
        <div
          aria-labelledby={`${tabsId}-QRIS-tab`}
          id={`${tabsId}-QRIS`}
          role={tabs.length > 1 ? "tabpanel" : undefined}
        >
          {qris.map((item, index) => (
            <QrisPanel
              amountLabel={amountLabel}
              bookingCode={bookingCode}
              item={item}
              key={`${item.paymentInstructionVersionId ?? index}`}
              locale={locale}
            />
          ))}
        </div>
      )}
    </div>
  );
}

function QrisPanel({
  item,
  amountLabel,
  bookingCode,
  locale,
}: {
  item: GuestPaymentInstruction;
  amountLabel: string;
  bookingCode: string;
  locale: "id" | "en";
}) {
  const id = locale === "id";
  const [saveError, setSaveError] = useState(false);
  const imageUrl = String(item.qrisImageUrl);
  const fileName = `KOOKA-QRIS-${bookingCode}.png`;

  async function save() {
    setSaveError(false);
    try {
      const response = await fetch(imageUrl);
      if (!response.ok) throw new Error("QR image unavailable");
      const blob = await response.blob();
      const file = new File([blob], fileName, { type: blob.type });
      const nav = navigator as Navigator & {
        canShare?: (data: { files: File[] }) => boolean;
      };
      if (
        window.matchMedia("(pointer: coarse)").matches &&
        nav.canShare?.({ files: [file] })
      ) {
        await nav.share({ files: [file] });
        return;
      }
      const url = URL.createObjectURL(blob);
      const link = document.createElement("a");
      link.href = url;
      link.download = fileName;
      document.body.append(link);
      link.click();
      link.remove();
      window.setTimeout(() => URL.revokeObjectURL(url), 1_000);
    } catch (error) {
      if (error instanceof DOMException && error.name === "AbortError") return;
      setSaveError(true);
    }
  }

  return (
    <div className="qris-panel">
      <figure className="qris-code">
        {/* eslint-disable-next-line @next/next/no-img-element -- QRIS image must stay pixel-exact for scanning */}
        <img
          alt={id ? `Kode QRIS ${item.accountHolder}` : `QRIS code for ${item.accountHolder}`}
          src={imageUrl}
        />
      </figure>
      <div className="qris-details">
        <div>
          <small>Merchant</small>
          <strong>{item.accountHolder}</strong>
          {item.qrisNmid ? <span>NMID {item.qrisNmid}</span> : null}
        </div>
        <div className="qris-amount">
          <small>
            {id ? "Masukkan nominal ini saat membayar" : "Enter this amount when paying"}
          </small>
          <strong>{amountLabel}</strong>
        </div>
        <p>
          {id
            ? "Pindai dengan aplikasi bank atau e-wallet yang mendukung QRIS. Membayar dari ponsel ini? Simpan gambar QR, lalu buka dari menu scan di aplikasi pembayaran Anda."
            : "Scan with any banking or e-wallet app that supports QRIS. Paying from this phone? Save the QR image, then open it from the scan menu in your payment app."}
        </p>
        <button className="qris-save" onClick={() => void save()} type="button">
          <svg
            aria-hidden="true"
            fill="none"
            height="16"
            stroke="currentColor"
            strokeLinecap="round"
            strokeLinejoin="round"
            strokeWidth="2"
            viewBox="0 0 24 24"
            width="16"
          >
            <path d="M12 3v12" />
            <path d="M7 10l5 5 5-5" />
            <path d="M4 20h16" />
          </svg>
          {id ? "Simpan gambar QR" : "Save QR image"}
        </button>
        {saveError ? (
          <small className="qris-error" role="alert">
            {id
              ? "Gambar belum dapat disimpan. Tekan lama gambar QR untuk menyimpannya."
              : "The image could not be saved. Long-press the QR image to save it."}
          </small>
        ) : null}
      </div>
    </div>
  );
}
