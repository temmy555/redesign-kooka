"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";

import styles from "../checkin-wizard.module.css";

export type WizardRoomUnit = {
  id: string;
  roomNumber: string;
  housekeepingStatus?: string | null;
  serviceabilityStatus?: string | null;
  occupancyStatus?: string | null;
};

type CaptureType = "IDENTITY_DOCUMENT" | "SIGNATURE";
type IdMode = "photo" | "refused" | "skip";
type SignatureMode = "sign" | "refused" | "skip";
type Mutate = (
  endpoint: string,
  body: Record<string, unknown>,
) => Promise<Record<string, unknown>>;

const steps = [
  { label: "Kamar", sub: "Pilih nomor" },
  { label: "Identitas", sub: "Foto KTP" },
  { label: "Tanda tangan", sub: "Oleh tamu" },
  { label: "Check-in", sub: "Periksa & simpan" },
] as const;

const identityTypes = ["KTP", "Paspor", "SIM", "KITAS"];

const housekeepingLabels: Record<string, string> = {
  INSPECTED: "Siap ditempati",
  CLEAN: "Bersih, belum diperiksa",
  DIRTY: "Perlu dibersihkan",
  CLEANING: "Sedang dibersihkan",
};

export function roomIsOccupied(unit: WizardRoomUnit | undefined | null) {
  return unit?.occupancyStatus === "OCCUPIED";
}

export function roomIsReady(unit: WizardRoomUnit | undefined | null) {
  return (
    !roomIsOccupied(unit) &&
    unit?.serviceabilityStatus === "IN_SERVICE" &&
    unit.housekeepingStatus === "INSPECTED"
  );
}

function roomStatusLabel(unit: WizardRoomUnit) {
  if (roomIsOccupied(unit)) return "Masih ditempati tamu";
  if (unit.serviceabilityStatus && unit.serviceabilityStatus !== "IN_SERVICE")
    return "Dalam perawatan";
  return (
    housekeepingLabels[unit.housekeepingStatus ?? ""] ?? "Belum diperiksa"
  );
}

const dateFormat = new Intl.DateTimeFormat("id-ID", {
  day: "numeric",
  month: "short",
  year: "numeric",
  timeZone: "UTC",
});

function formatDate(value: string) {
  const date = new Date(`${value}T00:00:00Z`);
  return Number.isNaN(date.getTime()) ? value : dateFormat.format(date);
}

function nights(checkIn: string, checkout: string) {
  const diff =
    (new Date(`${checkout}T00:00:00Z`).getTime() -
      new Date(`${checkIn}T00:00:00Z`).getTime()) /
    86_400_000;
  return Number.isFinite(diff) && diff > 0 ? diff : 1;
}

function formatIdr(value: number) {
  return `Rp ${Math.round(value).toLocaleString("id-ID")}`;
}

function usePreview(file: File | null) {
  const url = useMemo(() => (file ? URL.createObjectURL(file) : ""), [file]);
  useEffect(() => () => {
    if (url) URL.revokeObjectURL(url);
  }, [url]);
  return url;
}

async function uploadCapture(file: File, purpose: CaptureType) {
  const form = new FormData();
  form.set("file", file);
  form.set("purpose", purpose);
  const response = await fetch("/api/staff/checkin-files", {
    method: "POST",
    body: form,
  });
  const result = (await response.json().catch(() => ({}))) as {
    fileId?: string;
    error?: { message?: string };
  };
  if (!response.ok || !result.fileId)
    throw new Error(result.error?.message ?? "File gagal disimpan.");
  return result.fileId;
}

