"use client";

import { useRef, useState } from "react";
import type { OnlineBookingClosure } from "../../../src/modules/booking/online-booking-dates";
import { toJakartaDateString } from "../../../src/platform/clock";
import { dateLabel, post } from "./admin-workspace-data";
import { DateField } from "./FormControls";
import styles from "../staff.module.css";

type ClosureDraft = Omit<OnlineBookingClosure, "id"> & { id?: string };

export default function OnlineBookingClosures({
  closures,
  canManage,
  reload,
  setNotice,
}: {
  closures: OnlineBookingClosure[];
  canManage: boolean;
  reload: () => Promise<void>;
  setNotice: (notice: { tone: "success" | "error"; message: string }) => void;
}) {
  const [draft, setDraft] = useState<ClosureDraft | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const add = useRef<HTMLButtonElement>(null);

  function openDraft(closure?: OnlineBookingClosure) {
    const today = toJakartaDateString();
    setDraft(closure ?? { start: today, end: today, reason: "" });
    setError("");
  }

  async function save(reopenId?: string) {
    if (!canManage || busy || (!reopenId && !draft)) return;
    setBusy(true);
    setError("");
    try {
      await post("/api/staff/admin/configuration", reopenId
        ? { action: "REOPEN_ONLINE_BOOKING_DATES", id: reopenId }
        : { action: "SAVE_ONLINE_BOOKING_CLOSURE", ...draft });
      setDraft(null);
      await reload();
      setNotice({ tone: "success", message: reopenId
        ? "Jadwal penutupan dibuka kembali."
        : "Tanggal tutup booking online disimpan." });
      add.current?.focus();
    } catch (caught) {
      const message = caught instanceof Error ? caught.message : "Jadwal gagal disimpan.";
      if (!reopenId) setError(message);
      else setNotice({ tone: "error", message });
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className={styles.onlineBookingClosures} aria-label="Tanggal tutup booking online">
      <div className={styles.closureRow}>
        <div>
          <strong>Tanggal tutup booking online</strong>
          <p className={styles.inlineHint}>Berlaku untuk semua jenis kamar di website KOOKA.</p>
        </div>
        {canManage ? (
          <button className={styles.primaryButton} disabled={busy} onClick={() => openDraft()} ref={add} type="button">
            + Tambah tanggal
          </button>
        ) : null}
      </div>
      {canManage && draft ? (
        <form
          aria-label={draft.id ? "Edit tanggal tutup" : "Tambah tanggal tutup"}
          className={styles.onlineBookingClosuresForm}
          onSubmit={(event) => { event.preventDefault(); void save(); }}
        >
          <div className={styles.formGrid}>
            <div className={styles.fieldGroup}>
              <span>Malam pertama</span>
              <DateField ariaLabel="Malam pertama" value={draft.start} onChange={(start) => {
                setDraft({ ...draft, start, end: draft.end < start ? start : draft.end });
                setError("");
              }} />
            </div>
            <div className={styles.fieldGroup}>
              <span>Malam terakhir</span>
              <DateField ariaLabel="Malam terakhir" min={draft.start} value={draft.end} onChange={(end) => {
                setDraft({ ...draft, end });
                setError("");
              }} />
            </div>
          </div>
          <p className={styles.inlineHint}>Untuk menutup satu malam, pilih tanggal yang sama.</p>
          <label>
            Alasan internal (opsional)
            <input disabled={busy} maxLength={100} value={draft.reason} onChange={(event) => {
              setDraft({ ...draft, reason: event.target.value });
              setError("");
            }} />
          </label>
          {error ? <p role="alert">{error}</p> : null}
          <div className={styles.formActions}>
            <button className={styles.secondaryButton} disabled={busy} onClick={() => {
              setDraft(null);
              add.current?.focus();
            }} type="button">Batal</button>
            <button className={styles.primaryButton} disabled={busy} type="submit">
              {busy ? "Menyimpan…" : "Simpan tanggal"}
            </button>
          </div>
        </form>
      ) : null}
      {closures.length ? (
        <ul className={styles.closureList}>
          {closures.map((closure) => {
            const label = closure.start === closure.end ? dateLabel(closure.start)
              : `${dateLabel(closure.start)} – ${dateLabel(closure.end)}`;
            return (
              <li className={styles.closureRow} key={closure.id}>
                <div>
                  <strong>{label}</strong>
                  {closure.reason ? <p className={styles.inlineHint}>{closure.reason}</p> : null}
                </div>
                {canManage ? (
                  <div className={styles.formActions}>
                    <button aria-label={`Edit ${label}`} className={styles.secondaryButton} disabled={busy} onClick={() => openDraft(closure)} type="button">Edit</button>
                    <button aria-label={`Buka kembali ${label}`} className={styles.secondaryButton} disabled={busy} onClick={() => void save(closure.id)} type="button">Buka kembali</button>
                  </div>
                ) : null}
              </li>
            );
          })}
        </ul>
      ) : <p className={styles.inlineHint}>Belum ada tanggal tutup.</p>}
    </section>
  );
}
