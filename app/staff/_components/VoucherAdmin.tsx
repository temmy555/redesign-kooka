"use client";

import { useEffect, useState, type FormEvent } from "react";

import { toJakartaDateString } from "../../../src/platform/clock";
import { dateLabel, idr, post } from "./admin-workspace-data";
import StaffNotice from "./StaffNotice";
import styles from "../settings-workspace.module.css";

const endpoint = "/api/staff/admin/vouchers";

type Voucher = {
  id: string;
  code: string;
  name: string;
  kind: "FIXED" | "PERCENT";
  value: number;
  quota: number;
  startsOn: string;
  endsOn: string;
  enabled: boolean;
  held: number;
  used: number;
  available: number;
};

type Usage = {
  bookingCode: string;
  source: string;
  status: "HELD" | "USED" | "RELEASED";
  discountIdr: string;
  createdAt: string;
  resolvedAt: string | null;
};

const usageLabels = {
  HELD: "Ditahan",
  USED: "Terpakai",
  RELEASED: "Dikembalikan",
};

function voucherStatus(voucher: Voucher, today: string) {
  if (!voucher.enabled) return "Nonaktif";
  if (today < voucher.startsOn) return "Terjadwal";
  if (today > voucher.endsOn) return "Kedaluwarsa";
  return "Aktif";
}

