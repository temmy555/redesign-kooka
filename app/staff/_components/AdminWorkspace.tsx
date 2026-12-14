"use client";

import {
  useCallback,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  type FormEvent,
  type ReactNode,
} from "react";

import {
  ActionDialog,
  DateField,
  KookaSelect,
  MoneyInput,
} from "./FormControls";
import AttendanceLocationAdmin from "./AttendanceLocationAdmin";
import StaffNotice from "./StaffNotice";
import RoleAccessAdmin from "./RoleAccessAdmin";
import PaymentQrisField, { type QrisReadState } from "./PaymentQrisField";
import RoomAdmin from "./RoomAdmin";
import ContentAdmin from "./ContentAdmin";
import TeamAdmin from "./TeamAdmin";
import {
  activeVersion,
  dateLabel,
  idr,
  internalCode,
  key,
  latestBy,
  messageFrom,
  percent,
  post,
  recordOf,
  rowsOf,
  type JsonRecord,
} from "./admin-workspace-data";
import VoucherAdmin from "./VoucherAdmin";
import OnlineBookingClosures from "./OnlineBookingClosures";
import type { OnlineBookingClosure } from "../../../src/modules/booking/online-booking-dates";
import styles from "../staff.module.css";
import settingsStyles from "../settings-workspace.module.css";
import { toJakartaDateString } from "../../../src/platform/clock";

type Notice = { tone: "success" | "error"; message: string } | null;

const areas = [
  ["setup", "Setup awal"],
  ["property", "Properti & waktu"],
  ["rooms", "Kamar"],
  ["commercial", "Harga & pembayaran"],
  ["vouchers", "Voucher Diskon"],
  ["content", "Landing & menu"],
  ["team", "Staf"],
  ["roles", "Role & akses"],
  ["attendance", "Lokasi absensi"],
  ["reports", "Laporan"],
] as const;

type AdminArea = (typeof areas)[number][0];

export function effectiveVersion(item: JsonRecord, now = Date.now()) {
  if (typeof item.effectiveNow === "boolean") return item.effectiveNow;
  if (!activeVersion(item)) return false;
  const effectiveFrom = new Date(String(item.effectiveFrom ?? "")).getTime();
  if (!Number.isFinite(effectiveFrom) || effectiveFrom > now) return false;
  if (item.effectiveTo === null || item.effectiveTo === undefined) return true;
  const effectiveTo = new Date(String(item.effectiveTo)).getTime();
  return Number.isFinite(effectiveTo) && effectiveTo > now;
}

function propertyConfigurationKey(value: unknown) {
  if (!value || typeof value !== "object") return "property-loading";
  const settings = (value as JsonRecord).settings;
  if (!Array.isArray(settings)) return "property-loaded";
  return settings
    .map((setting) => {
      if (!setting || typeof setting !== "object") return "";
      const resolved = (setting as JsonRecord).resolved;
      return resolved && typeof resolved === "object"
        ? String((resolved as JsonRecord).versionId ?? "")
        : "inactive";
    })
    .join("|");
}

export default function AdminWorkspace({
  permissions,
  currentUserId,
}: {
  permissions: string[];
  currentUserId?: string;
}) {
  const granted = useMemo(() => new Set(permissions), [permissions]);
  const availableAreas = areas.filter(([area]) => {
    if (area === "setup") return true;
    if (area === "property") return granted.has("configuration.view");
    if (area === "rooms") return granted.has("room_master.view");
    if (area === "commercial" || area === "vouchers") return granted.has("commercial.view");
    if (area === "content")
      return granted.has("cms.content.view") || granted.has("commercial.view");
    if (area === "team")
      return (
        granted.has("identity.employee.manage") && granted.has("audit.view")
      );
    if (area === "roles") return granted.has("identity.permission.manage");
    if (area === "attendance")
      return (
        granted.has("attendance.location.view") ||
        granted.has("attendance.report.view")
      );
    return granted.has("report.view");
  });
  const [active, setActive] = useState<AdminArea>(
    availableAreas[0]?.[0] ?? "setup",
  );
  const [data, setData] = useState<Record<string, unknown>>({});
  const [loading, setLoading] = useState(true);
  const [notice, setNotice] = useState<Notice>(null);

  const load = useCallback(async () => {
    setLoading(true);
    const endpoints: Array<[string, string]> = [];
    if (granted.has("configuration.view"))
      endpoints.push(["property", "/api/staff/admin/configuration"]);
    if (granted.has("room_master.view"))
      endpoints.push(["rooms", "/api/staff/admin/room-master"]);
    if (granted.has("commercial.view"))
      endpoints.push(
        ["commercial", "/api/staff/admin/commercial-master"],
        ["vouchers", "/api/staff/admin/vouchers"],
        ["menu", "/api/staff/admin/menu"],
      );
    if (granted.has("cms.content.view"))
      endpoints.push(["content", "/api/staff/admin/content"]);
    if (granted.has("cms.media.manage"))
      endpoints.push(["media", "/api/staff/admin/media"]);
    if (granted.has("identity.employee.manage") && granted.has("audit.view"))
      endpoints.push(["team", "/api/staff/admin/overview"]);
    if (granted.has("attendance.location.view"))
      endpoints.push(["attendance", "/api/staff/admin/attendance-locations"]);
    try {
      const settled = await Promise.allSettled(
        endpoints.map(async ([name, endpoint]) => {
          const response = await fetch(endpoint, { cache: "no-store" });
          if (response.ok) {
            return { name, response: await response.json() } as const;
          }
          let details = "";
          try {
            const payload = await response.json();
            const message =
              typeof payload?.error === "object" && payload.error
                ? String(payload.error.message ?? payload.error.code ?? "")
                : "";
            details = message ? ` (${message})` : "";
          } catch {
            try {
              details = ` (${await response.text()})`;
            } catch {
              details = "";
            }
          }
          return {
            name,
            response: null,
            error: `${endpoint} -> ${response.status}${details}`,
          };
        }),
      );
      const partial: Record<string, unknown> = {};
      const failed: string[] = [];
      for (const item of settled) {
        if (item.status === "fulfilled" && item.value.response !== null) {
          partial[item.value.name] = item.value.response;
          continue;
        }
        const errorMessage =
          item.status === "fulfilled"
            ? item.value.error
            : item.reason instanceof Error
              ? item.reason.message
              : String(item.reason);
        failed.push(String(errorMessage ?? "Unknown admin endpoint error"));
      }
      setData(partial);
      if (failed.length > 0) {
        console.error("Failed to load admin endpoints:", failed);
        setNotice({
          tone: "error",
          message: `Sebagian data administrasi gagal dimuat: ${failed.join("; ")}.`,
        });
      }
    } catch {
      setNotice({
        tone: "error",
        message: "Sebagian data administrasi belum dapat dimuat.",
      });
    } finally {
      setLoading(false);
    }
  }, [granted, setNotice]);

  useEffect(() => {
    const timer = window.setTimeout(() => void load(), 0);
    return () => window.clearTimeout(timer);
  }, [load]);

  return (
    <>
      <header className={styles.pageHeader}>
        <div>
          <span className={styles.pageEyebrow}>Owner & administration</span>
          <h1>Pengaturan</h1>
          <p>
            Data properti, kamar, harga, konten, staf, audit, dan laporan dalam
            satu pusat kontrol.
          </p>
        </div>
        <button
          className={styles.refreshButton}
          disabled={loading}
          onClick={load}
        >
          {loading ? "Memuat…" : "Perbarui data"}
        </button>
      </header>
      <nav aria-label="Bagian pengaturan" className={styles.workspaceTabs}>
        {availableAreas.map(([area, label]) => (
          <button
            aria-current={active === area ? "page" : undefined}
            className={
              active === area
                ? area === "rooms" ||
                  area === "commercial" ||
                  area === "vouchers" ||
                  area === "content" ||
                  area === "team" ||
                  area === "roles"
                  ? settingsStyles.workspaceTab
                  : styles.workspaceTabActive
                : undefined
            }
            key={area}
            onClick={() => {
              setActive(area);
              setNotice(null);
            }}
          >
            {label}
          </button>
        ))}
      </nav>
      <StaffNotice notice={notice} onDismiss={() => setNotice(null)} />
      {active === "setup" ? (
        <SetupOverview
          availableAreas={availableAreas.map(([area]) => area)}
          data={data}
          loading={loading}
          onOpen={setActive}
        />
      ) : null}
      {active === "property" ? (
        <PropertyAdmin
          canManage={granted.has("configuration.manage")}
          data={(data.property ?? {}) as JsonRecord}
          key={propertyConfigurationKey(data.property)}
          load={load}
          setNotice={setNotice}
        />
      ) : null}
      {active === "rooms" ? (
        <RoomAdmin
          canManage={granted.has("room_master.manage")}
          data={(data.rooms ?? {}) as JsonRecord}
          load={load}
          loading={loading}
        />
      ) : null}
      {active === "commercial" ? (
        <CommercialAdmin
          canManage={granted.has("commercial.manage")}
          data={(data.commercial ?? {}) as JsonRecord}
          propertyData={(data.property ?? {}) as JsonRecord}
          roomData={(data.rooms ?? {}) as JsonRecord}
          load={load}
          loading={loading}
        />
      ) : null}
      {active === "vouchers" ? (
        <VoucherAdmin
          canManage={granted.has("commercial.manage")}
          data={data.vouchers as React.ComponentProps<typeof VoucherAdmin>["data"]}
          load={load}
        />
      ) : null}
      {active === "content" ? (
        <ContentAdmin
          canEditContent={granted.has("cms.content.edit")}
          canPublishContent={granted.has("cms.content.publish")}
          canViewContent={granted.has("cms.content.view")}
          commercial={data.commercial}
          content={data.content}
          media={data.media}
          menu={data.menu}
          rooms={data.rooms}
          canManageMedia={granted.has("cms.media.manage")}
          canPublishMedia={granted.has("cms.media.publish")}
          canManageMenu={granted.has("commercial.manage")}
          canViewMenu={granted.has("commercial.view")}
          load={load}
          loading={loading}
          setNotice={setNotice}
        />
      ) : null}
      {active === "team" ? (
        <TeamAdmin
          canManageRoles={granted.has("identity.role.manage")}
          currentUserId={currentUserId}
          data={(data.team ?? {}) as JsonRecord}
          load={load}
          loading={loading}
        />
      ) : null}
      {active === "roles" ? <RoleAccessAdmin setNotice={setNotice} /> : null}
      {active === "attendance" ? (
        <AttendanceLocationAdmin
          canManage={granted.has("attendance.location.manage")}
          data={(data.attendance ?? {}) as JsonRecord}
          load={load}
          setNotice={setNotice}
        />
      ) : null}
      {active === "reports" ? <ReportAdmin setNotice={setNotice} /> : null}
    </>
  );
}

type SetupStep = {
  area: Exclude<AdminArea, "setup">;
  title: string;
  description: string;
  level: "WAJIB" | "DISARANKAN" | "OPSIONAL" | "SIAP";
  done: boolean;
  checks: Array<{ label: string; done: boolean }>;
};

