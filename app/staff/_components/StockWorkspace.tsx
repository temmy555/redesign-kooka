"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState, useTransition, type FormEvent } from "react";

import { fnbStockMaximum, fnbStockReceiptLimit, type FnbStockUnit } from "../../../src/modules/commerce/fnb-stock";
import type { getMenuStockHistory, getTrackedMenuStock } from "../../../src/modules/commerce/menu-stock-service";
import styles from "../settings-workspace.module.css";
import StaffNotice, { type StaffNoticeMessage } from "./StaffNotice";
import { key, post } from "./admin-workspace-data";

type StockItem = Awaited<ReturnType<typeof getTrackedMenuStock>>[number];
type StockMovement = Omit<Awaited<ReturnType<typeof getMenuStockHistory>>[number], "createdAt"> & { createdAt: string };
type Mode = "receive" | "correct" | "history";
type Change =
  | { action: "ADD_STOCK"; menuItemId: string; quantity: number; note?: string }
  | { action: "CORRECT_STOCK"; menuItemId: string; quantity: number; expectedQuantity: number; expectedUnit: FnbStockUnit; note: string };

const modes: { key: Mode; label: string }[] = [
  { key: "receive", label: "Tambah stok" },
  { key: "correct", label: "Koreksi stok" },
  { key: "history", label: "Riwayat" },
];
const number = new Intl.NumberFormat("id-ID");
const date = new Intl.DateTimeFormat("id-ID", {
  dateStyle: "short",
  timeStyle: "short",
  timeZone: "Asia/Jakarta",
});

function formatStock(quantity: number, unit: FnbStockUnit) {
  return `${number.format(quantity)} ${unit}`;
}

