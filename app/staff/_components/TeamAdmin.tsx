"use client";

import {
  useCallback,
  useEffect,
  useId,
  useRef,
  useState,
  type FormEvent,
} from "react";

import { ActionDialog, KookaSelect } from "./FormControls";
import PaginationControls from "./PaginationControls";
import StaffNotice, { type StaffNoticeMessage } from "./StaffNotice";
import {
  human,
  internalCode,
  post,
  rowsOf,
  type JsonRecord,
} from "./admin-workspace-data";
import { auditActionLabel } from "../../../src/platform/audit-labels";
import { PROPERTY_TIMEZONE } from "../../../src/platform/clock";
import {
  paginationMeta,
  type PaginationMeta,
} from "../../../src/platform/pagination";
import styles from "../settings-workspace.module.css";

const roles = [
  { code: "OWNER", label: "Owner" },
  { code: "FRONT_OFFICE", label: "Front Office" },
  { code: "CLEANING", label: "Cleaning" },
  { code: "FNB", label: "F&B" },
] as const;

const teamSections = [
  { key: "staff", label: "Daftar staf" },
  { key: "audit", label: "Riwayat audit" },
] as const;

type Editor =
  | { mode: "create" }
  | { mode: "edit"; userId: string }
  | { mode: "access"; userId: string };
type AuditPage = {
  rows: JsonRecord[];
  pagination: PaginationMeta;
  query: string;
};
type RevokeTarget = { code: string; label: string };

const timestamp = new Intl.DateTimeFormat("id-ID", {
  timeZone: PROPERTY_TIMEZONE,
  dateStyle: "medium",
  timeStyle: "short",
});

function timestampLabel(value: unknown) {
  const date = new Date(String(value ?? ""));
  return Number.isNaN(date.getTime()) ? "—" : timestamp.format(date);
}

function statusLabel(value: unknown) {
  switch (value) {
    case "ACTIVE":
      return "Aktif";
    case "INACTIVE":
      return "Tidak aktif";
    case "DISABLED":
      return "Dinonaktifkan";
    case "SUSPENDED":
      return "Ditangguhkan";
    case "ARCHIVED":
      return "Diarsipkan";
    case "TERMINATED":
      return "Berhenti";
    case "SUCCESS":
      return "Berhasil";
    case "FAILURE":
    case "FAILED":
      return "Gagal";
    case "DENIED":
      return "Ditolak";
    default:
      return human(String(value ?? ""));
  }
}

function personName(person: JsonRecord) {
  return String(person.displayName || person.name || person.email || "Staf");
}

function roleLabel(grant: JsonRecord) {
  return (
    roles.find((role) => role.code === grant.roleCode)?.label ??
    String(grant.roleName || grant.roleCode)
  );
}

function optionalReason(value: string, fallback: string) {
  const reason = value.trim();
  if (reason && reason.length < 3) {
    throw new Error("Catatan perubahan perlu berisi minimal 3 karakter.");
  }
  return reason || fallback;
}