function SetupOverview({
  availableAreas,
  data,
  loading,
  onOpen,
}: {
  availableAreas: AdminArea[];
  data: Record<string, unknown>;
  loading: boolean;
  onOpen: (area: AdminArea) => void;
}) {
  const propertyData = recordOf(data.property);
  const property = recordOf(propertyData.property);
  const settings = rowsOf(propertyData.settings);
  const hasActiveSetting = (code: string) =>
    settings.some(
      (setting) =>
        String(setting.code) === code &&
        Boolean(setting.resolved) &&
        typeof setting.resolved === "object",
    );
  const propertyProfileReady = Boolean(property.name && property.address);
  const stayTimingReady = hasActiveSetting("STAY_TIMING");
  const paymentDeadlineReady = hasActiveSetting("BOOKING_PAYMENT");

  const roomData = recordOf(data.rooms);
  const activeRoomTypes = latestBy(
    rowsOf(roomData.roomTypes),
    "roomTypeId",
  ).filter(activeVersion);
  const activeRoomUnits = rowsOf(roomData.roomUnits).filter(
    (room) =>
      String(room.status ?? "ACTIVE") === "ACTIVE" && Boolean(room.roomTypeId),
  );

  const commercialData = recordOf(data.commercial);
  const activeRates = latestBy(
    rowsOf(commercialData.ratePlans),
    "ratePlanId",
  ).filter(activeVersion);
  const activeInstructions = latestBy(
    rowsOf(commercialData.paymentInstructions),
    "instructionSetId",
  ).filter(activeVersion);
  const activeDocumentProfiles = rowsOf(commercialData.documents).filter(
    effectiveVersion,
  );
  const activeTaxes = latestBy(
    rowsOf(commercialData.taxes),
    "profileId",
  ).filter(activeVersion);
  const lodgingTaxes = activeTaxes.filter(
    (tax) => String(tax.domain) === "LODGING",
  );
  const ratesWithoutTaxDecision = activeRates.filter(
    (rate) =>
      !lodgingTaxes.some(
        (tax) => String(tax.profileId) === String(rate.taxProfileId ?? ""),
      ),
  );
  const explicitlyUntaxedRates = activeRates.filter((rate) =>
    lodgingTaxes.some(
      (tax) =>
        String(tax.profileId) === String(rate.taxProfileId ?? "") &&
        Boolean(tax.noTax),
    ),
  );
  const activeRateVersionIds = new Set(
    activeRates.map((rate) => String(rate.versionId)),
  );
  const pricedRoomTypeIds = new Set(
    rowsOf(commercialData.rateRules)
      .filter((rule) =>
        activeRateVersionIds.has(String(rule.ratePlanVersionId)),
      )
      .map((rule) => String(rule.roomTypeId)),
  );
  const allRoomTypesPriced =
    activeRoomTypes.length > 0 &&
    activeRoomTypes.every((roomType) =>
      pricedRoomTypeIds.has(String(roomType.roomTypeId)),
    );

  const contentReady =
    rowsOf(data.media).length > 0 ||
    rowsOf(data.content).length > 0 ||
    rowsOf(data.menu).length > 0;
  const teamData = recordOf(data.team);
  const team = rowsOf(teamData.team);
  const roleCodes = new Set(
    rowsOf(teamData.grants).map((grant) => String(grant.roleCode)),
  );
  const frontOfficeReady = roleCodes.has("FRONT_OFFICE");
  const attendanceLocations = rowsOf(recordOf(data.attendance).locations);
  const attendanceReady = attendanceLocations.some(
    (location) => String(location.status) === "ACTIVE",
  );

  const steps: SetupStep[] = [
    {
      area: "property",
      title: "Properti dan waktu operasional",
      description:
        "Isi identitas properti, jam check-in/checkout, dan batas pembayaran online.",
      level: "WAJIB",
      done: propertyProfileReady && stayTimingReady && paymentDeadlineReady,
      checks: [
        { label: "Profil dan alamat", done: propertyProfileReady },
        { label: "Jam menginap", done: stayTimingReady },
        { label: "Batas pembayaran", done: paymentDeadlineReady },
      ],
    },
    {
      area: "rooms",
      title: "Jenis dan nomor kamar",
      description:
        "Buat jenis kamar yang dipilih tamu, lalu hubungkan nomor kamar fisik.",
      level: "WAJIB",
      done: activeRoomTypes.length > 0 && activeRoomUnits.length > 0,
      checks: [
        {
          label: `${activeRoomTypes.length} jenis aktif`,
          done: activeRoomTypes.length > 0,
        },
        {
          label: `${activeRoomUnits.length} kamar siap`,
          done: activeRoomUnits.length > 0,
        },
      ],
    },
    {
      area: "commercial",
      title: "Harga dan pembayaran",
      description:
        "Pasang harga, tentukan pajak, aktifkan rekening transfer, dan siapkan profil dokumen.",
      level: "WAJIB",
      done:
        allRoomTypesPriced &&
        activeInstructions.length > 0 &&
        activeRates.length > 0 &&
        ratesWithoutTaxDecision.length === 0 &&
        activeDocumentProfiles.length > 0,
      checks: [
        {
          label: "Semua jenis kamar memiliki harga",
          done: allRoomTypesPriced,
        },
        {
          label: `${activeInstructions.length} rekening transfer aktif`,
          done: activeInstructions.length > 0,
        },
        {
          label: !activeRates.length
            ? "Status pajak diperiksa setelah harga dibuat"
            : ratesWithoutTaxDecision.length
              ? `${ratesWithoutTaxDecision.length} harga belum menentukan pajak`
              : explicitlyUntaxedRates.length
                ? `${explicitlyUntaxedRates.length} harga ditetapkan tanpa pajak`
                : "Semua harga memakai pajak",
          done: activeRates.length > 0 && !ratesWithoutTaxDecision.length,
        },
        {
          label: activeDocumentProfiles.length
            ? "Profil invoice dan kuitansi aktif"
            : "Profil invoice dan kuitansi belum aktif",
          done: activeDocumentProfiles.length > 0,
        },
      ],
    },
    {
      area: "content",
      title: "Landing page dan menu",
      description:
        "Tambahkan foto properti, konten landing, serta katalog makanan bila diperlukan.",
      level: "DISARANKAN",
      done: contentReady,
      checks: [
        {
          label: "Konten, foto, atau menu sudah tersedia",
          done: contentReady,
        },
      ],
    },
    {
      area: "team",
      title: "Akun dan role staf",
      description:
        "Buat akun individual dan pilih role agar setiap staf hanya melihat tugasnya.",
      level: "DISARANKAN",
      done: team.length > 0 && frontOfficeReady,
      checks: [
        { label: `${team.length} akun staf`, done: team.length > 0 },
        { label: "Front Office tersedia", done: frontOfficeReady },
      ],
    },
    {
      area: "attendance",
      title: "Titik absensi",
      description:
        "Tentukan lokasi dan radius absensi jika fitur attendance akan digunakan.",
      level: "OPSIONAL",
      done: attendanceReady,
      checks: [{ label: "Minimal satu titik aktif", done: attendanceReady }],
    },
    {
      area: "reports",
      title: "Laporan",
      description:
        "Tidak memerlukan setup. Laporan terisi otomatis setelah operasional berjalan.",
      level: "SIAP",
      done: true,
      checks: [{ label: "Tidak perlu konfigurasi", done: true }],
    },
  ];
  const visibleSteps = steps.filter((step) =>
    availableAreas.includes(step.area),
  );
  const requiredSteps = visibleSteps.filter((step) => step.level === "WAJIB");
  const completedRequired = requiredSteps.filter((step) => step.done).length;
  const nextStep =
    requiredSteps.find((step) => !step.done) ??
    visibleSteps.find((step) => !step.done && step.level !== "OPSIONAL");
  const progress = requiredSteps.length
    ? Math.round((completedRequired / requiredSteps.length) * 100)
    : 100;

  return (
    <div className={styles.setupWorkspace}>
      <section className={styles.setupHero}>
        <div>
          <span className={styles.pageEyebrow}>Panduan setup</span>
          <h2>Siapkan sistem sesuai urutan</h2>
          <p>
            Selesaikan tiga tahap wajib agar pencarian kamar, booking online,
            pembayaran, dan penerbitan dokumen dapat berjalan.
          </p>
        </div>
        <div className={styles.setupProgressSummary}>
          <strong>{loading ? "…" : `${progress}%`}</strong>
          <span>
            {loading
              ? "Memeriksa data"
              : `${completedRequired} dari ${requiredSteps.length} tahap wajib selesai`}
          </span>
          <div
            aria-label={`Progres setup ${progress}%`}
            className={styles.setupProgressTrack}
          >
            <i style={{ width: `${progress}%` }} />
          </div>
        </div>
      </section>
      <section className={styles.setupSteps}>
        {visibleSteps.map((step, index) => (
          <article
            className={`${styles.setupStepCard} ${step.done ? styles.setupStepDone : ""}`}
            key={step.area}
          >
            <div className={styles.setupStepNumber}>{index + 1}</div>
            <div className={styles.setupStepBody}>
              <div className={styles.setupStepHeading}>
                <div>
                  <span>{step.level}</span>
                  <h3>{step.title}</h3>
                </div>
                <span
                  className={`${styles.setupStatus} ${step.done ? styles.setupStatusDone : ""}`}
                >
                  {loading
                    ? "Memeriksa"
                    : step.done
                      ? "Siap"
                      : step.level === "OPSIONAL"
                        ? "Belum diatur"
                        : "Perlu dilengkapi"}
                </span>
              </div>
              <p>{step.description}</p>
              <div className={styles.setupChecks}>
                {step.checks.map((check) => (
                  <span key={check.label}>
                    <i className={check.done ? styles.checkDone : ""} />
                    {check.label}
                  </span>
                ))}
              </div>
            </div>
            <button
              className={
                step.done ? styles.secondaryButton : styles.primaryButton
              }
              onClick={() => onOpen(step.area)}
              type="button"
            >
              {step.done ? "Lihat" : "Atur sekarang"}
            </button>
          </article>
        ))}
      </section>
      {nextStep ? (
        <section className={styles.setupNextAction}>
          <div>
            <span>Langkah berikutnya</span>
            <strong>{nextStep.title}</strong>
          </div>
          <button
            className={styles.primaryButton}
            onClick={() => onOpen(nextStep.area)}
            type="button"
          >
            Lanjutkan setup
          </button>
        </section>
      ) : (
        <section
          className={`${styles.setupNextAction} ${styles.setupComplete}`}
        >
          <div>
            <span>Setup utama selesai</span>
            <strong>Alur booking hingga penerbitan dokumen sudah siap.</strong>
          </div>
        </section>
      )}
    </div>
  );
}

