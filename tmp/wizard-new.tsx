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

/** One room line of the booking that can be checked in from the wizard. */
export type WizardRoom = {
  reservationRoomId: string;
  roomStayId: string | null;
  roomTypeName: string;
  checkInDate: string;
  checkoutDate: string;
  adults: number;
  childCount: number;
  allocatedUnit: WizardRoomUnit | null;
  availableUnits: WizardRoomUnit[];
  capturedTypes: string[];
};

/** A room of the same booking that already checked in with identity/signature. */
export type WizardReuseSource = {
  roomStayId: string;
  roomNumber: string | null;
  identityLabel: string | null;
  hasIdentity: boolean;
  hasSignature: boolean;
};

type CaptureType = "IDENTITY_DOCUMENT" | "SIGNATURE";
type IdMode = "photo" | "refused" | "skip";
type SignatureMode = "sign" | "refused" | "skip";
type ExtraIdentity = { file: File | null; type: string; number: string; name: string };
type Mutate = (
  endpoint: string,
  body: Record<string, unknown>,
) => Promise<Record<string, unknown>>;

const identityTypes = ["KTP", "Paspor", "SIM", "KITAS"];

export function roomIsOccupied(unit: WizardRoomUnit | undefined | null) {
  return unit?.occupancyStatus === "OCCUPIED";
}

export function roomIsReady(unit: WizardRoomUnit | undefined | null) {
  return !roomIsOccupied(unit) && unit?.serviceabilityStatus === "IN_SERVICE";
}