export default function VoucherAdmin({
  canManage,
  data,
  load,
}: {
  canManage: boolean;
  data?: { today: string; vouchers: Voucher[] };
  load: () => Promise<void>;
}) {
  const [selectedId, setSelectedId] = useState("");
  const [creating, setCreating] = useState(false);
  const [busy, setBusy] = useState(false);
  const [kind, setKind] = useState("FIXED");
  const [page, setPage] = useState(1);
  const [notice, setNotice] = useState<{
    tone: "error" | "success";
    message: string;
  } | null>(null);
  const [history, setHistory] = useState<{
    key: string;
    rows: Usage[];
    hasNext: boolean;
    failed?: boolean;
  }>();
  const selected =
    data?.vouchers.find((voucher) => voucher.id === selectedId) ??
    data?.vouchers[0];
  const voucherId = selected?.id;
  const historyKey = voucherId + ":" + page;
  const visibleHistory = history?.key === historyKey ? history : undefined;
  const today = data?.today ?? toJakartaDateString();

  useEffect(() => {
    if (!voucherId || creating) return;
    const controller = new AbortController();
    const query = new URLSearchParams({ voucherId, page: String(page) });
    void fetch(endpoint + "?" + query.toString(), {
      cache: "no-store",
      signal: controller.signal,
    })
      .then(async (response) => {
        if (!response.ok) throw new Error("Riwayat belum dapat dimuat.");
        const result: { history: Usage[]; hasNext: boolean } =
          await response.json();
        if (!controller.signal.aborted)
          setHistory({
            key: historyKey,
            rows: result.history,
            hasNext: result.hasNext,
          });
      })
      .catch(() => {
        if (!controller.signal.aborted)
          setHistory({
            key: historyKey,
            rows: [],
            hasNext: false,
            failed: true,
          });
      });
    return () => controller.abort();
  }, [creating, data, historyKey, page, voucherId]);

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    setBusy(true);
    setNotice(null);
    try {
      const result = await post(endpoint, {
        action: "CREATE",
        code: form.get("code"),
        name: form.get("name"),
        kind,
        value: Number(form.get("value")),
        quota: Number(form.get("quota")),
        startsOn: form.get("startsOn"),
        endsOn: form.get("endsOn"),
        enabled: form.get("enabled") === "true",
      });
      setSelectedId(String(result.id));
      setCreating(false);
      setPage(1);
      await load();
      setNotice({ tone: "success", message: "Voucher berhasil dibuat." });
    } catch (error) {
      setNotice({
        tone: "error",
        message:
          error instanceof Error
            ? error.message
            : "Voucher belum dapat disimpan.",
      });
    } finally {
      setBusy(false);
    }
  }

  async function toggle(voucher: Voucher) {
    setBusy(true);
    setNotice(null);
    try {
      await post(endpoint, {
        action: "SET_ENABLED",
        id: voucher.id,
        enabled: !voucher.enabled,
      });
      await load();
    } catch (error) {
      setNotice({
        tone: "error",
        message:
          error instanceof Error
            ? error.message
            : "Status voucher belum dapat diubah.",
      });
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className={styles.workspace} aria-labelledby="voucher-heading">
      <div className={styles.heading}>
        <h2 id="voucher-heading">Voucher Diskon</h2>
      </div>
      <StaffNotice notice={notice} onDismiss={() => setNotice(null)} />
      <div
        className={styles.columns}
        data-editor={Boolean(selected || creating)}
      >
        <section className={styles.listPanel}>
          <div className={styles.listHeader}>
            <div>
              <h3>Daftar voucher</h3>
              <p>
                {data ? data.vouchers.length + " voucher" : "Memuat voucher…"}
              </p>
            </div>
            {canManage && (
              <button
                className={styles.primary}
                disabled={busy}
                onClick={() => {
                  setKind("FIXED");
                  setCreating(true);
                }}
                type="button"
              >
                + Buat voucher
              </button>
            )}
          </div>
          {data?.vouchers.length ? (
            <ul className={styles.records}>
              {data.vouchers.map((voucher) => (
                <li
                  key={voucher.id}
                  className={styles.record}
                  data-selected={!creating && selected?.id === voucher.id}
                >
                  <div className={styles.recordCopy}>
                    <strong>{voucher.code}</strong>
                    <p>
                      {voucher.name} ·{" "}
                      {voucher.kind === "FIXED"
                        ? idr(voucher.value)
                        : voucher.value + "%"}
                    </p>
                    <span className={styles.status}>
                      {voucherStatus(voucher, today)}
                    </span>
                  </div>
                  <button
                    className={styles.secondary}
                    aria-label={"Lihat kuota " + voucher.code}
                    onClick={() => {
                      setSelectedId(voucher.id);
                      setPage(1);
                      setCreating(false);
                    }}
                    type="button"
                  >
                    Lihat kuota
                  </button>
                </li>
              ))}
            </ul>
          ) : data ? (
            <p className={styles.empty}>Belum ada voucher.</p>
          ) : null}
        </section>
        {creating && canManage ? (
          <section className={styles.editorPanel}>
            <div className={styles.editorHeader}>
              <h3>Buat voucher</h3>
            </div>
            <form className={styles.form} onSubmit={save}>
              <fieldset className={styles.fields} disabled={busy}>
                <div className={styles.fieldPair}>
                  <label>
                    Kode voucher
                    <input
                      autoCapitalize="characters"
                      maxLength={24}
                      name="code"
                      pattern="[A-Za-z0-9\-]+"
                      required
                      placeholder="DEAL-ANDI"
                    />
                  </label>
                  <label>
                    Nama voucher
                    <input name="name" maxLength={100} required />
                  </label>
                </div>
                <div className={styles.fieldPair}>
                  <label>
                    Jenis diskon
                    <select
                      value={kind}
                      onChange={(event) => setKind(event.target.value)}
                    >
                      <option value="FIXED">Nominal rupiah</option>
                      <option value="PERCENT">Persentase</option>
                    </select>
                  </label>
                  <label>
                    {kind === "PERCENT"
                      ? "Nilai diskon (%)"
                      : "Nilai diskon (Rp)"}
                    <input
                      name="value"
                      type="number"
                      inputMode="numeric"
                      min={1}
                      max={kind === "PERCENT" ? 100 : 2_147_483_647}
                      step={1}
                      required
                    />
                  </label>
                </div>
                <div className={styles.fieldPair}>
                  <label>
                    Mulai berlaku (WIB)
                    <input
                      name="startsOn"
                      type="date"
                      defaultValue={today}
                      required
                    />
                  </label>
                  <label>
                    Berakhir (WIB)
                    <input name="endsOn" type="date" required />
                  </label>
                </div>
                <div className={styles.fieldPair}>
                  <label>
                    Kuota pemakaian
                    <input
                      name="quota"
                      type="number"
                      inputMode="numeric"
                      min={1}
                      max={2_147_483_647}
                      step={1}
                      defaultValue={1}
                      required
                    />
                  </label>
                  <label>
                    Status
                    <select name="enabled" defaultValue="true">
                      <option value="true">Aktif</option>
                      <option value="false">Nonaktif</option>
                    </select>
                  </label>
                </div>
              </fieldset>
              <div className={styles.formFooter}>
                <button
                  className={styles.secondary}
                  disabled={busy}
                  type="button"
                  onClick={() => setCreating(false)}
                >
                  Batal
                </button>
                <button
                  className={styles.primary}
                  disabled={busy}
                  type="submit"
                >
                  {busy ? "Menyimpan…" : "Simpan voucher"}
                </button>
              </div>
            </form>
          </section>
        ) : selected ? (
          <section
            className={styles.listPanel}
            aria-label={"Kuota voucher " + selected.code}
          >
            <header className={styles.listHeader}>
              <div>
                <h3>{selected.code}</h3>
                <p>
                  {selected.name} · {voucherStatus(selected, today)}
                </p>
                <p>
                  {dateLabel(selected.startsOn)} – {dateLabel(selected.endsOn)}{" "}
                  WIB
                </p>
              </div>
              {canManage && (
                <button
                  className={styles.secondary}
                  onClick={() => void toggle(selected)}
                  disabled={busy}
                  type="button"
                >
                  {selected.enabled ? "Nonaktifkan" : "Aktifkan"}
                </button>
              )}
            </header>
            <dl className={styles.voucherQuota}>
              <div>
                <dt>Kuota</dt>
                <dd>{selected.quota}</dd>
              </div>
              <div>
                <dt>Ditahan</dt>
                <dd>{selected.held}</dd>
              </div>
              <div>
                <dt>Terpakai</dt>
                <dd>{selected.used}</dd>
              </div>
              <div>
                <dt>Tersedia</dt>
                <dd>{selected.available}</dd>
              </div>
            </dl>
            <strong>Riwayat pemakaian</strong>
            {visibleHistory?.failed ? (
              <p className={styles.empty}>Riwayat belum dapat dimuat.</p>
            ) : visibleHistory?.rows.length ? (
              <ul className={styles.records}>
                {visibleHistory.rows.map((row) => (
                  <li className={styles.record} key={row.bookingCode}>
                    <div className={styles.recordCopy}>
                      <strong>{row.bookingCode}</strong>
                      <p>
                        {row.source === "ONLINE" ? "Online" : "Manual"} ·{" "}
                        {dateLabel(
                          toJakartaDateString(new Date(row.createdAt)),
                        )}{" "}
                        · Diskon {idr(Number(row.discountIdr))}
                      </p>
                    </div>
                    <span className={styles.status}>
                      {usageLabels[row.status]}
                      {row.resolvedAt ? " · " + dateLabel(row.resolvedAt) : ""}
                    </span>
                  </li>
                ))}
              </ul>
            ) : (
              <p className={styles.empty}>
                {visibleHistory
                  ? "Belum ada pemakaian voucher."
                  : "Memuat riwayat…"}
              </p>
            )}
            {page > 1 || visibleHistory?.hasNext ? (
              <div className={styles.rowActions}>
                <button
                  className={styles.secondary}
                  type="button"
                  disabled={page <= 1}
                  onClick={() => setPage(page - 1)}
                >
                  Sebelumnya
                </button>
                <button
                  className={styles.secondary}
                  type="button"
                  disabled={!visibleHistory?.hasNext}
                  onClick={() => setPage(page + 1)}
                >
                  Berikutnya
                </button>
              </div>
            ) : null}
          </section>
        ) : null}
      </div>
    </section>
  );
}