export default function CheckInWizard({
  bookingCode,
  guestName,
  roomTypeName,
  checkInDate,
  checkoutDate,
  adults,
  childCount,
  balanceIdr,
  reservationRoomId,
  roomStayId,
  allocatedUnit,
  availableUnits,
  capturedTypes,
  mutate,
  onClose,
  onCompleted,
}: {
  bookingCode: string;
  guestName: string;
  roomTypeName: string;
  checkInDate: string;
  checkoutDate: string;
  adults: number;
  childCount: number;
  balanceIdr: number;
  reservationRoomId: string;
  roomStayId: string | null;
  allocatedUnit: WizardRoomUnit | null;
  availableUnits: WizardRoomUnit[];
  capturedTypes: string[];
  mutate: Mutate;
  onClose: () => void;
  onCompleted: (message: string) => Promise<void>;
}) {
  const [step, setStep] = useState(1);
  const [unitId, setUnitId] = useState(allocatedUnit?.id ?? "");
  const [idMode, setIdMode] = useState<IdMode>(
    capturedTypes.includes("IDENTITY_DOCUMENT") ? "skip" : "photo",
  );
  const [idFile, setIdFile] = useState<File | null>(null);
  const [idType, setIdType] = useState("KTP");
  const [idNumber, setIdNumber] = useState("");
  const [idReason, setIdReason] = useState("");
  const [signatureMode, setSignatureMode] = useState<SignatureMode>("sign");
  const [signatureFile, setSignatureFile] = useState<File | null>(null);
  const [signatureReason, setSignatureReason] = useState("");
  const [note, setNote] = useState("");
  const [camera, setCamera] = useState(false);
  const [signing, setSigning] = useState(false);
  const [saving, setSaving] = useState(false);
  const [progress, setProgress] = useState("");
  const [error, setError] = useState("");
  const [done, setDone] = useState("");
  const saved = useRef<{ stayId: string | null; captured: Set<string> }>({
    stayId: roomStayId,
    captured: new Set(),
  });
  const mainRef = useRef<HTMLElement>(null);
  const idPreview = usePreview(idFile);
  const signaturePreview = usePreview(signatureFile);

  // Vacant rooms first so an occupied room is never the obvious pick.
  const units = allocatedUnit
    ? [allocatedUnit]
    : [...availableUnits].sort(
        (a, b) => Number(roomIsOccupied(a)) - Number(roomIsOccupied(b)),
      );
  const unit = units.find((entry) => entry.id === unitId);
  const occupied = roomIsOccupied(unit);
  const needsOverride = Boolean(unit) && !occupied && !roomIsReady(unit);
  const idAlreadySaved = capturedTypes.includes("IDENTITY_DOCUMENT");
  const signatureAlreadySaved = capturedTypes.includes("SIGNATURE");

  useEffect(() => {
    const previous = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      document.body.style.overflow = previous;
    };
  }, []);

  useEffect(() => {
    mainRef.current?.scrollTo({ top: 0 });
  }, [step]);

  const identityValid =
    idMode === "skip" ||
    (idMode === "photo"
      ? Boolean(idFile) && idNumber.trim().length >= 6
      : idReason.trim().length >= 3);
  const signatureValid =
    signatureMode === "sign"
      ? Boolean(signatureFile) || signatureAlreadySaved
      : signatureMode === "skip" || signatureReason.trim().length >= 3;
  const canContinue =
    step === 1
      ? Boolean(unit)
      : step === 2
        ? identityValid
        : step === 3
          ? signatureValid
          : step === 4
            ? !occupied && (!needsOverride || note.trim().length >= 5)
            : true;

  async function capture(
    stayId: string | null,
    type: CaptureType,
    outcome: "CAPTURED" | "DECLINED" | "SKIPPED",
    options: { file?: File | null; reason?: string; identity?: object },
  ) {
    if (saved.current.captured.has(type)) return;
    const fileId = options.file
      ? await uploadCapture(options.file, type)
      : undefined;
    await mutate("/api/staff/stays", {
      action: "CAPTURE_CHECKIN",
      roomStayId: stayId ?? undefined,
      reservationRoomId,
      captureType: type,
      outcome,
      fileId,
      reason: options.reason,
      identity: options.identity,
    });
    saved.current.captured.add(type);
  }

  async function submit() {
    if (!unit || saving) return;
    setSaving(true);
    setError("");
    try {
      let stayId = saved.current.stayId;
      if (!allocatedUnit && !saved.current.captured.has("ASSIGN")) {
        setProgress("Mengalokasikan nomor kamar…");
        const result = await mutate("/api/staff/room-board", {
          action: "ASSIGN",
          reservationRoomId,
          roomUnitId: unit.id,
          reason: "Alokasi nomor kamar saat check-in",
        });
        stayId = String(result.roomStayId ?? stayId ?? "") || null;
        saved.current.stayId = stayId;
        saved.current.captured.add("ASSIGN");
      }
      if (idMode === "photo" && idFile) {
        setProgress("Menyimpan foto identitas…");
        await capture(stayId, "IDENTITY_DOCUMENT", "CAPTURED", {
          file: idFile,
          identity: { type: idType, number: idNumber.trim() },
        });
      } else if (idMode === "refused") {
        setProgress("Mencatat identitas…");
        await capture(stayId, "IDENTITY_DOCUMENT", "DECLINED", {
          reason: idReason.trim(),
        });
      } else if (!idAlreadySaved) {
        await capture(stayId, "IDENTITY_DOCUMENT", "SKIPPED", {
          reason: idReason.trim() || "Dilewati saat check-in",
        });
      }
      if (signatureMode === "sign" && signatureFile) {
        setProgress("Menyimpan tanda tangan…");
        await capture(stayId, "SIGNATURE", "CAPTURED", {
          file: signatureFile,
        });
      } else if (signatureMode === "refused") {
        await capture(stayId, "SIGNATURE", "DECLINED", {
          reason: signatureReason.trim(),
        });
      } else if (signatureMode === "skip" && !signatureAlreadySaved) {
        await capture(stayId, "SIGNATURE", "SKIPPED", {
          reason: signatureReason.trim() || "Dilewati saat check-in",
        });
      }
      if (!stayId)
        throw new Error("Data masa inap belum tersedia. Muat ulang data lalu coba lagi.");
      setProgress("Memproses check-in…");
      const trimmed = note.trim();
      await mutate("/api/staff/stays", {
        action: "CHECK_IN",
        roomStayId: stayId,
        overrideReadiness: needsOverride,
        reason:
          trimmed.length >= 3
            ? trimmed
            : trimmed
              ? `Check-in oleh Front Office: ${trimmed}`
              : "Check-in oleh Front Office",
      });
      setDone(`Kamar ${unit.roomNumber} sekarang ditempati ${guestName}.`);
      await onCompleted(`${guestName} berhasil check-in di Kamar ${unit.roomNumber}.`);
    } catch (caught) {
      setError(
        caught instanceof Error ? caught.message : "Check-in belum dapat diproses.",
      );
    } finally {
      setSaving(false);
      setProgress("");
    }
  }

  function next() {
    if (!canContinue) return;
    if (step === steps.length) void submit();
    else setStep(step + 1);
  }

  const balanceOutstanding = Math.abs(balanceIdr) >= 0.5;
  const summary = [
    {
      label: "Nomor kamar",
      value: unit
        ? `Kamar ${unit.roomNumber} · ${roomStatusLabel(unit).toLocaleLowerCase("id-ID")}`
        : "-",
      ok: roomIsReady(unit),
    },
    {
      label: "Identitas",
      value:
        idMode === "photo"
          ? `${idType} •••• ${idNumber.slice(-4) || "----"}`
          : idMode === "refused"
            ? "Tamu menolak"
            : idAlreadySaved
              ? "Sudah tersimpan sebelumnya"
              : "Dilewati",
      ok: idMode === "photo" || idAlreadySaved,
    },
    {
      label: "Tanda tangan",
      value:
        signatureMode === "refused"
          ? "Tamu menolak"
          : signatureMode === "skip"
            ? signatureAlreadySaved
              ? "Sudah tersimpan sebelumnya"
              : "Dilewati"
            : signatureFile
            ? "Sudah ditandatangani"
            : "Sudah tersimpan sebelumnya",
      ok:
        signatureMode === "sign" ||
        (signatureMode === "skip" && signatureAlreadySaved),
    },
    {
      label: "Sisa tagihan",
      value: formatIdr(balanceIdr),
      ok: !balanceOutstanding,
    },
  ];

  const pill = (active: boolean) =>
    `${styles.pill} ${active ? styles.pillActive : ""}`;

  return createPortal(
    <div
      aria-labelledby="checkin-wizard-title"
      aria-modal="true"
      className={styles.overlay}
      role="dialog"
    >
      <header className={styles.header}>
        <div>
          <p>Front Office · Check-in tamu</p>
          <h2 id="checkin-wizard-title">{guestName}</h2>
          <p>
            {bookingCode} · {roomTypeName} · {formatDate(checkInDate)}–
            {formatDate(checkoutDate)} · {adults} dewasa
            {childCount ? ` · ${childCount} anak` : ""}
          </p>
        </div>
        <button
          aria-label="Tutup check-in"
          className={styles.iconButton}
          disabled={saving}
          onClick={onClose}
          type="button"
        >
          ×
        </button>
      </header>

      <nav aria-label="Langkah check-in" className={styles.steps}>
        {steps.map((entry, index) => {
          const number = index + 1;
          const state =
            done || number < step ? "done" : number === step ? "now" : "todo";
          return (
            <div
              aria-current={state === "now" ? "step" : undefined}
              className={styles.step}
              data-state={state}
              key={entry.label}
            >
              <span className={styles.stepDot}>
                {state === "done" ? "✓" : number}
              </span>
              <span>
                <strong>{entry.label}</strong>
                <small>{entry.sub}</small>
              </span>
            </div>
          );
        })}
      </nav>

      <main className={styles.main} ref={mainRef}>
        {done ? (
          <div className={styles.done}>
            <span aria-hidden="true">✓</span>
            <h3>{guestName} sudah check-in</h3>
            <p>{done}</p>
            <button className={styles.secondary} onClick={onClose} type="button">
              Kembali ke Front Office
            </button>
          </div>
        ) : null}

        {!done && step === 1 ? (
          <div className={styles.roomLayout}>
            <section className={styles.card}>
              <h3>Ringkasan booking</h3>
              <dl className={styles.facts}>
                <div>
                  <dt>Menginap</dt>
                  <dd>
                    {formatDate(checkInDate)}–{formatDate(checkoutDate)} ·{" "}
                    {nights(checkInDate, checkoutDate)} malam
                  </dd>
                </div>
                <div>
                  <dt>Tipe kamar</dt>
                  <dd>{roomTypeName}</dd>
                </div>
                <div>
                  <dt>Sisa tagihan</dt>
                  <dd data-warning={balanceOutstanding}>{formatIdr(balanceIdr)}</dd>
                </div>
              </dl>
            </section>
            <section>
              <h3 className={styles.sectionTitle}>
                {allocatedUnit ? "Nomor kamar" : "Pilih nomor kamar"}
              </h3>
              <p className={styles.muted}>
                {allocatedUnit
                  ? "Nomor kamar sudah dialokasikan sebelumnya. Gunakan Pindah kamar bila perlu menggantinya."
                  : `Hanya kamar ${roomTypeName} yang tersedia untuk seluruh masa inap.`}
              </p>
              {occupied && unit ? (
                <p className={styles.warning}>
                  Kamar {unit.roomNumber} masih ditempati tamu sebelumnya.
                  Check-in baru bisa diproses setelah tamu tersebut checkout
                  {allocatedUnit
                    ? ". Gunakan Pindah kamar bila tamu perlu kamar lain sekarang."
                    : ", atau pilih kamar lain."}
                </p>
              ) : null}
              {units.length ? (
                <div className={styles.roomGrid}>
                  {units.map((entry) => (
                    <button
                      aria-pressed={entry.id === unitId}
                      className={styles.roomTile}
                      data-selected={entry.id === unitId}
                      key={entry.id}
                      onClick={() => setUnitId(entry.id)}
                      type="button"
                    >
                      <strong>Kamar {entry.roomNumber}</strong>
                      <span data-ready={roomIsReady(entry)}>
                        {roomStatusLabel(entry)}
                      </span>
                    </button>
                  ))}
                </div>
              ) : (
                <p className={styles.warning}>
                  Tidak ada nomor kamar tipe ini yang tersedia untuk seluruh masa
                  inap. Periksa Pantauan kamar atau hubungi housekeeping.
                </p>
              )}
              {unit && !occupied && !roomIsReady(unit) ? (
                <p className={styles.warning}>
                  Kamar {unit.roomNumber} belum siap ditempati. Check-in tetap
                  bisa dilakukan, tetapi alasannya wajib diisi di langkah
                  terakhir.
                </p>
              ) : null}
            </section>
          </div>
        ) : null}

        {!done && step === 2 ? (
          <div className={styles.stack}>
            {idAlreadySaved ? (
              <p className={styles.info}>
                Identitas tamu ini sudah tersimpan sebelumnya. Pilih Lewati bila
                tidak perlu diambil ulang.
              </p>
            ) : null}
            <div aria-label="Pilihan identitas" className={styles.pills} role="group">
              {(
                [
                  ["photo", "Foto identitas"],
                  ["refused", "Tamu menolak"],
                  ["skip", "Lewati"],
                ] as const
              ).map(([key, label]) => (
                <button
                  aria-pressed={idMode === key}
                  className={pill(idMode === key)}
                  key={key}
                  onClick={() => setIdMode(key)}
                  type="button"
                >
                  {label}
                </button>
              ))}
            </div>
            {idMode === "photo" ? (
              <div className={styles.twoColumns}>
                <section>
                  {idPreview ? (
                    <div className={styles.previewCard}>
                      {/* eslint-disable-next-line @next/next/no-img-element */}
                      <img alt="Pratinjau foto identitas" src={idPreview} />
                      <div className={styles.previewFooter}>
                        <strong>Foto identitas siap disimpan</strong>
                        <button
                          className={styles.secondary}
                          onClick={() => setCamera(true)}
                          type="button"
                        >
                          Ulangi foto
                        </button>
                      </div>
                    </div>
                  ) : (
                    <button
                      className={styles.captureButton}
                      onClick={() => setCamera(true)}
                      type="button"
                    >
                      <CameraIcon />
                      <strong>Foto identitas dengan kamera belakang</strong>
                      <span>Kamera tablet langsung terbuka</span>
                    </button>
                  )}
                </section>
                <section className={`${styles.card} ${styles.stack}`}>
                  <div>
                    <p className={styles.label} id="identity-type-label">
                      Jenis identitas
                    </p>
                    <div
                      aria-labelledby="identity-type-label"
                      className={styles.pills}
                      role="group"
                    >
                      {identityTypes.map((type) => (
                        <button
                          aria-pressed={idType === type}
                          className={pill(idType === type)}
                          key={type}
                          onClick={() => setIdType(type)}
                          type="button"
                        >
                          {type}
                        </button>
                      ))}
                    </div>
                  </div>
                  <label className={styles.field}>
                    Nomor identitas
                    <input
                      autoComplete="off"
                      inputMode={idType === "KTP" ? "numeric" : "text"}
                      maxLength={40}
                      onChange={(event) => setIdNumber(event.target.value)}
                      placeholder={idType === "KTP" ? "16 digit NIK" : "Nomor dokumen"}
                      value={idNumber}
                    />
                  </label>
                  <p className={styles.muted}>
                    Setelah disimpan, sistem hanya menampilkan 4 digit terakhir.
                  </p>
                </section>
              </div>
            ) : (
              <label className={`${styles.field} ${styles.narrow}`}>
                {idMode === "refused"
                  ? "Alasan tamu menolak (wajib)"
                  : "Catatan (opsional)"}
                <textarea
                  onChange={(event) => setIdReason(event.target.value)}
                  placeholder="Contoh: Tamu menunjukkan identitas tetapi tidak bersedia difoto"
                  rows={3}
                  value={idReason}
                />
              </label>
            )}
          </div>
        ) : null}

        {!done && step === 3 ? (
          <div className={`${styles.stack} ${styles.narrowWide}`}>
            <div aria-label="Pilihan tanda tangan" className={styles.pills} role="group">
              {(
                [
                  ["sign", "Tamu tanda tangan"],
                  ["refused", "Tamu menolak"],
                  ["skip", "Lewati"],
                ] as const
              ).map(([key, label]) => (
                <button
                  aria-pressed={signatureMode === key}
                  className={pill(signatureMode === key)}
                  key={key}
                  onClick={() => setSignatureMode(key)}
                  type="button"
                >
                  {label}
                </button>
              ))}
            </div>
            {signatureMode === "sign" ? (
              <section className={`${styles.card} ${styles.stack}`}>
                <p className={styles.lead}>
                  Serahkan tablet ke tamu. Layar tanda tangan terbuka penuh
                  berisi pernyataan tamu dan kotak tanda tangan yang besar.
                </p>
                {signaturePreview ? (
                  <div className={styles.signatureDone}>
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img alt="Tanda tangan tamu" src={signaturePreview} />
                    <button
                      className={styles.secondary}
                      onClick={() => setSigning(true)}
                      type="button"
                    >
                      Ulangi
                    </button>
                  </div>
                ) : (
                  <>
                    {signatureAlreadySaved ? (
                      <p className={styles.info}>
                        Tanda tangan sudah tersimpan sebelumnya. Ambil ulang
                        hanya bila diperlukan.
                      </p>
                    ) : null}
                    <button
                      className={styles.primary}
                      onClick={() => setSigning(true)}
                      type="button"
                    >
                      Buka layar tanda tangan
                    </button>
                  </>
                )}
              </section>
            ) : (
              <label className={styles.field}>
                {signatureMode === "refused"
                  ? "Alasan tamu menolak (wajib)"
                  : "Catatan (opsional)"}
                <textarea
                  onChange={(event) => setSignatureReason(event.target.value)}
                  placeholder={
                    signatureMode === "skip"
                      ? "Contoh: Tanda tangan diambil nanti saat tamu kembali ke lobi"
                      : undefined
                  }
                  rows={3}
                  value={signatureReason}
                />
              </label>
            )}
          </div>
        ) : null}

        {!done && step === 4 ? (
          <div className={styles.summaryLayout}>
            <section className={styles.card}>
              {summary.map((row) => (
                <div className={styles.summaryRow} key={row.label}>
                  <span>{row.label}</span>
                  <strong data-ok={row.ok}>{row.value}</strong>
                </div>
              ))}
            </section>
            <section className={styles.stack}>
              {occupied && unit ? (
                <p className={styles.warning}>
                  Kamar {unit.roomNumber} masih ditempati tamu sebelumnya.
                  Checkout tamu tersebut terlebih dahulu, atau pindahkan booking
                  ini ke kamar lain.
                </p>
              ) : null}
              <label className={styles.field}>
                {needsOverride
                  ? "Alasan check-in walau kamar belum siap (wajib, min. 5 karakter)"
                  : "Catatan (opsional)"}
                <textarea
                  onChange={(event) => setNote(event.target.value)}
                  placeholder={
                    needsOverride
                      ? "Contoh: Tamu datang lebih awal, kamar dicek langsung oleh supervisor"
                      : "Contoh: Tamu minta extra bantal"
                  }
                  rows={4}
                  value={note}
                />
              </label>
              {balanceOutstanding ? (
                <p className={styles.warning}>
                  Masih ada sisa tagihan {formatIdr(balanceIdr)}. Check-in tetap
                  bisa, pelunasan dicatat di menu Pembayaran.
                </p>
              ) : null}
              <p className={styles.muted}>
                Data identitas, foto, dan tanda tangan disimpan bersamaan saat
                tombol Check-in ditekan.
              </p>
            </section>
          </div>
        ) : null}

        {error ? (
          <p className={styles.error} role="alert">
            {error}
          </p>
        ) : null}
      </main>

      {!done ? (
        <footer className={styles.footer}>
          <button
            className={styles.secondaryLarge}
            disabled={step === 1 || saving}
            onClick={() => setStep(step - 1)}
            type="button"
          >
            Kembali
          </button>
          <span className={styles.muted} role="status">
            {progress}
          </span>
          <button
            className={
              step === steps.length ? styles.confirm : styles.primaryLarge
            }
            disabled={!canContinue || saving}
            onClick={next}
            type="button"
          >
            {saving
              ? "Menyimpan…"
              : step === steps.length
                ? "Check-in sekarang"
                : "Lanjut"}
          </button>
        </footer>
      ) : null}

      {camera ? (
        <CameraModal
          frame="card"
          hint="Posisikan identitas di dalam bingkai dan pastikan tulisannya terbaca."
          onCapture={(file) => {
            setIdFile(file);
            setCamera(false);
          }}
          onClose={() => setCamera(false)}
          title="Foto identitas"
        />
      ) : null}

      {signing ? (
        <SignatureModal
          bookingCode={bookingCode}
          guestName={guestName}
          onCancel={() => setSigning(false)}
          onSave={(file) => {
            setSignatureFile(file);
            setSigning(false);
          }}
        />
      ) : null}
    </div>,
    document.body,
  );
}

