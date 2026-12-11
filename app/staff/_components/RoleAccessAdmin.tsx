"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";

import type { StaffNoticeMessage } from "./StaffNotice";
import {
  accessCatalog,
  accessColumns,
  catalogedPermissionCodes,
  type AccessGroup,
} from "../../../src/modules/identity/access-catalog";
import styles from "../settings-workspace.module.css";

type PermissionRow = {
  code: string;
  module: string;
  description: string | null;
  sensitive: boolean;
};
type RoleRow = {
  id: string;
  code: string;
  name: string;
  description: string | null;
  locked: boolean;
  permissionCodes: string[];
  memberCount: number;
};
type Matrix = { permissions: PermissionRow[]; roles: RoleRow[] };
type Filter = "all" | "granted" | "sensitive";

const filters: Array<[Filter, string]> = [
  ["all", "Semua menu"],
  ["granted", "Yang diberikan"],
  ["sensitive", "Sensitif"],
];

const roleNames: Record<string, string> = {
  OWNER: "Owner",
  FRONT_OFFICE: "Front Office",
  CLEANING: "Cleaning",
  FNB: "F&B",
};

const roleDescriptions: Record<string, string> = {
  OWNER: "Super admin. Selalu memiliki semua akses.",
  FRONT_OFFICE: "Booking, tamu menginap, dan pembayaran kamar.",
  CLEANING: "Tugas kebersihan, catatan kamar, dan barang tertinggal.",
  FNB: "Pesanan POS dan tagihan F&B.",
};

function roleName(role: RoleRow) {
  return roleNames[role.code] ?? role.name;
}

function buildGroups(permissions: PermissionRow[]): AccessGroup[] {
  const known = new Set(permissions.map((permission) => permission.code));
  const groups = accessCatalog
    .map((group) => ({
      ...group,
      rows: group.rows
        .map((row) => ({
          ...row,
          columns: row.columns.map((codes) =>
            codes ? codes.filter((code) => known.has(code)) : null,
          ) as typeof row.columns,
        }))
        .filter((row) => row.columns.some((codes) => codes?.length)),
    }))
    .filter((group) => group.rows.length);
  const extra = permissions.filter(
    (permission) => !catalogedPermissionCodes.has(permission.code),
  );
  if (extra.length)
    groups.push({
      name: "Lainnya",
      rows: extra.map((permission) => ({
        label: permission.description || permission.code,
        hint: permission.code,
        sensitive: permission.sensitive,
        columns: [null, [permission.code], null],
      })),
    });
  return groups;
}