export default function StockWorkspace({
  canManage,
  initialItemId,
  items,
}: {
  canManage: boolean;
  initialItemId?: string;
  items: StockItem[];
}) {
  const router = useRouter();
  const [query, setQuery] = useState("");
  const [selection, setSelection] = useState<{ id?: string; mode: Mode }>({
    id: initialItemId,
    mode: canManage ? "receive" : "history",
  });
  const [refreshing, refresh] = useTransition();
  const [saving, setSaving] = useState(false);
  const inFlight = useRef(false);
  const [notice, setNotice] = useState<{ error?: boolean; message: string }>();
  const [success, setSuccess] = useState<StaffNoticeMessage>(null);
  const request = useRef<{ payload: string; key: string } | null>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  const opener = useRef<HTMLButtonElement>(null);
  const pane = items.find((item) => item.id === selection.id);
  const mode = canManage ? selection.mode : "history";
  const busy = saving || refreshing;
  const search = query.trim().toLocaleLowerCase("id-ID");
  const matching = items.filter((item) =>
    `${item.name} ${item.code} ${item.category}`.toLocaleLowerCase("id-ID").includes(search),
  );

  function select(item: StockItem, trigger: HTMLButtonElement) {
    opener.current = trigger;
    setSelection({ id: item.id, mode });
    setNotice(undefined);
    window.requestAnimationFrame(() => heading.current?.focus());
  }

  function changeMode(next: Mode) {
    setSelection((current) => ({ ...current, mode: next }));
    setNotice(undefined);
  }

  async function save(change: Change) {
    if (inFlight.current || !canManage) return;
    inFlight.current = true;
    setSaving(true);
    setNotice(undefined);
    const payload = JSON.stringify(change);
    const previous = request.current;
    const token = previous?.payload === payload ? previous.key : key(change.action);
    request.current = { payload, key: token };
    try {
      const result = await post("/api/staff/admin/menu", change, "POST", token);
      request.current = null;
      setSelection((current) => ({ ...current, mode: "history" }));
      setSuccess({
        tone: "success",
        message: `${change.action === "ADD_STOCK" ? "Stok ditambah" : "Stok dikoreksi"}. Jumlah sekarang ${number.format(Number(result.quantity))} ${result.unit}.`,
      });
    } catch (error) {
      setNotice({
        error: true,
        message: error instanceof Error ? error.message : "Perubahan stok gagal disimpan.",
      });
    } finally {
      inFlight.current = false;
      setSaving(false);
      refresh(() => router.refresh());
    }
  }

  return (
    <div className={styles.workspace}>
      <StaffNotice notice={success} onDismiss={() => setSuccess(null)} />
      <header className={`${styles.heading} ${styles.stockWorkspaceHeader}`}>
        <div><h2>Stok F&amp;B</h2><p>Kelola stok masuk, koreksi jumlah fisik, dan lihat riwayat perubahan.</p></div>
        <button className={styles.secondary} disabled={busy} onClick={() => refresh(() => router.refresh())} type="button">
          {refreshing ? "Memuat…" : "Perbarui data"}
        </button>
      </header>
      {notice && !pane ? <p className={styles.feedback} data-tone={notice.error ? "error" : "success"} role={notice.error ? "alert" : "status"}>{notice.message}</p> : null}
      <div className={styles.columns} data-editor={Boolean(pane)}>
        <section className={styles.listPanel} aria-label="Daftar stok">
          <div className={styles.listHeader}>
            <h3>Daftar stok</h3>
            <span className={styles.status} role="status">{matching.length} produk</span>
          </div>
          {items.length ? (
            <label className={styles.stockSearch}>
              Cari produk
              <input
                className={styles.search}
                onChange={(event) => setQuery(event.target.value)}
                placeholder="Nama, kode, atau kategori"
                type="search"
                value={query}
              />
            </label>
          ) : null}
          {matching.length ? (
            <ul className={styles.records}>
              {matching.map((item) => (
                <li className={styles.record} data-selected={pane?.id === item.id} key={item.id}>
                  <div className={styles.recordCopy}>
                    <strong>{item.name}</strong>
                    <p>{item.category} · {item.code}</p>
                    <span className={styles.status} data-stock-empty={item.quantity === 0}>
                      {formatStock(item.quantity, item.unit)}{item.quantity === 0 ? " · Stok habis" : ""}
                    </span>
                  </div>
                  <button
                    aria-controls={pane?.id === item.id ? "stock-editor" : undefined}
                    aria-expanded={pane?.id === item.id}
                    aria-label={`Buka stok ${item.name}`}
                    className={styles.secondary}
                    disabled={busy}
                    onClick={(event) => select(item, event.currentTarget)}
                    type="button"
                  >
                    {canManage ? "Kelola stok" : "Lihat riwayat"}
                  </button>
                </li>
              ))}
            </ul>
          ) : items.length ? (
            <p className={styles.empty}>Produk tidak ditemukan.</p>
          ) : (
            <div>
              <p className={styles.empty}>Belum ada produk yang dipantau. Aktifkan Pantau stok di Landing &amp; Menu → Menu F&amp;B.</p>
              <Link className={styles.contentLink} href="/staff/admin">Buka Pengaturan</Link>
            </div>
          )}
        </section>
        {pane ? (
          <aside className={styles.editorPanel} id="stock-editor" aria-labelledby="stock-editor-heading">
            <header className={`${styles.editorHeader} ${styles.stockWorkspaceHeader}`}>
              <div>
                <h3 id="stock-editor-heading" ref={heading} tabIndex={-1}>{pane.name}</h3>
                <p>{formatStock(pane.quantity, pane.unit)} tersedia</p>
              </div>
              <button className={styles.secondary} disabled={busy} onClick={() => {
                setSelection({ mode });
                setNotice(undefined);
                opener.current?.focus();
              }} type="button">Tutup</button>
            </header>
            {canManage ? (
              <div className={`${styles.tabs} ${styles.stockTabs}`} role="group" aria-label="Aksi stok">
                {modes.map((option) => (
                  <button key={option.key} aria-pressed={mode === option.key} disabled={busy} onClick={() => changeMode(option.key)} type="button">
                    {option.label}
                  </button>
                ))}
              </div>
            ) : null}
            {notice ? (
              <p className={`${styles.feedback} ${styles.stockFeedback}`} data-tone={notice.error ? "error" : "success"} role={notice.error ? "alert" : "status"}>{notice.message}</p>
            ) : null}
            {mode === "history" ? (
              <StockHistory itemId={pane.id} key={pane.id} />
            ) : (
              <StockChangeForm busy={busy} item={pane} key={`${pane.id}:${mode}`} mode={mode} onSave={save} />
            )}
          </aside>
        ) : null}
      </div>
    </div>
  );
}