function PropertyAdmin({
  data,
  load,
  setNotice,
  canManage,
}: AdminProps & { canManage: boolean }) {
  const property = (data.property ?? {}) as JsonRecord;
  const [bookingDialogOpen, setBookingDialogOpen] = useState(false);
  const [savingOnlineBooking, setSavingOnlineBooking] = useState(false);
  const [savingOnlineLimit, setSavingOnlineLimit] = useState(false);
  const onlineBookingEnabled = property.onlineBookingEnabled;
  const onlineLimit = property.onlineBookingLimitToOne;
  const bookingAction = onlineBookingEnabled
    ? "Nonaktifkan booking online"
    : "Aktifkan booking online";

  async function changeOnlineBooking() {
    if (
      savingOnlineBooking ||
      !canManage ||
      typeof onlineBookingEnabled !== "boolean"
    )
      return;
    const enabled = !onlineBookingEnabled;
    setSavingOnlineBooking(true);
    try {
      await post("/api/staff/admin/configuration", {
        action: "SET_ONLINE_BOOKING",
        enabled,
      });
      setBookingDialogOpen(false);
      setNotice({
        tone: "success",
        message: enabled
          ? "Booking online sudah aktif."
          : "Booking online ditutup sementara.",
      });
      await load();
    } catch (error) {
      setNotice({
        tone: "error",
        message:
          error instanceof Error
            ? error.message
            : "Status booking online gagal disimpan.",
      });
    } finally {
      setSavingOnlineBooking(false);
    }
  }

  async function changeOnlineLimit() {
    if (savingOnlineLimit || !canManage || typeof onlineLimit !== "boolean") return;
    const enabled = !onlineLimit;
    setSavingOnlineLimit(true);
    try {
      await post("/api/staff/admin/configuration", {
        action: "SET_ONLINE_BOOKING_LIMIT",
        enabled,
      });
      await load();
      setNotice({
        tone: "success",
        message: enabled
          ? "Batas booking website sudah aktif."
          : "Booking website kembali mengikuti stok fisik yang tersedia.",
      });
    } catch (error) {
      setNotice({
        tone: "error",
        message: error instanceof Error
          ? error.message
          : "Batas booking website gagal disimpan.",
      });
    } finally {
      setSavingOnlineLimit(false);
    }
  }
  const settings = Array.isArray(data.settings)
    ? (data.settings as JsonRecord[])
    : [];
  const [name, setName] = useState(String(property.name ?? ""));
  const [address, setAddress] = useState(String(property.address ?? ""));
  const [timezone, setTimezone] = useState(
    String(property.timezone ?? "Asia/Jakarta"),
  );
  const [locale, setLocale] = useState(String(property.defaultLocale ?? "en"));
  const [reason, setReason] = useState("");
  const settingByCode = (code: string) =>
    settings.find((setting) => String(setting.code) === code);
  const staySetting = settingByCode("STAY_TIMING");
  const paymentSetting = settingByCode("BOOKING_PAYMENT");
  const extraBedSetting = settingByCode("EXTRA_BED_PRICING");
  const valuesOf = (setting: JsonRecord | undefined) => {
    const resolved = setting?.resolved;
    if (!resolved || typeof resolved !== "object") return {} as JsonRecord;
    const values = (resolved as JsonRecord).values;
    return values && typeof values === "object"
      ? (values as JsonRecord)
      : ({} as JsonRecord);
  };
  const stayValues = valuesOf(staySetting);
  const paymentValues = valuesOf(paymentSetting);
  const extraBedValues = valuesOf(extraBedSetting);
  const activeCheckIn = String(stayValues.checkInTime ?? "14:00");
  const activeCheckout = String(stayValues.checkoutTime ?? "12:00");
  const activeOnlineDeadline = String(
    paymentValues.onlineDeadlineMinutes ?? "60",
  );
  const activeSameDayDeadline = String(
    paymentValues.sameDayDeadlineMinutes ?? "60",
  );
  const activeExtraBedRate =
    extraBedValues.nightlyRateIdr === undefined
      ? ""
      : String(extraBedValues.nightlyRateIdr);
  const activeSettingCount = settings.filter(
    (setting) => setting.resolved && typeof setting.resolved === "object",
  ).length;
  const versionCount = settings.reduce(
    (total, setting) =>
      total + (Array.isArray(setting.versions) ? setting.versions.length : 0),
    0,
  );
  const [checkInTime, setCheckInTime] = useState(activeCheckIn);
  const [checkoutTime, setCheckoutTime] = useState(activeCheckout);
  const [onlineDeadline, setOnlineDeadline] = useState(activeOnlineDeadline);
  const [sameDayDeadline, setSameDayDeadline] = useState(activeSameDayDeadline);
  const [extraBedRate, setExtraBedRate] = useState(activeExtraBedRate);
  const [settingReason, setSettingReason] = useState("");
  async function save(event: React.FormEvent) {
    event.preventDefault();
    try {
      const auditReason =
        reason.trim() || "Profil properti diperbarui oleh Owner";
      await post("/api/staff/admin/configuration", {
        action: "UPDATE_PROPERTY_PROFILE",
        name,
        address: address || null,
        timezone,
        defaultLocale: locale,
        reason: auditReason,
      });
      setNotice({
        tone: "success",
        message: "Profil properti diperbarui dan tercatat di audit.",
      });
      await load();
    } catch (error) {
      setNotice({
        tone: "error",
        message: error instanceof Error ? error.message : "Pembaruan gagal.",
      });
    }
  }
  async function saveOperationalSettings(event: React.FormEvent) {
    event.preventDefault();
    const auditReason =
      settingReason.trim() || "Pengaturan operasional diperbarui oleh Owner";
    const definitions = [
      {
        code: "STAY_TIMING",
        name: "Jam check-in dan checkout",
        values: {
          checkInTime,
          checkoutTime,
          arrivalHandling: "FLEXIBLE_FRONT_OFFICE",
          enforceEarlyCheckInCutoff: false,
          enforceLateArrivalCutoff: false,
          automaticNoShowFromTime: false,
        },
      },
      {
        code: "BOOKING_PAYMENT",
        name: "Batas pembayaran booking online",
        values: {
          onlineDeadlineMinutes: Number(onlineDeadline),
          sameDayDeadlineMinutes: Number(sameDayDeadline),
          onlinePaymentPercentage: 100,
        },
      },
      ...(extraBedRate
        ? [
            {
              code: "EXTRA_BED_PRICING",
              name: "Harga extra bed",
              values: {
                nightlyRateIdr: Number(extraBedRate),
                noTax: true,
                taxRate: 0,
                serviceChargeRate: 0,
                taxInclusive: false,
                serviceChargeInclusive: false,
              },
            },
          ]
        : []),
    ];
    try {
      for (const definition of definitions) {
        const draft = await post("/api/staff/admin/configuration", {
          action: "CREATE_SETTING_DRAFT",
          input: {
            ...definition,
            effectiveFrom: new Date().toISOString(),
            effectiveTo: null,
            reason: auditReason,
            requiresApproval: false,
          },
        });
        await post("/api/staff/admin/configuration", {
          action: "PUBLISH_SETTING",
          versionId: String(draft.id),
          reason: auditReason,
        });
      }
      setSettingReason("");
      setNotice({
        tone: "success",
        message: "Konfigurasi operasional disimpan dan langsung diaktifkan.",
      });
      await load();
    } catch (error) {
      setNotice({
        tone: "error",
        message:
          error instanceof Error
            ? error.message
            : "Konfigurasi operasional gagal disimpan.",
      });
    }
  }
  return (
    <div className={styles.actionGrid}>
      {typeof onlineBookingEnabled === "boolean" ? (
        <section className={`${styles.formCard} ${styles.actionGridWide}`}>
          <div className={styles.panelHeader}>
            <h2>Booking online</h2>
            <span className={styles.statusPill}>
              {onlineBookingEnabled ? "Aktif" : "Ditutup sementara"}
            </span>
          </div>
          <div className={styles.staffForm}>
            <p className={styles.inlineHint}>
              Atur penerimaan booking baru dari website KOOKA. Staf tetap bisa
              membuat booking manual dan menangani booking yang sudah masuk.
            </p>
            {canManage ? (
              <div>
                <button
                  className={styles.primaryButton}
                  disabled={savingOnlineBooking}
                  onClick={() => setBookingDialogOpen(true)}
                  type="button"
                >
                  {bookingAction}
                </button>
              </div>
            ) : null}
            {typeof onlineLimit === "boolean" ? (
              <div className={styles.onlineBookingLimit}>
                <div>
                  <strong id="online-booking-limit-label">Batasi kuota booking online</strong>
                  <p className={styles.inlineHint} id="online-booking-limit-scope">
                    Maksimal 1 kamar per jenis per malam untuk reservasi dari website KOOKA.
                    Booking manual dan OTA tetap mengikuti stok fisik. Nomor kamar tetap dialokasikan oleh Front Office.
                  </p>
                </div>
                <div className={styles.onlineBookingLimitControl}>
                  <span>{onlineLimit ? "Aktif" : "Nonaktif"}</span>
                  {canManage ? (
                    <button
                      aria-checked={onlineLimit}
                      aria-describedby="online-booking-limit-scope"
                      aria-labelledby="online-booking-limit-label"
                      className={styles.onlineBookingLimitSwitch}
                      disabled={savingOnlineLimit}
                      onClick={() => void changeOnlineLimit()}
                      role="switch"
                      type="button"
                    />
                  ) : null}
                </div>
              </div>
            ) : null}
            <OnlineBookingClosures
              closures={Array.isArray(property.onlineBookingClosures) ? property.onlineBookingClosures as OnlineBookingClosure[] : []}
              canManage={canManage}
              reload={load}
              setNotice={setNotice}
            />
          </div>
        </section>
      ) : null}
      <ActionDialog
        confirmDisabled={savingOnlineBooking}
        confirmLabel={savingOnlineBooking ? "Menyimpan…" : bookingAction}
        description={
          onlineBookingEnabled
            ? "Website akan menolak booking baru sampai akses dibuka kembali."
            : "Website akan kembali menerima booking baru."
        }
        onCancel={() => {
          if (!savingOnlineBooking) setBookingDialogOpen(false);
        }}
        onConfirm={() => void changeOnlineBooking()}
        open={bookingDialogOpen}
        title={`${bookingAction}?`}
      />
      <section className={styles.formCard}>
        <div className={styles.panelHeader}>
          <h2>Profil properti</h2>
        </div>
        <form className={styles.staffForm} onSubmit={save}>
          <label>
            Nama properti
            <input
              required
              value={name}
              onChange={(event) => setName(event.target.value)}
            />
          </label>
          <label>
            Alamat
            <textarea
              value={address}
              onChange={(event) => setAddress(event.target.value)}
            />
          </label>
          <div className={styles.formGrid}>
            <label>
              Zona waktu
              <KookaSelect
                ariaLabel="Zona waktu properti"
                value={timezone}
                onChange={setTimezone}
                options={[
                  { value: "Asia/Jakarta", label: "WIB (Asia/Jakarta)" },
                ]}
              />
            </label>
            <label>
              Bahasa utama
              <KookaSelect
                ariaLabel="Bahasa utama properti"
                value={locale}
                onChange={setLocale}
                options={[
                  { value: "id", label: "Indonesia" },
                  { value: "en", label: "English" },
                ]}
              />
            </label>
          </div>
          <label>
            Catatan perubahan (opsional)
            <textarea
              value={reason}
              onChange={(event) => setReason(event.target.value)}
            />
          </label>
          <button className={styles.primaryButton}>Simpan profil</button>
        </form>
      </section>
      <section className={styles.formCard}>
        <div className={styles.panelHeader}>
          <h2>Jam & aturan operasional</h2>
        </div>
        <form className={styles.staffForm} onSubmit={saveOperationalSettings}>
          <p className={styles.formHint}>
            Jam di bawah adalah jadwal standar untuk informasi tamu dan
            perencanaan operasional, bukan batas kedatangan. Early check-in dan
            kedatangan terlambat diputuskan Front Office langsung di lokasi
            tanpa cutoff otomatis, selama kamar siap dan masa menginap masih
            berlaku.
          </p>
          <div className={styles.formGrid}>
            <label>
              Jadwal check-in standar
              <input
                onChange={(event) => setCheckInTime(event.target.value)}
                required
                type="time"
                value={checkInTime}
              />
            </label>
            <label>
              Jadwal checkout standar
              <input
                onChange={(event) => setCheckoutTime(event.target.value)}
                required
                type="time"
                value={checkoutTime}
              />
            </label>
            <label>
              Batas bayar online (menit)
              <input
                max="1440"
                min="15"
                onChange={(event) => setOnlineDeadline(event.target.value)}
                required
                type="number"
                value={onlineDeadline}
              />
            </label>
            <label>
              Batas bayar same-day (menit)
              <input
                max="1440"
                min="15"
                onChange={(event) => setSameDayDeadline(event.target.value)}
                required
                type="number"
                value={sameDayDeadline}
              />
            </label>
          </div>
          <label>
            Harga extra bed / malam (opsional sampai harga resmi tersedia)
            <MoneyInput
              ariaLabel="Harga extra bed per malam"
              onChange={setExtraBedRate}
              value={extraBedRate}
            />
          </label>
          <label>
            Catatan perubahan (opsional)
            <textarea
              onChange={(event) => setSettingReason(event.target.value)}
              value={settingReason}
            />
          </label>
          <button className={styles.primaryButton}>
            Simpan &amp; aktifkan konfigurasi
          </button>
        </form>
      </section>
      <section className={`${styles.panel} ${styles.actionGridWide}`}>
        <div className={styles.panelHeader}>
          <div>
            <h2>Pengaturan aktif</h2>
            <p className={styles.panelSubtitle}>
              Ringkasan nilai yang sedang digunakan oleh sistem.
            </p>
          </div>
          <span className={styles.countPill}>{activeSettingCount} aktif</span>
        </div>
        <div className={styles.settingsSummaryGrid}>
          <article className={styles.settingSummaryCard}>
            <span>Waktu menginap</span>
            <strong>
              {`${activeCheckIn.replace(":", ".")} — ${activeCheckout.replace(":", ".")}`}
            </strong>
            <small>
              {`Check-in dan checkout standar${!staySetting?.resolved ? " · belum disimpan" : ""}`}
            </small>
          </article>
          <article className={styles.settingSummaryCard}>
            <span>Pembayaran online</span>
            <strong>{activeOnlineDeadline} menit</strong>
            <small>
              {`Same-day ${activeSameDayDeadline} menit${!paymentSetting?.resolved ? " · belum disimpan" : ""}`}
            </small>
          </article>
          <article className={styles.settingSummaryCard}>
            <span>Extra bed / malam</span>
            <strong>
              {activeExtraBedRate ? idr(activeExtraBedRate) : "Belum diatur"}
            </strong>
            <small>
              {extraBedSetting?.resolved
                ? "Harga aktif saat ini"
                : "Isi harga pada formulir jika sudah tersedia"}
            </small>
          </article>
        </div>
        {settings.length > 0 ? (
          <details className={styles.settingsHistory}>
            <summary>Riwayat perubahan ({versionCount})</summary>
            <div className={styles.masterList}>
              {settings.map((setting) => {
                const resolved =
                  setting.resolved && typeof setting.resolved === "object"
                    ? (setting.resolved as JsonRecord)
                    : null;
                return (
                  <article key={String(setting.id)}>
                    <div>
                      <strong>{String(setting.name)}</strong>
                      <small>
                        {Array.isArray(setting.versions)
                          ? `${setting.versions.length} perubahan tersimpan`
                          : "Belum ada perubahan"}
                      </small>
                    </div>
                    <span className={styles.statusPill}>
                      {resolved
                        ? `versi ${String(resolved.versionNumber)}`
                        : "belum aktif"}
                    </span>
                  </article>
                );
              })}
            </div>
          </details>
        ) : null}
      </section>
    </div>
  );
}

