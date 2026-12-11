"use client";

import {
  useEffect,
  useId,
  useRef,
  useState,
  type FormEvent,
  type ReactNode,
} from "react";

import { ActionDialog, KookaSelect } from "./FormControls";
import StaffNotice from "./StaffNotice";
import {
  human,
  internalCode,
  latestBy,
  post,
  rowsOf,
  type JsonRecord,
} from "./admin-workspace-data";
import styles from "../settings-workspace.module.css";

const standardRoomAmenities = [
  {
    code: "GARDEN_VIEW",
    iconKey: "garden-view",
    nameId: "Pemandangan taman",
    nameEn: "Garden view",
    selectedByDefault: true,
  },
  {
    code: "ELECTRIC_KETTLE",
    iconKey: "electric-kettle",
    nameId: "Ketel listrik",
    nameEn: "Electric kettle",
    selectedByDefault: true,
  },
  {
    code: "PRIVATE_BATHROOM",
    iconKey: "private-bathroom",
    nameId: "Kamar mandi pribadi",
    nameEn: "Private bathroom",
    selectedByDefault: true,
  },
  {
    code: "SHOWER",
    iconKey: "shower",
    nameId: "Shower",
    nameEn: "Shower",
    selectedByDefault: true,
  },
  {
    code: "AIR_CONDITIONING",
    iconKey: "air-conditioning",
    nameId: "AC",
    nameEn: "Air conditioning",
    selectedByDefault: true,
  },
  {
    code: "NO_SMOKING",
    iconKey: "no-smoking",
    nameId: "Dilarang merokok",
    nameEn: "No smoking",
    selectedByDefault: true,
  },
  {
    code: "WORK_DINING_TABLE",
    iconKey: "work-dining-table",
    nameId: "Meja kerja / makan",
    nameEn: "Work / dining table",
    selectedByDefault: false,
  },
  {
    code: "SIDE_TABLE",
    iconKey: "side-table",
    nameId: "Meja samping",
    nameEn: "Side table",
    selectedByDefault: false,
  },
  {
    code: "SHELVES",
    iconKey: "shelves",
    nameId: "Rak",
    nameEn: "Shelves",
    selectedByDefault: false,
  },
  {
    code: "MEZZANINE_SPACE",
    iconKey: "mezzanine-space",
    nameId: "Area mezzanine",
    nameEn: "Mezzanine space",
    selectedByDefault: false,
  },
  {
    code: "ONE_SHARED_BATHROOM",
    iconKey: "shared-bathroom",
    nameId: "1 kamar mandi bersama",
    nameEn: "1 shared bathroom",
    selectedByDefault: false,
  },
  {
    code: "PRIVATE_ROOM_ENTRANCE",
    iconKey: "private-room-entrance",
    nameId: "Setiap kamar memiliki pintu sendiri",
    nameEn: "Each room has its own door",
    selectedByDefault: false,
  },
  {
    code: "SPACIOUS_CONNECTING_CORRIDOR",
    iconKey: "spacious-corridor",
    nameId: "Terhubung melalui koridor yang luas",
    nameEn: "Connected by a spacious corridor",
    selectedByDefault: false,
  },
  {
    code: "TOWEL_RACK",
    iconKey: "towel-rack",
    nameId: "Rak handuk",
    nameEn: "Towel rack",
    selectedByDefault: false,
  },
  {
    code: "STORAGE_RACK",
    iconKey: "storage-rack",
    nameId: "Rak penyimpanan",
    nameEn: "Storage rack",
    selectedByDefault: false,
  },
] as const;

const sections = {
  units: { label: "Unit kamar", add: "Tambah unit" },
  types: { label: "Jenis kamar", add: "Tambah jenis" },
  amenities: { label: "Fasilitas", add: "Tambah fasilitas" },
  stock: { label: "Persediaan", add: "Tambah persediaan" },
} as const;

type RoomSection = keyof typeof sections;
type RoomNotice = { tone: "success" | "error"; message: string };
type RoomMutation = () => Promise<string | RoomNotice>;
type RunMutation = (action: RoomMutation, onComplete?: () => void) => void;

type RoomRow = {
  id: string;
  title: string;
  summary: string;
  status?: string;
  item: JsonRecord;
};

type EditorProps = {
  item: JsonRecord | null;
  busy: boolean;
  onCancel: () => void;
  onSaved: () => void;
  run: RunMutation;
};

const roomTypeSteps = ["Identitas", "Kapasitas", "Fasilitas"] as const;
const roomMasterEndpoint = "/api/staff/admin/room-master";

function roomPost(body: JsonRecord) {
  return post(roomMasterEndpoint, body);
}

function fieldValue(data: FormData, name: string) {
  return String(data.get(name) ?? "").trim();
}