export default function TeamAdmin({
  canManageRoles,
  currentUserId,
  data,
  load,
  loading,
}: {
  canManageRoles: boolean;
  currentUserId?: string;
  data: JsonRecord;
  load: () => Promise<void>;
  loading: boolean;
}) {
  const id = useId();
  const [section, setSection] = useState<"staff" | "audit">("staff");
  const [query, setQuery] = useState("");
  const [editor, setEditor] = useState<Editor | null>(null);
  const [feedback, setFeedback] = useState<StaffNoticeMessage>(null);
  const [saving, setSaving] = useState(false);
  const mutation = useRef(false);
  const editorHeading = useRef<HTMLHeadingElement>(null);
  const listHeading = useRef<HTMLHeadingElement>(null);
  const editorTrigger = useRef<HTMLButtonElement>(null);
  const [grantCode, setGrantCode] = useState("");
  const [grantReason, setGrantReason] = useState("");
  const [revoke, setRevoke] = useState<RevokeTarget | null>(null);
  const [revokeReason, setRevokeReason] = useState("");
  const [revokeError, setRevokeError] = useState("");
  const [resetError, setResetError] = useState("");
  const [resetKey, setResetKey] = useState(0);
  const revokeTrigger = useRef<HTMLButtonElement>(null);

  const team = rowsOf(data.team);
  const grants = rowsOf(data.grants);
  const selected =
    editor?.mode === "access"
      ? team.find((person) => person.userId === editor.userId)
      : undefined;
  const editing =
    editor?.mode === "edit"
      ? team.find((person) => person.userId === editor.userId)
      : undefined;
  const selectedGrants = selected
    ? grants.filter((grant) => grant.userId === selected.userId)
    : [];
  const grantOptions = roles.filter(
    (role) => !selectedGrants.some((grant) => grant.roleCode === role.code),
  );
  const visibleTeam = team.filter((person) =>
    [
      person.name,
      person.displayName,
      person.email,
      person.employeeCode,
      ...grants
        .filter((grant) => grant.userId === person.userId)
        .map(roleLabel),
    ]
      .join(" ")
      .toLocaleLowerCase("id-ID")
      .includes(query.trim().toLocaleLowerCase("id-ID")),
  );

  useEffect(() => {
    if (editor && section === "staff") editorHeading.current?.focus();
  }, [editor, section]);

  function openEditor(next: Editor, trigger: HTMLButtonElement) {
    editorTrigger.current = trigger;
    setGrantCode("");
    setGrantReason("");
    setFeedback(null);
    setResetError("");
    setEditor(next);
  }

  function closeEditor() {
    setEditor(null);
    setFeedback(null);
    const trigger = editorTrigger.current;
    (trigger?.isConnected ? trigger : listHeading.current)?.focus();
  }

  async function mutate(
    action: () => Promise<void>,
    onError: (message: string) => void,
  ) {
    if (mutation.current) return;
    mutation.current = true;
    setSaving(true);
    setFeedback(null);
    try {
      await action();
      await load();
    } catch (error) {
      onError(
        error instanceof Error
          ? error.message
          : "Perubahan belum dapat disimpan.",
      );
    } finally {
      mutation.current = false;
      setSaving(false);
    }
  }

  function showError(message: string) {
    setFeedback({ tone: "error", message });
  }

  function createStaff(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const fields = new FormData(event.currentTarget);
    const name = String(fields.get("name") ?? "").trim();
    const displayName = String(fields.get("displayName") ?? "").trim();
    const roleCode = String(fields.get("roleCode") ?? "");
    void mutate(async () => {
      if (name.length < 2)
        throw new Error("Nama staf perlu berisi minimal 2 karakter.");
      const reason = optionalReason(
        String(fields.get("reason") ?? ""),
        "Provisioning staf baru",
      );
      await post("/api/staff/admin/users", {
        action: "CREATE_STAFF",
        name,
        email: String(fields.get("email") ?? "").trim(),
        password: String(fields.get("password") ?? ""),
        employeeCode:
          String(fields.get("employeeCode") ?? "").trim() ||
          internalCode(`STAFF-${name}`, 40),
        displayName: displayName || undefined,
        roleCode: canManageRoles && roleCode ? roleCode : undefined,
        reason,
      });
      setEditor(null);
      setQuery("");
      setFeedback({
        tone: "success",
        message: `Akun staf ${displayName || name} berhasil dibuat.`,
      });
      listHeading.current?.focus();
    }, showError);
  }

  function updateStaff(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!editing) return;
    const fields = new FormData(event.currentTarget);
    const name = String(fields.get("name") ?? "").trim();
    const email = String(fields.get("email") ?? "").trim();
    const displayName = String(fields.get("displayName") ?? "").trim();
    const employeeCode = String(fields.get("employeeCode") ?? "").trim();
    const self = editing.userId === currentUserId;
    const employmentStatus = self
      ? "ACTIVE"
      : String(fields.get("employmentStatus") ?? "ACTIVE");
    void mutate(async () => {
      if (name.length < 2)
        throw new Error("Nama staf perlu berisi minimal 2 karakter.");
      if (!employeeCode) throw new Error("Kode staf wajib diisi.");
      const reason = optionalReason(
        String(fields.get("reason") ?? ""),
        "Perubahan data staf",
      );
      await post("/api/staff/admin/users", {
        action: "UPDATE_STAFF",
        targetUserId: String(editing.userId),
        name,
        email,
        displayName: displayName || undefined,
        employeeCode,
        employmentStatus,
        reason,
      });
      setEditor(null);
      setFeedback({
        tone: "success",
        message: `Data staf ${displayName || name} berhasil diperbarui.`,
      });
      listHeading.current?.focus();
    }, showError);
  }

  function resetPassword(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!editing) return;
    const fields = new FormData(event.currentTarget);
    const password = String(fields.get("password") ?? "");
    const self = editing.userId === currentUserId;
    const name = personName(editing);
    setResetError("");
    void mutate(async () => {
      if (password.length < 12)
        throw new Error("Kata sandi baru minimal 12 karakter.");
      await post("/api/staff/admin/users", {
        action: "RESET_STAFF_PASSWORD",
        targetUserId: String(editing.userId),
        password,
      });
      setResetKey((current) => current + 1);
      setFeedback({
        tone: "success",
        message: self
          ? "Kata sandi Anda berhasil diganti."
          : `Kata sandi ${name} berhasil direset. ${name} perlu masuk lagi dengan kata sandi baru.`,
      });
    }, setResetError);
  }

  function grantRole(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!selected || !canManageRoles || selected.userId === currentUserId)
      return;
    const role = grantOptions.find((entry) => entry.code === grantCode);
    if (!role) return;
    const name = personName(selected);
    void mutate(async () => {
      const reason = optionalReason(
        grantReason,
        `Pemberian akses ${role.code} oleh Owner`,
      );
      const result = await post("/api/staff/role-grants", {
        targetUserId: selected.userId,
        roleCode: role.code,
        reason,
      });
      setGrantCode("");
      setGrantReason("");
      setFeedback({
        tone: "success",
        message:
          result.status === "already_active"
            ? `${name} sudah memiliki akses ${role.label}.`
            : `Akses ${role.label} diberikan kepada ${name}.`,
      });
    }, showError);
  }

  function revokeRole() {
    if (
      !selected ||
      !revoke ||
      !canManageRoles ||
      selected.userId === currentUserId
    )
      return;
    const name = personName(selected);
    setRevokeError("");
    void mutate(async () => {
      await post(
        "/api/staff/role-grants",
        {
          targetUserId: selected.userId,
          roleCode: revoke.code,
          reason: optionalReason(
            revokeReason,
            `Pencabutan akses ${revoke.code} oleh Owner`,
          ),
        },
        "DELETE",
      );
      setRevoke(null);
      setRevokeReason("");
      setFeedback({
        tone: "success",
        message: `Akses ${revoke.label} dicabut dari ${name}.`,
      });
      editorHeading.current?.focus();
    }, setRevokeError);
  }

  return (
    <div className={styles.workspace}>
      <header className={styles.heading}>
        <h2>Staf</h2>
        <p>Kelola akun staf, akses operasional, dan riwayat perubahan.</p>
      </header>
      <nav className={styles.tabs} aria-label="Bagian pengaturan staf">
        {teamSections.map(({ key, label }) => (
          <button
            aria-controls={`${id}-${key}-panel`}
            aria-pressed={section === key}
            id={`${id}-${key}-tab`}
            disabled={saving}
            key={key}
            onClick={() => setSection(key)}
            type="button"
          >
            {label}
          </button>
        ))}
      </nav>
      <section
        id={`${id}-staff-panel`}
        aria-labelledby={`${id}-staff-tab`}
        hidden={section !== "staff"}
      >
        <StaffNotice
          notice={feedback?.tone === "success" ? feedback : null}
          onDismiss={() => setFeedback(null)}
        />
        <div
          className={styles.columns}
          data-editor={Boolean(editor?.mode === "create" || selected || editing)}
        >
          <section
            className={styles.listPanel}
            aria-labelledby={`${id}-list-heading`}
          >
            <header className={styles.listHeader}>
              <div>
                <h3 id={`${id}-list-heading`} ref={listHeading} tabIndex={-1}>
                  Daftar staf
                </h3>
                <p>
                  {query.trim()
                    ? `${visibleTeam.length} dari ${team.length} staf`
                    : `${team.length} staf`}
                </p>
              </div>
              <button
                className={styles.primary}
                disabled={saving}
                onClick={(event) =>
                  openEditor({ mode: "create" }, event.currentTarget)
                }
                type="button"
              >
                <span aria-hidden="true">+</span> Tambah staf
              </button>
            </header>
            {team.length ? (
              <input
                className={styles.search}
                aria-label="Cari staf"
                placeholder="Cari nama, email, kode, atau akses"
                type="search"
                value={query}
                onChange={(event) => setQuery(event.target.value)}
              />
            ) : null}
            {visibleTeam.length ? (
              <ul className={styles.records}>
                {visibleTeam.map((person) => {
                  const name = personName(person);
                  const staffGrants = grants.filter(
                    (grant) => grant.userId === person.userId,
                  );
                  const self = Boolean(
                    currentUserId && person.userId === currentUserId,
                  );
                  return (
                    <li
                      className={styles.record}
                      data-selected={selected?.userId === person.userId}
                      key={String(person.userId)}
                    >
                      <div className={styles.recordCopy}>
                        <strong>{name}</strong>
                        {self ? (
                          <span className={styles.teamSelf}>Akun Anda</span>
                        ) : null}
                        <p>
                          {[person.employeeCode, person.email]
                            .filter(Boolean)
                            .join(" · ")}
                        </p>
                        {person.employmentStatus || person.accountStatus ? (
                          <p>
                            {[
                              person.employmentStatus
                                ? statusLabel(person.employmentStatus)
                                : "",
                              person.accountStatus &&
                              person.accountStatus !== "ACTIVE"
                                ? `Akun ${statusLabel(person.accountStatus).toLocaleLowerCase("id-ID")}`
                                : "",
                            ]
                              .filter(Boolean)
                              .join(" · ")}
                          </p>
                        ) : null}
                        <div
                          className={styles.teamBadges}
                          aria-label="Akses staf"
                        >
                          {staffGrants.length ? (
                            staffGrants.map((grant) => (
                              <span
                                className={styles.status}
                                key={String(grant.roleCode)}
                              >
                                {roleLabel(grant)}
                              </span>
                            ))
                          ) : (
                            <span className={styles.status}>Tanpa akses</span>
                          )}
                        </div>
                      </div>
                      <div className={styles.rowActions}>
                        <button
                          className={styles.secondary}
                          aria-label={`Edit ${name}`}
                          disabled={saving}
                          onClick={(event) =>
                            openEditor(
                              { mode: "edit", userId: String(person.userId) },
                              event.currentTarget,
                            )
                          }
                          type="button"
                        >
                          Edit
                        </button>
                        {canManageRoles && !self ? (
                          <button
                            className={styles.secondary}
                            aria-label={`Atur akses ${name}`}
                            disabled={saving}
                            onClick={(event) =>
                              openEditor(
                                { mode: "access", userId: String(person.userId) },
                                event.currentTarget,
                              )
                            }
                            type="button"
                          >
                            Atur akses
                          </button>
                        ) : null}
                      </div>
                    </li>
                  );
                })}
              </ul>
            ) : (
              <p className={styles.empty}>
                {loading
                  ? "Memuat daftar staf…"
                  : query.trim()
                    ? "Tidak ada staf yang cocok."
                    : "Belum ada staf terdaftar."}
              </p>
            )}
          </section>
          {editor?.mode === "create" ? (
            <section
              className={styles.editorPanel}
              aria-labelledby={`${id}-create-title`}
            >
              <header className={styles.editorHeader}>
                <h3 id={`${id}-create-title`} ref={editorHeading} tabIndex={-1}>
                  Tambah staf
                </h3>
              </header>
              <CreateStaffForm
                canManageRoles={canManageRoles}
                error={feedback?.tone === "error" ? feedback.message : ""}
                busy={saving}
                onCancel={closeEditor}
                onSubmit={createStaff}
              />
            </section>
          ) : null}
          {editing ? (
            <section
              className={styles.editorPanel}
              aria-labelledby={`${id}-edit-title`}
            >
              <header className={styles.editorHeader}>
                <h3 id={`${id}-edit-title`} ref={editorHeading} tabIndex={-1}>
                  Edit staf
                </h3>
                <p>{String(editing.email ?? "")}</p>
              </header>
              <EditStaffForm
                busy={saving}
                error={feedback?.tone === "error" ? feedback.message : ""}
                key={String(editing.userId)}
                onCancel={closeEditor}
                onSubmit={updateStaff}
                person={editing}
                self={editing.userId === currentUserId}
              />
              <ResetPasswordForm
                busy={saving}
                error={resetError}
                key={`${String(editing.userId)}:${resetKey}`}
                onSubmit={resetPassword}
                self={editing.userId === currentUserId}
              />
            </section>
          ) : null}
          {selected ? (
            <section
              className={styles.editorPanel}
              aria-labelledby={`${id}-access-title`}
            >
              <header className={styles.editorHeader}>
                <h3 id={`${id}-access-title`} ref={editorHeading} tabIndex={-1}>
                  Atur akses
                </h3>
                <p>
                  {personName(selected)} · {String(selected.email ?? "")}
                </p>
              </header>
              <div className={styles.teamAccess}>
                <strong>Akses aktif</strong>
                {selectedGrants.length ? (
                  <ul className={styles.records}>
                    {selectedGrants.map((grant) => (
                      <li
                        className={styles.record}
                        key={String(grant.roleCode)}
                      >
                        <div className={styles.recordCopy}>
                          <strong>{roleLabel(grant)}</strong>
                          {grant.effectiveTo ? (
                            <p>
                              Hingga {timestampLabel(grant.effectiveTo)} WIB
                            </p>
                          ) : null}
                        </div>
                        {canManageRoles &&
                        selected.userId !== currentUserId &&
                        !grant.effectiveTo ? (
                          <button
                            className={styles.quiet}
                            aria-label={`Cabut akses ${roleLabel(grant)}`}
                            disabled={saving}
                            onClick={(event) => {
                              revokeTrigger.current = event.currentTarget;
                              setRevokeError("");
                              setRevokeReason("");
                              setRevoke({
                                code: String(grant.roleCode),
                                label: roleLabel(grant),
                              });
                            }}
                            type="button"
                          >
                            Cabut
                          </button>
                        ) : null}
                      </li>
                    ))}
                  </ul>
                ) : (
                  <p className={styles.hint}>Staf ini belum memiliki akses.</p>
                )}
              </div>
              <form className={styles.form} onSubmit={grantRole}>
                {grantOptions.length ? (
                  <fieldset className={styles.fields} disabled={saving}>
                    <label>
                      Tambah akses
                      <KookaSelect
                        onChange={setGrantCode}
                        options={grantOptions.map((role) => ({
                          value: role.code,
                          label: role.label,
                        }))}
                        placeholder="Pilih akses"
                        required
                        value={grantCode}
                      />
                    </label>
                    <details className={styles.more}>
                      <summary>Catatan perubahan</summary>
                      <label>
                        <span>
                          Catatan pemberian akses <small>Opsional</small>
                        </span>
                        <textarea
                          rows={2}
                          maxLength={500}
                          value={grantReason}
                          onChange={(event) =>
                            setGrantReason(event.target.value)
                          }
                        />
                      </label>
                    </details>
                  </fieldset>
                ) : null}
                {feedback?.tone === "error" ? (
                  <p className={styles.formError} role="alert">
                    {feedback.message}
                  </p>
                ) : null}
                <div className={styles.formFooter}>
                  <button
                    className={styles.secondary}
                    disabled={saving}
                    onClick={closeEditor}
                    type="button"
                  >
                    Tutup
                  </button>
                  {grantOptions.length ? (
                    <button
                      className={styles.primary}
                      disabled={saving || !grantCode}
                      type="submit"
                    >
                      {saving ? "Menyimpan…" : "Berikan akses"}
                    </button>
                  ) : null}
                </div>
              </form>
            </section>
          ) : null}
        </div>
      </section>
      <section
        id={`${id}-audit-panel`}
        aria-labelledby={`${id}-audit-tab`}
        hidden={section !== "audit"}
      >
        <TeamAudit data={data} loading={loading} />
      </section>
      {revoke && selected ? (
        <ActionDialog
          confirmDisabled={saving}
          confirmLabel={saving ? "Mencabut…" : "Cabut akses"}
          description={`Akses ${revoke.label} akan dicabut dari ${personName(selected)}.`}
          onCancel={() => {
            if (saving) return;
            setRevoke(null);
            revokeTrigger.current?.focus();
          }}
          onConfirm={revokeRole}
          open
          title="Cabut akses staf?"
        >
          <label className={styles.dialogField}>
            Catatan pencabutan akses (opsional)
            <textarea
              autoFocus
              disabled={saving}
              maxLength={500}
              rows={3}
              value={revokeReason}
              onChange={(event) => setRevokeReason(event.target.value)}
            />
          </label>
          {revokeError ? (
            <p className={styles.validation} role="alert">
              {revokeError}
            </p>
          ) : null}
        </ActionDialog>
      ) : null}
    </div>
  );
}