function CameraModal({
  frame,
  hint,
  onCapture,
  onClose,
  title,
}: {
  frame: "card" | "portrait";
  hint: string;
  onCapture: (file: File) => void;
  onClose: () => void;
  title: string;
}) {
  const videoRef = useRef<HTMLVideoElement>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const [ready, setReady] = useState(false);
  const [cameraError, setCameraError] = useState("");
  const cameraInput = useRef<HTMLInputElement>(null);
  const galleryInput = useRef<HTMLInputElement>(null);

  useEffect(() => {
    let cancelled = false;
    async function start() {
      if (!navigator.mediaDevices?.getUserMedia) {
        setCameraError(
          "Kamera langsung tidak tersedia di koneksi ini. Gunakan tombol kamera tablet di bawah.",
        );
        return;
      }
      try {
        const stream = await navigator.mediaDevices.getUserMedia({
          audio: false,
          video: {
            facingMode: { ideal: "environment" },
            width: { ideal: 1920 },
            height: { ideal: 1080 },
          },
        });
        if (cancelled) {
          stream.getTracks().forEach((track) => track.stop());
          return;
        }
        streamRef.current = stream;
        if (videoRef.current) {
          videoRef.current.srcObject = stream;
          await videoRef.current.play().catch(() => undefined);
        }
        setReady(true);
      } catch {
        setCameraError(
          "Izin kamera ditolak atau kamera sedang dipakai aplikasi lain. Gunakan tombol kamera tablet di bawah.",
        );
      }
    }
    void start();
    return () => {
      cancelled = true;
      streamRef.current?.getTracks().forEach((track) => track.stop());
    };
  }, []);

  function shoot() {
    const video = videoRef.current;
    if (!video || !video.videoWidth) return;
    const scale = Math.min(1, 1600 / video.videoWidth);
    const canvas = document.createElement("canvas");
    canvas.width = Math.round(video.videoWidth * scale);
    canvas.height = Math.round(video.videoHeight * scale);
    canvas.getContext("2d")?.drawImage(video, 0, 0, canvas.width, canvas.height);
    canvas.toBlob(
      (blob) => {
        if (blob)
          onCapture(
            new File([blob], `${frame === "card" ? "identitas" : "tamu"}.jpg`, {
              type: "image/jpeg",
            }),
          );
      },
      "image/jpeg",
      0.88,
    );
  }

  function pick(event: React.ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (file) onCapture(file);
  }

  return (
    <section aria-label={title} aria-modal="true" className={styles.camera} role="dialog">
      <div className={styles.cameraTop}>
        <strong>{title} · kamera belakang</strong>
        <button aria-label="Tutup kamera" className={styles.cameraClose} onClick={onClose} type="button">
          ×
        </button>
      </div>
      <div className={styles.viewfinder}>
        <video autoPlay muted playsInline ref={videoRef} />
        <div className={styles.cameraFrame} data-frame={frame} />
        <p>{cameraError || (ready ? hint : "Membuka kamera…")}</p>
      </div>
      <div className={styles.cameraBottom}>
        <button className={styles.cameraGhost} onClick={() => galleryInput.current?.click()} type="button">
          Pilih dari galeri
        </button>
        {ready ? (
          <button aria-label="Ambil foto" className={styles.shutter} onClick={shoot} type="button" />
        ) : (
          <button className={styles.cameraGhost} onClick={() => cameraInput.current?.click()} type="button">
            Buka kamera tablet
          </button>
        )}
        <span />
      </div>
      <input accept="image/jpeg,image/png" capture="environment" hidden onChange={pick} ref={cameraInput} type="file" />
      <input accept="image/jpeg,image/png" hidden onChange={pick} ref={galleryInput} type="file" />
    </section>
  );
}