function recordStatus(value: unknown) {
  const labels: Record<string, string> = {
    ACTIVE: "Aktif",
    ARCHIVED: "Diarsipkan",
    AVAILABLE: "Tersedia",
    CLEAN: "Bersih",
    DIRTY: "Kotor",
    DRAFT: "Draf",
    INSPECTED: "Sudah diperiksa",
    OCCUPIED: "Terisi",
    OUT_OF_ORDER: "Tidak siap",
    OUT_OF_SERVICE: "Tidak beroperasi",
    SCHEDULED: "Terjadwal",
    VACANT: "Kosong",
  };
  const status = String(value ?? "");
  return labels[status] ?? human(status);
}

export default function RoomAdmin({
  canManage,
  data,
  load,
  loading,
}: {
  canManage: boolean;
  data: JsonRecord;
  load: () => Promise<void>;
  loading: boolean;
}) {
  const sectionId = useId();
  const [active, setActive] = useState<RoomSection>("units");
  const [busy, setBusy] = useState(false);
  const inFlight = useRef(false);

  async function mutate(
    action: RoomMutation,
    report: (notice: RoomNotice, completed: boolean) => void,
  ) {
    if (inFlight.current) return;
    inFlight.current = true;
    setBusy(true);
    try {
      const result = await action();
      report(
        typeof result === "string"
          ? { tone: "success", message: result }
          : result,
        true,
      );
      await load();
    } catch (error) {
      report(
        {
          tone: "error",
          message:
            error instanceof Error
              ? error.message
              : "Perubahan gagal disimpan.",
        },
        false,
      );
    } finally {
      inFlight.current = false;
      setBusy(false);
    }
  }

  const units = rowsOf(data.roomUnits);
  const types = rowsOf(data.roomTypes);
  const activeTypes = latestBy(
    types.filter(
      (item) => item.lifecycleStatus === "ACTIVE" && item.status !== "ARCHIVED",
    ),
    "roomTypeId",
  );
  const amenityTranslations = rowsOf(data.amenities);
  const amenities = latestBy(
    [
      ...amenityTranslations.filter((item) =>
        String(item.locale).startsWith("id"),
      ),
      ...amenityTranslations,
    ],
    "id",
  );
  const nextSortOrder =
    Math.max(0, ...units.map((item) => Number(item.sortOrder) || 0)) + 1;
  const roomLists: Record<RoomSection, RoomRow[]> = {
    units: units.map((item) => ({
      id: String(item.id),
      title: `Kamar ${String(item.roomNumber)}`,
      summary: [
        item.roomTypeName ?? "Jenis belum ditentukan",
        item.floorOrArea,
        recordStatus(item.occupancyStatus),
        recordStatus(item.housekeepingStatus),
      ]
        .filter(Boolean)
        .join(" · "),
      status: recordStatus(
        item.status === "ARCHIVED"
          ? item.status
          : (item.serviceabilityStatus ?? item.status),
      ),
      item,
    })),
    types: latestBy(types, "roomTypeId").map((item) => ({
      id: String(item.roomTypeId),
      title: String(item.nameId ?? item.code),
      summary: [
        `Maks. ${String(item.maximumTotalGuests ?? 0)} tamu`,
        item.bedConfiguration,
        item.extraBedAllowed
          ? `Maks. ${String(item.maximumExtraBeds)} extra bed`
          : null,
      ]
        .filter(Boolean)
        .join(" · "),
      status: recordStatus(
        item.status === "ARCHIVED"
          ? item.status
          : (item.lifecycleStatus ?? item.status),
      ),
      item,
    })),
    amenities: amenities.map((item) => ({
      id: String(item.id),
      title: String(item.name ?? item.code),
      summary: String(
        amenityTranslations.find(
          (entry) =>
            entry.id === item.id && String(entry.locale).startsWith("en"),
        )?.name ?? "",
      ),
      status: recordStatus(item.status),
      item,
    })),
    stock: rowsOf(data.resourcePools).map((item) => ({
      id: String(item.id),
      title: String(item.nameId ?? item.code),
      summary: item.inventoryTracked
        ? `${String(item.physicalCapacity ?? 0)} unit · jumlah dipantau`
        : "Jumlah tidak dipantau",
      status: recordStatus(item.status),
      item,
    })),
  };
  const sectionKeys = Object.keys(sections) as RoomSection[];

  return (
    <div className={styles.workspace}>
      <header className={styles.heading}>
        <h2>Kamar</h2>
        <p>
          Kelola nomor kamar, jenis kamar, fasilitas, dan persediaan tambahan.
        </p>
      </header>
      <nav aria-label="Bagian pengaturan kamar" className={styles.tabs}>
        {sectionKeys.map((section) => (
          <button
            aria-controls={`${sectionId}-${section}`}
            aria-pressed={active === section}
            id={`${sectionId}-${section}-tab`}
            key={section}
            onClick={() => setActive(section)}
            type="button"
          >
            {sections[section].label}
          </button>
        ))}
      </nav>
      {sectionKeys.map((section) => (
        <RoomSettingsPane
          active={active === section}
          activeTypes={activeTypes}
          amenities={amenities}
          busy={busy}
          canManage={canManage}
          id={`${sectionId}-${section}`}
          key={section}
          loading={loading}
          mutate={mutate}
          nextSortOrder={nextSortOrder}
          rows={roomLists[section]}
          section={section}
        />
      ))}
    </div>
  );
}

