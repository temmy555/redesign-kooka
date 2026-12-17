"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";

import styles from "../stay-extension.module.css";
import { DateField, MoneyInput, nextDate } from "./FormControls";

type Mutate = (
  endpoint: string,
  body: Record<string, unknown>,
  key?: string,
) => Promise<Record<string, unknown>>;

export type ExtensionBooking = {
  id: string;
  bookingCode: string;
  bookerName: string;
  rooms: Array<{
    reservationRoomId: string;
    roomNumber: string | null;
    roomTypeId: string;
    checkoutDate: string;
    stayStatus: string | null;
    lineStatus: string;
  }>;
};

type PreviewRoom = {
  reservationRoomId: string;
  roomNumber: string;
  roomTypeId: string;
  currentCheckoutDate: string;
  extraDates: string[];
  conflictFrom: string | null;
  nightly: Array<{ stayDate: string; totalIdr: number }> | null;
  spare: Array<{
    roomUnitId: string;
    roomNumber: string;
    roomTypeId: string;
    nightly: Array<{ stayDate: string; totalIdr: number }> | null;
  }>;
};

type PaymentDestination = {
  paymentInstructionVersionId: string;
  method?: "BANK_TRANSFER" | "QRIS";
  bankName: string;
  accountHolder: string;
  accountNumberLast4: string;
};

const dateFormat = new Intl.DateTimeFormat("id-ID", {
  day: "numeric",
  month: "short",
  year: "numeric",
  timeZone: "UTC",
});
const shortDate = new Intl.DateTimeFormat("id-ID", {
  day: "numeric",
  month: "short",
  timeZone: "UTC",
});
const fmt = (value: string, short = false) => {
  const date = new Date(`${value}T00:00:00Z`);
  return Number.isNaN(date.getTime())
    ? value
    : (short ? shortDate : dateFormat).format(date);
};
const idr = (value: number) => `Rp ${Math.round(value).toLocaleString("id-ID")}`;
const addDays = (value: string, days: number) => nextDate(value, days);
const nightsBetween = (from: string, to: string) =>
  Math.round(
    (new Date(`${to}T00:00:00Z`).getTime() - new Date(`${from}T00:00:00Z`).getTime()) /
      86_400_000,
  );