function SignatureModal({
  bookingCode,
  guestName,
  onCancel,
  onSave,
}: {
  bookingCode: string;
  guestName: string;
  onCancel: () => void;
  onSave: (file: File) => void;
}) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const drawing = useRef(false);
  const [empty, setEmpty] = useState(true);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ratio = window.devicePixelRatio || 1;
    canvas.width = Math.round(canvas.clientWidth * ratio);
    canvas.height = Math.round(canvas.clientHeight * ratio);
    const context = canvas.getContext("2d");
    if (!context) return;
    context.scale(ratio, ratio);
    context.lineWidth = 3.2;
    context.lineCap = "round";
    context.lineJoin = "round";
    context.strokeStyle = "#1f3a33";
  }, []);

  function point(event: React.PointerEvent<HTMLCanvasElement>) {
    const rect = event.currentTarget.getBoundingClientRect();
    return { x: event.clientX - rect.left, y: event.clientY - rect.top };
  }

  function start(event: React.PointerEvent<HTMLCanvasElement>) {
    drawing.current = true;
    event.currentTarget.setPointerCapture(event.pointerId);
    const context = event.currentTarget.getContext("2d");
    const current = point(event);
    context?.beginPath();
    context?.moveTo(current.x, current.y);
  }

  function move(event: React.PointerEvent<HTMLCanvasElement>) {
    if (!drawing.current) return;
    const context = event.currentTarget.getContext("2d");
    const current = point(event);
    context?.lineTo(current.x, current.y);
    context?.stroke();
    if (empty) setEmpty(false);
  }

  function stop() {
    drawing.current = false;
  }

  function clear() {
    const canvas = canvasRef.current;
    canvas?.getContext("2d")?.clearRect(0, 0, canvas.width, canvas.height);
    setEmpty(true);
  }

  function save() {
    const canvas = canvasRef.current;
    if (!canvas || empty) return;
    const output = document.createElement("canvas");
    output.width = canvas.width;
    output.height = canvas.height;
    const context = output.getContext("2d");
    if (!context) return;
    context.fillStyle = "#ffffff";
    context.fillRect(0, 0, output.width, output.height);
    context.drawImage(canvas, 0, 0);
    output.toBlob((blob) => {
      if (blob) onSave(new File([blob], "tanda-tangan.png", { type: "image/png" }));
    }, "image/png");
  }

  return (
    <section aria-label="Tanda tangan tamu" aria-modal="true" className={styles.signature} role="dialog">
      <div className={styles.signatureTop}>
        <div>
          <h3>Tanda tangan tamu</h3>
          <p>
            Saya, {guestName}, menyatakan data yang saya berikan benar dan
            menyetujui ketentuan menginap KOOKA Residence untuk booking{" "}
            {bookingCode}.
          </p>
        </div>
        <button className={styles.secondary} onClick={onCancel} type="button">
          Batal
        </button>
      </div>
      <div className={styles.signatureArea}>
        <canvas
          aria-label="Area tanda tangan"
          onPointerCancel={stop}
          onPointerDown={start}
          onPointerLeave={stop}
          onPointerMove={move}
          onPointerUp={stop}
          ref={canvasRef}
        />
        <span aria-hidden="true" className={styles.signatureLine} />
        {empty ? (
          <span aria-hidden="true" className={styles.signatureHint}>
            Tanda tangan di sini
          </span>
        ) : null}
      </div>
      <div className={styles.signatureActions}>
        <button className={styles.secondaryLarge} onClick={clear} type="button">
          Hapus
        </button>
        <button className={styles.primaryLarge} disabled={empty} onClick={save} type="button">
          Selesai
        </button>
      </div>
    </section>
  );
}

function CameraIcon() {
  return (
    <svg aria-hidden="true" fill="none" height="56" stroke="currentColor" strokeLinecap="round" strokeLinejoin="round" strokeWidth="1.6" viewBox="0 0 24 24" width="56">
      <path d="M4 8h3l2-3h6l2 3h3v11H4z" />
      <circle cx="12" cy="13" r="4" />
    </svg>
  );
}