export default function RoleAccessAdmin({
  setNotice,
}: {
  setNotice: (notice: StaffNoticeMessage) => void;
}) {
  const [matrix, setMatrix] = useState<Matrix | null>(null);
  const [loadError, setLoadError] = useState("");
  const [roleCode, setRoleCode] = useState("FRONT_OFFICE");
  const [drafts, setDrafts] = useState<Record<string, string[]>>({});
  const [filter, setFilter] = useState<Filter>("all");
  const [reason, setReason] = useState("");
  const [saveError, setSaveError] = useState("");
  const [saving, setSaving] = useState(false);
  const inFlight = useRef(false);

  const load = useCallback(async () => {
    setLoadError("");
    try {
      const response = await fetch("/api/staff/admin/role-permissions", {
        cache: "no-store",
      });
      if (!response.ok) throw new Error("Data role belum dapat dimuat.");
      const next = (await response.json()) as Matrix;
      setMatrix(next);
      setDrafts({});
      if (!next.roles.some((role) => role.code === roleCode))
        setRoleCode(next.roles[0]?.code ?? "");
    } catch (error) {
      setLoadError(
        error instanceof Error ? error.message : "Data role belum dapat dimuat.",
      );
    }
  }, [roleCode]);

  useEffect(() => {
    const timer = window.setTimeout(() => void load(), 0);
    return () => window.clearTimeout(timer);
    // Muat sekali saat tab dibuka; tombol "Muat ulang" memanggil load lagi.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const groups = useMemo(
    () => (matrix ? buildGroups(matrix.permissions) : []),
    [matrix],
  );
  const totalCodes = matrix?.permissions.length ?? 0;
  const role = matrix?.roles.find((entry) => entry.code === roleCode);

  if (!matrix || !role)
    return (
      <div className={styles.workspace}>
        <header className={styles.heading}>
          <h2>Role &amp; akses</h2>
          <p>Atur menu yang boleh dibuka setiap role.</p>
        </header>
        <p className={loadError ? styles.formError : styles.empty} role="status">
          {loadError || "Memuat data role…"}
        </p>
        {loadError ? (
          <div>
            <button className={styles.secondary} onClick={() => void load()} type="button">
              Muat ulang
            </button>
          </div>
        ) : null}
      </div>
    );

  const saved = new Set(role.permissionCodes);
  const draft = new Set(drafts[role.code] ?? role.permissionCodes);
  const locked = role.locked;
  const hasAll = (set: Set<string>, codes: string[]) =>
    codes.every((code) => set.has(code));

  const changes: Array<{ text: string; added: boolean }> = [];
  for (const group of groups)
    for (const row of group.rows)
      row.columns.forEach((codes, column) => {
        if (!codes?.length) return;
        const now = hasAll(draft, codes);
        if (now !== hasAll(saved, codes))
          changes.push({
            text: `${now ? "+" : "−"} ${row.label} · ${accessColumns[column]}`,
            added: now,
          });
      });
  const dirty = !locked && changes.length > 0;

  function toggle(codes: (string[] | null)[], column: number, on: boolean) {
    if (locked) return;
    const next = new Set(draft);
    const apply = (list: string[] | null, value: boolean) =>
      (list ?? []).forEach((code) => (value ? next.add(code) : next.delete(code)));
    apply(codes[column], on);
    if (on && column > 0) apply(codes[0], true);
    if (!on && column === 0) {
      apply(codes[1], false);
      apply(codes[2], false);
    }
    setSaveError("");
    setDrafts((current) => ({ ...current, [role!.code]: [...next].sort() }));
  }

  async function save() {
    if (!role || !dirty || inFlight.current) return;
    const trimmed = reason.trim();
    if (trimmed && trimmed.length < 3) {
      setSaveError("Catatan perubahan perlu berisi minimal 3 karakter.");
      return;
    }
    inFlight.current = true;
    setSaving(true);
    setSaveError("");
    try {
      const response = await fetch("/api/staff/admin/role-permissions", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          action: "SET_ROLE_PERMISSIONS",
          roleCode: role.code,
          permissionCodes: [...draft].sort(),
          expectedPermissionCodes: role.permissionCodes,
          reason: trimmed || `Perubahan hak akses ${roleName(role)}`,
        }),
      });
      const payload = await response.json().catch(() => null);
      if (!response.ok)
        throw new Error(
          payload?.error?.message ?? "Perubahan akses belum dapat disimpan.",
        );
      const count = changes.length;
      setReason("");
      await load();
      setNotice({
        tone: "success",
        message: `Akses ${roleName(role)} diperbarui (${count} perubahan). Staf dengan role ini langsung mengikuti akses baru.`,
      });
    } catch (error) {
      setSaveError(
        error instanceof Error
          ? error.message
          : "Perubahan akses belum dapat disimpan.",
      );
    } finally {
      inFlight.current = false;
      setSaving(false);
    }
  }

  return (
    <div className={styles.workspace}>
      <header className={styles.heading}>
        <h2>Role &amp; akses</h2>
        <p>
          Pilih role, lalu centang menu yang boleh dibuka. Perubahan berlaku
          tanpa staf perlu masuk ulang dan tercatat di Riwayat audit.
        </p>
      </header>
      <div className={styles.columns} data-editor="true">
        <section className={styles.listPanel} aria-label="Daftar role">
          <header className={styles.listHeader}>
            <h3>Daftar role</h3>
            <span className={styles.status}>{matrix.roles.length} role</span>
          </header>
          <ul className={styles.records}>
            {matrix.roles.map((entry) => {
              const count = entry.locked
                ? totalCodes
                : (drafts[entry.code] ?? entry.permissionCodes).length;
              return (
                <li key={entry.code}>
                  <button
                    aria-pressed={entry.code === role.code}
                    className={styles.accessRole}
                    data-selected={entry.code === role.code}
                    disabled={saving}
                    onClick={() => {
                      setRoleCode(entry.code);
                      setFilter("all");
                      setSaveError("");
                    }}
                    type="button"
                  >
                    <span className={styles.accessRoleTop}>
                      <strong>{roleName(entry)}</strong>
                      {entry.locked ? <small>Terkunci</small> : null}
                    </span>
                    <span>
                      {count} dari {totalCodes} izin aktif
                    </span>
                    <span>
                      {entry.memberCount
                        ? `${entry.memberCount} staf`
                        : "Belum ada staf"}
                    </span>
                  </button>
                </li>
              );
            })}
          </ul>
          <p className={styles.hint}>
            Membuat role baru (misalnya Supervisor atau Kasir) belum tersedia.
          </p>
        </section>

        <section className={styles.editorPanel} aria-label="Hak akses role">
          <header className={`${styles.editorHeader} ${styles.accessHeader}`}>
            <div>
              <h3>{roleName(role)}</h3>
              <p>{roleDescriptions[role.code] ?? role.description ?? ""}</p>
            </div>
            <div className={styles.tabs} role="group" aria-label="Tampilkan">
              {filters.map(([key, label]) => (
                <button
                  aria-pressed={filter === key}
                  key={key}
                  onClick={() => setFilter(key)}
                  type="button"
                >
                  {label}
                </button>
              ))}
            </div>
          </header>
          {locked ? (
            <p className={`${styles.feedback} ${styles.stockFeedback}`}>
              Owner selalu memiliki semua akses supaya pengaturan tidak bisa
              terkunci. Akses Owner tidak dapat diubah.
            </p>
          ) : null}
          <div className={styles.accessScroll}>
            <div className={styles.accessMatrix}>
              <div className={styles.accessColumns} aria-hidden="true">
                <span>Menu</span>
                {accessColumns.map((column) => (
                  <span key={column}>{column}</span>
                ))}
              </div>
              {groups.map((group) => {
                let granted = 0;
                let total = 0;
                const rows = group.rows.filter((row) => {
                  let any = false;
                  row.columns.forEach((codes) => {
                    if (!codes?.length) return;
                    total += 1;
                    if (hasAll(draft, codes)) {
                      granted += 1;
                      any = true;
                    }
                  });
                  if (filter === "granted") return any;
                  if (filter === "sensitive") return Boolean(row.sensitive);
                  return true;
                });
                if (!rows.length) return null;
                return (
                  <section className={styles.accessGroup} key={group.name}>
                    <div className={styles.accessGroupHead}>
                      <h4>{group.name}</h4>
                      <span>
                        {granted} dari {total} akses
                      </span>
                    </div>
                    {rows.map((row) => (
                      <div className={styles.accessRow} key={row.label}>
                        <div>
                          <strong>{row.label}</strong>
                          {row.sensitive ? (
                            <span className={styles.accessSensitive}>Sensitif</span>
                          ) : null}
                          <small>{row.hint}</small>
                        </div>
                        {row.columns.map((codes, column) =>
                          codes?.length ? (
                            <label className={styles.accessCell} key={column}>
                              <input
                                aria-label={`${accessColumns[column]} ${row.label}`}
                                checked={hasAll(draft, codes)}
                                disabled={locked || saving}
                                onChange={(event) =>
                                  toggle(row.columns, column, event.target.checked)
                                }
                                type="checkbox"
                              />
                            </label>
                          ) : (
                            <span
                              aria-hidden="true"
                              className={styles.accessNone}
                              key={column}
                            >
                              —
                            </span>
                          ),
                        )}
                      </div>
                    ))}
                  </section>
                );
              })}
            </div>
          </div>
          <div className={styles.accessFooter}>
            {dirty ? (
              <div className={`${styles.fields} ${styles.accessPending}`}>
                <strong>
                  {changes.length} perubahan belum disimpan untuk{" "}
                  {roleName(role)}
                </strong>
                <ul className={styles.accessChanges}>
                  {changes.map((change) => (
                    <li data-added={change.added} key={change.text}>
                      {change.text}
                    </li>
                  ))}
                </ul>
                <label>
                  <span>
                    Catatan perubahan <small>Opsional</small>
                  </span>
                  <input
                    maxLength={500}
                    onChange={(event) => setReason(event.target.value)}
                    placeholder="Contoh: Front Office tidak lagi mengatur harga"
                    value={reason}
                  />
                </label>
              </div>
            ) : (
              <p className={styles.hint}>
                {locked
                  ? "Akses Owner terkunci."
                  : `Belum ada perubahan. Centang atau hapus centang untuk mengubah akses ${roleName(role)}.`}
              </p>
            )}
            {saveError ? (
              <p className={styles.formError} role="alert">
                {saveError}
              </p>
            ) : null}
            <div className={styles.formFooter}>
              <button
                className={styles.secondary}
                disabled={!dirty || saving}
                onClick={() => {
                  setDrafts((current) => {
                    const next = { ...current };
                    delete next[role.code];
                    return next;
                  });
                  setSaveError("");
                }}
                type="button"
              >
                Batalkan perubahan
              </button>
              <button
                className={styles.primary}
                disabled={!dirty || saving}
                onClick={() => void save()}
                type="button"
              >
                {saving ? "Menyimpan…" : "Simpan akses"}
              </button>
            </div>
          </div>
        </section>
      </div>
    </div>
  );
}