function CreateStaffForm({
  canManageRoles,
  busy,
  error,
  onCancel,
  onSubmit,
}: {
  canManageRoles: boolean;
  busy: boolean;
  error: string;
  onCancel: () => void;
  onSubmit: (event: FormEvent<HTMLFormElement>) => void;
}) {
  const [showPassword, setShowPassword] = useState(false);
  const hintId = useId();

  return (
    <form className={styles.form} onSubmit={onSubmit}>
      <fieldset className={styles.fields} disabled={busy}>
        <label>
          Nama staf
          <input
            autoComplete="off"
            name="name"
            minLength={2}
            maxLength={160}
            required
            placeholder="Nama lengkap"
          />
        </label>
        <label>
          Email login
          <input
            autoComplete="off"
            name="email"
            maxLength={320}
            required
            type="email"
            placeholder="nama@contoh.com"
          />
        </label>
        <div className={`${styles.fields} ${styles.inlineField}`}>
          <label>
            Kata sandi awal
            <input
              name="password"
              aria-describedby={hintId}
              autoComplete="new-password"
              minLength={12}
              maxLength={128}
              required
              type={showPassword ? "text" : "password"}
            />
          </label>
          <button
            className={styles.secondary}
            onClick={() => setShowPassword((current) => !current)}
            type="button"
          >
            {showPassword ? "Sembunyikan" : "Lihat sandi"}
          </button>
        </div>
        <p className={styles.hint} id={hintId}>
          Minimal 12 karakter.
        </p>
        {canManageRoles ? (
          <label>
            <span>
              Akses awal <small>Opsional</small>
            </span>
            <KookaSelect
              defaultValue=""
              name="roleCode"
              options={[
                { value: "", label: "Tentukan nanti" },
                ...roles.map((role) => ({
                  value: role.code,
                  label: role.label,
                })),
              ]}
            />
          </label>
        ) : null}
        <details className={styles.more}>
          <summary>Nama tampilan, kode, dan catatan</summary>
          <div className={styles.fields}>
            <label>
              <span>
                Nama tampilan <small>Opsional</small>
              </span>
              <input name="displayName" maxLength={160} />
            </label>
            <label>
              <span>
                Kode staf <small>Opsional</small>
              </span>
              <input
                name="employeeCode"
                maxLength={40}
                placeholder="Dibuat otomatis bila kosong"
              />
            </label>
            <label>
              <span>
                Catatan pembuatan <small>Opsional</small>
              </span>
              <textarea name="reason" maxLength={500} rows={2} />
            </label>
          </div>
        </details>
      </fieldset>
      {error ? (
        <p className={styles.formError} role="alert">
          {error}
        </p>
      ) : null}
      <div className={styles.formFooter}>
        <button
          className={styles.secondary}
          disabled={busy}
          onClick={onCancel}
          type="button"
        >
          Batal
        </button>
        <button className={styles.primary} disabled={busy} type="submit">
          {busy ? "Membuat akun…" : "Buat akun staf"}
        </button>
      </div>
    </form>
  );
}