function RoomSettingsPane({
  active,
  activeTypes,
  amenities,
  busy,
  canManage,
  id,
  loading,
  mutate,
  nextSortOrder,
  rows,
  section,
}: {
  active: boolean;
  activeTypes: JsonRecord[];
  amenities: JsonRecord[];
  busy: boolean;
  canManage: boolean;
  id: string;
  loading: boolean;
  mutate: (
    action: RoomMutation,
    report: (notice: RoomNotice, completed: boolean) => void,
  ) => Promise<void>;
  nextSortOrder: number;
  rows: RoomRow[];
  section: RoomSection;
}) {
  const [editor, setEditor] = useState<{
    item: JsonRecord | null;
    key: number;
  } | null>(canManage ? { item: null, key: 0 } : null);
  const [search, setSearch] = useState("");
  const [feedback, setFeedback] = useState<RoomNotice | null>(null);
  const [archive, setArchive] = useState<RoomRow | null>(null);
  const [archiveReason, setArchiveReason] = useState("");
  const formHeading = useRef<HTMLHeadingElement>(null);
  const addButton = useRef<HTMLButtonElement>(null);
  const archiveButton = useRef<HTMLButtonElement>(null);
  const focusEditor = useRef(false);
  const nextEditorKey = useRef(1);
  const { label, add } = sections[section];

  useEffect(() => {
    if (!active || !focusEditor.current) return;
    focusEditor.current = false;
    formHeading.current?.focus();
  }, [active, editor]);

  function openEditor(item: JsonRecord | null) {
    setFeedback(null);
    focusEditor.current = true;
    setEditor({ item, key: nextEditorKey.current++ });
  }

  function closeEditor() {
    setEditor(null);
    addButton.current?.focus();
  }

  const run: RunMutation = (action, onComplete) => {
    setFeedback(null);
    void mutate(action, (notice, completed) => {
      setFeedback(notice);
      if (completed) onComplete?.();
    });
  };

  const query = search.trim().toLocaleLowerCase("id-ID");
  const visibleRows = rows.filter(({ title, summary, status }) =>
    [title, summary, status]
      .join(" ")
      .toLocaleLowerCase("id-ID")
      .includes(query),
  );
  const editLabel = section === "units" ? "Ubah jenis" : "Edit";
  const editorTitle = editor?.item
    ? section === "units"
      ? "Ubah jenis unit"
      : "Edit jenis kamar"
    : section === "units"
      ? "Tambah unit kamar"
      : section === "types"
        ? "Tambah jenis kamar"
        : add;
  const showEditor = Boolean(canManage && editor);
  const editorProps: EditorProps = {
    busy,
    item: editor?.item ?? null,
    onCancel: closeEditor,
    onSaved: () => {
      setSearch("");
      closeEditor();
    },
    run,
  };

  return (
    <section
      aria-labelledby={`${id}-tab`}
      className={styles.section}
      hidden={!active}
      id={id}
    >
      <StaffNotice
        notice={feedback?.tone === "success" ? feedback : null}
        onDismiss={() => setFeedback(null)}
      />
      {feedback?.tone === "error" && !archive ? (
        <p
          className={styles.feedback}
          data-tone={feedback.tone}
          role={feedback.tone === "error" ? "alert" : "status"}
        >
          {feedback.message}
        </p>
      ) : null}
      <div className={styles.columns} data-editor={showEditor}>
        <section aria-labelledby={`${id}-list`} className={styles.listPanel}>
          <header className={styles.listHeader}>
            <div>
              <h3 id={`${id}-list`}>Daftar {label.toLowerCase()}</h3>
              <p>
                {rows.length}{" "}
                {section === "units"
                  ? "unit"
                  : section === "types"
                    ? "jenis"
                    : "item"}
              </p>
            </div>
            {canManage ? (
              <button
                className={styles.primary}
                disabled={busy}
                onClick={() => {
                  if (editor && !editor.item) {
                    formHeading.current?.focus();
                  } else {
                    openEditor(null);
                  }
                }}
                ref={addButton}
                type="button"
              >
                <span aria-hidden="true">+</span> {add}
              </button>
            ) : null}
          </header>
          {rows.length ? (
            <input
              aria-label={`Cari ${label.toLowerCase()}`}
              className={styles.search}
              onChange={(event) => setSearch(event.target.value)}
              placeholder={
                section === "units"
                  ? "Cari nomor, jenis, atau area"
                  : `Cari ${label.toLowerCase()}`
              }
              type="search"
              value={search}
            />
          ) : null}
          {visibleRows.length ? (
            <ul className={styles.records}>
              {visibleRows.map((row) => {
                const editable =
                  canManage &&
                  row.item.status !== "ARCHIVED" &&
                  (section === "units" || section === "types");
                const canActivate =
                  row.item.lifecycleStatus === "DRAFT" &&
                  row.item.approvalStatus !== "PENDING" &&
                  row.item.approvalStatus !== "REJECTED";
                return (
                  <li
                    className={styles.record}
                    data-selected={
                      Boolean(editor?.item) &&
                      row.id ===
                        String(
                          section === "types"
                            ? editor?.item?.roomTypeId
                            : editor?.item?.id,
                        )
                    }
                    key={row.id}
                  >
                    <div className={styles.recordCopy}>
                      <strong>{row.title}</strong>
                      {row.summary ? <p>{row.summary}</p> : null}
                      {row.status ? (
                        <span className={styles.status}>{row.status}</span>
                      ) : null}
                    </div>
                    {editable ? (
                      <div className={styles.rowActions}>
                        <button
                          aria-label={`${editLabel} ${row.title}`}
                          className={styles.secondary}
                          disabled={busy}
                          onClick={() => openEditor(row.item)}
                          type="button"
                        >
                          {editLabel}
                        </button>
                        {section === "types" ? (
                          <>
                            {canActivate ? (
                              <button
                                aria-label={`Aktifkan ${row.title}`}
                                className={styles.secondary}
                                disabled={busy}
                                onClick={() =>
                                  run(async () => {
                                    await roomPost({
                                      action: "PUBLISH_ROOM_TYPE",
                                      versionId: row.item.versionId,
                                      reason: "Mengaktifkan draf jenis kamar",
                                    });
                                    return `Jenis kamar ${row.title} diaktifkan.`;
                                  })
                                }
                                type="button"
                              >
                                Aktifkan
                              </button>
                            ) : null}
                            <button
                              aria-label={`Arsipkan ${row.title}`}
                              className={styles.quiet}
                              disabled={busy}
                              onClick={(event) => {
                                archiveButton.current = event.currentTarget;
                                setFeedback(null);
                                setArchiveReason("");
                                setArchive(row);
                              }}
                              type="button"
                            >
                              Arsipkan
                            </button>
                          </>
                        ) : null}
                      </div>
                    ) : null}
                  </li>
                );
              })}
            </ul>
          ) : (
            <p className={styles.empty}>
              {loading
                ? "Memuat data…"
                : query && rows.length
                  ? "Tidak ada hasil pencarian."
                  : `Belum ada ${label.toLowerCase()}.`}
            </p>
          )}
          {archive ? (
            <ActionDialog
              confirmDisabled={busy || archiveReason.trim().length < 3}
              confirmLabel="Arsipkan jenis kamar"
              description={`${archive.title} tidak akan tersedia untuk pemesanan baru.`}
              onCancel={() => {
                setArchive(null);
                archiveButton.current?.focus();
              }}
              onConfirm={() =>
                run(
                  async () => {
                    await roomPost({
                      action: "ARCHIVE_MASTER",
                      target: "ROOM_TYPE",
                      targetId: archive.id,
                      reason: archiveReason.trim(),
                    });
                    return `Jenis kamar ${archive.title} diarsipkan.`;
                  },
                  () => {
                    setArchive(null);
                    addButton.current?.focus();
                  },
                )
              }
              open={active}
              title="Arsipkan jenis kamar?"
            >
              <label className={styles.dialogField}>
                Alasan pengarsipan
                <textarea
                  autoFocus
                  maxLength={500}
                  onChange={(event) => setArchiveReason(event.target.value)}
                  rows={3}
                  value={archiveReason}
                />
              </label>
              {feedback?.tone === "error" ? (
                <p className={styles.validation} role="alert">
                  {feedback.message}
                </p>
              ) : null}
            </ActionDialog>
          ) : null}
        </section>
        {canManage && editor ? (
          <section
            aria-labelledby={`${id}-editor`}
            className={styles.editorPanel}
          >
            <header className={styles.editorHeader}>
              <h3 id={`${id}-editor`} ref={formHeading} tabIndex={-1}>
                {editorTitle}
              </h3>
              {section === "units" && !editor.item ? (
                <p>Nomor kamar fisik yang digunakan sehari-hari.</p>
              ) : null}
            </header>
            <div key={editor.key}>
              {section === "units" ? (
                <UnitEditor
                  {...editorProps}
                  activeTypes={activeTypes}
                  nextSortOrder={nextSortOrder}
                />
              ) : section === "types" ? (
                <RoomTypeEditor {...editorProps} amenities={amenities} />
              ) : (
                <CatalogEditor {...editorProps} section={section} />
              )}
            </div>
          </section>
        ) : null}
      </div>
    </section>
  );
}