type AdminProps = {
  data: JsonRecord;
  load: () => Promise<void>;
  setNotice: (notice: Notice) => void;
};

const commercialSections = {
  rates: {
    label: "Harga kamar",
    add: "Tambah harga",
    unit: "harga",
    empty: "Belum ada harga kamar yang aktif.",
  },
  taxes: {
    label: "Pajak & layanan",
    add: "Tambah pengaturan pajak",
    unit: "pengaturan",
    empty: "Belum ada pengaturan pajak yang aktif.",
  },
  transfer: {
    label: "Metode pembayaran",
    add: "Tambah metode pembayaran",
    unit: "metode",
    empty: "Belum ada metode pembayaran yang aktif.",
  },
  documents: {
    label: "Invoice & kuitansi",
    add: "Siapkan profil dokumen",
    unit: "profil",
    empty: "Belum ada profil invoice dan kuitansi yang aktif.",
  },
  policies: {
    label: "Kebijakan pembatalan",
    add: "Tambah kebijakan",
    unit: "kebijakan",
    empty: "Belum ada kebijakan pembatalan yang aktif.",
  },
  exchange: {
    label: "Kurs tampilan",
    add: "Atur kurs tampilan",
    unit: "mata uang",
    empty: "Belum ada kurs tampilan.",
  },
} as const;

type CommercialSection = keyof typeof commercialSections;
type CommercialRetireTarget = {
  subject:
    | "TAX_PROFILE"
    | "RATE_PLAN"
    | "PAYMENT_INSTRUCTION"
    | "POLICY"
    | "DOCUMENT_PROFILE";
  versionId: string;
  label: string;
};
type CommercialEntry = {
  item: JsonRecord;
  title: string;
  amount?: string;
  details: string[];
  thumbnail?: string;
  subject?: CommercialRetireTarget["subject"];
  edit: () => void;
};

const commercialEndpoint = "/api/staff/admin/commercial-master";
const taxDomains = [
  ["LODGING", "Kamar"],
  ["FNB", "F&B"],
  ["SERVICE", "Layanan / tour"],
] as const;

type CommercialVersionProgress = {
  subject: CommercialRetireTarget["subject"];
  draft: JsonRecord;
  reason: string;
  stage: "review" | "publish" | "finish";
  published?: JsonRecord;
  finish: (version: JsonRecord) => Promise<string> | string;
};

function defaultRateEnd(start: string) {
  const date = new Date(`${start}T12:00:00Z`);
  date.setUTCFullYear(date.getUTCFullYear() + 1);
  return date.toISOString().slice(0, 10);
}

function visibleCommercialVersion(item: JsonRecord) {
  return (
    activeVersion(item) &&
    (!item.effectiveTo ||
      new Date(String(item.effectiveTo)).getTime() > Date.now())
  );
}

function CommercialNote({
  value,
  onChange,
  collapsible = true,
}: {
  value: string;
  onChange: (value: string) => void;
  collapsible?: boolean;
}) {
  const field = (
    <label>
      <span>
        Catatan internal <small>Opsional</small>
      </span>
      <textarea
        minLength={3}
        maxLength={500}
        rows={2}
        value={value}
        onChange={(event) => onChange(event.target.value)}
      />
    </label>
  );

  return collapsible ? (
    <details className={settingsStyles.more}>
      <summary>Catatan internal</summary>
      {field}
    </details>
  ) : (
    field
  );
}