function EditStaffForm({
  busy,
  error,
  onCancel,
  onSubmit,
  person,
  self,
}: {
  busy: boolean;
  error: string;
  onCancel: () => void;
  onSubmit: (event: FormEvent<HTMLFormElement>) => void;
  person: JsonRecord;
  self: boolean;
}) {
  const name = String(person.name ?? "");
  const displayName = String(person.displayName ?? "");
  const status = person.employmentStatus === "ACTIVE" ? "ACTIVE" : "INACTIVE";
  const statusHintId = useId();

  return (
    <form className={styles.form} onSubmit={onSubmit}>
      <fieldset className={styles.fields} disabled={busy}>
        <label>
          Nama staf
          <input
            autoComplete="off"
            defaultValue={name}
            name="name"
            minLength={2}
            maxLength={160}
            required
          />
        </label>
        <label>
          Email login
          <input
            autoComplete="off"
            defaultValue={String(person.email ?? "")}
            name="email"
            maxLength={320}
            required
            type="email"
          />
        </label>
        <label>
          Status
          <KookaSelect
            defaultValue={status}
            disabled={self}
            name="employmentStatus"
            options={[
              { value: "ACTIVE", label: "Aktif" },
              { value: "INACTIVE", label: "Tidak aktif" },
            ]}
          />
        </label>
        <p className={styles.hint} id={statusHintId}>
          {self
            ? "Akun Anda sendiri tidak bisa dinonaktifkan."
            : "Staf tidak aktif tidak bisa membuka halaman staf walaupun masih punya akses."}
        </p>
        <details className={styles.more}>
          <summary>Nama tampilan, kode, dan catatan</summary>
          <div className={styles.fields}>
            <label>
              <span>
                Nama tampilan <small>Opsional</small>
              </span>
              <input
                defaultValue={displayName === name ? "" : displayName}
                name="displayName"
                maxLength={160}
                placeholder="Sama dengan nama staf bila kosong"
              />
            </label>
            <label>
              Kode staf
              <input
                defaultValue={String(person.employeeCode ?? "")}
                name="employeeCode"
                maxLength={40}
                required
              />
            </label>
            <label>
              <span>
                Catatan perubahan <small>Opsional</small>
              </span>
              <textarea name="reason" maxLength={500} rows={2} />
            </label>
          </div>
        </details>
      </fieldset>
      {error ? (
        <p className={styles.formError} role="alert">
          {error}
        </p>
      ) : null}
      <div className={styles.formFooter}>
        <button
          className={styles.secondary}
          disabled={busy}
          onClick={onCancel}
          type="button"
        >
          Batal
        </button>
        <button className={styles.primary} disabled={busy} type="submit">
          {busy ? "Menyimpan…" : "Simpan perubahan"}
        </button>
      </div>
    </form>
  );
}