function FormFooter({
  busy,
  label,
  onBack,
  backLabel = "Batal",
  disabled = false,
}: {
  busy: boolean;
  label: string;
  onBack: () => void;
  backLabel?: string;
  disabled?: boolean;
}) {
  return (
    <div className={styles.formFooter}>
      <button
        className={styles.secondary}
        disabled={busy}
        onClick={onBack}
        type="button"
      >
        {backLabel}
      </button>
      <button
        className={styles.primary}
        disabled={busy || disabled}
        type="submit"
      >
        {label}
      </button>
    </div>
  );
}

function AdditionalFields({
  children,
  label = "Pengaturan tambahan",
}: {
  children: ReactNode;
  label?: string;
}) {
  return (
    <details className={styles.more}>
      <summary>{label}</summary>
      <div className={styles.fields}>{children}</div>
    </details>
  );
}

function AuditNote() {
  return (
    <label>
      <span>
        Catatan perubahan <small>Opsional</small>
      </span>
      <textarea name="reason" maxLength={500} rows={2} />
    </label>
  );
}

function auditReason(data: FormData, fallback: string) {
  const value = fieldValue(data, "reason");
  if (value && value.length < 3) {
    throw new Error("Catatan perubahan perlu berisi minimal 3 karakter.");
  }
  return value || fallback;
}