function CommercialAdmin({
  canManage,
  data,
  propertyData,
  roomData,
  load,
  loading,
}: Omit<AdminProps, "setNotice"> & {
  canManage: boolean;
  loading: boolean;
  propertyData: JsonRecord;
  roomData: JsonRecord;
}) {
  const property = recordOf(propertyData.property);
  const taxes = latestBy(
    rowsOf(data.taxes).filter(visibleCommercialVersion),
    "profileId",
  );
  const activeRates = latestBy(
    rowsOf(data.ratePlans).filter(visibleCommercialVersion),
    "ratePlanId",
  );
  const activePolicies = latestBy(
    rowsOf(data.policies).filter(visibleCommercialVersion),
    "policySetId",
  );
  const activeInstructions = latestBy(
    rowsOf(data.paymentInstructions).filter(visibleCommercialVersion),
    "instructionSetId",
  );
  const documentVersions = rowsOf(data.documents);
  const activeDocuments = latestBy(
    documentVersions.filter((item) => effectiveVersion(item)),
    "profileId",
  );
  const documents = latestBy(
    documentVersions.filter(visibleCommercialVersion),
    "profileId",
  );
  const latestExchange = latestBy(rowsOf(data.exchangeRates), "quoteCurrency");
  const rateRules = rowsOf(data.rateRules);
  const roomTypes = latestBy(
    rowsOf(roomData.roomTypes).filter(
      (item) => item.lifecycleStatus === "ACTIVE" && item.status !== "ARCHIVED",
    ),
    "roomTypeId",
  );
  const activeRateVersionIds = new Set(
    activeRates.map((rate) => String(rate.versionId)),
  );
  const pricedRoomTypeIds = new Set(
    rateRules
      .filter((rule) =>
        activeRateVersionIds.has(String(rule.ratePlanVersionId)),
      )
      .map((rule) => String(rule.roomTypeId)),
  );
  const missingPriceRoomTypes = roomTypes.filter(
    (roomType) => !pricedRoomTypeIds.has(String(roomType.roomTypeId)),
  );
  const lodgingTaxes = taxes.filter((item) => item.domain === "LODGING");
  const initialLodgingTaxProfileId =
    lodgingTaxes.length === 1 ? String(lodgingTaxes[0]?.profileId ?? "") : "";
  const roomRatesWithoutTaxDecision = activeRates.filter((rate) => {
    const linkedTax = lodgingTaxes.find(
      (tax) => String(tax.profileId) === String(rate.taxProfileId ?? ""),
    );
    return !linkedTax;
  });
  const [section, setSection] = useState<CommercialSection>("rates");
  const [openEditors, setOpenEditors] = useState<
    Partial<Record<CommercialSection, boolean>>
  >({});
  const [searches, setSearches] = useState<
    Partial<Record<CommercialSection, string>>
  >({});
  const [notice, setNotice] = useState<Notice>(null);
  const [busy, setBusy] = useState(false);
  const [pendingSaves, setPendingSaves] = useState<
    Partial<Record<CommercialSection, CommercialVersionProgress>>
  >({});
  const pendingSave = pendingSaves[section];
  const submitting = useRef(false);
  const editorHeading = useRef<HTMLHeadingElement>(null);
  const listHeading = useRef<HTMLHeadingElement>(null);
  const [focusRequest, setFocusRequest] = useState<{
    target: "editor" | "list";
  } | null>(null);
  const workspaceId = useId();
  const editorOpen = Boolean(openEditors[section]);
  useEffect(() => {
    if (!focusRequest) return;
    (focusRequest.target === "editor"
      ? editorHeading
      : listHeading
    ).current?.focus();
  }, [focusRequest]);

  const [domain, setDomain] = useState("LODGING");
  const [taxRate, setTaxRate] = useState("0");
  const [serviceRate, setServiceRate] = useState("0");
  const [noTax, setNoTax] = useState(true);
  const [taxPriceMode, setTaxPriceMode] = useState("EXCLUSIVE");
  const [applyTaxToActiveRates, setApplyTaxToActiveRates] = useState(false);
  const [reason, setReason] = useState("");
  const [currency, setCurrency] = useState("USD");
  const [displayRate, setDisplayRate] = useState("");
  const [planNameId, setPlanNameId] = useState("Harga Standar");
  const [planNameEn, setPlanNameEn] = useState("Standard Rate");
  const [planRoomTypeId, setPlanRoomTypeId] = useState("");
  const [nightlyRate, setNightlyRate] = useState("");
  const [minimumStay, setMinimumStay] = useState("1");
  const [selectedTaxProfileId, setSelectedTaxProfileId] = useState(
    initialLodgingTaxProfileId,
  );
  const [selectedCancellationPolicySetId, setSelectedCancellationPolicySetId] =
    useState("");
  const [rateStartsOn, setRateStartsOn] = useState(() => toJakartaDateString());
  const [rateEndsOn, setRateEndsOn] = useState(() =>
    defaultRateEnd(toJakartaDateString()),
  );
  const [rateReason, setRateReason] = useState("");
  const [bankName, setBankName] = useState("");
  const [accountHolder, setAccountHolder] = useState("");
  const [accountNumber, setAccountNumber] = useState("");
  const [bankReason, setBankReason] = useState("");
  const [paymentMethod, setPaymentMethod] = useState<"BANK_TRANSFER" | "QRIS">(
    "BANK_TRANSFER",
  );
  const [qrisNmid, setQrisNmid] = useState("");
  const [qrisFile, setQrisFile] = useState<File | null>(null);
  const [qrisExisting, setQrisExisting] = useState<{
    fileId: string;
    imageUrl: string;
  } | null>(null);
  const [qrisRead, setQrisRead] = useState<QrisReadState>({ status: "idle" });
  const [policyTitleId, setPolicyTitleId] = useState("");
  const [policyTitleEn, setPolicyTitleEn] = useState("");
  const [policyContentId, setPolicyContentId] = useState("");
  const [policyContentEn, setPolicyContentEn] = useState("");
  const [policyReason, setPolicyReason] = useState("");
  const [documentLegalName, setDocumentLegalName] = useState("");
  const [documentDisplayName, setDocumentDisplayName] = useState("");
  const [documentAddress, setDocumentAddress] = useState("");
  const [documentContact, setDocumentContact] = useState("");
  const [documentReason, setDocumentReason] = useState("");
  const [editingTaxProfileId, setEditingTaxProfileId] = useState("");
  const [editingRatePlanId, setEditingRatePlanId] = useState("");
  const [editingInstructionSetId, setEditingInstructionSetId] = useState("");
  const [editingPolicySetId, setEditingPolicySetId] = useState("");
  const [editingDocumentProfileId, setEditingDocumentProfileId] = useState("");
  const [retireTarget, setRetireTarget] =
    useState<CommercialRetireTarget | null>(null);
  const [retireReason, setRetireReason] = useState("");
  const [retireError, setRetireError] = useState("");
  const retireButton = useRef<HTMLButtonElement>(null);

  function taxDescription(item: JsonRecord | undefined) {
    if (!item) return "Belum ditentukan";
    if (item.noTax) return "Tanpa pajak";
    const mode =
      item.taxInclusive && item.serviceChargeInclusive
        ? "sudah termasuk harga"
        : "ditambahkan ke harga";
    return `Pajak ${percent(item.taxRate)} · layanan ${percent(item.serviceChargeRate)} · ${mode}`;
  }

  async function finishVersion(save: CommercialVersionProgress) {
    const progress = { ...save };
    try {
      if (progress.stage === "review") {
        await post(commercialEndpoint, {
          action: "REVIEW_VERSION",
          subject: progress.subject,
          versionId: progress.draft.id,
          decision: "APPROVE",
          reason: progress.reason,
        });
        progress.stage = "publish";
      }
      if (progress.stage === "publish") {
        progress.published = await post(commercialEndpoint, {
          action: "PUBLISH_VERSION",
          subject: progress.subject,
          versionId: progress.draft.id,
          reason: progress.reason,
        });
        progress.stage = "finish";
      }
      const message = await progress.finish(
        progress.published ?? progress.draft,
      );
      setPendingSaves((current) => ({ ...current, [section]: undefined }));
      setNotice({ tone: "success", message });
      return true;
    } catch (error) {
      setPendingSaves((current) => ({ ...current, [section]: progress }));
      const detail =
        error instanceof Error ? error.message : "Coba lanjutkan penyimpanan.";
      setNotice({
        tone: "error",
        message:
          progress.stage === "finish"
            ? `Pengaturan sudah diaktifkan. Penerapan lanjutannya belum berhasil. ${detail}`
            : `Draf sudah tersimpan. Lanjutkan untuk menyelesaikan aktivasi. ${detail}`,
      });
      await load();
      return false;
    }
  }

  async function saveVersion(
    subject: CommercialRetireTarget["subject"],
    payload: JsonRecord,
    reason: string,
    finish: CommercialVersionProgress["finish"],
  ) {
    const draft = await post(commercialEndpoint, { ...payload, reason });
    return finishVersion({
      subject,
      draft,
      reason,
      stage: subject === "RATE_PLAN" ? "publish" : "review",
      finish,
    });
  }

  async function createTax() {
    const domainName =
      taxDomains.find(([value]) => value === domain)?.[1] ?? domain;
    const auditReason =
      reason.trim() || `Pengaturan pajak ${domainName} dibuat oleh Owner`;
    return saveVersion(
      "TAX_PROFILE",
      {
        action: "CREATE_TAX_DRAFT",
        profileId: editingTaxProfileId || undefined,
        code: internalCode(`TAX-${domain}`),
        name: noTax ? `Tanpa pajak — ${domainName}` : `Pajak — ${domainName}`,
        domain,
        taxRate: noTax ? "0" : String(Number(taxRate) / 100),
        serviceChargeRate: noTax ? "0" : String(Number(serviceRate) / 100),
        taxInclusive: !noTax && taxPriceMode === "INCLUSIVE",
        serviceChargeInclusive: !noTax && taxPriceMode === "INCLUSIVE",
        noTax,
        effectiveFrom: new Date().toISOString(),
      },
      auditReason,
      async (version) => {
        if (domain === "LODGING" && applyTaxToActiveRates) {
          const applied = await post(commercialEndpoint, {
            action: "APPLY_TAX_TO_ACTIVE_ROOM_RATES",
            taxProfileVersionId: version.id,
            reason: auditReason,
          });
          return `Pengaturan pajak aktif. ${Number(applied.updatedRatePlans ?? 0)} harga kamar diperbarui.`;
        }
        return "Pengaturan pajak disimpan dan sudah aktif.";
      },
    );
  }

  async function createRatePlan() {
    const selectedRoomType = roomTypes.find(
      (item) => item.roomTypeId === planRoomTypeId,
    );
    const auditReason =
      rateReason.trim() ||
      `Harga kamar ${String(selectedRoomType?.nameId ?? "dipilih")} dibuat oleh Owner`;
    return saveVersion(
      "RATE_PLAN",
      {
        action: "CREATE_RATE_PLAN_DRAFT",
        ratePlanId: editingRatePlanId || undefined,
        code: internalCode(
          `RATE-${String(selectedRoomType?.code ?? planNameId)}`,
          64,
        ),
        nameId: planNameId,
        nameEn: planNameEn,
        sourceEligibility: "ALL",
        taxProfileId: selectedTaxProfileId || null,
        paymentInstructionSetId: null,
        cancellationPolicySetId: selectedCancellationPolicySetId || null,
        effectiveFrom: editingRatePlanId
          ? new Date().toISOString()
          : new Date(`${rateStartsOn}T00:00:00+07:00`).toISOString(),
        effectiveTo: null,
        requiresApproval: false,
        rules: [
          {
            roomTypeId: planRoomTypeId,
            name: `Harga dasar ${planNameId}`.slice(0, 160),
            ruleType: "BASE",
            priority: 1,
            startsOn: rateStartsOn,
            endsOn: rateEndsOn,
            weekdaysMask: 127,
            nightlyRateIdr: Number(nightlyRate),
            minimumStay: Number(minimumStay),
            closedToArrival: false,
            closedToDeparture: false,
          },
        ],
      },
      auditReason,
      (version) =>
        version.lifecycleStatus === "SCHEDULED"
          ? `Harga kamar disimpan dan dijadwalkan mulai ${dateLabel(rateStartsOn)}.`
          : "Harga kamar disimpan dan sudah aktif.",
    );
  }

  async function createRate() {
    const idrPerCurrency = Number(displayRate);
    if (!Number.isFinite(idrPerCurrency) || idrPerCurrency <= 0) {
      throw new Error(`Masukkan nilai 1 ${currency} dalam rupiah.`);
    }
    const now = new Date();
    const expires = new Date(now.getTime() + 86_400_000);
    await post(commercialEndpoint, {
      action: "CREATE_EXCHANGE_RATE",
      quoteCurrency: currency,
      rate: (1 / idrPerCurrency).toFixed(12),
      source: "Owner preference",
      asOfAt: now.toISOString(),
      expiresAt: expires.toISOString(),
      reason: `Kurs tampilan ${currency} diperbarui oleh Owner`,
    });
    setNotice({
      tone: "success",
      message: `Kurs tampilan ${currency} diperbarui.`,
    });
    return true;
  }

  async function uploadQrisImage(file: File) {
    const body = new FormData();
    body.set("file", file);
    const response = await fetch("/api/staff/admin/payment-qris", {
      method: "POST",
      body,
    });
    const result = (await response.json().catch(() => ({}))) as JsonRecord;
    if (!response.ok) {
      const error = result.error as JsonRecord | undefined;
      throw new Error(
        String(error?.message ?? "Gambar QRIS belum dapat diunggah."),
      );
    }
    return String(result.fileId);
  }

  async function createPaymentInstruction() {
    if (paymentMethod === "QRIS") {
      const merchant = accountHolder.trim();
      if (!qrisFile && !qrisExisting) {
        throw new Error("Unggah gambar QRIS terlebih dahulu.");
      }
      if (
        qrisRead.status === "read" &&
        (!qrisRead.summary.isQris || qrisRead.summary.isDynamic)
      ) {
        throw new Error(
          qrisRead.summary.isDynamic
            ? "Gunakan QRIS statis. QRIS dinamis hanya berlaku untuk satu transaksi."
            : "Gambar yang diunggah bukan kode QRIS.",
        );
      }
      const qrisFileId = qrisFile
        ? await uploadQrisImage(qrisFile)
        : String(qrisExisting?.fileId);
      return saveVersion(
        "PAYMENT_INSTRUCTION",
        {
          action: "CREATE_PAYMENT_INSTRUCTION_DRAFT",
          instructionSetId: editingInstructionSetId || undefined,
          code: internalCode(`QRIS-${merchant}`),
          name: `QRIS — ${merchant}`.slice(0, 160),
          method: "QRIS",
          bankName: "QRIS",
          accountHolder: merchant,
          qrisFileId,
          qrisNmid: qrisNmid.trim() || null,
          instructionId: `Pindai QRIS ${merchant} dengan aplikasi bank atau e-wallet, lalu masukkan nominal sesuai total booking.`,
          instructionEn: `Scan the ${merchant} QRIS with any banking or e-wallet app, then enter the exact booking amount.`,
          effectiveFrom: new Date().toISOString(),
        },
        bankReason.trim() || "QRIS dibuat oleh Owner",
        () => "QRIS disimpan dan sudah aktif untuk tamu.",
      );
    }
    return saveVersion(
      "PAYMENT_INSTRUCTION",
      {
        action: "CREATE_PAYMENT_INSTRUCTION_DRAFT",
        instructionSetId: editingInstructionSetId || undefined,
        code: internalCode(`BANK-${bankName}`),
        name: `${bankName.trim()} — ${accountHolder.trim()}`.slice(0, 160),
        method: "BANK_TRANSFER",
        bankName,
        accountHolder,
        accountNumber,
        instructionId: `Transfer ke ${bankName.trim()} atas nama ${accountHolder.trim().replace(/\.+$/u, "")}. Cantumkan kode booking pada bukti transfer.`,
        instructionEn: `Transfer to ${bankName.trim()} under ${accountHolder.trim().replace(/\.+$/u, "")}. Include the booking code in the transfer receipt.`,
        effectiveFrom: new Date().toISOString(),
      },
      bankReason.trim() || "Rekening transfer dibuat oleh Owner",
      () => "Rekening transfer disimpan dan sudah aktif.",
    );
  }

  async function createPolicy() {
    return saveVersion(
      "POLICY",
      {
        action: "CREATE_POLICY_DRAFT",
        policySetId: editingPolicySetId || undefined,
        code: internalCode("CANCELLATION-REFUND"),
        policyType: "CANCELLATION_REFUND",
        titleId: policyTitleId,
        titleEn: policyTitleEn,
        contentId: policyContentId,
        contentEn: policyContentEn,
        effectiveFrom: new Date().toISOString(),
      },
      policyReason.trim() ||
        "Kebijakan pembatalan dan refund dibuat oleh Owner",
      () => "Kebijakan pembatalan disimpan dan sudah aktif.",
    );
  }

  async function createDocumentProfile() {
    return saveVersion(
      "DOCUMENT_PROFILE",
      {
        action: "CREATE_DOCUMENT_PROFILE_DRAFT",
        documentProfileId: editingDocumentProfileId || undefined,
        code: internalCode("DOCUMENT-KOOKA"),
        legalName: documentLegalName,
        displayName: documentDisplayName,
        address: documentAddress,
        contact: documentContact || null,
        taxIdentity: null,
        logoFileId: null,
        footerId: "Terima kasih telah memilih KOOKA Residence Surabaya.",
        footerEn: "Thank you for choosing KOOKA Residence Surabaya.",
        templateReference: "kooka-a5-v1",
        effectiveFrom: new Date().toISOString(),
      },
      documentReason.trim() ||
        "Profil invoice dan kuitansi dikonfigurasi oleh Owner",
      () => "Profil invoice dan kuitansi disimpan dan sudah aktif.",
    );
  }

  function selectSection(next: CommercialSection) {
    setSection(next);
    setNotice(null);
  }

  function openEditor() {
    setOpenEditors((current) => ({ ...current, [section]: true }));
    setNotice(null);
    setFocusRequest({ target: "editor" });
  }

  function closeEditor() {
    setOpenEditors((current) => ({ ...current, [section]: false }));
    setFocusRequest({ target: "list" });
  }

  function startNew() {
    switch (section) {
      case "rates": {
        const today = toJakartaDateString();
        setEditingRatePlanId("");
        setPlanRoomTypeId("");
        setNightlyRate("");
        setPlanNameId("Harga Standar");
        setPlanNameEn("Standard Rate");
        setSelectedTaxProfileId(initialLodgingTaxProfileId);
        setSelectedCancellationPolicySetId("");
        setMinimumStay("1");
        setRateStartsOn(today);
        setRateEndsOn(defaultRateEnd(today));
        setRateReason("");
        break;
      }
      case "taxes":
        setEditingTaxProfileId("");
        setDomain("LODGING");
        setNoTax(true);
        setApplyTaxToActiveRates(false);
        setTaxRate("0");
        setServiceRate("0");
        setTaxPriceMode("EXCLUSIVE");
        setReason("");
        break;
      case "transfer":
        setEditingInstructionSetId("");
        setBankName("");
        setAccountHolder("");
        setAccountNumber("");
        setBankReason("");
        setPaymentMethod("BANK_TRANSFER");
        setQrisNmid("");
        setQrisFile(null);
        setQrisExisting(null);
        setQrisRead({ status: "idle" });
        break;
      case "documents":
        setEditingDocumentProfileId("");
        setDocumentLegalName(String(property.name ?? ""));
        setDocumentDisplayName(String(property.name ?? ""));
        setDocumentAddress(String(property.address ?? ""));
        setDocumentContact("");
        setDocumentReason("");
        break;
      case "policies":
        setEditingPolicySetId("");
        setPolicyTitleId("");
        setPolicyTitleEn("");
        setPolicyContentId("");
        setPolicyContentEn("");
        setPolicyReason("");
        break;
      case "exchange":
        setCurrency("USD");
        setDisplayRate("");
        break;
    }
    openEditor();
  }

  function editTax(item: JsonRecord) {
    setEditingTaxProfileId(String(item.profileId));
    setDomain(String(item.domain ?? "LODGING"));
    setNoTax(Boolean(item.noTax));
    setApplyTaxToActiveRates(false);
    setTaxRate(String(Number(item.taxRate ?? 0) * 100));
    setServiceRate(String(Number(item.serviceChargeRate ?? 0) * 100));
    setTaxPriceMode(
      item.taxInclusive && item.serviceChargeInclusive
        ? "INCLUSIVE"
        : "EXCLUSIVE",
    );
    setReason("");
    openEditor();
  }

  function editRatePlan(item: JsonRecord) {
    const rule = rateRules.find(
      (candidate) =>
        String(candidate.ratePlanVersionId) === String(item.versionId),
    );
    setEditingRatePlanId(String(item.ratePlanId));
    setPlanNameId(String(item.nameId ?? "Harga Standar"));
    setPlanNameEn(String(item.nameEn ?? "Standard Rate"));
    setPlanRoomTypeId(String(rule?.roomTypeId ?? ""));
    setNightlyRate(
      rule?.nightlyRateIdr === null || rule?.nightlyRateIdr === undefined
        ? ""
        : String(Math.trunc(Number(rule.nightlyRateIdr))),
    );
    setMinimumStay(String(rule?.minimumStay ?? 1));
    setRateStartsOn(String(rule?.startsOn ?? rateStartsOn).slice(0, 10));
    setRateEndsOn(String(rule?.endsOn ?? rateEndsOn).slice(0, 10));
    setSelectedTaxProfileId(String(item.taxProfileId ?? ""));
    setSelectedCancellationPolicySetId(
      String(item.cancellationPolicySetId ?? ""),
    );
    setRateReason("");
    openEditor();
  }

  function editPaymentInstruction(item: JsonRecord) {
    const isQris = item.method === "QRIS";
    setEditingInstructionSetId(String(item.instructionSetId));
    setPaymentMethod(isQris ? "QRIS" : "BANK_TRANSFER");
    setBankName(isQris ? "" : String(item.bankName ?? ""));
    setAccountHolder(String(item.accountHolder ?? ""));
    setAccountNumber("");
    setBankReason("");
    setQrisNmid(isQris ? String(item.qrisNmid ?? "") : "");
    setQrisFile(null);
    setQrisRead({ status: "idle" });
    setQrisExisting(
      isQris && item.qrisFileId && item.versionId
        ? {
            fileId: String(item.qrisFileId),
            imageUrl: `/api/booking/payment-qris/${String(item.versionId)}`,
          }
        : null,
    );
    openEditor();
  }

  function editPolicy(item: JsonRecord) {
    setEditingPolicySetId(String(item.policySetId));
    setPolicyTitleId(String(item.titleId ?? ""));
    setPolicyTitleEn(String(item.titleEn ?? ""));
    setPolicyContentId(String(item.contentId ?? ""));
    setPolicyContentEn(String(item.contentEn ?? ""));
    setPolicyReason("");
    openEditor();
  }

  function editDocumentProfile(item: JsonRecord) {
    setEditingDocumentProfileId(String(item.profileId));
    setDocumentLegalName(String(item.legalName ?? property.name ?? ""));
    setDocumentDisplayName(String(item.displayName ?? property.name ?? ""));
    setDocumentAddress(String(item.address ?? property.address ?? ""));
    setDocumentContact(String(item.contact ?? ""));
    setDocumentReason("");
    openEditor();
  }

  async function retireVersion() {
    if (!retireTarget || submitting.current) return;
    submitting.current = true;
    setBusy(true);
    setRetireError("");
    try {
      await post(commercialEndpoint, {
        action: "RETIRE_VERSION",
        subject: retireTarget.subject,
        versionId: retireTarget.versionId,
        reason: retireReason.trim(),
      });
      setNotice({
        tone: "success",
        message: `${retireTarget.label} telah dinonaktifkan. Riwayat lama tetap tersimpan.`,
      });
      setRetireTarget(null);
      setRetireReason("");
      setFocusRequest({ target: "list" });
      await load();
    } catch (error) {
      setRetireError(
        error instanceof Error
          ? error.message
          : "Pengaturan belum dapat dinonaktifkan.",
      );
    } finally {
      submitting.current = false;
      setBusy(false);
    }
  }

  function statusLabel(item: JsonRecord) {
    return item.lifecycleStatus === "SCHEDULED" && !effectiveVersion(item)
      ? "Dijadwalkan"
      : "Aktif";
  }

  function rateRuleFor(item: JsonRecord) {
    return rateRules.find(
      (rule) => String(rule.ratePlanVersionId) === String(item.versionId),
    );
  }

  function roomTypeName(roomTypeId: unknown) {
    const roomType = roomTypes.find(
      (item) => String(item.roomTypeId) === String(roomTypeId ?? ""),
    );
    return String(roomType?.nameId ?? "Semua jenis kamar");
  }

  const roomsNotice = roomTypes.length
    ? ""
    : "Tambahkan jenis kamar aktif dari tab Kamar terlebih dahulu.";
  const selectedTax = lodgingTaxes.find(
    (item) => String(item.profileId) === selectedTaxProfileId,
  );
  const lists: Record<CommercialSection, CommercialEntry[]> = {
    rates: activeRates.map((rate) => {
      const rule = rateRuleFor(rate);
      const linkedTax = taxes.find(
        (tax) => tax.profileId === rate.taxProfileId,
      );
      const linkedPolicy = activePolicies.find(
        (policy) => policy.policySetId === rate.cancellationPolicySetId,
      );
      return {
        item: rate,
        title: String(rate.nameId ?? "Harga kamar"),
        amount: rule ? `${idr(rule.nightlyRateIdr)} / malam` : undefined,
        details: [
          `${roomTypeName(rule?.roomTypeId)} · min. ${String(rule?.minimumStay ?? 1)} malam`,
          rule
            ? `${dateLabel(rule.startsOn)} – ${dateLabel(rule.endsOn)}`
            : "Periode harga belum tersedia",
          linkedTax ? taxDescription(linkedTax) : "Pajak belum ditentukan",
          linkedPolicy ? `Pembatalan: ${String(linkedPolicy.titleId)}` : "",
        ],
        subject: "RATE_PLAN",
        edit: () => editRatePlan(rate),
      };
    }),
    taxes: taxes.map((tax) => ({
      item: tax,
      title: String(tax.name ?? "Pajak & biaya layanan"),
      details: [
        taxDomains.find(([value]) => value === tax.domain)?.[1] ??
          String(tax.domain ?? ""),
        taxDescription(tax),
      ],
      subject: "TAX_PROFILE",
      edit: () => editTax(tax),
    })),
    transfer: activeInstructions.map((entry) => ({
      item: entry,
      title: String(entry.bankName ?? "Bank"),
      details:
        entry.method === "QRIS"
          ? [
              String(entry.accountHolder ?? "—"),
              entry.qrisNmid
                ? `QRIS, NMID ${String(entry.qrisNmid)}`
                : "QRIS, semua bank dan e-wallet",
            ]
          : [
              String(entry.accountHolder ?? "—"),
              `Transfer bank, nomor rekening berakhir ${String(entry.accountNumberLast4 ?? "—")}`,
            ],
      thumbnail:
        entry.method === "QRIS" && entry.versionId
          ? `/api/booking/payment-qris/${String(entry.versionId)}`
          : undefined,
      subject: "PAYMENT_INSTRUCTION",
      edit: () => editPaymentInstruction(entry),
    })),
    documents: documents.map((entry) => ({
      item: entry,
      title: String(entry.displayName ?? "Profil dokumen"),
      details: [
        String(entry.legalName ?? ""),
        String(entry.address ?? ""),
        String(entry.contact ?? ""),
      ],
      subject: "DOCUMENT_PROFILE",
      edit: () => editDocumentProfile(entry),
    })),
    policies: activePolicies.map((entry) => {
      const content = String(entry.contentId ?? "");
      return {
        item: entry,
        title: String(entry.titleId ?? "Kebijakan"),
        details: [content.length > 150 ? `${content.slice(0, 150)}…` : content],
        subject: "POLICY",
        edit: () => editPolicy(entry),
      };
    }),
    exchange: latestExchange.map((entry) => ({
      item: entry,
      title: String(entry.quoteCurrency),
      amount: `1 ${String(entry.quoteCurrency)} ≈ ${idr(1 / Number(entry.rate ?? 1))}`,
      details: [`Diperbarui ${dateLabel(entry.asOfAt)}`],
      edit: () => {
        setCurrency(String(entry.quoteCurrency));
        setDisplayRate(String(Math.round(1 / Number(entry.rate ?? 1))));
        openEditor();
      },
    })),
  };

  const formContent: Record<
    CommercialSection,
    {
      edit: boolean;
      save: () => Promise<boolean>;
      submit: string;
      fields: ReactNode;
    }
  > = {
    rates: {
      edit: Boolean(editingRatePlanId),
      save: createRatePlan,
      submit: editingRatePlanId ? "Simpan perubahan harga" : "Simpan harga",
      fields: (
        <>
          <label>
            Jenis kamar
            <KookaSelect
              onChange={setPlanRoomTypeId}
              options={roomTypes.map((item) => ({
                value: String(item.roomTypeId),
                label: String(item.nameId ?? item.code),
              }))}
              placeholder="Pilih jenis kamar"
              required
              value={planRoomTypeId}
            />
          </label>
          {roomsNotice ? (
            <p className={settingsStyles.hint}>{roomsNotice}</p>
          ) : null}
          <label>
            Harga per malam (IDR)
            <MoneyInput
              ariaLabel="Harga per malam (IDR)"
              className={settingsStyles.money}
              required
              value={nightlyRate}
              onChange={setNightlyRate}
              placeholder="350.000"
            />
          </label>
          <label>
            Pajak untuk harga ini
            <KookaSelect
              onChange={setSelectedTaxProfileId}
              options={[
                { value: "", label: "Belum ditentukan" },
                ...(selectedTaxProfileId && !selectedTax
                  ? [{ value: selectedTaxProfileId, label: "Profil pajak lama" }]
                  : []),
                ...lodgingTaxes.map((item) => ({
                  value: String(item.profileId),
                  label: String(item.name ?? "Pengaturan pajak kamar"),
                })),
              ]}
              value={selectedTaxProfileId}
            />
          </label>
          <p className={settingsStyles.hint} role="status">
            {selectedTax
              ? taxDescription(selectedTax)
              : "Pajak belum akan dihitung untuk harga ini."}
          </p>
          <details
            className={settingsStyles.more}
            key={editingRatePlanId || "new"}
          >
            <summary>Nama, periode, dan aturan menginap</summary>
            <div className={settingsStyles.fields}>
              <label>
                Nama harga (Indonesia)
                <input
                  maxLength={160}
                  required
                  value={planNameId}
                  onChange={(event) => setPlanNameId(event.target.value)}
                />
              </label>
              <label>
                Nama harga (Inggris)
                <input
                  maxLength={160}
                  required
                  value={planNameEn}
                  onChange={(event) => setPlanNameEn(event.target.value)}
                />
              </label>
              <div className={settingsStyles.commercialPair}>
                <label>
                  Berlaku mulai
                  <input
                    required
                    type="date"
                    value={rateStartsOn}
                    onChange={(event) => setRateStartsOn(event.target.value)}
                  />
                </label>
                <label>
                  Berlaku sampai
                  <input
                    min={rateStartsOn || undefined}
                    required
                    type="date"
                    value={rateEndsOn}
                    onChange={(event) => setRateEndsOn(event.target.value)}
                  />
                </label>
              </div>
              <label>
                Minimum menginap (malam)
                <input
                  min={1}
                  required
                  type="number"
                  value={minimumStay}
                  onChange={(event) => setMinimumStay(event.target.value)}
                />
              </label>
              <label>
                <span>
                  Kebijakan pembatalan <small>Opsional</small>
                </span>
                <KookaSelect
                  onChange={setSelectedCancellationPolicySetId}
                  options={[
                    { value: "", label: "Tidak dipilih" },
                    ...(selectedCancellationPolicySetId &&
                    !activePolicies.some(
                      (item) =>
                        item.policySetId === selectedCancellationPolicySetId,
                    )
                      ? [
                          {
                            value: selectedCancellationPolicySetId,
                            label: "Kebijakan lama",
                          },
                        ]
                      : []),
                    ...activePolicies.map((item) => ({
                      value: String(item.policySetId),
                      label: String(item.titleId ?? "Kebijakan pembatalan"),
                    })),
                  ]}
                  value={selectedCancellationPolicySetId}
                />
              </label>
              <CommercialNote
                value={rateReason}
                onChange={setRateReason}
                collapsible={false}
              />
            </div>
          </details>
          <p className={settingsStyles.hint}>
            {rateStartsOn && rateEndsOn
              ? `Periode ${dateLabel(rateStartsOn)} – ${dateLabel(rateEndsOn)}`
              : "Lengkapi periode harga."}
          </p>
        </>
      ),
    },
    taxes: {
      edit: Boolean(editingTaxProfileId),
      save: createTax,
      submit: "Simpan pengaturan pajak",
      fields: (
        <>
          <label>
            Berlaku untuk
            <KookaSelect
              onChange={setDomain}
              options={taxDomains.map(([value, label]) => ({ value, label }))}
              value={domain}
            />
          </label>
          <label>
            Perlakuan pajak
            <KookaSelect
              onChange={(next) => setNoTax(next === "NO_TAX")}
              options={[
                { value: "NO_TAX", label: "Tanpa pajak" },
                { value: "WITH_TAX", label: "Gunakan pajak" },
              ]}
              value={noTax ? "NO_TAX" : "WITH_TAX"}
            />
          </label>
          {!noTax ? (
            <>
              <div className={settingsStyles.fieldPair}>
                <label>
                  Pajak (%)
                  <input
                    min={0}
                    max={100}
                    required
                    step="0.01"
                    type="number"
                    value={taxRate}
                    onChange={(event) => setTaxRate(event.target.value)}
                  />
                </label>
                <label>
                  Biaya layanan (%)
                  <input
                    min={0}
                    max={100}
                    required
                    step="0.01"
                    type="number"
                    value={serviceRate}
                    onChange={(event) => setServiceRate(event.target.value)}
                  />
                </label>
              </div>
              <label>
                Cara menghitung
                <KookaSelect
                  onChange={setTaxPriceMode}
                  options={[
                    { value: "EXCLUSIVE", label: "Tambahkan ke harga" },
                    { value: "INCLUSIVE", label: "Sudah termasuk dalam harga" },
                  ]}
                  value={taxPriceMode}
                />
              </label>
            </>
          ) : null}
          {domain === "LODGING" ? (
            <label className={settingsStyles.option}>
              <input
                type="checkbox"
                checked={applyTaxToActiveRates}
                onChange={(event) =>
                  setApplyTaxToActiveRates(event.target.checked)
                }
              />
              Terapkan ke semua harga kamar aktif
            </label>
          ) : null}
          <CommercialNote value={reason} onChange={setReason} />
        </>
      ),
    },
    transfer: {
      edit: Boolean(editingInstructionSetId),
      save: createPaymentInstruction,
      submit: editingInstructionSetId
        ? "Simpan perubahan"
        : paymentMethod === "QRIS"
          ? "Simpan & aktifkan QRIS"
          : "Simpan & aktifkan rekening",
      fields: (
        <>
          {editingInstructionSetId ? null : (
            <div className={settingsStyles.methodChoice}>
              <span id={`${workspaceId}-payment-method`}>Jenis</span>
              <div
                role="group"
                aria-labelledby={`${workspaceId}-payment-method`}
              >
                {(
                  [
                    ["BANK_TRANSFER", "Transfer bank"],
                    ["QRIS", "QRIS"],
                  ] as const
                ).map(([value, label]) => (
                  <button
                    aria-pressed={paymentMethod === value}
                    key={value}
                    onClick={() => setPaymentMethod(value)}
                    type="button"
                  >
                    {label}
                  </button>
                ))}
              </div>
            </div>
          )}
          {paymentMethod === "QRIS" ? (
            <>
              <label>
                Nama merchant
                <input
                  maxLength={160}
                  required
                  value={accountHolder}
                  onChange={(event) => setAccountHolder(event.target.value)}
                  placeholder="Sesuai nama di QRIS"
                />
              </label>
              <label>
                <span>
                  NMID <small>Opsional, tertera di bawah QR</small>
                </span>
                <input
                  autoComplete="off"
                  maxLength={40}
                  value={qrisNmid}
                  onChange={(event) =>
                    setQrisNmid(
                      event.target.value.replace(/[^a-z0-9]/giu, "").toUpperCase(),
                    )
                  }
                  placeholder="ID10XXXXXXXXXXX"
                />
              </label>
              <PaymentQrisField
                existingImageUrl={qrisExisting?.imageUrl ?? null}
                file={qrisFile}
                merchantName={accountHolder}
                onFile={setQrisFile}
                onRead={(state) => {
                  setQrisRead(state);
                  if (state.status !== "read" || !state.summary.isQris) return;
                  const { merchantName, nmid } = state.summary;
                  if (merchantName && !accountHolder.trim())
                    setAccountHolder(merchantName);
                  if (nmid && !qrisNmid.trim()) setQrisNmid(nmid);
                }}
              />
            </>
          ) : (
            <>
              <label>
                Nama bank
                <input
                  maxLength={120}
                  required
                  value={bankName}
                  onChange={(event) => setBankName(event.target.value)}
                  placeholder="Contoh: BCA"
                />
              </label>
              <label>
                Nama pemilik rekening
                <input
                  maxLength={160}
                  required
                  value={accountHolder}
                  onChange={(event) => setAccountHolder(event.target.value)}
                />
              </label>
              <label>
                Nomor rekening
                <input
                  autoComplete="off"
                  inputMode="numeric"
                  minLength={4}
                  maxLength={60}
                  required
                  value={accountNumber}
                  onChange={(event) =>
                    setAccountNumber(event.target.value.replace(/\D/gu, ""))
                  }
                />
                {editingInstructionSetId ? (
                  <small>Masukkan kembali nomor rekening lengkap.</small>
                ) : null}
              </label>
            </>
          )}
          <CommercialNote value={bankReason} onChange={setBankReason} />
        </>
      ),
    },
    documents: {
      edit: Boolean(editingDocumentProfileId),
      save: createDocumentProfile,
      submit: editingDocumentProfileId
        ? "Simpan perubahan profil"
        : "Simpan & aktifkan profil",
      fields: (
        <>
          <label>
            Nama resmi properti
            <input
              maxLength={200}
              required
              value={documentLegalName}
              onChange={(event) => setDocumentLegalName(event.target.value)}
            />
          </label>
          <label>
            Nama yang tampil di dokumen
            <input
              maxLength={200}
              required
              value={documentDisplayName}
              onChange={(event) => setDocumentDisplayName(event.target.value)}
            />
          </label>
          <label>
            Alamat pada dokumen
            <textarea
              rows={3}
              required
              value={documentAddress}
              onChange={(event) => setDocumentAddress(event.target.value)}
            />
          </label>
          <label>
            <span>
              Kontak pada dokumen <small>Opsional</small>
            </span>
            <input
              value={documentContact}
              onChange={(event) => setDocumentContact(event.target.value)}
              placeholder="Nomor WhatsApp atau email"
            />
          </label>
          <CommercialNote value={documentReason} onChange={setDocumentReason} />
        </>
      ),
    },
    policies: {
      edit: Boolean(editingPolicySetId),
      save: createPolicy,
      submit: editingPolicySetId
        ? "Simpan perubahan kebijakan"
        : "Simpan & aktifkan kebijakan",
      fields: (
        <>
          <div className={settingsStyles.languageGroup}>
            <h4>Bahasa Indonesia</h4>
            <label>
              Judul (Indonesia)
              <input
                maxLength={200}
                required
                value={policyTitleId}
                onChange={(event) => setPolicyTitleId(event.target.value)}
              />
            </label>
            <label>
              Isi kebijakan (Indonesia)
              <textarea
                rows={4}
                required
                value={policyContentId}
                onChange={(event) => setPolicyContentId(event.target.value)}
              />
            </label>
          </div>
          <div className={settingsStyles.languageGroup}>
            <h4>Bahasa Inggris</h4>
            <label>
              Judul (Inggris)
              <input
                maxLength={200}
                required
                value={policyTitleEn}
                onChange={(event) => setPolicyTitleEn(event.target.value)}
              />
            </label>
            <label>
              Isi kebijakan (Inggris)
              <textarea
                rows={4}
                required
                value={policyContentEn}
                onChange={(event) => setPolicyContentEn(event.target.value)}
              />
            </label>
          </div>
          <CommercialNote value={policyReason} onChange={setPolicyReason} />
        </>
      ),
    },
    exchange: {
      edit: false,
      save: createRate,
      submit: "Simpan kurs tampilan",
      fields: (
        <>
          <label>
            Mata uang
            <KookaSelect
              onChange={setCurrency}
              options={[
                { value: "USD", label: "USD" },
                { value: "AUD", label: "AUD" },
              ]}
              value={currency}
            />
          </label>
          <label>
            Nilai 1 {currency} dalam rupiah
            <MoneyInput
              ariaLabel={`Nilai 1 ${currency} dalam rupiah`}
              className={settingsStyles.money}
              required
              value={displayRate}
              onChange={setDisplayRate}
              placeholder="16.500"
            />
          </label>
          <p className={settingsStyles.hint}>
            Kurs dipakai untuk estimasi tampilan. Transaksi tetap dalam rupiah.
          </p>
        </>
      ),
    },
  };

  const current = commercialSections[section];
  const entries = lists[section];
  const form = formContent[section];
  const query = (searches[section] ?? "").trim().toLocaleLowerCase("id-ID");
  const filtered = entries.filter((entry) =>
    [entry.title, entry.amount, ...entry.details]
      .join(" ")
      .toLocaleLowerCase("id-ID")
      .includes(query),
  );

  const reminders: { section: CommercialSection; label: string }[] = [];
  if (missingPriceRoomTypes.length) {
    reminders.push({
      section: "rates",
      label: `${missingPriceRoomTypes.length} jenis kamar belum punya harga`,
    });
  }
  if (roomRatesWithoutTaxDecision.length) {
    reminders.push({
      section: lodgingTaxes.length ? "rates" : "taxes",
      label: `${roomRatesWithoutTaxDecision.length} harga belum menentukan pajak`,
    });
  }
  if (!activeInstructions.some((item) => effectiveVersion(item))) {
    reminders.push({
      section: "transfer",
      label: "Metode pembayaran belum aktif",
    });
  }
  if (!activeDocuments.length) {
    reminders.push({
      section: "documents",
      label: "Profil invoice dan kuitansi belum aktif",
    });
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (submitting.current || !canManage) return;
    submitting.current = true;
    setBusy(true);
    setNotice(null);
    try {
      if (await (pendingSave ? finishVersion(pendingSave) : form.save())) {
        closeEditor();
        setSearches((current) => ({ ...current, [section]: "" }));
        await load();
      }
    } catch (error) {
      setNotice({
        tone: "error",
        message:
          error instanceof Error
            ? error.message
            : "Pengaturan belum dapat disimpan.",
      });
    } finally {
      submitting.current = false;
      setBusy(false);
    }
  }

  return (
    <div className={settingsStyles.workspace}>
      <header className={settingsStyles.heading}>
        <h2>Harga &amp; pembayaran</h2>
        <p>
          Kelola tarif kamar, pajak, dan detail pembayaran yang digunakan saat
          pemesanan.
        </p>
      </header>
      <nav
        className={`${settingsStyles.tabs} ${settingsStyles.commercialTabs}`}
        aria-label="Bagian harga dan pembayaran"
      >
        {(Object.keys(commercialSections) as CommercialSection[]).map((key) => (
          <button
            aria-controls={`${workspaceId}-panel`}
            aria-pressed={section === key}
            disabled={busy}
            id={`${workspaceId}-${key}`}
            key={key}
            onClick={() => selectSection(key)}
            type="button"
          >
            {commercialSections[key].label}
          </button>
        ))}
      </nav>
      {!loading && reminders.length ? (
        <details className={settingsStyles.reminders}>
          <summary>Perlu dilengkapi ({reminders.length})</summary>
          <ul>
            {reminders.map((reminder) => (
              <li key={reminder.label}>
                <button
                  className={settingsStyles.quiet}
                  type="button"
                  disabled={busy}
                  onClick={(event) => {
                    const details = event.currentTarget.closest("details");
                    if (details) details.open = false;
                    selectSection(reminder.section);
                    setFocusRequest({ target: "list" });
                  }}
                >
                  {reminder.label} <span aria-hidden="true">→</span>
                </button>
              </li>
            ))}
          </ul>
        </details>
      ) : null}
      <section
        aria-labelledby={`${workspaceId}-${section}`}
        className={settingsStyles.section}
        id={`${workspaceId}-panel`}
      >
        <StaffNotice
          notice={notice?.tone === "success" ? notice : null}
          onDismiss={() => setNotice(null)}
        />
        <div
          className={settingsStyles.columns}
          data-editor={canManage && editorOpen}
        >
          <section
            aria-labelledby={`${workspaceId}-list`}
            className={settingsStyles.listPanel}
          >
            <header className={settingsStyles.listHeader}>
              <div>
                <h3 ref={listHeading} id={`${workspaceId}-list`} tabIndex={-1}>
                  {current.label}
                </h3>
                <p>
                  {entries.length} {current.unit}
                </p>
              </div>
              {canManage && !(section === "documents" && entries.length > 0) ? (
                <button
                  className={settingsStyles.primary}
                  disabled={busy || Boolean(pendingSave)}
                  onClick={editorOpen && !form.edit ? openEditor : startNew}
                  type="button"
                >
                  <span aria-hidden="true">+</span> {current.add}
                </button>
              ) : null}
            </header>
            {entries.length > 1 ? (
              <input
                aria-label={`Cari ${current.label.toLowerCase()}`}
                className={settingsStyles.search}
                placeholder={`Cari ${current.label.toLowerCase()}`}
                type="search"
                value={searches[section] ?? ""}
                onChange={(event) =>
                  setSearches((current) => ({
                    ...current,
                    [section]: event.target.value,
                  }))
                }
              />
            ) : null}
            {filtered.length ? (
              <ul className={settingsStyles.records}>
                {filtered.map((entry) => (
                  <li
                    className={settingsStyles.record}
                    key={String(
                      entry.item.versionId ?? entry.item.id ?? entry.title,
                    )}
                  >
                    {entry.thumbnail ? (
                      // eslint-disable-next-line @next/next/no-img-element -- QRIS image served by the payment API
                      <img
                        alt=""
                        className={settingsStyles.recordThumb}
                        src={entry.thumbnail}
                      />
                    ) : null}
                    <div className={settingsStyles.recordCopy}>
                      <strong>{entry.title}</strong>
                      {entry.amount ? (
                        <p className={settingsStyles.amount}>{entry.amount}</p>
                      ) : null}
                      {entry.details.filter(Boolean).map((detail, index) => (
                        <p key={index}>{detail}</p>
                      ))}
                      {entry.subject ? (
                        <span className={settingsStyles.status}>
                          {statusLabel(entry.item)}
                        </span>
                      ) : null}
                    </div>
                    {canManage ? (
                      <div className={settingsStyles.rowActions}>
                        <button
                          aria-label={`${section === "exchange" ? "Perbarui" : "Edit"} ${entry.title}`}
                          className={settingsStyles.secondary}
                          disabled={busy || Boolean(pendingSave)}
                          onClick={entry.edit}
                          type="button"
                        >
                          {section === "exchange" ? "Perbarui" : "Edit"}
                        </button>
                        {entry.subject ? (
                          <button
                            aria-label={`Nonaktifkan ${entry.title}`}
                            className={settingsStyles.quiet}
                            disabled={busy || Boolean(pendingSave)}
                            onClick={(event) => {
                              if (!entry.subject) return;
                              retireButton.current = event.currentTarget;
                              setRetireTarget({
                                subject: entry.subject,
                                versionId: String(entry.item.versionId),
                                label: entry.title,
                              });
                              setRetireError("");
                              setRetireReason("");
                            }}
                            type="button"
                          >
                            Nonaktifkan
                          </button>
                        ) : null}
                      </div>
                    ) : null}
                  </li>
                ))}
              </ul>
            ) : (
              <p className={settingsStyles.empty}>
                {loading
                  ? "Memuat data…"
                  : query && entries.length
                    ? "Tidak ada hasil pencarian."
                    : current.empty}
              </p>
            )}
          </section>
          {canManage && editorOpen ? (
            <section
              className={settingsStyles.editorPanel}
              aria-labelledby={`${workspaceId}-editor`}
            >
              <header className={settingsStyles.editorHeader}>
                <h3
                  ref={editorHeading}
                  id={`${workspaceId}-editor`}
                  tabIndex={-1}
                >
                  {form.edit
                    ? `Edit ${current.label.toLowerCase()}`
                    : current.add}
                </h3>
              </header>
              <form
                className={settingsStyles.form}
                key={section}
                onInvalid={(event) => {
                  if (!(event.target instanceof HTMLElement)) return;
                  const details = event.target.closest("details");
                  if (details) details.open = true;
                }}
                onSubmit={submit}
              >
                <fieldset
                  className={settingsStyles.fields}
                  disabled={busy || Boolean(pendingSave)}
                >
                  {form.fields}
                </fieldset>
                {notice?.tone === "error" || pendingSave ? (
                  <p className={settingsStyles.formError} role="alert">
                    {notice?.message ??
                      "Lanjutkan penyimpanan versi yang sudah dibuat."}
                  </p>
                ) : null}
                <div className={settingsStyles.formFooter}>
                  <button
                    className={settingsStyles.secondary}
                    disabled={busy}
                    onClick={() => {
                      setNotice(null);
                      if (pendingSave)
                        setPendingSaves((current) => ({
                          ...current,
                          [section]: undefined,
                        }));
                      closeEditor();
                    }}
                    type="button"
                  >
                    {pendingSave ? "Tutup form" : "Batal"}
                  </button>
                  <button
                    className={settingsStyles.primary}
                    disabled={
                      busy ||
                      (!pendingSave && section === "rates" && !roomTypes.length)
                    }
                    type="submit"
                  >
                    {busy
                      ? "Menyimpan…"
                      : pendingSave
                        ? "Lanjutkan penyimpanan"
                        : form.submit}
                  </button>
                </div>
              </form>
            </section>
          ) : null}
        </div>
      </section>
      {retireTarget ? (
        <ActionDialog
          confirmDisabled={busy || retireReason.trim().length < 3}
          confirmLabel={busy ? "Memproses…" : "Nonaktifkan pengaturan"}
          description="Pengaturan ini akan berhenti berlaku untuk transaksi baru. Riwayat transaksi tetap tersedia."
          onCancel={() => {
            if (busy) return;
            setRetireTarget(null);
            retireButton.current?.focus();
          }}
          onConfirm={() => void retireVersion()}
          open
          title={`Nonaktifkan ${retireTarget.label}?`}
        >
          <label className={settingsStyles.dialogField}>
            Alasan penonaktifan
            <textarea
              autoFocus
              disabled={busy}
              maxLength={500}
              rows={3}
              value={retireReason}
              onChange={(event) => setRetireReason(event.target.value)}
            />
          </label>
          {retireError ? (
            <p className={settingsStyles.validation} role="alert">
              {retireError}
            </p>
          ) : null}
        </ActionDialog>
      ) : null}
    </div>
  );
}