function ResetPasswordForm({
  busy,
  error,
  onSubmit,
  self,
}: {
  busy: boolean;
  error: string;
  onSubmit: (event: FormEvent<HTMLFormElement>) => void;
  self: boolean;
}) {
  const [showPassword, setShowPassword] = useState(false);
  const hintId = useId();

  return (
    <form
      className={`${styles.form} ${styles.teamPasswordReset}`}
      onSubmit={onSubmit}
    >
      <fieldset className={styles.fields} disabled={busy}>
        <strong>Reset kata sandi</strong>
        <div className={`${styles.fields} ${styles.inlineField}`}>
          <label>
            Kata sandi baru
            <input
              name="password"
              aria-describedby={hintId}
              autoComplete="new-password"
              minLength={12}
              maxLength={128}
              required
              type={showPassword ? "text" : "password"}
            />
          </label>
          <button
            className={styles.secondary}
            onClick={() => setShowPassword((current) => !current)}
            type="button"
          >
            {showPassword ? "Sembunyikan" : "Lihat sandi"}
          </button>
        </div>
        <p className={styles.hint} id={hintId}>
          Minimal 12 karakter.
          {self
            ? " Sesi Anda saat ini tetap aktif."
            : " Staf akan keluar dari semua perangkat dan perlu masuk lagi."}
        </p>
      </fieldset>
      {error ? (
        <p className={styles.formError} role="alert">
          {error}
        </p>
      ) : null}
      <div className={styles.formFooter}>
        <button className={styles.primary} disabled={busy} type="submit">
          {busy ? "Menyimpan…" : "Reset kata sandi"}
        </button>
      </div>
    </form>
  );
}