function UnitEditor({
  item,
  busy,
  onCancel,
  onSaved,
  run,
  activeTypes,
  nextSortOrder,
}: EditorProps & { activeTypes: JsonRecord[]; nextSortOrder: number }) {
  function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    const roomNumber = fieldValue(data, "roomNumber");
    const roomTypeId = fieldValue(data, "roomTypeId");
    if (item && roomTypeId === item.roomTypeId) {
      onCancel();
      return;
    }
    run(async () => {
      const effectiveFrom = new Date().toISOString();
      if (item) {
        await roomPost({
          action: "CHANGE_ROOM_UNIT_TYPE",
          roomUnitId: item.id,
          roomTypeId,
          effectiveFrom,
          reason: auditReason(
            data,
            `Jenis kamar ${roomNumber} diperbarui oleh Owner`,
          ),
        });
        return `Jenis kamar ${roomNumber} berhasil diubah.`;
      }
      await roomPost({
        action: "CREATE_ROOM_UNIT",
        roomNumber,
        sortOrder: Number(fieldValue(data, "sortOrder") || nextSortOrder),
        floorOrArea: fieldValue(data, "floorOrArea") || null,
        roomTypeId,
        effectiveFrom,
        reason: auditReason(data, `Kamar ${roomNumber} ditambahkan oleh Owner`),
      });
      return `Kamar ${roomNumber} berhasil ditambahkan.`;
    }, onSaved);
  }

  const currentType = activeTypes.some(
    (type) => type.roomTypeId === item?.roomTypeId,
  )
    ? String(item?.roomTypeId)
    : "";

  return (
    <form
      className={styles.form}
      onInvalid={(event) => {
        if (!(event.target instanceof HTMLElement)) return;
        const details = event.target.closest("details");
        if (details) details.open = true;
      }}
      onSubmit={save}
    >
      <fieldset className={styles.fields} disabled={busy}>
        <label>
          <span>Nomor kamar</span>
          <input
            name="roomNumber"
            defaultValue={String(item?.roomNumber ?? "")}
            maxLength={32}
            pattern=".*\S.*"
            placeholder="Contoh: 203"
            readOnly={Boolean(item)}
            required
          />
        </label>
        <label>
          <span>{item ? "Jenis kamar baru" : "Jenis kamar"}</span>
          <KookaSelect
            defaultValue={currentType}
            name="roomTypeId"
            options={activeTypes.map((type) => ({
              value: String(type.roomTypeId),
              label: String(type.nameId ?? type.code),
            }))}
            placeholder="Pilih jenis kamar"
            required
          />
        </label>
        {!activeTypes.length ? (
          <p className={styles.hint}>
            Tambahkan dan aktifkan jenis kamar melalui tab Jenis kamar terlebih
            dahulu.
          </p>
        ) : null}
        {!item ? (
          <label>
            <span>
              Lantai atau area <small>Opsional</small>
            </span>
            <input
              name="floorOrArea"
              maxLength={80}
              placeholder="Contoh: Lantai 2"
            />
          </label>
        ) : item.floorOrArea ? (
          <p className={styles.hint}>{String(item.floorOrArea)}</p>
        ) : null}
        <AdditionalFields>
          {!item ? (
            <label>
              <span>
                Urutan tampil <small>Opsional</small>
              </span>
              <input
                name="sortOrder"
                min={1}
                placeholder={String(nextSortOrder)}
                type="number"
              />
            </label>
          ) : null}
          <AuditNote />
        </AdditionalFields>
      </fieldset>
      <FormFooter
        busy={busy}
        disabled={!activeTypes.length}
        label={item ? "Simpan perubahan" : "Simpan unit"}
        onBack={onCancel}
      />
    </form>
  );
}