function ReportAdmin({ setNotice }: { setNotice: (notice: Notice) => void }) {
  const today = new Date().toISOString().slice(0, 10);
  const [businessDate, setBusinessDate] = useState(today);
  const [reportCode, setReportCode] = useState("DAILY_OPERATIONS");
  const [rangeStart, setRangeStart] = useState(today);
  const [rangeEnd, setRangeEnd] = useState(today);
  async function run(action: string) {
    try {
      const result = await post("/api/staff/reports", { action, businessDate });
      setNotice({
        tone: "success",
        message:
          action === "RUN_RECONCILIATION"
            ? "Pemeriksaan kesesuaian data selesai. Tinjau temuan pada dashboard."
            : "Pergantian hari operasional selesai diproses.",
      });
      if (result.downloadUrl)
        window.location.assign(String(result.downloadUrl));
    } catch (error) {
      setNotice({
        tone: "error",
        message:
          error instanceof Error ? error.message : "Proses laporan gagal.",
      });
    }
  }
  async function exportExcel(event: React.FormEvent) {
    event.preventDefault();
    try {
      const response = await fetch("/api/staff/reports", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "Idempotency-Key": key("EXPORT_EXCEL"),
        },
        body: JSON.stringify({
          action: "EXPORT_EXCEL",
          reportCode,
          rangeStart,
          rangeEnd,
        }),
      });
      if (!response.ok) {
        const result: unknown = await response.json().catch(() => null);
        throw new Error(messageFrom(result));
      }
      const workbook = await response.blob();
      const url = URL.createObjectURL(workbook);
      const link = document.createElement("a");
      link.href = url;
      link.download = `kooka-${reportCode.toLowerCase().replaceAll("_", "-")}-${rangeStart}-${rangeEnd}.xlsx`;
      document.body.appendChild(link);
      link.click();
      link.remove();
      URL.revokeObjectURL(url);
      setNotice({
        tone: "success",
        message: "Laporan Excel berhasil dibuat dan diunduh.",
      });
    } catch (error) {
      setNotice({
        tone: "error",
        message: error instanceof Error ? error.message : "Export gagal.",
      });
    }
  }
  return (
    <div className={styles.actionGrid}>
      <details className={`${styles.formCard} ${styles.advancedOperations}`}>
        <summary>
          <div>
            <span className={styles.pageEyebrow}>Alat lanjutan</span>
            <strong>Perawatan operasional harian</strong>
          </div>
          <span>Biasanya berjalan otomatis</span>
        </summary>
        <div className={styles.panelHeader}>
          <h2>Operasional harian</h2>
        </div>
        <div className={styles.staffForm}>
          <div className={styles.fieldGroup}>
            <span>Tanggal operasional</span>
            <DateField
              ariaLabel="Tanggal operasional"
              onChange={setBusinessDate}
              value={businessDate}
            />
          </div>
          <div className={styles.formActions}>
            <button
              className={styles.secondaryButton}
              onClick={() => void run("RUN_RECONCILIATION")}
            >
              Periksa kesesuaian data
            </button>
            <button
              className={styles.primaryButton}
              onClick={() => void run("RUN_DAILY_ROLLOVER")}
            >
              Tutup hari operasional
            </button>
          </div>
          <div className={styles.operationExplanation}>
            <p>
              <strong>Periksa kesesuaian data</strong>
              Memeriksa apakah booking, kamar, pembayaran, tagihan, refund, dan
              dokumen saling sesuai. Sistem hanya membuat daftar temuan untuk
              ditinjau dan tidak mengubah transaksi secara otomatis.
            </p>
            <p>
              <strong>Tutup hari operasional</strong>
              Menjalankan pergantian hari operasional: membuat tugas stayover
              yang belum ada dan memeriksa temuan hari tersebut. Proses ini
              biasanya berjalan otomatis dan hanya perlu dijalankan manual bila
              proses otomatis gagal.
            </p>
          </div>
        </div>
      </details>
      <section className={styles.formCard}>
        <div className={styles.panelHeader}>
          <h2>Export Excel</h2>
        </div>
        <form className={styles.staffForm} onSubmit={exportExcel}>
          <label>
            Jenis laporan
            <KookaSelect
              ariaLabel="Jenis laporan"
              value={reportCode}
              onChange={setReportCode}
              options={[
                {
                  value: "DAILY_OPERATIONS",
                  label: "Operasional harian",
                },
                { value: "BOOKINGS", label: "Booking" },
                { value: "FINANCIAL_LEDGER", label: "Financial ledger" },
                { value: "CLEANING", label: "Cleaning" },
                { value: "RECONCILIATION", label: "Reconciliation" },
              ]}
            />
          </label>
          {reportCode === "DAILY_OPERATIONS" || reportCode === "BOOKINGS" ? (
            <p className={styles.inlineHint}>
              Excel memuat asal booking dan total pembayaran terverifikasi.
              Nominal dicantumkan sekali per booking.
            </p>
          ) : null}
          <div className={styles.formGrid}>
            <div className={styles.fieldGroup}>
              <span>Dari</span>
              <DateField
                ariaLabel="Tanggal awal laporan"
                onChange={(value) => {
                  setRangeStart(value);
                  if (rangeEnd < value) setRangeEnd(value);
                }}
                value={rangeStart}
              />
            </div>
            <div className={styles.fieldGroup}>
              <span>Sampai</span>
              <DateField
                ariaLabel="Tanggal akhir laporan"
                min={rangeStart}
                onChange={setRangeEnd}
                value={rangeEnd}
              />
            </div>
          </div>
          <button className={styles.primaryButton}>Download Excel</button>
        </form>
      </section>
    </div>
  );
}