function TeamAudit({ data, loading }: { data: JsonRecord; loading: boolean }) {
  const headingId = useId();
  const [search, setSearch] = useState("");
  const [override, setOverride] = useState<
    (AuditPage & { overview: JsonRecord }) | null
  >(null);
  const [error, setError] = useState("");
  const [pending, setPending] = useState(false);
  const activeRequest = useRef<AbortController | null>(null);
  const initialAudit = rowsOf(data.audit);
  const audit: AuditPage = override ?? {
    rows: initialAudit,
    pagination:
      (data.auditPagination as PaginationMeta | undefined) ??
      paginationMeta(1, 50, initialAudit.length),
    query: "",
  };

  useEffect(() => () => activeRequest.current?.abort(), []);

  const loadAudit = useCallback(
    async (page: number, pageSize: number, query: string) => {
      activeRequest.current?.abort();
      const controller = new AbortController();
      activeRequest.current = controller;
      setPending(true);
      setError("");
      async function request(
        requestedPage: number,
      ): Promise<{ audit: JsonRecord[]; auditPagination: PaginationMeta }> {
        const params = new URLSearchParams({
          auditPage: String(requestedPage),
          auditPageSize: String(pageSize),
          auditSearch: query,
        });
        const response = await fetch(`/api/staff/admin/overview?${params}`, {
          cache: "no-store",
          signal: controller.signal,
        });
        if (!response.ok)
          throw new Error("Riwayat audit gagal dimuat. Coba lagi.");
        return response.json();
      }
      try {
        let result = await request(page);
        if (
          result.auditPagination.page < page &&
          result.auditPagination.totalItems
        ) {
          result = await request(result.auditPagination.page);
        }
        if (!controller.signal.aborted) {
          setOverride({
            rows: result.audit,
            pagination: result.auditPagination,
            query,
            overview: data,
          });
        }
      } catch (exception) {
        if (!controller.signal.aborted)
          setError(
            exception instanceof Error
              ? exception.message
              : "Riwayat audit gagal dimuat.",
          );
      } finally {
        if (!controller.signal.aborted) setPending(false);
      }
    },
    [data],
  );

  useEffect(() => {
    if (!override || override.overview === data) return;
    const timer = window.setTimeout(() => {
      void loadAudit(
        override.pagination.page,
        override.pagination.pageSize,
        override.query,
      );
    }, 0);
    return () => window.clearTimeout(timer);
  }, [data, loadAudit, override]);

  return (
    <section className={styles.listPanel} aria-labelledby={headingId}>
      <header className={styles.listHeader}>
        <div>
          <h3 id={headingId}>Riwayat audit</h3>
          <p>{audit.pagination.totalItems} aktivitas · Waktu WIB</p>
        </div>
      </header>
      <form
        className={`${styles.fields} ${styles.inlineField}`}
        onSubmit={(event) => {
          event.preventDefault();
          void loadAudit(1, audit.pagination.pageSize, search.trim());
        }}
      >
        <label>
          Cari aktivitas
          <input
            aria-label="Cari audit"
            type="search"
            maxLength={120}
            placeholder="Kode aktivitas, target, atau alasan"
            value={search}
            onChange={(event) => setSearch(event.target.value)}
          />
        </label>
        {audit.query || search ? (
          <button
            className={styles.quiet}
            type="button"
            disabled={pending}
            onClick={() => {
              setSearch("");
              void loadAudit(1, audit.pagination.pageSize, "");
            }}
          >
            Bersihkan
          </button>
        ) : null}
        <button className={styles.secondary} disabled={pending} type="submit">
          {pending ? "Mencari…" : "Cari"}
        </button>
      </form>
      {audit.query ? (
        <p className={styles.hint}>Hasil untuk “{audit.query}”</p>
      ) : null}
      {error ? (
        <p className={styles.validation} role="alert">
          {error}
        </p>
      ) : null}
      <div aria-busy={pending}>
        {audit.rows.length ? (
          <ul className={styles.records}>
            {audit.rows.map((event) => (
              <li className={styles.auditRecord} key={String(event.id)}>
                <div className={styles.auditTitle}>
                  <strong title={String(event.action)}>
                    {auditActionLabel(String(event.action))}
                  </strong>
                  <span className={styles.status}>
                    {statusLabel(event.result) || "—"}
                  </span>
                </div>
                <p>
                  {timestampLabel(event.createdAt)} ·{" "}
                  {human(String(event.targetType ?? "—"))}
                </p>
                {event.reason ? (
                  <p className={styles.auditReason}>{String(event.reason)}</p>
                ) : null}
              </li>
            ))}
          </ul>
        ) : (
          <p className={styles.empty} role="status">
            {pending || loading
              ? "Memuat riwayat audit…"
              : audit.query
                ? "Tidak ada aktivitas yang cocok."
                : "Belum ada aktivitas tercatat."}
          </p>
        )}
      </div>
      <fieldset className={styles.teamPagination} disabled={pending}>
        <PaginationControls
          onPageChange={(page) =>
            void loadAudit(page, audit.pagination.pageSize, audit.query)
          }
          onPageSizeChange={(pageSize) =>
            void loadAudit(1, pageSize, audit.query)
          }
          pageSizes={[50, 100]}
          pagination={audit.pagination}
        />
      </fieldset>
    </section>
  );
}