function CatalogEditor({
  section,
  busy,
  onCancel,
  onSaved,
  run,
}: EditorProps & { section: "amenities" | "stock" }) {
  const stock = section === "stock";

  function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    const nameId = fieldValue(data, "nameId");
    const nameEn = fieldValue(data, "nameEn");
    run(async () => {
      const reason = auditReason(
        data,
        stock
          ? "Persediaan tambahan dibuat oleh Owner"
          : "Fasilitas kamar dibuat oleh Owner",
      );
      const names = { nameId, nameEn, reason };
      if (stock) {
        await roomPost({
          action: "CREATE_RESOURCE_POOL",
          code: internalCode(nameEn, 64),
          physicalCapacity: Number(fieldValue(data, "physicalCapacity")),
          inventoryTracked: data.has("inventoryTracked"),
          ...names,
        });
      } else {
        await roomPost({
          action: "CREATE_AMENITY",
          code: internalCode(nameEn),
          ...names,
        });
      }
      return `${nameId} berhasil ditambahkan.`;
    }, onSaved);
  }

  return (
    <form className={styles.form} onSubmit={save}>
      <fieldset className={styles.fields} disabled={busy}>
        <BilingualNames
          placeholderId={
            stock ? "Contoh: Tempat tidur bayi" : "Contoh: Kulkas mini"
          }
          placeholderEn={stock ? "Contoh: Baby cot" : "Contoh: Mini fridge"}
        />
        {stock ? (
          <>
            <label>
              <span>Jumlah tersedia</span>
              <input
                name="physicalCapacity"
                defaultValue={0}
                min={0}
                required
                type="number"
              />
            </label>
            <label className={styles.option}>
              <input name="inventoryTracked" defaultChecked type="checkbox" />
              Pantau jumlah persediaan
            </label>
          </>
        ) : null}
        <AdditionalFields>
          <AuditNote />
        </AdditionalFields>
      </fieldset>
      <FormFooter
        busy={busy}
        label={stock ? "Simpan persediaan" : "Simpan fasilitas"}
        onBack={onCancel}
      />
    </form>
  );
}

function BilingualNames({
  item,
  placeholderId,
  placeholderEn,
}: {
  item?: JsonRecord | null;
  placeholderId: string;
  placeholderEn: string;
}) {
  return (
    <>
      <label>
        <span>Nama Indonesia</span>
        <input
          name="nameId"
          defaultValue={String(item?.nameId ?? "")}
          maxLength={160}
          pattern=".*\S.*"
          placeholder={placeholderId}
          required
        />
      </label>
      <label>
        <span>Nama Inggris</span>
        <input
          name="nameEn"
          defaultValue={String(item?.nameEn ?? "")}
          maxLength={160}
          pattern=".*\S.*"
          placeholder={placeholderEn}
          required
        />
      </label>
    </>
  );
}