export default function StayExtensionDialog({
  booking,
  roomTypeName,
  paymentInstructions,
  mutate,
  onClose,
  onDone,
}: {
  booking: ExtensionBooking;
  roomTypeName: (roomTypeId: string) => string;
  paymentInstructions: PaymentDestination[];
  mutate: Mutate;
  onClose: () => void;
  onDone: (message: string) => Promise<void>;
}) {
  const rooms = useMemo(
    () =>
      booking.rooms.filter(
        (room) =>
          room.lineStatus === "ACTIVE" &&
          ["IN_HOUSE", "DUE_OUT"].includes(room.stayStatus ?? ""),
      ),
    [booking.rooms],
  );
  const baseCheckout = rooms.reduce(
    (latest, room) => (room.checkoutDate > latest ? room.checkoutDate : latest),
    rooms[0]?.checkoutDate ?? "",
  );
  const [step, setStep] = useState<"form" | "pay" | "done">("form");
  const [globalCheckout, setGlobalCheckout] = useState(() => addDays(baseCheckout, 1));
  const [perRoom, setPerRoom] = useState(false);
  const [own, setOwn] = useState<Record<string, string>>({});
  const [included, setIncluded] = useState<Record<string, boolean>>(() =>
    Object.fromEntries(rooms.map((room) => [room.reservationRoomId, true])),
  );
  const [moveTo, setMoveTo] = useState<Record<string, string>>({});
  const [chargeNew, setChargeNew] = useState<Record<string, boolean>>({});
  const [deal, setDeal] = useState("");
  const [preview, setPreview] = useState<Record<string, PreviewRoom>>({});
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [payMode, setPayMode] = useState<"now" | "later">("now");
  const [method, setMethod] = useState<"BANK_TRANSFER" | "QRIS" | "CASH">("QRIS");
  const [destinationId, setDestinationId] = useState("");
  const [amount, setAmount] = useState("");
  const [reference, setReference] = useState("");
  const [verify, setVerify] = useState(true);
  const [saving, setSaving] = useState(false);
  const [doneText, setDoneText] = useState("");
  const extendKey = useRef<{ signature: string; key: string } | null>(null);
  const paymentKey = useRef<string>("");
  const extended = useRef(false);
  const [isExtended, setIsExtended] = useState(false);

  const checkoutFor = (room: ExtensionBooking["rooms"][number]) => {
    const target = perRoom ? own[room.reservationRoomId] ?? globalCheckout : globalCheckout;
    return target > room.checkoutDate ? target : addDays(room.checkoutDate, 1);
  };
  const selected = rooms.filter((room) => included[room.reservationRoomId]);
  const requestRooms = selected.map((room) => ({
    reservationRoomId: room.reservationRoomId,
    newCheckoutDate: checkoutFor(room),
  }));
  const requestKey = JSON.stringify(requestRooms);

  useEffect(() => {
    const previous = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      document.body.style.overflow = previous;
    };
  }, []);

  useEffect(() => {
    if (!requestRooms.length) return;
    const controller = new AbortController();
    const timer = window.setTimeout(async () => {
      setLoading(true);
      setError("");
      try {
        const response = await fetch("/api/staff/stay-extensions", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            action: "PREVIEW",
            reservationId: booking.id,
            rooms: requestRooms,
          }),
          signal: controller.signal,
        });
        const result = (await response.json()) as {
          rooms?: PreviewRoom[];
          error?: { message?: string };
        };
        if (!response.ok || !result.rooms)
          throw new Error(result.error?.message ?? "Ketersediaan gagal diperiksa.");
        if (!controller.signal.aborted)
          setPreview(
            Object.fromEntries(result.rooms.map((room) => [room.reservationRoomId, room])),
          );
      } catch (caught) {
        if (!controller.signal.aborted)
          setError(caught instanceof Error ? caught.message : "Ketersediaan gagal diperiksa.");
      } finally {
        if (!controller.signal.aborted) setLoading(false);
      }
    }, 250);
    return () => {
      controller.abort();
      window.clearTimeout(timer);
    };
    // requestKey captures every input of the preview request.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [booking.id, requestKey]);

  const lines = selected.map((room) => {
    const info = preview[room.reservationRoomId];
    const fresh = info && info.extraDates.length && info.currentCheckoutDate === room.checkoutDate &&
      info.extraDates[info.extraDates.length - 1] === addDays(checkoutFor(room), -1);
    const conflictFrom = fresh ? info.conflictFrom : null;
    const spare = fresh ? info.spare : [];
    const chosen = spare.find((unit) => unit.roomUnitId === moveTo[room.reservationRoomId]);
    const typeChanged = Boolean(chosen && chosen.roomTypeId !== room.roomTypeId);
    const useNew = Boolean(chargeNew[room.reservationRoomId]) && typeChanged;
    const total = fresh && info.nightly
      ? info.nightly.reduce((sum, night) => {
          const moved = conflictFrom && night.stayDate >= conflictFrom;
          const replacement = moved && useNew
            ? chosen?.nightly?.find((entry) => entry.stayDate === night.stayDate)?.totalIdr
            : undefined;
          return sum + (replacement ?? night.totalIdr);
        }, 0)
      : null;
    return {
      room,
      info: fresh ? info : null,
      newCheckout: checkoutFor(room),
      nights: nightsBetween(room.checkoutDate, checkoutFor(room)),
      conflictFrom,
      spare,
      chosen,
      typeChanged,
      useNew,
      total,
      priceMissing: Boolean(fresh && !info.nightly),
    };
  });
  const dealValue = Number(deal || 0);
  const systemTotal = lines.reduce((sum, line) => sum + (line.total ?? 0), 0);
  const total = dealValue > 0 ? dealValue : systemTotal;
  const nightTotal = lines.reduce((sum, line) => sum + line.nights, 0);
  const moves = lines.filter((line) => line.conflictFrom && line.chosen);
  const waitingPreview = lines.some((line) => !line.info);
  const unresolved = lines.filter((line) => line.conflictFrom && !line.chosen);
  const priceMissing = dealValue <= 0 && lines.some((line) => line.priceMissing);
  const formReady =
    lines.length > 0 && !loading && !waitingPreview && !unresolved.length && !priceMissing;

  const destinations = paymentInstructions.filter((instruction) =>
    method === "QRIS" ? instruction.method === "QRIS" : instruction.method !== "QRIS",
  );
  const destination =
    destinations.length === 1
      ? destinations[0]!.paymentInstructionVersionId
      : destinations.some((entry) => entry.paymentInstructionVersionId === destinationId)
        ? destinationId
        : "";
  const paid = Math.min(Number(amount || 0), total);
  const payReady =
    payMode === "later" ||
    (paid > 0 && (method === "CASH" || Boolean(destination)));

  async function submit() {
    if (saving) return;
    setSaving(true);
    setError("");
    try {
      if (!extended.current) {
        const body = {
          action: "EXTEND",
          reservationId: booking.id,
          rooms: lines.map((line) => ({
            reservationRoomId: line.room.reservationRoomId,
            newCheckoutDate: line.newCheckout,
            ...(line.conflictFrom && line.chosen
              ? { moveToRoomUnitId: line.chosen.roomUnitId, chargeNewType: line.useNew }
              : {}),
          })),
          dealTotalIdr: dealValue > 0 ? dealValue : null,
        };
        const signature = JSON.stringify(body);
        if (extendKey.current?.signature !== signature)
          extendKey.current = { signature, key: `EXTEND:${crypto.randomUUID()}` };
        await mutate("/api/staff/stay-extensions", body, extendKey.current.key);
        extended.current = true;
        setIsExtended(true);
      }
      let payText = `Sisa ${idr(total)} masuk ke tagihan dan dilunasi sebelum kamar terakhir checkout.`;
      if (payMode === "now" && paid > 0) {
        if (!paymentKey.current) paymentKey.current = `PAY:${crypto.randomUUID()}`;
        await mutate(
          "/api/staff/payments",
          {
            action: verify ? "RECORD_AND_VERIFY" : "RECORD_FOR_REVIEW",
            reservationId: booking.id,
            amountIdr: paid,
            method,
            paymentInstructionVersionId: method === "CASH" ? null : destination,
            reference: reference.trim() || null,
            receivedAt: new Date().toISOString(),
          },
          paymentKey.current,
        );
        const label = method === "BANK_TRANSFER" ? "transfer bank" : method === "QRIS" ? "QRIS" : "tunai";
        payText = `Pembayaran ${idr(paid)} via ${label} ${verify ? "tercatat dan terverifikasi" : "tercatat, menunggu verifikasi"}.${
          paid < total ? ` Sisa ${idr(total - paid)} ditagih nanti.` : ""
        }`;
      }
      const moveText = moves.length
        ? ` ${moves
            .map(
              (line) =>
                `Kamar ${line.room.roomNumber} pindah ke Kamar ${line.chosen!.roomNumber} mulai ${fmt(line.conflictFrom!, true)}.`,
            )
            .join(" ")}`
        : " Semua tamu tetap di kamar yang sama.";
      setDoneText(`${idr(total)} masuk ke tagihan booking.${moveText} ${payText}`);
      setStep("done");
      await onDone(`${lines.length} kamar diperpanjang di booking ${booking.bookingCode}.`);
    } catch (caught) {
      setError(
        extended.current
          ? `Perpanjangan tersimpan, tetapi pembayaran belum tercatat: ${
              caught instanceof Error ? caught.message : "coba lagi"
            }`
          : caught instanceof Error
            ? caught.message
            : "Perpanjangan belum dapat diproses.",
      );
    } finally {
      setSaving(false);
    }
  }

  const pill = (active: boolean) => `${styles.pill} ${active ? styles.pillOn : ""}`;
  const quick = [1, 2, 3].map((nights) => ({ nights, date: addDays(baseCheckout, nights) }));

  return createPortal(
    <div className={styles.backdrop} role="presentation">
      <section aria-labelledby="extension-title" aria-modal="true" className={styles.dialog} role="dialog">
        {step === "form" ? (
          <>
            <header className={styles.header}>
              <div>
                <h2 id="extension-title">Perpanjang masa inap</h2>
                <p>
                  {booking.bookerName} · {booking.bookingCode} · checkout sekarang{" "}
                  {fmt(baseCheckout)}. Malam tambahan masuk ke tagihan booking yang sama; tamu
                  tidak perlu check-in ulang.
                </p>
              </div>
              <button aria-label="Tutup" className={styles.close} onClick={onClose} type="button">
                ×
              </button>
            </header>
            <div className={styles.dateBar}>
              <span>Checkout baru</span>
              <div className={styles.pills} role="group" aria-label="Tambah malam">
                {quick.map((option) => (
                  <button
                    aria-pressed={globalCheckout === option.date}
                    className={pill(globalCheckout === option.date)}
                    key={option.nights}
                    onClick={() => setGlobalCheckout(option.date)}
                    type="button"
                  >
                    +{option.nights} malam
                  </button>
                ))}
              </div>
              <div className={styles.dateField}>
                <DateField
                  ariaLabel="Tanggal checkout baru"
                  min={addDays(baseCheckout, 1)}
                  onChange={setGlobalCheckout}
                  value={globalCheckout}
                />
              </div>
              <label className={styles.check}>
                <input checked={perRoom} onChange={(event) => setPerRoom(event.target.checked)} type="checkbox" />
                Atur tanggal per kamar
              </label>
            </div>
            <div className={styles.rooms}>
              {rooms.map((room) => {
                const on = Boolean(included[room.reservationRoomId]);
                const line = lines.find((entry) => entry.room.reservationRoomId === room.reservationRoomId);
                const newCheckout = checkoutFor(room);
                return (
                  <div className={styles.room} data-off={!on} data-conflict={Boolean(line?.conflictFrom)} key={room.reservationRoomId}>
                    <div className={styles.roomHead}>
                      <input
                        aria-label={`Perpanjang Kamar ${room.roomNumber ?? ""}`}
                        checked={on}
                        onChange={(event) =>
                          setIncluded({ ...included, [room.reservationRoomId]: event.target.checked })
                        }
                        type="checkbox"
                      />
                      <div>
                        <strong>Kamar {room.roomNumber ?? "-"}</strong>
                        <small>{roomTypeName(room.roomTypeId)}</small>
                      </div>
                      <div>
                        {!on ? (
                          <span className={styles.muted}>Checkout sesuai jadwal, {fmt(room.checkoutDate, true)}</span>
                        ) : !line?.info ? (
                          <span className={styles.muted}>Memeriksa ketersediaan…</span>
                        ) : line.conflictFrom ? (
                          <span className={styles.badgeWarn}>
                            Sudah dipesan tamu lain mulai {fmt(line.conflictFrom, true)}
                          </span>
                        ) : (
                          <span className={styles.badgeOk}>Tetap di kamar yang sama</span>
                        )}
                      </div>
                      <div className={styles.until}>
                        {on && perRoom ? (
                          <div className={styles.dateField}>
                            <DateField
                              ariaLabel={`Checkout baru Kamar ${room.roomNumber ?? ""}`}
                              min={addDays(room.checkoutDate, 1)}
                              onChange={(value) => setOwn({ ...own, [room.reservationRoomId]: value })}
                              value={newCheckout}
                            />
                          </div>
                        ) : null}
                        <strong>{on ? `→ ${fmt(newCheckout, true)}` : fmt(room.checkoutDate, true)}</strong>
                        {on && line?.total != null && dealValue <= 0 ? <small>{idr(line.total)}</small> : null}
                      </div>
                    </div>
                    {on && line?.conflictFrom ? (
                      <div className={styles.move}>
                        <span>Pindah mulai {fmt(line.conflictFrom, true)} ke kamar kosong (semua tipe):</span>
                        {line.spare.length ? (
                          <div className={styles.pills}>
                            {line.spare.map((unit) => (
                              <button
                                aria-pressed={line.chosen?.roomUnitId === unit.roomUnitId}
                                className={pill(line.chosen?.roomUnitId === unit.roomUnitId)}
                                key={unit.roomUnitId}
                                onClick={() => setMoveTo({ ...moveTo, [room.reservationRoomId]: unit.roomUnitId })}
                                type="button"
                              >
                                Kamar {unit.roomNumber} · {roomTypeName(unit.roomTypeId)}
                                {unit.nightly?.[0] ? <em> · {idr(unit.nightly[0].totalIdr)}/malam</em> : null}
                              </button>
                            ))}
                          </div>
                        ) : (
                          <p className={styles.warn}>Tidak ada kamar kosong untuk malam tersebut. Kurangi jumlah malam.</p>
                        )}
                        {line.typeChanged ? (
                          <div className={styles.pills}>
                            <span>Harga malam di kamar baru:</span>
                            <button
                              aria-pressed={!line.useNew}
                              className={pill(!line.useNew)}
                              onClick={() => setChargeNew({ ...chargeNew, [room.reservationRoomId]: false })}
                              type="button"
                            >
                              Tetap harga kamar lama
                            </button>
                            <button
                              aria-pressed={line.useNew}
                              className={pill(line.useNew)}
                              onClick={() => setChargeNew({ ...chargeNew, [room.reservationRoomId]: true })}
                              type="button"
                            >
                              Harga {roomTypeName(line.chosen!.roomTypeId)}
                            </button>
                          </div>
                        ) : null}
                      </div>
                    ) : null}
                  </div>
                );
              })}
            </div>
            <footer className={styles.footer}>
              <div className={styles.summary}>
                <div>
                  <span><strong>{lines.length} kamar</strong> diperpanjang</span>
                  <span><strong>{nightTotal} malam</strong> tambahan</span>
                  {moves.length ? <span><strong>{moves.length} kamar</strong> pindah</span> : null}
                </div>
                <p>
                  {loading || waitingPreview ? "Menghitung…" : idr(total)}{" "}
                  <small>{dealValue > 0 ? "harga deal" : "harga sistem"} · masuk ke tagihan booking yang sama</small>
                </p>
                <label className={styles.deal}>
                  Harga deal perpanjangan (opsional)
                  <MoneyInput
                    ariaLabel="Harga deal perpanjangan"
                    onChange={setDeal}
                    placeholder={systemTotal ? `Kosong = harga sistem ${idr(systemTotal)}` : "Kosong = harga sistem"}
                    value={deal}
                  />
                </label>
                {unresolved.length ? (
                  <p className={styles.warn}>
                    Pilih kamar pengganti untuk {unresolved.map((line) => `Kamar ${line.room.roomNumber}`).join(", ")}.
                  </p>
                ) : null}
                {priceMissing ? (
                  <p className={styles.warn}>Harga sistem belum tersedia untuk tanggal ini. Isi harga deal perpanjangan.</p>
                ) : null}
                {error ? <p className={styles.warn} role="alert">{error}</p> : null}
              </div>
              <div className={styles.actions}>
                <button className={styles.secondary} onClick={onClose} type="button">Batal</button>
                <button
                  className={styles.primary}
                  disabled={!formReady}
                  onClick={() => {
                    setAmount(String(total));
                    setStep("pay");
                  }}
                  type="button"
                >
                  Lanjut ke pembayaran
                </button>
              </div>
            </footer>
          </>
        ) : null}

        {step === "pay" ? (
          <div className={styles.pay}>
            <div>
              <h2 id="extension-title">Pembayaran perpanjangan</h2>
              <p className={styles.muted}>
                Tambahan {idr(total)} untuk {lines.length} kamar · {nightTotal} malam. Pilih kapan tamu membayar.
              </p>
            </div>
            <div className={styles.payModes}>
              <button aria-pressed={payMode === "now"} className={styles.payMode} data-on={payMode === "now"} onClick={() => setPayMode("now")} type="button">
                <strong>Bayar sekarang</strong>
                <span>Catat pembayaran langsung. Bisa sebagian, misalnya DP.</span>
              </button>
              <button aria-pressed={payMode === "later"} className={styles.payMode} data-on={payMode === "later"} onClick={() => setPayMode("later")} type="button">
                <strong>Bayar nanti</strong>
                <span>Masuk sisa tagihan. Kamar yang pulang lebih dulu tetap bisa checkout; lunasi sebelum kamar terakhir checkout.</span>
              </button>
            </div>
            {payMode === "now" ? (
              <div className={styles.payForm}>
                <div className={styles.field}>
                  <span>Metode</span>
                  <div className={styles.pills} role="group" aria-label="Metode pembayaran">
                    {(
                      [
                        ["BANK_TRANSFER", "Transfer bank"],
                        ["QRIS", "QRIS"],
                        ["CASH", "Tunai"],
                      ] as const
                    ).map(([key, label]) => (
                      <button aria-pressed={method === key} className={pill(method === key)} key={key} onClick={() => setMethod(key)} type="button">
                        {label}
                      </button>
                    ))}
                  </div>
                </div>
                <label className={styles.field}>
                  <span>Nominal dibayar sekarang</span>
                  <MoneyInput ariaLabel="Nominal dibayar sekarang" onChange={setAmount} value={amount} />
                </label>
                {method !== "CASH" && destinations.length > 1 ? (
                  <div className={styles.field}>
                    <span>{method === "QRIS" ? "QRIS penerima" : "Rekening penerima"}</span>
                    <div className={styles.pills}>
                      {destinations.map((entry) => (
                        <button
                          aria-pressed={destination === entry.paymentInstructionVersionId}
                          className={pill(destination === entry.paymentInstructionVersionId)}
                          key={entry.paymentInstructionVersionId}
                          onClick={() => setDestinationId(entry.paymentInstructionVersionId)}
                          type="button"
                        >
                          {entry.bankName} · {entry.accountHolder}
                          {entry.accountNumberLast4 ? ` ••${entry.accountNumberLast4}` : ""}
                        </button>
                      ))}
                    </div>
                  </div>
                ) : null}
                {method !== "CASH" && !destinations.length ? (
                  <p className={styles.warn}>
                    Belum ada {method === "QRIS" ? "QRIS" : "rekening"} aktif. Pilih metode lain atau atur di Pengaturan.
                  </p>
                ) : null}
                <label className={styles.field}>
                  <span>Referensi / catatan (opsional)</span>
                  <input onChange={(event) => setReference(event.target.value)} placeholder="Contoh: QRIS 17 Des 11.20" value={reference} />
                </label>
                <p className={styles.muted}>
                  {paid < total && paid > 0
                    ? `Sisa ${idr(total - paid)} masuk ke tagihan dan dilunasi nanti.`
                    : "Tagihan perpanjangan lunas setelah pembayaran ini."}
                </p>
                <label className={styles.check}>
                  <input checked={verify} onChange={(event) => setVerify(event.target.checked)} type="checkbox" />
                  Dana sudah diterima, langsung verifikasi
                </label>
              </div>
            ) : (
              <p className={styles.note}>
                Tidak ada pembayaran dicatat sekarang. Pelunasan bisa dicatat kapan saja dari menu Pembayaran atau dialog checkout.
              </p>
            )}
            {error ? <p className={styles.warn} role="alert">{error}</p> : null}
            <div className={styles.actionsSplit}>
              <button className={styles.secondary} disabled={saving || isExtended} onClick={() => setStep("form")} type="button">
                Kembali
              </button>
              <button className={styles.primary} disabled={!payReady || saving} onClick={() => void submit()} type="button">
                {saving ? "Menyimpan…" : payMode === "now" ? "Simpan & catat pembayaran" : "Simpan, bayar nanti"}
              </button>
            </div>
          </div>
        ) : null}

        {step === "done" ? (
          <div className={styles.done}>
            <span aria-hidden="true">✓</span>
            <h2 id="extension-title">{lines.length} kamar diperpanjang</h2>
            <p>{doneText}</p>
            <button className={styles.secondary} onClick={onClose} type="button">
              Tutup
            </button>
          </div>
        ) : null}
      </section>
    </div>,
    document.body,
  );
}