function StockChangeForm({ busy, item, mode, onSave }: {
  busy: boolean;
  item: StockItem;
  mode: Exclude<Mode, "history">;
  onSave: (change: Change) => Promise<void>;
}) {
  const correcting = mode === "correct";
  const [input, setInput] = useState("");
  const [note, setNote] = useState("");
  const [expected, setExpected] = useState({ quantity: item.quantity, unit: item.unit });
  const stale = correcting && (item.quantity !== expected.quantity || item.unit !== expected.unit);
  const quantity = Number(input);
  const valid = input !== "" && Number.isInteger(quantity) && quantity >= (correcting ? 0 : 1) &&
    quantity <= (correcting ? fnbStockMaximum : fnbStockReceiptLimit);
  const after = correcting ? quantity : item.quantity + quantity;
  const delta = after - item.quantity;
  const canSave = valid && !stale && after <= fnbStockMaximum && delta !== 0 && (!correcting || note.trim().length >= 3);

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy || !canSave) return;
    void onSave(correcting
      ? { action: "CORRECT_STOCK", menuItemId: item.id, quantity, expectedQuantity: expected.quantity, expectedUnit: expected.unit, note: note.trim() }
      : { action: "ADD_STOCK", menuItemId: item.id, quantity, note: note.trim() || undefined });
  }

  return (
    <form className={styles.form} onSubmit={submit}>
      <fieldset className={styles.fields} disabled={busy}>
        <dl className={styles.stockSummary}>
          <div><dt>Stok tercatat</dt><dd>{formatStock(item.quantity, item.unit)}</dd></div>
          <div>
            <dt>{correcting ? "Selisih koreksi" : "Stok setelah ditambah"}</dt>
            <dd>{valid && !stale ? `${correcting && delta > 0 ? "+" : ""}${formatStock(correcting ? delta : after, item.unit)}` : "—"}</dd>
          </div>
        </dl>
        {stale ? (
          <div className={styles.stockConflict}>
            <p className={styles.stockError} role="status">Stok berubah. Pakai jumlah tercatat terbaru sebelum mengisi koreksi.</p>
            <button className={styles.secondary} onClick={() => {
              setExpected({ quantity: item.quantity, unit: item.unit });
              setInput("");
            }} type="button">Gunakan stok terbaru</button>
          </div>
        ) : null}
        <label>
          {correcting ? "Stok fisik" : "Jumlah masuk"} ({item.unit})
          <input inputMode="numeric" min={correcting ? 0 : 1} max={correcting ? fnbStockMaximum : fnbStockReceiptLimit} onChange={(event) => setInput(event.target.value)} placeholder="0" required step={1} type="number" value={input} />
        </label>
        <label>
          <span>{correcting ? "Alasan koreksi" : "Catatan"} {!correcting ? <small>Opsional</small> : null}</span>
          <input maxLength={120} minLength={correcting ? 3 : undefined} onChange={(event) => setNote(event.target.value)} placeholder={correcting ? "Contoh: Selisih saat hitung stok" : "Contoh: Pembelian dari pemasok"} required={correcting} value={note} />
        </label>
        {correcting && valid && !stale && delta === 0 ? <p className={styles.hint}>Stok fisik sama dengan stok tercatat.</p> : null}
      </fieldset>
      <div className={styles.formFooter}>
        <button className={styles.primary} disabled={busy || !canSave} type="submit">
          {busy ? "Memproses…" : correcting ? "Simpan koreksi" : "Simpan stok"}
        </button>
      </div>
    </form>
  );
}

function StockHistory({ itemId }: { itemId: string }) {
  const [movements, setMovements] = useState<StockMovement[]>();
  const [error, setError] = useState(false);

  useEffect(() => {
    const controller = new AbortController();
    void fetch(`/api/staff/admin/menu?stockItemId=${encodeURIComponent(itemId)}`, {
      signal: controller.signal,
      cache: "no-store",
    })
      .then(async (response) => {
        if (!response.ok) throw new Error("Riwayat stok gagal dimuat.");
        const rows = (await response.json()) as StockMovement[];
        if (!controller.signal.aborted) setMovements(rows);
      })
      .catch(() => {
        if (!controller.signal.aborted) setError(true);
      });
    return () => controller.abort();
  }, [itemId]);

  return (
    <section className={styles.stockHistory} aria-label="Riwayat stok">
      <h4>Riwayat stok</h4>
      {error ? <p className={styles.hint} role="status">Riwayat stok gagal dimuat.</p>
        : !movements ? <p className={styles.hint} role="status">Memuat riwayat stok…</p>
        : movements.length ? (
          <ul>
            {movements.map((movement) => (
              <li key={movement.id}>
                <div>
                  <strong>{movement.isCorrection ? "Koreksi stok" : movement.orderCode
                    ? movement.quantityDelta > 0 ? `Pengembalian · ${movement.orderCode}` : `Pesanan ${movement.orderCode}`
                    : "Stok masuk"}</strong>
                  <small>{date.format(new Date(movement.createdAt))}{movement.note ? ` · ${movement.note}` : ""}</small>
                </div>
                <strong>{movement.quantityDelta > 0 ? "+" : ""}{formatStock(movement.quantityDelta, movement.unit)}</strong>
              </li>
            ))}
          </ul>
        ) : <p className={styles.hint}>Belum ada perubahan stok.</p>}
    </section>
  );
}