function RoomTypeEditor({
  item,
  busy,
  onCancel,
  onSaved,
  run,
  amenities,
}: EditorProps & { amenities: JsonRecord[] }) {
  const [step, setStep] = useState(0);
  const [extraBed, setExtraBed] = useState(Boolean(item?.extraBedAllowed));
  const [selected, setSelected] = useState<string[]>(
    Array.isArray(item?.amenityIds) ? item.amenityIds.map(String) : [],
  );
  const [error, setError] = useState("");
  const form = useRef<HTMLFormElement>(null);
  const focusStep = useRef(false);

  useEffect(() => {
    if (!focusStep.current) return;
    focusStep.current = false;
    form.current
      ?.querySelector<HTMLElement>(
        `[data-step="${step}"] input, [data-step="${step}"] button`,
      )
      ?.focus();
  }, [step]);

  function goTo(next: number) {
    setError("");
    focusStep.current = true;
    setStep(next);
  }

  function nextStep(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const current = event.currentTarget;
    const inputs = current.querySelectorAll<
      HTMLInputElement | HTMLTextAreaElement
    >(`[data-step="${step}"] input, [data-step="${step}"] textarea`);
    for (const input of inputs) {
      if (!input.checkValidity()) {
        const details = input.closest("details");
        if (details) details.open = true;
        input.reportValidity();
        return;
      }
    }

    const data = new FormData(current);
    if (
      step === 1 &&
      Number(data.get("maximumAdults")) < Number(data.get("standardAdults"))
    ) {
      setError(
        "Maksimum dewasa perlu sama dengan atau lebih besar dari dewasa standar.",
      );
      current
        .querySelector<HTMLInputElement>('[name="maximumAdults"]')
        ?.focus();
      return;
    }
    if (step < roomTypeSteps.length - 1) {
      goTo(step + 1);
      return;
    }

    run(async () => {
      const nameId = fieldValue(data, "nameId");
      const nameEn = fieldValue(data, "nameEn");
      const reason = auditReason(
        data,
        `${item ? "Jenis kamar diperbarui" : "Jenis kamar ditambahkan"} oleh Owner`,
      );
      const draft = await roomPost({
        action: "CREATE_ROOM_TYPE_DRAFT",
        input: {
          roomTypeId: item?.roomTypeId,
          code: item?.code ?? internalCode(nameEn, 40),
          nameId,
          nameEn,
          descriptionId: fieldValue(data, "descriptionId") || null,
          descriptionEn: fieldValue(data, "descriptionEn") || null,
          bedConfiguration: fieldValue(data, "bedConfiguration") || null,
          standardAdults: Number(data.get("standardAdults")),
          maximumAdults: Number(data.get("maximumAdults")),
          maximumChildren: Number(data.get("maximumChildren")),
          maximumTotalGuests: Number(data.get("maximumTotalGuests")),
          extraBedAllowed: extraBed,
          maximumExtraBeds: extraBed ? Number(data.get("maximumExtraBeds")) : 0,
          extraBedCapacityIncrement: extraBed
            ? Number(data.get("extraBedCapacityIncrement"))
            : 0,
          amenityIds: selected,
          effectiveFrom: new Date().toISOString(),
          effectiveTo: null,
          reason,
        },
      });
      try {
        await roomPost({
          action: "PUBLISH_ROOM_TYPE",
          versionId: draft.id,
          reason,
        });
      } catch (error) {
        const details =
          error instanceof Error ? error.message : "Aktivasi belum berhasil.";
        return {
          tone: "error",
          message: `Draf ${nameId} tersimpan. Periksa statusnya di daftar. ${details}`,
        };
      }
      return `Jenis kamar ${nameId} berhasil disimpan dan diaktifkan.`;
    }, onSaved);
  }

  function applyStandardAmenities() {
    run(async () => {
      const ids: string[] = [];
      let failed = false;
      for (const preset of standardRoomAmenities) {
        const existing = amenities.find(
          (amenity) => amenity.code === preset.code,
        );
        if (existing) {
          if (preset.selectedByDefault && existing.status !== "ARCHIVED")
            ids.push(String(existing.id));
          continue;
        }
        try {
          const created = await roomPost({
            action: "CREATE_AMENITY",
            code: preset.code,
            iconKey: preset.iconKey,
            nameId: preset.nameId,
            nameEn: preset.nameEn,
            reason: "Menyiapkan fasilitas standar kamar",
          });
          if (preset.selectedByDefault) ids.push(String(created.id));
        } catch {
          failed = true;
          break;
        }
      }
      setSelected((current) => [...new Set([...current, ...ids])]);
      return failed
        ? {
            tone: "error",
            message:
              "Sebagian pilihan fasilitas belum berhasil disiapkan. Coba lagi untuk melanjutkan.",
          }
        : `${ids.length} fasilitas standar dipilih. Anda bisa menyesuaikan pilihan di bawah.`;
    });
  }

  const options = amenities.filter(
    (amenity) =>
      amenity.status !== "ARCHIVED" || selected.includes(String(amenity.id)),
  );

  return (
    <form className={styles.form} noValidate onSubmit={nextStep} ref={form}>
      <ol aria-label="Langkah jenis kamar" className={styles.steps}>
        {roomTypeSteps.map((title, index) => (
          <li
            aria-current={step === index ? "step" : undefined}
            data-complete={index < step}
            key={title}
          >
            <span>{index + 1}</span>
            {title}
          </li>
        ))}
      </ol>
      <fieldset
        aria-label="Identitas"
        className={styles.fields}
        data-step="0"
        disabled={busy}
        hidden={step !== 0}
      >
        <BilingualNames
          item={item}
          placeholderId="Contoh: Kamar Taman"
          placeholderEn="Contoh: Garden Room"
        />
        <label>
          <span>
            Konfigurasi tempat tidur <small>Opsional</small>
          </span>
          <input
            name="bedConfiguration"
            defaultValue={String(item?.bedConfiguration ?? "")}
            maxLength={160}
            placeholder="Contoh: 1 queen bed"
          />
        </label>
        <AdditionalFields label="Deskripsi tambahan">
          <label>
            <span>
              Deskripsi Indonesia <small>Opsional</small>
            </span>
            <textarea
              name="descriptionId"
              defaultValue={String(item?.descriptionId ?? "")}
              rows={2}
            />
          </label>
          <label>
            <span>
              Deskripsi Inggris <small>Opsional</small>
            </span>
            <textarea
              name="descriptionEn"
              defaultValue={String(item?.descriptionEn ?? "")}
              rows={2}
            />
          </label>
        </AdditionalFields>
      </fieldset>
      <fieldset
        aria-label="Kapasitas"
        className={styles.fields}
        data-step="1"
        disabled={busy}
        hidden={step !== 1}
        onInput={() => setError("")}
      >
        <div className={styles.fieldPair}>
          <label>
            Dewasa standar
            <input
              name="standardAdults"
              defaultValue={String(item?.standardAdults ?? 2)}
              min={0}
              required
              type="number"
            />
          </label>
          <label>
            Maks. dewasa
            <input
              name="maximumAdults"
              defaultValue={String(item?.maximumAdults ?? 2)}
              min={0}
              required
              type="number"
            />
          </label>
          <label>
            Maks. anak
            <input
              name="maximumChildren"
              defaultValue={String(item?.maximumChildren ?? 0)}
              min={0}
              required
              type="number"
            />
          </label>
          <label>
            Maks. total tamu
            <input
              name="maximumTotalGuests"
              defaultValue={String(item?.maximumTotalGuests ?? 2)}
              min={1}
              required
              type="number"
            />
          </label>
        </div>
        <p className={styles.hint}>
          Maks. total tamu adalah batas gabungan dewasa dan anak.
        </p>
        <label className={styles.option}>
          <input
            checked={extraBed}
            onChange={(event) => setExtraBed(event.target.checked)}
            type="checkbox"
          />
          Izinkan extra bed
        </label>
        {extraBed ? (
          <div className={styles.fieldPair}>
            <label>
              Maks. extra bed
              <input
                name="maximumExtraBeds"
                defaultValue={Number(item?.maximumExtraBeds) || 1}
                min={1}
                required
                type="number"
              />
            </label>
            <label>
              Tamu tambahan per bed
              <input
                name="extraBedCapacityIncrement"
                defaultValue={Number(item?.extraBedCapacityIncrement) || 1}
                min={1}
                required
                type="number"
              />
            </label>
          </div>
        ) : null}
        {error ? (
          <p className={styles.validation} role="alert">
            {error}
          </p>
        ) : null}
      </fieldset>
      <fieldset
        aria-label="Fasilitas"
        className={styles.fields}
        data-step="2"
        disabled={busy}
        hidden={step !== 2}
      >
        <div className={styles.amenityHeading}>
          <p className={styles.hint}>{selected.length} fasilitas dipilih</p>
          <button
            className={styles.secondary}
            onClick={applyStandardAmenities}
            type="button"
          >
            Pilih standar
          </button>
        </div>
        {options.length ? (
          <div className={styles.amenityList}>
            {options.map((amenity) => {
              const id = String(amenity.id);
              return (
                <label className={styles.option} key={id}>
                  <input
                    checked={selected.includes(id)}
                    onChange={(event) => {
                      const checked = event.target.checked;
                      setSelected((current) =>
                        checked
                          ? [...current, id]
                          : current.filter((value) => value !== id),
                      );
                    }}
                    type="checkbox"
                  />
                  <span>
                    {String(amenity.name ?? amenity.code)}
                    {amenity.status === "ARCHIVED" ? (
                      <small> Diarsipkan</small>
                    ) : null}
                  </span>
                </label>
              );
            })}
          </div>
        ) : (
          <p className={styles.hint}>
            Pilih fasilitas standar atau tambahkan fasilitas dari subtab
            Fasilitas.
          </p>
        )}
        <AdditionalFields label="Catatan perubahan">
          <AuditNote />
        </AdditionalFields>
      </fieldset>
      <FormFooter
        backLabel={step ? "Kembali" : "Batal"}
        busy={busy}
        label={
          step === roomTypeSteps.length - 1 ? "Simpan & aktifkan" : "Lanjut"
        }
        onBack={() => (step ? goTo(step - 1) : onCancel())}
      />
    </form>
  );
}