function roomStatusLabel(unit: WizardRoomUnit) {
  if (roomIsOccupied(unit)) return "Masih ditempati tamu";
  return roomIsReady(unit) ? "Siap ditempati" : "Dalam perawatan";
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

function joinRooms(names: string[]) {
  if (names.length <= 1) return names.join("");
  return `${names.slice(0, -1).join(", ")} dan ${names[names.length - 1]}`;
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
  balanceIdr,
  rooms,
  reuseSource,
  mutate,
  onClose,
  onCompleted,
}: {
  bookingCode: string;
  guestName: string;
  balanceIdr: number;
  rooms: WizardRoom[];
  reuseSource: WizardReuseSource | null;
  mutate: Mutate;
  onClose: () => void;
  onCompleted: (message: string) => Promise<void>;
}) {
  const multi = rooms.length > 1;
  const [step, setStep] = useState(1);
  const [included, setIncluded] = useState<Record<string, boolean>>(() =>
    Object.fromEntries(rooms.map((room) => [room.reservationRoomId, true])),
  );
  const [unitIds, setUnitIds] = useState<Record<string, string>>(() =>
    Object.fromEntries(
      rooms.map((room) => [room.reservationRoomId, room.allocatedUnit?.id ?? ""]),
    ),
  );
  const [reuse, setReuse] = useState(Boolean(reuseSource));
  const allHave = (type: string) =>
    rooms.every((room) => room.capturedTypes.includes(type));
  const [idMode, setIdMode] = useState<IdMode>(
    allHave("IDENTITY_DOCUMENT") ? "skip" : "photo",
  );
  const [idFile, setIdFile] = useState<File | null>(null);
  const [idType, setIdType] = useState("KTP");
  const [idNumber, setIdNumber] = useState("");
  const [idReason, setIdReason] = useState("");
  const [perRoom, setPerRoom] = useState(false);
  const [extraIds, setExtraIds] = useState<Record<string, ExtraIdentity>>({});
  const [signatureMode, setSignatureMode] = useState<SignatureMode>("sign");
  const [signatureFile, setSignatureFile] = useState<File | null>(null);
  const [signatureReason, setSignatureReason] = useState("");
  const [note, setNote] = useState("");
  const [cameraTarget, setCameraTarget] = useState("");
  const [signing, setSigning] = useState(false);
  const [saving, setSaving] = useState(false);
  const [progress, setProgress] = useState("");
  const [error, setError] = useState("");
  const [done, setDone] = useState<{ title: string; text: string } | null>(null);
  const saved = useRef<{
    rooms: Record<string, { stayId: string | null; steps: Set<string> }>;
    files: Record<string, string>;
  }>({
    rooms: Object.fromEntries(
      rooms.map((room) => [
        room.reservationRoomId,
        { stayId: room.roomStayId, steps: new Set<string>() },
      ]),
    ),
    files: {},
  });
  const mainRef = useRef<HTMLElement>(null);
  const idPreview = usePreview(idFile);
  const signaturePreview = usePreview(signatureFile);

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

  const selected = rooms.filter((room) => included[room.reservationRoomId]);
  const later = rooms.filter((room) => !included[room.reservationRoomId]);
  const unitFor = (room: WizardRoom) => {
    const id = unitIds[room.reservationRoomId];
    return (
      (room.allocatedUnit?.id === id ? room.allocatedUnit : null) ??
      room.availableUnits.find((unit) => unit.id === id) ??
      null
    );
  };
  // Units already held by another line of this booking cannot be picked twice.
  const heldElsewhere = (room: WizardRoom, unitId: string) =>
    rooms.some(
      (other) =>
        other.reservationRoomId !== room.reservationRoomId &&
        (other.allocatedUnit?.id === unitId ||
          (included[other.reservationRoomId] &&
            unitIds[other.reservationRoomId] === unitId)),
    );
  const roomReady = (room: WizardRoom) => roomIsReady(unitFor(room));
  const roomNames = selected.map(
    (room) => `Kamar ${unitFor(room)?.roomNumber ?? "?"}`,
  );
  const idAlreadySaved = selected.length > 0 &&
    selected.every((room) => room.capturedTypes.includes("IDENTITY_DOCUMENT"));
  const signatureAlreadySaved = selected.length > 0 &&
    selected.every((room) => room.capturedTypes.includes("SIGNATURE"));
  const extraFor = (room: WizardRoom): ExtraIdentity | undefined =>
    perRoom ? extraIds[room.reservationRoomId] : undefined;

  const identityValid =
    idMode === "skip" ||
    (idMode === "photo"
      ? Boolean(idFile) &&
        idNumber.trim().length >= 6 &&
        selected.every((room) => {
          const extra = extraFor(room);
          return !extra || (Boolean(extra.file) && extra.number.trim().length >= 6);
        })
      : idReason.trim().length >= 3);
  const signatureValid =
    signatureMode === "sign"
      ? Boolean(signatureFile) || signatureAlreadySaved
      : signatureMode === "skip" || signatureReason.trim().length >= 3;
  const roomsValid = selected.length > 0 && selected.every(roomReady);
  const canContinue =
    step === 1
      ? roomsValid
      : step === 2
        ? identityValid
        : step === 3
          ? signatureValid
          : roomsValid;

  const steps = [
    { label: "Kamar", sub: multi ? "Semua kamar" : "Nomor kamar" },
    { label: "Identitas", sub: reuse ? "Dipakai ulang" : multi ? "Sekali saja" : "Foto KTP" },
    { label: "Tanda tangan", sub: reuse ? "Dipakai ulang" : multi ? "Sekali saja" : "Oleh tamu" },
    { label: "Check-in", sub: multi ? "Semua sekaligus" : "Periksa & simpan" },
  ];

  async function fileId(key: string, file: File, type: CaptureType) {
    const cached = saved.current.files[key];
    if (cached) return cached;
    const id = await uploadCapture(file, type);
    saved.current.files[key] = id;
    return id;
  }

  async function capture(
    room: WizardRoom,
    type: CaptureType,
    outcome: "CAPTURED" | "DECLINED" | "SKIPPED",
    options: { fileId?: string; reason?: string; identity?: object },
  ) {
    const state = saved.current.rooms[room.reservationRoomId]!;
    if (state.steps.has(type)) return;
    const result = await mutate("/api/staff/stays", {
      action: "CAPTURE_CHECKIN",
      roomStayId: state.stayId ?? undefined,
      reservationRoomId: room.reservationRoomId,
      captureType: type,
      outcome,
      fileId: options.fileId,
      reason: options.reason,
      identity: options.identity,
    });
    if (!state.stayId && result.roomStayId) state.stayId = String(result.roomStayId);
    state.steps.add(type);
  }

  async function registerRoom(room: WizardRoom) {
    const state = saved.current.rooms[room.reservationRoomId]!;
    if (reuse && reuseSource) {
      if (state.steps.has("COPY")) return;
      const result = await mutate("/api/staff/stays", {
        action: "COPY_CHECKIN_CAPTURES",
        sourceRoomStayId: reuseSource.roomStayId,
        roomStayId: state.stayId ?? undefined,
        reservationRoomId: room.reservationRoomId,
      });
      if (!state.stayId && result.roomStayId) state.stayId = String(result.roomStayId);
      state.steps.add("COPY");
      return;
    }
    const extra = extraFor(room);
    if (idMode === "photo" && extra?.file) {
      await capture(room, "IDENTITY_DOCUMENT", "CAPTURED", {
        fileId: await fileId(`id:${room.reservationRoomId}`, extra.file, "IDENTITY_DOCUMENT"),
        identity: {
          type: extra.type,
          number: extra.number.trim(),
          nameOnIdentity: extra.name.trim() || undefined,
        },
      });
    } else if (idMode === "photo" && idFile) {
      await capture(room, "IDENTITY_DOCUMENT", "CAPTURED", {
        fileId: await fileId("id", idFile, "IDENTITY_DOCUMENT"),
        identity: { type: idType, number: idNumber.trim() },
      });
    } else if (idMode === "refused") {
      await capture(room, "IDENTITY_DOCUMENT", "DECLINED", {
        reason: idReason.trim(),
      });
    } else if (!room.capturedTypes.includes("IDENTITY_DOCUMENT")) {
      await capture(room, "IDENTITY_DOCUMENT", "SKIPPED", {
        reason: idReason.trim() || "Dilewati saat check-in",
      });
    }
    if (signatureMode === "sign" && signatureFile) {
      await capture(room, "SIGNATURE", "CAPTURED", {
        fileId: await fileId("signature", signatureFile, "SIGNATURE"),
      });
    } else if (signatureMode === "refused") {
      await capture(room, "SIGNATURE", "DECLINED", {
        reason: signatureReason.trim(),
      });
    } else if (
      signatureMode === "skip" &&
      !room.capturedTypes.includes("SIGNATURE")
    ) {
      await capture(room, "SIGNATURE", "SKIPPED", {
        reason: signatureReason.trim() || "Dilewati saat check-in",
      });
    }
  }

  async function submit() {
    if (!roomsValid || saving) return;
    setSaving(true);
    setError("");
    try {
      for (const room of selected) {
        const state = saved.current.rooms[room.reservationRoomId]!;
        const unit = unitFor(room)!;
        if (!room.allocatedUnit && !state.steps.has("ASSIGN")) {
          setProgress(`Mengalokasikan Kamar ${unit.roomNumber}…`);
          const result = await mutate("/api/staff/room-board", {
            action: "ASSIGN",
            reservationRoomId: room.reservationRoomId,
            roomUnitId: unit.id,
            reason: "Alokasi nomor kamar saat check-in",
          });
          state.stayId = String(result.roomStayId ?? state.stayId ?? "") || null;
          state.steps.add("ASSIGN");
        }
      }
      for (const room of selected) {
        setProgress(
          reuse
            ? `Memakai ulang identitas untuk Kamar ${unitFor(room)?.roomNumber}…`
            : `Menyimpan identitas & tanda tangan Kamar ${unitFor(room)?.roomNumber}…`,
        );
        await registerRoom(room);
      }
      const trimmed = note.trim();
      const reason =
        trimmed.length >= 3
          ? trimmed
          : trimmed
            ? `Check-in oleh Front Office: ${trimmed}`
            : selected.length > 1
              ? "Check-in grup oleh Front Office"
              : "Check-in oleh Front Office";
      for (const room of selected) {
        const state = saved.current.rooms[room.reservationRoomId]!;
        if (state.steps.has("CHECK_IN")) continue;
        if (!state.stayId)
          throw new Error(
            "Data masa inap belum tersedia. Muat ulang data lalu coba lagi.",
          );
        setProgress(`Check-in Kamar ${unitFor(room)?.roomNumber}…`);
        await mutate("/api/staff/stays", {
          action: "CHECK_IN",
          roomStayId: state.stayId,
          overrideReadiness: false,
          reason,
        });
        state.steps.add("CHECK_IN");
      }
      const names = joinRooms(roomNames);
      setDone({
        title:
          selected.length > 1
            ? `${selected.length} kamar sudah check-in`
            : `${guestName} sudah check-in`,
        text:
          `${names} sekarang ditempati ${guestName}.` +
          (later.length
            ? ` ${later.length} kamar menyusul; saat tamunya datang, identitas dan tanda tangan bisa dipakai ulang.`
            : ""),
      });
      await onCompleted(`${guestName} berhasil check-in di ${names}.`);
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
    if (step === 4) void submit();
    else setStep(reuse && step === 1 ? 4 : step + 1);
  }

  function back() {
    setStep(reuse && step === 4 ? 1 : step - 1);
  }

  const balanceOutstanding = Math.abs(balanceIdr) >= 0.5;
  const extraCount = selected.filter((room) => extraFor(room)?.file).length;
  const summary = [
    ...selected.map((room) => {
      const unit = unitFor(room);
      return {
        key: room.reservationRoomId,
        label: room.roomTypeName,
        value: unit ? `Kamar ${unit.roomNumber}` : "-",
        ok: roomReady(room),
      };
    }),
    ...later.map((room) => ({
      key: room.reservationRoomId,
      label: room.roomTypeName,
      value: "Menyusul",
      ok: false,
    })),
    {
      key: "identity",
      label: "Identitas",
      value: reuse
        ? `${reuseSource?.identityLabel ?? "Identitas"} · dipakai ulang`
        : idMode === "photo"
          ? `${idType} •••• ${idNumber.slice(-4) || "----"}${
              extraCount ? ` · +${extraCount} identitas lain` : multi ? " · semua kamar" : ""
            }`
          : idMode === "refused"
            ? "Tamu menolak"
            : idAlreadySaved
              ? "Sudah tersimpan sebelumnya"
              : "Dilewati",
      ok: reuse || idMode === "photo" || idAlreadySaved,
    },
    {
      key: "signature",
      label: "Tanda tangan",
      value: reuse
        ? reuseSource?.hasSignature
          ? "Dipakai ulang"
          : "Tidak ada"
        : signatureMode === "refused"
          ? "Tamu menolak"
          : signatureMode === "skip"
            ? signatureAlreadySaved
              ? "Sudah tersimpan sebelumnya"
              : "Dilewati"
            : signatureFile
              ? multi
                ? `1 tanda tangan · ${selected.length} kamar`
                : "Sudah ditandatangani"
              : "Sudah tersimpan sebelumnya",
      ok:
        reuse
          ? Boolean(reuseSource?.hasSignature)
          : signatureMode === "sign" ||
            (signatureMode === "skip" && signatureAlreadySaved),
    },
    {
      key: "balance",
      label: "Sisa tagihan booking",
      value: formatIdr(balanceIdr),
      ok: !balanceOutstanding,
    },
  ];

  const pill = (active: boolean) =>
    `${styles.pill} ${active ? styles.pillActive : ""}`;
  const cameraRoom = rooms.find((room) => room.reservationRoomId === cameraTarget);
  const first = rooms[0]!;
  const checkInDate = rooms.reduce((min, room) => (room.checkInDate < min ? room.checkInDate : min), first.checkInDate);
  const checkoutDate = rooms.reduce((max, room) => (room.checkoutDate > max ? room.checkoutDate : max), first.checkoutDate);
  const adults = rooms.reduce((sum, room) => sum + room.adults, 0);
  const childCount = rooms.reduce((sum, room) => sum + room.childCount, 0);

  return createPortal(
    <div
      aria-labelledby="checkin-wizard-title"
      aria-modal="true"
      className={styles.overlay}
      role="dialog"
    >
      <header className={styles.header}>
        <div>
          <p>Front Office · {multi ? "Check-in grup" : "Check-in tamu"}</p>
          <h2 id="checkin-wizard-title">{guestName}</h2>
          <p>
            {bookingCode} ·{" "}
            {multi ? `${rooms.length} kamar` : first.roomTypeName} ·{" "}
            {formatDate(checkInDate)}–{formatDate(checkoutDate)} · {adults} dewasa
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
            done || number < step || (reuse && (number === 2 || number === 3))
              ? "done"
              : number === step
                ? "now"
                : "todo";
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
            <h3>{done.title}</h3>
            <p>{done.text}</p>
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
                  <dt>{multi ? "Kamar dipesan" : "Tipe kamar"}</dt>
                  <dd>
                    {rooms.map((room) => (
                      <span className={styles.factLine} key={room.reservationRoomId}>
                        {room.roomTypeName}
                      </span>
                    ))}
                  </dd>
                </div>
                <div>
                  <dt>Sisa tagihan</dt>
                  <dd data-warning={balanceOutstanding}>{formatIdr(balanceIdr)}</dd>
                </div>
              </dl>
              {reuseSource ? (
                <div className={styles.reuseBox}>
                  <label className={styles.check}>
                    <input
                      checked={reuse}
                      onChange={(event) => setReuse(event.target.checked)}
                      type="checkbox"
                    />
                    Pakai ulang identitas &amp; tanda tangan
                  </label>
                  <small>
                    Diambil saat check-in
                    {reuseSource.roomNumber ? ` Kamar ${reuseSource.roomNumber}` : " sebelumnya"}
                    {reuseSource.identityLabel ? ` · ${reuseSource.identityLabel}` : ""}.
                  </small>
                </div>
              ) : null}
            </section>
            <section className={styles.stack}>
              <div>
                <h3 className={styles.sectionTitle}>
                  {multi ? "Nomor kamar untuk setiap kamar" : "Nomor kamar"}
                </h3>
                {multi ? (
                  <p className={styles.muted}>
                    Hapus centang kamar yang tamunya belum datang. Kamar itu bisa
                    di-check-in menyusul.
                  </p>
                ) : null}
              </div>
              {rooms.map((room) => {
                const on = Boolean(included[room.reservationRoomId]);
                const unit = unitFor(room);
                const options = room.allocatedUnit
                  ? [room.allocatedUnit]
                  : [...room.availableUnits].sort(
                      (a, b) => Number(!roomIsReady(a)) - Number(!roomIsReady(b)),
                    );
                return (
                  <div
                    className={styles.roomLine}
                    data-off={!on}
                    key={room.reservationRoomId}
                  >
                    <div className={styles.roomLineHead}>
                      <div>
                        <strong>{room.roomTypeName}</strong>
                        <span>
                          {" "}· {room.adults} dewasa
                          {room.childCount ? ` · ${room.childCount} anak` : ""}
                        </span>
                      </div>
                      {multi ? (
                        <label className={styles.check}>
                          <input
                            checked={on}
                            onChange={(event) =>
                              setIncluded({
                                ...included,
                                [room.reservationRoomId]: event.target.checked,
                              })
                            }
                            type="checkbox"
                          />
                          Check-in sekarang
                        </label>
                      ) : null}
                    </div>
                    {on ? (
                      <>
                        {options.length ? (
                          <div className={styles.roomGrid}>
                            {options.map((entry) => {
                              const taken = heldElsewhere(room, entry.id);
                              const usable = roomIsReady(entry) && !taken;
                              return (
                                <button
                                  aria-pressed={entry.id === unit?.id}
                                  className={styles.roomTile}
                                  data-selected={entry.id === unit?.id}
                                  disabled={!room.allocatedUnit && !usable}
                                  key={entry.id}
                                  onClick={() =>
                                    setUnitIds({
                                      ...unitIds,
                                      [room.reservationRoomId]: entry.id,
                                    })
                                  }
                                  type="button"
                                >
                                  <strong>Kamar {entry.roomNumber}</strong>
                                  <span data-ready={roomIsReady(entry) && !taken}>
                                    {taken ? "Dipilih kamar lain" : roomStatusLabel(entry)}
                                  </span>
                                </button>
                              );
                            })}
                          </div>
                        ) : (
                          <p className={styles.warning}>
                            Tidak ada nomor kamar tipe ini yang tersedia untuk
                            seluruh masa inap. Periksa Pantauan kamar.
                          </p>
                        )}
                        {room.allocatedUnit && !roomIsReady(room.allocatedUnit) ? (
                          <p className={styles.warning}>
                            Kamar {room.allocatedUnit.roomNumber}{" "}
                            {roomIsOccupied(room.allocatedUnit)
                              ? "masih ditempati tamu sebelumnya. Checkout tamu tersebut dulu"
                              : "sedang dalam perawatan"}
                            , atau gunakan Pindah kamar.
                            {multi ? " Kamar lain tetap bisa check-in dengan menghapus centang kamar ini." : ""}
                          </p>
                        ) : null}
                      </>
                    ) : (
                      <p className={styles.muted}>
                        Menyusul. Check-in kamar ini saat tamunya datang.
                      </p>
                    )}
                  </div>
                );
              })}
            </section>
          </div>
        ) : null}

        {!done && step === 2 ? (
          <div className={styles.stack}>
            {idAlreadySaved ? (
              <p className={styles.info}>
                Identitas tamu sudah tersimpan sebelumnya. Pilih Lewati bila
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
              <>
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
                            onClick={() => setCameraTarget("main")}
                            type="button"
                          >
                            Ulangi foto
                          </button>
                        </div>
                      </div>
                    ) : (
                      <button
                        className={styles.captureButton}
                        onClick={() => setCameraTarget("main")}
                        type="button"
                      >
                        <CameraIcon />
                        <strong>
                          {multi
                            ? "Foto identitas tamu utama"
                            : "Foto identitas dengan kamera belakang"}
                        </strong>
                        <span>
                          {multi ? "Sekali untuk seluruh booking" : "Kamera tablet langsung terbuka"}
                        </span>
                      </button>
                    )}
                  </section>
                  <section className={`${styles.card} ${styles.stack}`}>
                    <IdentityFields
                      idPrefix="main"
                      number={idNumber}
                      onNumber={setIdNumber}
                      onType={setIdType}
                      pill={pill}
                      type={idType}
                    />
                    <p className={styles.muted}>
                      {multi
                        ? "Identitas ini dicatat untuk semua kamar. Setelah disimpan, hanya 4 digit terakhir yang tampil."
                        : "Setelah disimpan, sistem hanya menampilkan 4 digit terakhir."}
                    </p>
                  </section>
                </div>
                {multi && selected.length > 1 ? (
                  <section className={`${styles.card} ${styles.stack}`}>
                    <label className={styles.check}>
                      <input
                        checked={perRoom}
                        onChange={(event) => setPerRoom(event.target.checked)}
                        type="checkbox"
                      />
                      Tambah identitas per kamar
                      <span className={styles.muted}>
                        {" "}(bila tiap kamar diisi orang berbeda)
                      </span>
                    </label>
                    {perRoom
                      ? selected.map((room) => {
                          const extra = extraIds[room.reservationRoomId];
                          const setExtra = (patch: Partial<ExtraIdentity> | null) =>
                            setExtraIds((current) => {
                              const nextValue = { ...current };
                              if (patch === null) delete nextValue[room.reservationRoomId];
                              else
                                nextValue[room.reservationRoomId] = {
                                  file: null,
                                  type: "KTP",
                                  number: "",
                                  name: "",
                                  ...current[room.reservationRoomId],
                                  ...patch,
                                };
                              return nextValue;
                            });
                          return (
                            <div className={styles.extraRoom} key={room.reservationRoomId}>
                              <div className={styles.roomLineHead}>
                                <span>
                                  <strong>Kamar {unitFor(room)?.roomNumber}</strong> ·{" "}
                                  {room.roomTypeName}
                                </span>
                                <div className={styles.pills}>
                                  <button
                                    aria-pressed={!extra}
                                    className={pill(!extra)}
                                    onClick={() => setExtra(null)}
                                    type="button"
                                  >
                                    Pakai identitas tamu utama
                                  </button>
                                  <button
                                    aria-pressed={Boolean(extra)}
                                    className={pill(Boolean(extra))}
                                    onClick={() => setExtra({})}
                                    type="button"
                                  >
                                    Identitas lain
                                  </button>
                                </div>
                              </div>
                              {extra ? (
                                <div className={styles.extraFields}>
                                  <button
                                    className={styles.secondary}
                                    onClick={() => setCameraTarget(room.reservationRoomId)}
                                    type="button"
                                  >
                                    {extra.file ? "Foto tersimpan · ulangi" : "Foto identitas"}
                                  </button>
                                  <IdentityFields
                                    idPrefix={room.reservationRoomId}
                                    number={extra.number}
                                    onNumber={(number) => setExtra({ number })}
                                    onType={(type) => setExtra({ type })}
                                    pill={pill}
                                    type={extra.type}
                                  />
                                  <label className={styles.field}>
                                    Nama sesuai identitas
                                    <input
                                      autoComplete="off"
                                      maxLength={200}
                                      onChange={(event) => setExtra({ name: event.target.value })}
                                      value={extra.name}
                                    />
                                  </label>
                                </div>
                              ) : null}
                            </div>
                          );
                        })
                      : null}
                  </section>
                ) : null}
              </>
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
                  {multi
                    ? `Satu tanda tangan untuk ${selected.length} kamar. `
                    : ""}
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
                <div className={styles.summaryRow} key={row.key}>
                  <span>{row.label}</span>
                  <strong data-ok={row.ok}>{row.value}</strong>
                </div>
              ))}
            </section>
            <section className={styles.stack}>
              <label className={styles.field}>
                Catatan (opsional)
                <textarea
                  onChange={(event) => setNote(event.target.value)}
                  placeholder="Contoh: Tamu minta extra bantal"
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
                {multi
                  ? "Semua kamar yang dicentang langsung berstatus ditempati. Identitas dan tanda tangan dicatat ke setiap kamar."
                  : "Data identitas dan tanda tangan disimpan bersamaan saat tombol Check-in ditekan."}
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
            onClick={back}
            type="button"
          >
            Kembali
          </button>
          <span className={styles.muted} role="status">
            {progress}
          </span>
          <button
            className={step === 4 ? styles.confirm : styles.primaryLarge}
            disabled={!canContinue || saving}
            onClick={next}
            type="button"
          >
            {saving
              ? "Menyimpan…"
              : step === 4
                ? selected.length > 1
                  ? `Check-in ${selected.length} kamar`
                  : "Check-in sekarang"
                : "Lanjut"}
          </button>
        </footer>
      ) : null}

      {cameraTarget ? (
        <CameraModal
          frame="card"
          hint="Posisikan identitas di dalam bingkai dan pastikan tulisannya terbaca."
          onCapture={(file) => {
            if (cameraTarget === "main") setIdFile(file);
            else
              setExtraIds((current) => ({
                ...current,
                [cameraTarget]: {
                  type: "KTP",
                  number: "",
                  name: "",
                  ...current[cameraTarget],
                  file,
                },
              }));
            setCameraTarget("");
          }}
          onClose={() => setCameraTarget("")}
          title={
            cameraRoom
              ? `Identitas Kamar ${unitFor(cameraRoom)?.roomNumber ?? ""}`
              : "Foto identitas"
          }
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
          roomsText={multi ? joinRooms(roomNames) : ""}
        />
      ) : null}
    </div>,
    document.body,
  );
}

function IdentityFields({
  idPrefix,
  number,
  onNumber,
  onType,
  pill,
  type,
}: {
  idPrefix: string;
  number: string;
  onNumber: (value: string) => void;
  onType: (value: string) => void;
  pill: (active: boolean) => string;
  type: string;
}) {
  const labelId = `identity-type-${idPrefix}`;
  return (
    <>
      <div>
        <p className={styles.label} id={labelId}>
          Jenis identitas
        </p>
        <div aria-labelledby={labelId} className={styles.pills} role="group">
          {identityTypes.map((entry) => (
            <button
              aria-pressed={type === entry}
              className={pill(type === entry)}
              key={entry}
              onClick={() => onType(entry)}
              type="button"
            >
              {entry}
            </button>
          ))}
        </div>
      </div>
      <label className={styles.field}>
        Nomor identitas
        <input
          autoComplete="off"
          inputMode={type === "KTP" ? "numeric" : "text"}
          maxLength={40}
          onChange={(event) => onNumber(event.target.value)}
          placeholder={type === "KTP" ? "16 digit NIK" : "Nomor dokumen"}
          value={number}
        />
      </label>
    </>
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
