"use client";

import { useCallback, useEffect, useId, useMemo, useRef, useState } from "react";

import {
  ActionDialog,
  DateField,
  KookaSelect,
  MoneyInput,
  ReasonDialog,
  nextDate,
} from "./FormControls";
import CheckInWizard from "./CheckInWizard";
import StaffNotice from "./StaffNotice";
import PaginationControls from "./PaginationControls";
import {
  bookingPlatformLabels,
  bookingPlatforms,
  type BookingPlatform,
} from "../../../src/modules/booking/platform-channels";
import type { PaginationMeta } from "../../../src/platform/pagination";
import { toJakartaDateString } from "../../../src/platform/clock";
import styles from "../staff.module.css";
import settings from "../settings-workspace.module.css";
import frontOffice from "../front-office.module.css";

type RoomLine = {
  reservationRoomId: string;
  roomStayId: string | null;
  roomUnitId: string | null;
  roomNumber: string | null;
  roomTypeId: string;
  checkInDate: string;
  checkoutDate: string;
  adults: number;
  children: number;
  extraBedQuantity: number;
  lineStatus: string;
  stayStatus: string | null;
  registrationStatus: string | null;
  registrationItems: Array<{
    captureType: string;
    outcome: string;
    capturedAt: string | null;
  }>;
  identityType: string | null;
  identityNumberLast4: string | null;
};

type Booking = {
  id: string;
  bookingCode: string;
  bookerName: string;
  bookerEmail: string;
  source: string;
  bookingPlatform?: BookingPlatform | null;
  platformReference?: string | null;
  platformDealTotalIdr?: string | null;
  status: string;
  paymentMode: string;
  requiredPaymentIdr: string;
  paymentDeadlineAt: string | null;
  folioId: string | null;
  folioBalanceIdr: string;
  folioChargeTotalIdr: string;
  verifiedPaymentIdr: string;
  rooms: RoomLine[];
};

type Payment = {
  id: string;
  paymentCode: string;
  bookingCode: string;
  bookerName: string;
  amountIdr: string;
  method: string;
  status: string;
  receivedAt: string | null;
  reference: string | null;
  folioId: string;
};

type FolioDocument = {
  documentId: string;
  documentNumber: string | null;
  documentType: string;
  documentStatus: string;
  issuedAt: string | null;
  versionId: string;
  versionNumber: number;
  totalIdr: string;
  renderedFileId: string | null;
  ready: boolean;
  renderStatus: "READY" | "PROCESSING" | "FAILED";
};

type RoomMaster = {
  roomTypes: Array<{
    roomTypeId: string;
    code: string;
    nameId: string | null;
    lifecycleStatus: string | null;
    maximumAdults?: number;
    maximumChildren?: number;
    maximumTotalGuests?: number;
    extraBedAllowed?: boolean;
    maximumExtraBeds?: number;
  }>;
  roomUnits: Array<{
    id: string;
    roomNumber: string;
    roomTypeId: string | null;
    status: string;
    occupancyStatus?: string | null;
    housekeepingStatus?: string | null;
    serviceabilityStatus?: string | null;
    unavailableDates?: string[];
  }>;
};

export function assignableRooms(
  roomMaster: RoomMaster,
  bookedRoomTypeId: string | undefined,
  checkInDate?: string,
  checkoutDate?: string,
) {
  if (!bookedRoomTypeId) return [];
  const stayDates = new Set<string>();
  if (checkInDate && checkoutDate) {
    let cursor = checkInDate;
    while (cursor < checkoutDate) {
      stayDates.add(cursor);
      cursor = nextDate(cursor);
    }
  }
  return roomMaster.roomUnits.filter(
    (room) =>
      room.status === "ACTIVE" &&
      room.roomTypeId === bookedRoomTypeId &&
      room.serviceabilityStatus !== "OUT_OF_ORDER" &&
      room.serviceabilityStatus !== "BLOCKED" &&
      !(room.unavailableDates ?? []).some((date) => stayDates.has(date)),
  );
}

type Commercial = {
  ratePlans: Array<{
    ratePlanId: string;
    code: string;
    nameId: string | null;
    lifecycleStatus: string | null;
    sourceEligibility?: string;
    roomTypeIds?: string[];
  }>;
  paymentInstructions: Array<{
    paymentInstructionVersionId: string;
    method?: "BANK_TRANSFER" | "QRIS";
    bankName: string;
    accountHolder: string;
    accountNumberLast4: string;
  }>;
};

type QuoteRoom = {
  roomTypeId: string;
  ratePlanCode?: string;
  adults: string;
  children: string;
  infants: number;
  extraBedQuantity: string;
};

function emptyQuoteRoom(): QuoteRoom {
  return {
    roomTypeId: "",
    adults: "1",
    children: "0",
    infants: 0,
    extraBedQuantity: "0",
  };
}

export function manualBookingDefaults(today: string) {
  return {
    checkInDate: today,
    checkoutDate: nextDate(today),
    ratePlanCode: "",
    rooms: [emptyQuoteRoom()],
    bookerName: "",
    bookerEmail: "",
    bookerPhone: "",
    paymentMode: "FULL",
    depositValue: "",
    notes: "",
  };
}

type Notice = { tone: "success" | "error"; message: string } | null;
type DeskSection = "booking" | "allocation" | "stay" | "folio" | "payment";
type BookingSection = Exclude<DeskSection, "booking">;
type BookingContext = { booking: Booking; room?: RoomLine };

function idempotencyKey(prefix: string) {
  return `${prefix}:${crypto.randomUUID()}`;
}

function errorMessage(value: unknown) {
  if (
    value &&
    typeof value === "object" &&
    "error" in value &&
    value.error &&
    typeof value.error === "object" &&
    "message" in value.error
  )
    return String(value.error.message);
  return "Permintaan belum dapat diproses. Periksa data dan coba lagi.";
}

async function mutate(
  endpoint: string,
  body: Record<string, unknown>,
  key = idempotencyKey(String(body.action ?? "operation")),
) {
  const response = await fetch(endpoint, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "Idempotency-Key": key,
    },
    body: JSON.stringify(body),
  });
  const result: unknown = await response.json();
  if (!response.ok) throw new Error(errorMessage(result));
  return result as Record<string, unknown>;
}

const stayActionLabels: Record<string, string> = {
  MARK_DUE_IN: "Tandai due-in",
  CHECK_IN: "Check-in",
  MARK_DUE_OUT: "Tandai due-out",
  CHECK_OUT: "Checkout",
  MARK_NO_SHOW: "Tandai no-show",
  REOPEN_NO_SHOW: "Buka kembali no-show",
  RELEASE_NO_SHOW: "Lepaskan kamar no-show",
};

/** Catatan opsional: kosong memakai teks bawaan, teks pendek ikut dicatat. */
function reasonOrDefault(value: string, fallback: string) {
  const reason = value.trim();
  if (reason.length >= 3) return reason;
  return reason ? `${fallback}: ${reason}` : fallback;
}

function formatIdr(value: string | number) {
  return new Intl.NumberFormat("id-ID", {
    style: "currency",
    currency: "IDR",
    maximumFractionDigits: 0,
  }).format(Number(value));
}

export function folioBookingDescription(booking: {
  requiredPaymentIdr?: string | number;
  folioBalanceIdr?: string | number;
  folioChargeTotalIdr?: string | number;
  verifiedPaymentIdr?: string | number;
  rooms: Array<{ roomNumber?: string | null }>;
}) {
  const roomNumbers = Array.from(
    new Set(
      booking.rooms
        .map((room) => room.roomNumber?.trim())
        .filter((roomNumber): roomNumber is string => Boolean(roomNumber)),
    ),
  ).sort((left, right) =>
    left.localeCompare(right, "id-ID", { numeric: true }),
  );
  const allocation = roomNumbers.length
    ? `Kamar ${roomNumbers.join(", ")}`
    : "Belum dialokasikan";
  const chargeTotal = Number(
    booking.folioChargeTotalIdr ?? booking.requiredPaymentIdr ?? 0,
  );
  const paid = Number(booking.verifiedPaymentIdr ?? 0);
  const balance = Number(booking.folioBalanceIdr ?? chargeTotal - paid);
  const payment =
    Math.abs(balance) < 0.5
      ? `Lunas ${formatIdr(paid || chargeTotal)}`
      : `Sisa ${formatIdr(Math.max(0, balance))}`;
  return `${payment} · ${allocation}`;
}

export function bookingPaymentDescription(booking: {
  folioBalanceIdr: string | number;
  folioChargeTotalIdr: string | number;
  verifiedPaymentIdr: string | number;
}) {
  const balance = Number(booking.folioBalanceIdr);
  const paid = Number(booking.verifiedPaymentIdr);
  if (Math.abs(balance) < 0.5) return `Lunas · Dibayar ${formatIdr(paid)}`;
  if (balance < 0) return `Kelebihan bayar ${formatIdr(Math.abs(balance))}`;
  return `Dibayar ${formatIdr(paid)} · Sisa ${formatIdr(balance)}`;
}

export function human(
  value: string | null | undefined,
  fallback = "belum tersedia",
) {
  return value
    ? value.replaceAll("_", " ").toLocaleLowerCase("id-ID")
    : fallback;
}

export function bookingStatusLabel(status: string) {
  return (
    {
      ON_HOLD: "Menunggu pembayaran",
      CONFIRMED: "Terkonfirmasi",
      CHECKED_IN: "Sudah check-in",
      CANCELLED: "Dibatalkan",
      EXPIRED: "Kedaluwarsa",
      COMPLETED: "Selesai Checkout",
      NO_SHOW: "Tidak datang",
    }[status] ?? human(status)
  );
}

function roomHasActiveStay(room: RoomLine) {
  return room.stayStatus === "IN_HOUSE" || room.stayStatus === "DUE_OUT";
}

function bookingDisplayStatus(booking: Booking) {
  if (["CANCELLED", "EXPIRED", "COMPLETED"].includes(booking.status))
    return booking.status;
  return booking.rooms.some(roomHasActiveStay) ? "CHECKED_IN" : booking.status;
}

export function isActiveReservationRoom(room: { lineStatus: string }) {
  return room.lineStatus === "ACTIVE";
}

export function nextBookingAction(
  booking: Pick<Booking, "status" | "folioId" | "rooms">,
): { section: BookingSection; label: string; room?: RoomLine } | null {
  if (booking.status === "ON_HOLD" && booking.folioId) {
    return { section: "payment", label: "Verifikasi pembayaran" };
  }
  if (booking.status !== "CONFIRMED") return null;
  const active = booking.rooms.filter(isActiveReservationRoom);
  const unassigned = active.find((room) => !room.roomUnitId);
  if (unassigned) {
    return { section: "allocation", label: "Alokasikan kamar", room: unassigned };
  }
  const arrival = active.find((room) =>
    ["", "NOT_STARTED", "DUE_IN"].includes(room.stayStatus ?? ""),
  );
  if (arrival) return { section: "stay", label: "Check-in", room: arrival };
  const departure = active.find(roomHasActiveStay);
  return departure
    ? { section: "stay", label: "Check-out", room: departure }
    : null;
}

function captureLabel(value: string) {
  return (
    {
      IDENTITY_DOCUMENT: "KTP / identitas",
      GUEST_PHOTO: "Foto tamu",
      SIGNATURE: "Tanda tangan",
    }[value] ?? human(value)
  );
}

export default function FrontOfficeDesk({
  initialReservationRoomId = "",
  initialStayAction = "CHECK_IN",
  initialTab = "booking",
}: {
  initialReservationRoomId?: string;
  initialStayAction?: string;
  initialTab?: string;
}) {
  const [active, setActive] = useState<DeskSection>(
    initialTab === "payment" || initialTab === "stay" || initialTab === "folio" || initialTab === "allocation"
      ? initialTab
      : "booking",
  );
  const [context, setContext] = useState<BookingContext | null>(null);
  const [bookingForm, setBookingForm] = useState<"manual" | "platform" | null>(null);
  const [newPlatformRoomId, setNewPlatformRoomId] = useState("");
  const [bookingRevision, setBookingRevision] = useState(0);
  const [bookings, setBookings] = useState<Booking[]>([]);
  const [payments, setPayments] = useState<Payment[]>([]);
  const [paymentRows, setPaymentRows] = useState<Payment[]>([]);
  const [paymentPagination, setPaymentPagination] = useState<PaginationMeta>({
    page: 1,
    pageSize: 20,
    totalItems: 0,
    totalPages: 1,
    from: 0,
    to: 0,
  });
  const [roomMaster, setRoomMaster] = useState<RoomMaster>({
    roomTypes: [],
    roomUnits: [],
  });
  const [commercial, setCommercial] = useState<Commercial>({
    ratePlans: [],
    paymentInstructions: [],
  });
  const [loading, setLoading] = useState(true);
  const [notice, setNotice] = useState<Notice>(null);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const [
        bookingResponse,
        paymentResponse,
        paymentHistoryResponse,
        catalogResponse,
      ] = await Promise.all([
        fetch("/api/staff/bookings?view=operational", { cache: "no-store" }),
        fetch("/api/staff/payments?view=operational", { cache: "no-store" }),
        fetch("/api/staff/payments?page=1&pageSize=20", {
          cache: "no-store",
        }),
        fetch("/api/staff/front-office/catalog", { cache: "no-store" }),
      ]);
      if (
        !bookingResponse.ok ||
        !paymentResponse.ok ||
        !paymentHistoryResponse.ok ||
        !catalogResponse.ok
      )
        throw new Error("Front Office catalogue request failed");
      const bookingData = (await bookingResponse.json()) as {
        bookings?: Booking[];
      };
      const paymentData = (await paymentResponse.json()) as {
        payments?: Payment[];
      };
      const paymentHistory = (await paymentHistoryResponse.json()) as {
        payments?: Payment[];
        pagination?: PaginationMeta;
      };
      const catalogData = (await catalogResponse.json()) as RoomMaster &
        Commercial;
      setBookings(bookingData.bookings ?? []);
      setPayments(paymentData.payments ?? []);
      setPaymentRows(paymentHistory.payments ?? []);
      if (paymentHistory.pagination)
        setPaymentPagination(paymentHistory.pagination);
      setRoomMaster(
        catalogData.roomTypes ? catalogData : { roomTypes: [], roomUnits: [] },
      );
      setCommercial(
        catalogData.ratePlans
          ? catalogData
          : { ratePlans: [], paymentInstructions: [] },
      );
    } catch {
      setNotice({ tone: "error", message: "Data Front Office gagal dimuat." });
    } finally {
      setLoading(false);
    }
  }, []);

  const reloadDesk = useCallback(async () => {
    setBookingRevision((revision) => revision + 1);
    await load();
  }, [load]);

  const loadPaymentPage = useCallback(
    async (page: number, pageSize: number, search = "", status = "ALL") => {
      const query = new URLSearchParams({
        page: String(page),
        pageSize: String(pageSize),
        search,
        status,
      });
      const response = await fetch(`/api/staff/payments?${query}`, {
        cache: "no-store",
      });
      if (!response.ok) throw new Error("Riwayat pembayaran gagal dimuat");
      const data = (await response.json()) as {
        payments: Payment[];
        pagination: PaginationMeta;
      };
      setPaymentRows(data.payments);
      setPaymentPagination(data.pagination);
    },
    [],
  );

  useEffect(() => {
    const timer = window.setTimeout(() => void load(), 0);
    return () => window.clearTimeout(timer);
  }, [load]);

  const contextBooking = context
    ? (bookings.find((booking) => booking.id === context.booking.id) ??
      context.booking)
    : undefined;
  const availableBookings = useMemo(
    () =>
      contextBooking &&
      !bookings.some((booking) => booking.id === contextBooking.id)
        ? [contextBooking, ...bookings]
        : bookings,
    [bookings, contextBooking],
  );
  const stays = useMemo(
    () =>
      availableBookings
        .filter((booking) => booking.status !== "COMPLETED")
        .flatMap((booking) =>
          booking.rooms
            .filter(isActiveReservationRoom)
            .map((room) => ({ booking, room })),
        ),
    [availableBookings],
  );
  const newPlatformStay = stays.find(
    ({ room }) => room.reservationRoomId === newPlatformRoomId,
  );
  const operationRegion = useRef<HTMLDivElement>(null);
  const bookingRegion = useRef<HTMLDivElement>(null);

  function openOperation(
    section: BookingSection,
    booking: Booking,
    room?: RoomLine,
  ) {
    setNewPlatformRoomId("");
    setContext({ booking, room });
    setActive(section);
    setNotice(null);
    window.requestAnimationFrame(() => {
      const operation = operationRegion.current;
      const target = section === "stay" && room && roomHasActiveStay(room)
        ? operation?.querySelector<HTMLElement>("#stay-transition")
        : operation;
      (target ?? operation)?.focus();
    });
  }

  return (
    <div
      className={`${settings.workspace} ${frontOffice.desk}`}
      data-front-office=""
    >
      <header className={frontOffice.header}>
        <div>
          <p className={frontOffice.eyebrow}>Front Office</p>
          <h1>Daftar Booking</h1>
        </div>
        <div className={frontOffice.actions}>
          <button
            className={settings.secondary}
            disabled={loading}
            onClick={reloadDesk}
            type="button"
          >
            {loading ? "Memuat…" : "Perbarui data"}
          </button>
          <button
            aria-expanded={active === "booking" && bookingForm === "platform"}
            className={settings.secondary}
            onClick={() => {
              setActive("booking");
              setBookingForm(active === "booking" && bookingForm === "platform" ? null : "platform");
            }}
            type="button"
          >
            {active === "booking" && bookingForm === "platform" ? "Tutup booking platform" : "+ Booking platform"}
          </button>
          <button
            aria-expanded={active === "booking" && bookingForm === "manual"}
            className={settings.primary}
            onClick={() => {
              setActive("booking");
              setBookingForm(active === "booking" && bookingForm === "manual" ? null : "manual");
            }}
            type="button"
          >
            {active === "booking" && bookingForm === "manual"
              ? "Tutup booking baru"
              : "+ Booking baru"}
          </button>
        </div>
      </header>
      <nav
        aria-label="Bagian Front Office"
        className={`${settings.tabs} ${frontOffice.workspaceTabs}`}
      >
        {(
          [
            ["booking", "Daftar Booking"],
            ["allocation", "Alokasi Kamar"],
            ["stay", "Check-in & Kamar"],
            ["folio", "Tagihan & Dokumen"],
            ["payment", "Pembayaran"],
          ] as const
        ).map(([key, label]) => (
          <button
            aria-current={active === key ? "page" : undefined}
            className={frontOffice.workspaceTab}
            key={key}
            onClick={() => {
              setActive(key);
              setContext(null);
              setNewPlatformRoomId("");
              setNotice(null);
            }}
            type="button"
          >
            {label}
          </button>
        ))}
      </nav>
      <StaffNotice notice={notice} onDismiss={() => setNotice(null)} />
      <div hidden={active !== "booking"} ref={bookingRegion} tabIndex={-1}>
        {bookingForm === "platform" ? (
          <div className={frontOffice.manualBooking}>
            <PlatformBookingForm
              roomTypes={roomMaster.roomTypes}
              onCreated={(roomId) => {
                setBookingForm(null);
                setContext(null);
                setNewPlatformRoomId(roomId);
                setActive("allocation");
                window.requestAnimationFrame(() => operationRegion.current?.focus());
                return reloadDesk();
              }}
              setNotice={setNotice}
            />
          </div>
        ) : null}
        {bookingForm === "manual" ? (
          <div className={frontOffice.manualBooking}>
            <BookingPanel
              commercial={commercial}
              onChanged={async () => {
                await reloadDesk();
                setBookingForm(null);
                bookingRegion.current?.focus();
              }}
              roomMaster={roomMaster}
              setNotice={setNotice}
            />
          </div>
        ) : null}
        <BookingTable
          active={active === "booking"}
          revision={bookingRevision}
          onChanged={reloadDesk}
          onOpenOperation={openOperation}
          paymentInstructions={commercial.paymentInstructions}
          roomMaster={roomMaster}
          setNotice={setNotice}
        />
      </div>
      {active !== "booking" ? (
        <div
          className={frontOffice.operations}
          ref={operationRegion}
          tabIndex={-1}
        >
          {contextBooking || (active === "allocation" && newPlatformStay) ? (
            <div className={frontOffice.contextBar}>
              <button
                className={settings.secondary}
                onClick={() => {
                  setActive("booking");
                  setNotice(null);
                  window.requestAnimationFrame(() =>
                    bookingRegion.current?.focus(),
                  );
                }}
                type="button"
              >
                Kembali ke detail booking
              </button>
              <strong>
                {(contextBooking ?? newPlatformStay?.booking)?.bookingCode} · {(contextBooking ?? newPlatformStay?.booking)?.bookerName}
              </strong>
            </div>
          ) : null}
          {active === "payment" ? (
            <PaymentPanel
              key={contextBooking?.id ?? "payment"}
              bookings={availableBookings}
              initialBooking={contextBooking}
              paymentInstructions={commercial.paymentInstructions ?? []}
              loadPaymentPage={loadPaymentPage}
              onChanged={reloadDesk}
              paymentPagination={paymentPagination}
              paymentRows={paymentRows}
              payments={payments}
              setNotice={setNotice}
            />
          ) : null}
          {active === "allocation" ? (
            <AllocationPanel
              key={context?.room?.reservationRoomId ?? newPlatformRoomId}
              initialRoomId={context?.room?.reservationRoomId || newPlatformRoomId || initialReservationRoomId}
              stays={stays}
              roomMaster={roomMaster}
              onChanged={reloadDesk}
              setNotice={setNotice}
            />
          ) : null}
          {active === "stay" ? (
            <StayPanel
              key={context?.room?.reservationRoomId ?? initialReservationRoomId}
              initialReservationRoomId={
                context?.room?.reservationRoomId ?? initialReservationRoomId
              }
              initialStayAction={
                context?.room
                  ? ["IN_HOUSE", "DUE_OUT"].includes(
                      context.room.stayStatus ?? "",
                    )
                    ? "CHECK_OUT"
                    : "CHECK_IN"
                  : initialStayAction
              }
              onChanged={reloadDesk}
              onOpenPayment={(booking) => openOperation("payment", booking)}
              onOpenAllocation={(booking, room) => openOperation("allocation", booking, room)}
              roomMaster={roomMaster}
              setNotice={setNotice}
              stays={stays}
            />
          ) : null}
          {active === "folio" ? (
            <FolioPanel
              key={contextBooking?.id ?? "folio"}
              bookings={availableBookings}
              initialBooking={contextBooking}
              onChanged={reloadDesk}
              setNotice={setNotice}
            />
          ) : null}
        </div>
      ) : null}
    </div>
  );
}

function PlatformBookingForm({
  roomTypes,
  onCreated,
  setNotice,
}: {
  roomTypes: RoomMaster["roomTypes"];
  onCreated: (roomId: string) => Promise<void>;
  setNotice: (notice: Notice) => void;
}) {
  const today = toJakartaDateString();
  const [platform, setPlatform] = useState("");
  const [guestName, setGuestName] = useState("");
  const [roomTypeId, setRoomTypeId] = useState("");
  const [checkInDate, setCheckInDate] = useState(today);
  const [checkoutDate, setCheckoutDate] = useState(() => nextDate(today));
  const [reference, setReference] = useState("");
  const [deal, setDeal] = useState("");
  const [busy, setBusy] = useState(false);
  const saving = useRef(false);
  const attempt = useRef<{ payload: string; key: string } | null>(null);

  async function save(event: React.FormEvent) {
    event.preventDefault();
    if (
      saving.current ||
      !platform ||
      !roomTypeId ||
      guestName.trim().length < 2
    )
      return;
    const body = {
      action: "RESERVE_PLATFORM",
      platform,
      guestName: guestName.trim(),
      roomTypeId,
      checkInDate,
      checkoutDate,
      reference: reference.trim() || undefined,
      dealTotalIdr: deal === "" ? undefined : Number(deal),
    };
    const payload = JSON.stringify(body);
    if (attempt.current?.payload !== payload)
      attempt.current = { payload, key: idempotencyKey(body.action) };
    saving.current = true;
    setBusy(true);
    try {
      const result = await mutate(
        "/api/staff/bookings",
        body,
        attempt.current.key,
      );
      setNotice({
        tone: "success",
        message: `Booking ${String(result.bookingCode)} terkonfirmasi. Pilih nomor kamar untuk menyelesaikan alokasi.`,
      });
      await onCreated(String(result.reservationRoomId));
    } catch (error) {
      setNotice({
        tone: "error",
        message:
          error instanceof Error
            ? error.message
            : "Booking platform gagal disimpan.",
      });
    } finally {
      saving.current = false;
      setBusy(false);
    }
  }

  return (
    <section className={styles.formCard}>
      <div className={styles.panelHeader}>
        <h2>Booking platform</h2>
      </div>
      <form className={styles.staffForm} onSubmit={save}>
        <div className={styles.formGrid}>
          <div className={styles.fieldGroup}>
            <span>Platform</span>
            <KookaSelect
              ariaLabel="Platform pemesanan"
              onChange={setPlatform}
              options={bookingPlatforms.map((value) => ({
                value,
                label: bookingPlatformLabels[value],
              }))}
              placeholder="Pilih platform"
              value={platform}
            />
          </div>
          <label>
            Nama tamu
            <input
              required
              minLength={2}
              maxLength={160}
              value={guestName}
              onChange={(event) => setGuestName(event.target.value)}
            />
          </label>
          <div className={styles.fieldGroup}>
            <span>Check-in</span>
            <DateField
              ariaLabel="Check-in booking platform"
              value={checkInDate}
              onChange={(date) => {
                setCheckInDate(date);
                if (checkoutDate <= date) setCheckoutDate(nextDate(date));
              }}
            />
          </div>
          <div className={styles.fieldGroup}>
            <span>Checkout</span>
            <DateField
              ariaLabel="Checkout booking platform"
              min={nextDate(checkInDate)}
              value={checkoutDate}
              onChange={setCheckoutDate}
            />
          </div>
          <div className={styles.fieldGroup}>
            <span>Tipe kamar</span>
            <KookaSelect
              ariaLabel="Tipe kamar booking platform"
              onChange={setRoomTypeId}
              options={roomTypes.map((type) => ({
                value: type.roomTypeId,
                label: type.nameId ?? type.code,
              }))}
              placeholder="Pilih tipe kamar"
              value={roomTypeId}
            />
          </div>
          <label>
            Nomor reservasi platform (opsional)
            <input
              maxLength={100}
              value={reference}
              onChange={(event) => setReference(event.target.value)}
            />
          </label>
          <label>
            Harga deal total (opsional)
            <MoneyInput
              ariaLabel="Harga deal total IDR"
              onChange={setDeal}
              value={deal}
            />
          </label>
        </div>
        <p className={styles.inlineHint}>
          Gunakan formulir ini untuk booking yang biaya kamarnya sudah ditangani
          platform.
        </p>
        <div>
          <button
            className={styles.primaryButton}
            disabled={
              busy ||
              !platform ||
              !roomTypeId ||
              guestName.trim().length < 2 ||
              checkoutDate <= checkInDate
            }
            type="submit"
          >
            {busy ? "Menyimpan…" : "Konfirmasi & alokasikan kamar"}
          </button>
        </div>
      </form>
    </section>
  );
}

function AllocationPanel({
  initialRoomId,
  stays,
  roomMaster,
  onChanged,
  setNotice,
}: {
  initialRoomId: string;
  stays: Array<{ booking: Booking; room: RoomLine }>;
  roomMaster: RoomMaster;
  onChanged: () => Promise<void>;
  setNotice: (notice: Notice) => void;
}) {
  const [roomId, setRoomId] = useState(initialRoomId);
  const [unitId, setUnitId] = useState("");
  const [busy, setBusy] = useState(false);
  const [assignedRoom, setAssignedRoom] = useState("");
  const submitting = useRef(false);
  const eligible = stays.filter(
    ({ booking, room }) =>
      ["CONFIRMED", "ON_HOLD"].includes(booking.status) &&
      (!room.roomUnitId || room.reservationRoomId === roomId),
  );
  const selected = eligible.find(
    ({ room }) => room.reservationRoomId === roomId,
  );
  const room = selected?.room;
  const roomType = roomMaster.roomTypes.find(
    (type) => type.roomTypeId === room?.roomTypeId,
  );
  const units = assignableRooms(
    roomMaster,
    room?.roomTypeId,
    room?.checkInDate,
    room?.checkoutDate,
  );
  const unit = units.find((candidate) => candidate.id === unitId);

  async function assign(event: React.FormEvent) {
    event.preventDefault();
    if (!unit || !room || room.roomUnitId || submitting.current || assignedRoom)
      return;
    submitting.current = true;
    setBusy(true);
    try {
      await mutate("/api/staff/room-board", {
        action: "ASSIGN",
        reservationRoomId: room.reservationRoomId,
        roomUnitId: unit.id,
        reason: "Alokasi nomor kamar oleh Front Office",
      });
      setAssignedRoom(unit.roomNumber);
      setNotice({
        tone: "success",
        message: `Kamar ${unit.roomNumber} sudah dialokasikan.`,
      });
      await onChanged();
    } catch (error) {
      setNotice({
        tone: "error",
        message:
          error instanceof Error ? error.message : "Alokasi kamar gagal.",
      });
    } finally {
      submitting.current = false;
      setBusy(false);
    }
  }

  return (
    <section className={styles.formCard}>
      <div className={styles.panelHeader}>
        <h2>Alokasi Kamar</h2>
      </div>
      <form className={styles.staffForm} onSubmit={assign}>
        <div className={styles.fieldGroup}>
          <span>Booking / kamar</span>
          <KookaSelect
            ariaLabel="Pilih booking untuk alokasi kamar"
            disabled={busy}
            emptyMessage="Tidak ada booking yang perlu dialokasikan."
            onChange={(value) => {
              setRoomId(value);
              setUnitId("");
              setAssignedRoom("");
            }}
            options={eligible.map(({ booking, room }) => ({
              value: room.reservationRoomId,
              label: `${booking.bookingCode} · ${booking.bookerName}`,
              description: `${roomMaster.roomTypes.find((type) => type.roomTypeId === room.roomTypeId)?.nameId ?? "Kamar"} · ${stayDates(room.checkInDate, room.checkoutDate)}`,
            }))}
            placeholder="Pilih booking"
            value={roomId}
          />
        </div>
        {room ? (
          <div className={styles.allocationIntro}>
            <span>{roomType?.nameId ?? roomType?.code ?? "Tipe kamar"}</span>
            <strong>{stayDates(room.checkInDate, room.checkoutDate)}</strong>
          </div>
        ) : null}
        {room?.roomNumber || assignedRoom ? (
          <p className={styles.inlineHint}>
            Kamar {room?.roomNumber ?? assignedRoom} sudah dialokasikan.
          </p>
        ) : room ? (
          <>
            <div className={styles.fieldGroup}>
              <span>Nomor kamar</span>
              <KookaSelect
                ariaLabel="Nomor kamar untuk alokasi"
                disabled={busy}
                emptyMessage="Tidak ada nomor kamar yang tersedia untuk seluruh masa inap."
                onChange={setUnitId}
                options={units.map((unit) => ({
                  value: unit.id,
                  label: `Kamar ${unit.roomNumber}`,
                }))}
                placeholder="Pilih nomor kamar"
                value={unitId}
              />
            </div>
            <div>
              <button
                className={styles.primaryButton}
                disabled={busy || !unit}
                type="submit"
              >
                {busy ? "Menyimpan…" : "Simpan alokasi"}
              </button>
            </div>
          </>
        ) : null}
      </form>
    </section>
  );
}

function RoomQuantityField({
  label,
  minimum = 0,
  value,
  onChange,
}: {
  label: string;
  minimum?: number;
  value: string;
  onChange: (value: string) => void;
}) {
  const inputId = useId();
  const count = Number(value);

  return (
    <div className={styles.fieldGroup}>
      <label htmlFor={inputId}>{label}</label>
      <div className={styles.roomQuantityControl}>
        <button
          aria-label={`Kurangi ${label}`}
          disabled={count <= minimum}
          onClick={() => onChange(String(count - 1))}
          type="button"
        >
          −
        </button>
        <input
          id={inputId}
          inputMode="numeric"
          onChange={(event) => {
            const next = event.target.value;
            if (/^\d*$/u.test(next) && Number.isSafeInteger(Number(next))) {
              onChange(next.replace(/^0+(?=\d)/u, ""));
            }
          }}
          pattern={minimum > 0 ? "[1-9][0-9]*" : "[0-9]+"}
          required={minimum > 0}
          type="text"
          value={value}
        />
        <button
          aria-label={`Tambah ${label}`}
          disabled={count >= Number.MAX_SAFE_INTEGER}
          onClick={() => onChange(String(count + 1))}
          type="button"
        >
          +
        </button>
      </div>
    </div>
  );
}

function BookingPanel({
  commercial,
  onChanged,
  roomMaster,
  setNotice,
}: {
  commercial: Commercial;
  onChanged: () => Promise<void>;
  roomMaster: RoomMaster;
  setNotice: (notice: Notice) => void;
}) {
  const today = toJakartaDateString();
  const defaults = manualBookingDefaults(today);
  const [checkInDate, setCheckInDate] = useState(defaults.checkInDate);
  const [checkoutDate, setCheckoutDate] = useState(defaults.checkoutDate);
  // Rate plans price specific room types, so each room uses a plan that has a
  // price for its own type; staff only choose when a type has several plans.
  function plansFor(roomTypeId: string) {
    return commercial.ratePlans.filter((plan) =>
      plan.roomTypeIds?.includes(roomTypeId),
    );
  }
  function ratePlanFor(room: QuoteRoom) {
    const plans = plansFor(room.roomTypeId);
    return (
      plans.find((plan) => plan.code === room.ratePlanCode)?.code ??
      plans[0]?.code ??
      ""
    );
  }
  const [rooms, setRooms] = useState<QuoteRoom[]>(defaults.rooms);
  const [quoted, setQuoted] = useState<{
    selection: string;
    result: Record<string, unknown>;
  } | null>(null);
  const [voucherCode, setVoucherCode] = useState("");
  const selection = JSON.stringify([checkInDate, checkoutDate, rooms]);
  const quote = quoted?.selection === selection ? quoted.result : null;
  const voucher = quote?.voucher as { code: string; discountIdr: number } | undefined;
  const normalizedVoucherCode = voucherCode.trim().toUpperCase();
  const voucherPending = normalizedVoucherCode !== (voucher?.code ?? "");
  const [bookerName, setBookerName] = useState(defaults.bookerName);
  const [bookerEmail, setBookerEmail] = useState(defaults.bookerEmail);
  const [bookerPhone, setBookerPhone] = useState(defaults.bookerPhone);
  const [paymentMode, setPaymentMode] = useState(defaults.paymentMode);
  const [depositValue, setDepositValue] = useState(defaults.depositValue);
  const [notes, setNotes] = useState(defaults.notes);
  const [busy, setBusy] = useState(false);

  function resetManualBookingForm() {
    const nextDefaults = manualBookingDefaults(toJakartaDateString());
    setCheckInDate(nextDefaults.checkInDate);
    setCheckoutDate(nextDefaults.checkoutDate);
    setRooms(nextDefaults.rooms);
    setQuoted(null);
    setVoucherCode("");
    setBookerName(nextDefaults.bookerName);
    setBookerEmail(nextDefaults.bookerEmail);
    setBookerPhone(nextDefaults.bookerPhone);
    setPaymentMode(nextDefaults.paymentMode);
    setDepositValue(nextDefaults.depositValue);
    setNotes(nextDefaults.notes);
  }

  function updateRoom(index: number, patch: Partial<QuoteRoom>) {
    setRooms((current) =>
      current.map((room, roomIndex) =>
        roomIndex === index ? { ...room, ...patch } : room,
      ),
    );
  }

  async function createQuote(event: React.FormEvent) {
    event.preventDefault();
    await requestQuote(normalizedVoucherCode);
  }

  async function requestQuote(code: string) {
    if (busy) return;
    if (rooms.some((room) => !room.roomTypeId)) {
      setNotice({
        tone: "error",
        message: "Pilih tipe kamar terlebih dahulu.",
      });
      return;
    }
    const pricedRooms = rooms.map((room) => ({
      ...room,
      ratePlanCode: ratePlanFor(room),
      adults: Number(room.adults),
      children: Number(room.children),
      extraBedQuantity: Number(room.extraBedQuantity),
    }));
    if (pricedRooms.some((room) => !room.ratePlanCode)) {
      setNotice({
        tone: "error",
        message:
          "Ada tipe kamar yang belum punya harga. Atur harganya di Pengaturan → Harga & pembayaran.",
      });
      return;
    }
    if (checkoutDate <= checkInDate) {
      setNotice({
        tone: "error",
        message: "Tanggal check-out harus setelah check-in.",
      });
      return;
    }
    setBusy(true);
    try {
      const result = await mutate("/api/staff/bookings", {
        action: "QUOTE",
        checkInDate,
        checkoutDate,
        ratePlanCode: pricedRooms[0].ratePlanCode,
        language: "id",
        displayCurrency: "IDR",
        rooms: pricedRooms,
        ...(code ? { voucherCode: code } : {}),
      });
      setQuoted({ selection, result });
      setNotice({
        tone: "success",
        message:
          "Harga dan ketersediaan berhasil dikunci sementara. Lengkapi data tamu untuk membuat booking.",
      });
    } catch (error) {
      setNotice({
        tone: "error",
        message: error instanceof Error ? error.message : "Quote gagal dibuat.",
      });
    } finally {
      setBusy(false);
    }
  }

  async function reserve(event: React.FormEvent) {
    event.preventDefault();
    if (!quote?.quoteId || busy || voucherPending) return;
    setBusy(true);
    try {
      const result = await mutate("/api/staff/bookings", {
        action: "RESERVE",
        quoteId: quote.quoteId,
        booker: {
          name: bookerName,
          email: bookerEmail,
          phone: bookerPhone || null,
        },
        internalNotes: notes || null,
        paymentMode,
        depositValue: depositValue ? Number(depositValue) : null,
        acknowledgedPolicyVersionIds: [],
      });
      resetManualBookingForm();
      setNotice({
        tone: "success",
        message: `Booking ${String(result.bookingCode ?? "baru")} berhasil dibuat.`,
      });
      await onChanged().catch(() => {
        setNotice({
          tone: "success",
          message: `Booking ${String(result.bookingCode ?? "baru")} berhasil dibuat. Daftar booking belum dapat diperbarui otomatis; silakan muat ulang halaman.`,
        });
      });
    } catch (error) {
      setNotice({
        tone: "error",
        message:
          error instanceof Error ? error.message : "Booking gagal dibuat.",
      });
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className={styles.actionGrid}>
      <section className={styles.formCard}>
        <div className={styles.panelHeader}>
          <h2>Booking manual / multi-room</h2>
          <span className={styles.countPill}>1. Quote</span>
        </div>
        <form className={styles.staffForm} onSubmit={createQuote}>
          <div className={styles.formGrid}>
            <div className={styles.fieldGroup}>
              <span>Check-in</span>
              <DateField
                ariaLabel="Tanggal check-in"
                min={today}
                value={checkInDate}
                onChange={(value) => {
                  setCheckInDate(value);
                  if (checkoutDate <= value) setCheckoutDate(nextDate(value));
                }}
              />
            </div>
            <div className={styles.fieldGroup}>
              <span>Check-out</span>
              <DateField
                ariaLabel="Tanggal check-out"
                min={nextDate(checkInDate)}
                value={checkoutDate}
                onChange={setCheckoutDate}
              />
            </div>
          </div>
          <div className={styles.roomRows}>
            {rooms.map((room, index) => (
              <div className={styles.roomInputRow} key={index}>
                <div className={styles.fieldGroup}>
                  <span>Tipe kamar</span>
                  <KookaSelect
                    ariaLabel={`Tipe kamar ${index + 1}`}
                    emptyMessage="Belum ada tipe kamar aktif."
                    onChange={(value) =>
                      updateRoom(index, {
                        roomTypeId: value,
                        ratePlanCode: undefined,
                      })
                    }
                    options={roomMaster.roomTypes.map((type) => {
                      const priced = plansFor(type.roomTypeId).length > 0;
                      return {
                        value: type.roomTypeId,
                        label: type.nameId ?? type.code,
                        description: priced
                          ? `Maks. ${type.maximumTotalGuests ?? "—"} tamu${type.extraBedAllowed ? ", extra bed tersedia" : ""}`
                          : "Belum ada harga untuk tipe kamar ini",
                        disabled: !priced,
                      };
                    })}
                    placeholder="Pilih tipe kamar"
                    value={room.roomTypeId}
                  />
                  {room.roomTypeId && plansFor(room.roomTypeId).length > 1 ? (
                    <KookaSelect
                      ariaLabel={`Harga kamar ${index + 1}`}
                      onChange={(value) =>
                        updateRoom(index, { ratePlanCode: value })
                      }
                      options={plansFor(room.roomTypeId).map((plan) => ({
                        value: plan.code,
                        label: plan.nameId ?? plan.code,
                      }))}
                      value={ratePlanFor(room)}
                    />
                  ) : null}
                </div>
                <div className={styles.roomQuantityFields}>
                  <RoomQuantityField
                    label="Dewasa"
                    minimum={1}
                    value={room.adults}
                    onChange={(adults) => updateRoom(index, { adults })}
                  />
                  <RoomQuantityField
                    label="Anak"
                    value={room.children}
                    onChange={(children) => updateRoom(index, { children })}
                  />
                  <RoomQuantityField
                    label="Extra bed"
                    value={room.extraBedQuantity}
                    onChange={(extraBedQuantity) =>
                      updateRoom(index, { extraBedQuantity })
                    }
                  />
                </div>
                {rooms.length > 1 ? (
                  <button
                    aria-label={`Hapus kamar ${index + 1}`}
                    className={styles.removeButton}
                    onClick={() =>
                      setRooms((current) =>
                        current.filter((_, roomIndex) => roomIndex !== index),
                      )
                    }
                    type="button"
                  >
                    ×
                  </button>
                ) : null}
              </div>
            ))}
          </div>
          <div className={styles.formActions}>
            <button
              className={styles.secondaryButton}
              disabled={rooms.length >= 15}
              onClick={() =>
                setRooms((current) => [...current, emptyQuoteRoom()])
              }
              type="button"
            >
              + Tambah kamar
            </button>
            <button
              className={styles.primaryButton}
              disabled={busy}
              type="submit"
            >
              Cek harga & ketersediaan
            </button>
          </div>
        </form>
      </section>
      <section className={styles.formCard}>
        <div className={styles.panelHeader}>
          <h2>Data pemesan</h2>
          <span className={styles.countPill}>2. Konfirmasi</span>
        </div>
        {quote ? (
          <form className={styles.staffForm} onSubmit={reserve}>
            <div className={styles.quoteSummary}>
              {voucher ? (
                <div className={frontOffice.voucherPrice}>
                  <span>Harga awal {formatIdr(Number(quote.totalIdr) + voucher.discountIdr)}</span>
                  <span>Potongan {voucher.code} −{formatIdr(voucher.discountIdr)}</span>
                </div>
              ) : null}
              <span>Total resmi</span>
              <strong>{formatIdr(Number(quote.totalIdr ?? 0))}</strong>
              <small>
                Quote berlaku hingga{" "}
                {new Date(String(quote.expiresAt)).toLocaleTimeString("id-ID")}
              </small>
            </div>
            <div className={frontOffice.voucherField}>
              <label htmlFor="manual-voucher-code">Kode voucher</label>
              <div>
                <input
                  id="manual-voucher-code"
                  autoCapitalize="characters"
                  autoComplete="off"
                  disabled={busy}
                  maxLength={24}
                  spellCheck={false}
                  value={voucherCode}
                  onChange={(event) => setVoucherCode(event.target.value.toUpperCase())}
                  onKeyDown={(event) => {
                    if (event.key === "Enter") {
                      event.preventDefault();
                      if (voucherPending) void requestQuote(normalizedVoucherCode);
                    }
                  }}
                />
                <button
                  className={styles.secondaryButton}
                  disabled={busy || !voucherPending}
                  onClick={() => void requestQuote(normalizedVoucherCode)}
                  type="button"
                >
                  {normalizedVoucherCode ? "Pakai" : "Hapus"}
                </button>
              </div>
            </div>
            <div className={styles.formGrid}>
              <label>
                Nama lengkap
                <input
                  required
                  value={bookerName}
                  onChange={(event) => setBookerName(event.target.value)}
                />
              </label>
              <label>
                Email (opsional)
                <input
                  type="email"
                  value={bookerEmail}
                  onChange={(event) => setBookerEmail(event.target.value)}
                />
              </label>
              <label>
                WhatsApp / telepon (opsional)
                <input
                  type="tel"
                  value={bookerPhone}
                  onChange={(event) => setBookerPhone(event.target.value)}
                />
              </label>
              <div className={styles.fieldGroup}>
                <span>Metode pembayaran</span>
                <KookaSelect
                  ariaLabel="Metode pembayaran"
                  onChange={setPaymentMode}
                  options={[
                    { value: "FULL", label: "Bayar penuh" },
                    { value: "FIXED_DEPOSIT", label: "Deposit nominal" },
                    {
                      value: "PERCENTAGE_DEPOSIT",
                      label: "Deposit persentase",
                    },
                    { value: "PAY_AT_CHECKIN", label: "Bayar saat check-in" },
                    {
                      value: "PAY_AT_CHECKOUT",
                      label: "Bayar saat checkout",
                    },
                  ]}
                  value={paymentMode}
                />
              </div>
              {paymentMode.includes("DEPOSIT") ? (
                <label>
                  {paymentMode === "FIXED_DEPOSIT"
                    ? "Nilai deposit IDR"
                    : "Persentase deposit"}
                  {paymentMode === "FIXED_DEPOSIT" ? (
                    <MoneyInput
                      ariaLabel="Nominal deposit IDR"
                      onChange={setDepositValue}
                      required
                      value={depositValue}
                    />
                  ) : (
                    <input
                      inputMode="numeric"
                      maxLength={3}
                      placeholder="Contoh: 50"
                      required
                      type="text"
                      value={depositValue}
                      onChange={(event) =>
                        setDepositValue(
                          event.target.value.replace(/\D/gu, "").slice(0, 3),
                        )
                      }
                    />
                  )}
                </label>
              ) : null}
            </div>
            <label>
              Catatan internal
              <textarea
                value={notes}
                onChange={(event) => setNotes(event.target.value)}
              />
            </label>
            <button
              className={styles.primaryButton}
              disabled={busy || voucherPending}
              type="submit"
            >
              Buat booking
            </button>
          </form>
        ) : (
          <div className={styles.emptyState}>
            Buat quote di sebelah kiri terlebih dahulu.
          </div>
        )}
      </section>
    </div>
  );
}

const emptyPagination: PaginationMeta = {
  page: 1,
  pageSize: 20,
  totalItems: 0,
  totalPages: 1,
  from: 0,
  to: 0,
};

const bookingStatuses = [
  "ON_HOLD",
  "CONFIRMED",
  "CHECKED_IN",
  "COMPLETED",
  "CANCELLED",
  "EXPIRED",
  "NO_SHOW",
];

const bookingDate = new Intl.DateTimeFormat("id-ID", {
  day: "numeric",
  month: "short",
  year: "numeric",
  timeZone: "UTC",
});

function stayDates(checkIn: string, checkOut: string) {
  return bookingDate.formatRange(
    new Date(checkIn + "T00:00:00Z"),
    new Date(checkOut + "T00:00:00Z"),
  );
}

/** Cancelled or expired bookings no longer owe anything. */
function bookingClosed(booking: Pick<Booking, "status">) {
  return booking.status === "CANCELLED" || booking.status === "EXPIRED";
}

function balanceSummary(booking: Booking) {
  if (bookingClosed(booking)) {
    const paid = Number(booking.verifiedPaymentIdr ?? 0);
    return paid >= 0.5
      ? `Dibayar ${formatIdr(paid)} · perlu refund`
      : "Tidak ada tagihan";
  }
  if (!booking.folioId) return "Tagihan belum tersedia";
  const balance = Number(booking.folioBalanceIdr);
  if (balance < -0.5) return `Kelebihan ${formatIdr(-balance)}`;
  if (balance < 0.5) return booking.bookingPlatform ? "Dibayar via platform" : "Lunas";
  return `Sisa ${formatIdr(balance)}`;
}

const paymentMethods = [
  { value: "BANK_TRANSFER", label: "Transfer bank" },
  { value: "QRIS", label: "QRIS" },
  { value: "CASH", label: "Tunai" },
  { value: "PAY_AT_CHECKIN", label: "Bayar saat check-in" },
  { value: "PAY_AT_CHECKOUT", label: "Bayar saat checkout" },
  { value: "OTHER", label: "Lainnya" },
];

function paymentMethodLabel(method: string) {
  return (
    paymentMethods.find((entry) => entry.value === method)?.label ??
    human(method)
  );
}

const paymentStatusLabels: Record<string, string> = {
  PENDING_VERIFICATION: "Menunggu verifikasi",
  VERIFIED: "Terverifikasi",
  REJECTED: "Ditolak",
  VOIDED: "Dibatalkan",
};

/**
 * Memanjangkan kartu sampai bawah layar tanpa membuat halaman ter-scroll:
 * tinggi = sisa layar di bawah kartu dikurangi padding/margin pembungkusnya.
 */
function useFillViewport(ref: React.RefObject<HTMLElement | null>, deps: unknown[]) {
  useEffect(() => {
    const element = ref.current;
    if (!element) return;
    function spaceBelow(target: HTMLElement) {
      let total = 0;
      let node: HTMLElement | null = target;
      while (node && node !== document.body) {
        const parent: HTMLElement | null = node.parentElement;
        if (!parent) break;
        const own = getComputedStyle(node);
        const holder = getComputedStyle(parent);
        total +=
          (parseFloat(own.marginBottom) || 0) +
          (parseFloat(holder.paddingBottom) || 0) +
          (parseFloat(holder.borderBottomWidth) || 0);
        const bottom = node.getBoundingClientRect().bottom;
        for (
          let sibling = node.nextElementSibling;
          sibling;
          sibling = sibling.nextElementSibling
        ) {
          const box = sibling.getBoundingClientRect();
          if (box.height && box.top >= bottom - 1) total += box.height;
        }
        node = parent;
      }
      return total;
    }
    function fit() {
      if (!element) return;
      element.style.minHeight = "";
      if (window.innerWidth < 760) return;
      const top = element.getBoundingClientRect().top + window.scrollY;
      const target = window.innerHeight - top - spaceBelow(element);
      if (target > element.offsetHeight)
        element.style.minHeight = `${Math.floor(target)}px`;
    }
    fit();
    window.addEventListener("resize", fit);
    return () => window.removeEventListener("resize", fit);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, deps);
}

function BookingTable({
  active,
  revision,
  onChanged,
  onOpenOperation,
  paymentInstructions,
  roomMaster,
  setNotice,
}: {
  active: boolean;
  revision: number;
  onChanged: () => Promise<void>;
  onOpenOperation: (
    section: BookingSection,
    booking: Booking,
    room?: RoomLine,
  ) => void;
  paymentInstructions: Commercial["paymentInstructions"];
  roomMaster: RoomMaster;
  setNotice: (notice: Notice) => void;
}) {
  const [query, setQuery] = useState({
    page: 1,
    pageSize: 20,
    search: "",
    status: "ALL",
    today: false,
  });
  const [result, setResult] = useState<{
    query: typeof query;
    rows: Booking[];
    pagination: PaginationMeta;
    error?: boolean;
  }>();
  const [search, setSearch] = useState("");
  const [selectedId, setSelectedId] = useState("");
  const [section, setSection] = useState<BookingSection>("stay");
  const [cancellingId, setCancellingId] = useState("");
  const [cancelReason, setCancelReason] = useState("");
  const cancelling = useRef(false);
  const detail = useRef<HTMLElement>(null);
  const listRef = useRef<HTMLElement>(null);
  const searchField = useRef<HTMLInputElement>(null);
  const detailButtons = useRef(new Map<string, HTMLButtonElement>());
  const pending = result?.query !== query;
  const bookings = pending ? [] : result.rows;
  const pagination = pending ? emptyPagination : result.pagination;
  const selected = bookings.find((booking) => booking.id === selectedId);
  const selectedDisplayStatus = selected ? bookingDisplayStatus(selected) : "";
  const selectedHasActiveStay = selected?.rooms.some(roomHasActiveStay);
  useFillViewport(listRef, [active, bookings.length, selectedId, pending]);

  useEffect(() => {
    if (!active) return;
    let request: AbortController | undefined;
    async function refresh() {
      request?.abort();
      const controller = new AbortController();
      request = controller;
      const params = new URLSearchParams({
        page: String(query.page),
        pageSize: String(query.pageSize),
        search: query.search,
        displayStatus: query.status,
      });
      if (query.today) params.set("arrival", "today");
      try {
        const response = await fetch(`/api/staff/bookings?${params}`, {
          cache: "no-store",
          signal: controller.signal,
        });
        if (!response.ok) throw new Error("Daftar booking gagal dimuat.");
        const data = (await response.json()) as {
          bookings: Booking[];
          pagination: PaginationMeta;
        };
        if (controller.signal.aborted) return;
        if (query.page > data.pagination.totalPages) {
          setQuery((current) =>
            current === query
              ? { ...current, page: data.pagination.totalPages }
              : current,
          );
          return;
        }
        setResult({ query, rows: data.bookings, pagination: data.pagination });
      } catch {
        if (controller.signal.aborted) return;
        setResult((current) =>
          current?.query === query
            ? { ...current, error: true }
            : { query, rows: [], pagination: emptyPagination, error: true },
        );
      }
    }
    function refreshVisible() {
      if (document.visibilityState === "visible" && !cancellingId)
        void refresh();
    }
    void refresh();
    const interval = window.setInterval(refreshVisible, 30_000);
    document.addEventListener("visibilitychange", refreshVisible);
    return () => {
      request?.abort();
      window.clearInterval(interval);
      document.removeEventListener("visibilitychange", refreshVisible);
    };
  }, [active, cancellingId, query, revision]);

  function updateQuery(patch: Partial<typeof query>) {
    setSelectedId("");
    setQuery((current) => ({ ...current, page: 1, ...patch }));
  }

  function closeDetails() {
    setSelectedId("");
    (detailButtons.current.get(selectedId) ?? searchField.current)?.focus();
  }

  async function cancel() {
    if (!cancellingId || cancelling.current || cancelReason.trim().length < 3)
      return;
    cancelling.current = true;
    try {
      await mutate("/api/staff/bookings", {
        action: "CANCEL",
        reservationId: cancellingId,
        reason: cancelReason.trim(),
      });
      setCancellingId("");
      setCancelReason("");
      setNotice({
        tone: "success",
        message: "Booking dibatalkan dan alasan tersimpan di audit.",
      });
      await onChanged();
      detail.current?.focus();
    } catch (error) {
      setNotice({
        tone: "error",
        message: error instanceof Error ? error.message : "Pembatalan gagal.",
      });
    } finally {
      cancelling.current = false;
    }
  }

  return (
    <div
      className={frontOffice.bookingLayout}
      data-detail-open={Boolean(selected)}
    >
      <section
        aria-label="Daftar Booking"
        className={frontOffice.list}
        ref={listRef}
      >
        <form
          className={frontOffice.filters}
          onSubmit={(event) => {
            event.preventDefault();
            updateQuery({ search: search.trim() });
          }}
        >
          <label>
            Cari booking
            <span className={frontOffice.search}>
              <input
                ref={searchField}
                onChange={(event) => setSearch(event.target.value)}
                placeholder="Kode, nama, email, atau ref. platform"
                type="search"
                value={search}
              />
              <button className={settings.secondary} type="submit">
                Cari
              </button>
            </span>
          </label>
          <label>
            Status booking
            <KookaSelect
              onChange={(status) =>
                updateQuery({
                  status,
                  search: search.trim(),
                })
              }
              options={[
                { value: "ALL", label: "Semua status" },
                ...bookingStatuses.map((status) => ({
                  value: status,
                  label: bookingStatusLabel(status),
                })),
              ]}
              value={query.status}
            />
          </label>
          <button
            aria-pressed={query.today}
            className={`${settings.secondary} ${frontOffice.arrivals}`}
            onClick={() =>
              updateQuery({ today: !query.today, search: search.trim() })
            }
            type="button"
          >
            Check-in hari ini
          </button>
        </form>
        <p className={frontOffice.listCount} role="status">
          {pending
            ? "Memuat booking…"
            : result.error
              ? "Daftar booking gagal diperbarui."
              : `${pagination.totalItems} booking`}
        </p>
        {!pending && result.error && !bookings.length ? (
          <div className={frontOffice.empty}>
            <button
              className={settings.secondary}
              onClick={() => updateQuery({ page: query.page })}
              type="button"
            >
              Coba lagi
            </button>
          </div>
        ) : null}
        {!pending && !result.error && !bookings.length ? (
          <div className={frontOffice.empty}>
            <strong>Booking tidak ditemukan</strong>
            {query.search || query.today || query.status !== "ALL" ? (
              <button
                className={settings.secondary}
                onClick={() => {
                  setSearch("");
                  updateQuery({ search: "", today: false, status: "ALL" });
                }}
                type="button"
              >
                Bersihkan filter
              </button>
            ) : null}
          </div>
        ) : null}
        {bookings.length ? (
          <div
            className={frontOffice.table}
            role="table"
            aria-label="Reservasi"
          >
            <div className={frontOffice.columns} role="row">
              <span role="columnheader">Booking / Tamu</span>
              <span role="columnheader">Menginap</span>
              <span role="columnheader">Pembayaran</span>
              <span role="columnheader">Status booking</span>
              <span role="columnheader">Langkah berikutnya</span>
            </div>
            {bookings.map((booking) => {
              const displayStatus = bookingDisplayStatus(booking);
              const next = nextBookingAction(booking);
              const inHouseRoomCount =
                booking.rooms.filter(roomHasActiveStay).length;
              const bookedRoomCount = booking.rooms.filter(
                (room) => room.lineStatus !== "CANCELLED",
              ).length;
              const activeRooms = booking.rooms.filter(isActiveReservationRoom);
              const displayRooms = activeRooms.length
                ? activeRooms
                : booking.rooms;
              const periods = Array.from(
                new Set(
                  displayRooms.map((room) =>
                    stayDates(room.checkInDate, room.checkoutDate),
                  ),
                ),
              );
              return (
                <div
                  className={frontOffice.record}
                  data-selected={selected?.id === booking.id}
                  key={booking.id}
                  role="row"
                >
                  <div className={frontOffice.guest} role="cell">
                    <strong>{booking.bookerName}</strong>
                    <small>
                      {booking.bookingCode}
                      {booking.bookingPlatform ? ` · ${bookingPlatformLabels[booking.bookingPlatform]}` : ""}
                    </small>
                  </div>
                  <div className={frontOffice.stay} role="cell">
                    <small className={frontOffice.mobileLabel}>Menginap</small>
                    <strong>{periods[0] ?? "—"}</strong>
                    <small>
                      {displayRooms.length} kamar
                      {periods.length > 1 ? " · Tanggal berbeda" : ""}
                    </small>
                    {displayRooms.length ? (
                      <small>
                        {displayRooms.map((room) => room.roomNumber ? `Kamar ${room.roomNumber}` : "Belum dialokasikan").join(" · ")}
                      </small>
                    ) : null}
                  </div>
                  <div className={frontOffice.payment} role="cell">
                    <small className={frontOffice.mobileLabel}>
                      Pembayaran
                    </small>
                    <strong
                      data-outstanding={
                        !bookingClosed(booking) &&
                        Number(booking.folioBalanceIdr) > 0.5
                      }
                    >
                      {balanceSummary(booking)}
                    </strong>
                    {bookingClosed(booking) ? (
                      <small>
                        {booking.status === "CANCELLED"
                          ? "Booking dibatalkan"
                          : "Booking kedaluwarsa"}
                      </small>
                    ) : booking.bookingPlatform ? (
                      <small>
                        {booking.platformDealTotalIdr != null
                          ? `Deal ${formatIdr(booking.platformDealTotalIdr)}`
                          : "Harga deal belum dicatat"}
                      </small>
                    ) : booking.folioId ? (
                      <small>
                        Total {formatIdr(booking.folioChargeTotalIdr)}
                      </small>
                    ) : null}
                  </div>
                  <div className={frontOffice.status} role="cell">
                    <span
                      className={frontOffice.badge}
                      data-status={displayStatus}
                    >
                      {bookingStatusLabel(displayStatus)}
                      {displayStatus === "CHECKED_IN" &&
                      inHouseRoomCount < bookedRoomCount
                        ? ` · ${inHouseRoomCount} dari ${bookedRoomCount} kamar`
                        : ""}
                    </span>
                  </div>
                  <div className={frontOffice.rowAction} role="cell">
                    {next ? (
                      <button
                        aria-label={`${next.label} untuk ${booking.bookingCode}`}
                        className={settings.primary}
                        onClick={() => {
                          setSelectedId(booking.id);
                          setSection(next.section === "payment" ? "payment" : "stay");
                          if (next.section === "payment") {
                            window.requestAnimationFrame(() => detail.current?.focus());
                          } else {
                            onOpenOperation(next.section, booking, next.room);
                          }
                        }}
                        type="button"
                      >
                        {next.label}
                      </button>
                    ) : null}
                    <button
                      aria-expanded={selected?.id === booking.id}
                      aria-label={`Lihat detail ${booking.bookingCode} · ${booking.bookerName}`}
                      className={settings.quiet}
                      onClick={() => {
                        setSelectedId(booking.id);
                        setSection("stay");
                        window.requestAnimationFrame(() =>
                          detail.current?.focus(),
                        );
                      }}
                      ref={(button) => {
                        if (button)
                          detailButtons.current.set(booking.id, button);
                        else detailButtons.current.delete(booking.id);
                      }}
                      type="button"
                    >
                      Lihat detail
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        ) : null}
        <PaginationControls
          onPageChange={(page) => updateQuery({ page })}
          onPageSizeChange={(pageSize) => updateQuery({ pageSize })}
          pageSizes={[20, 50, 100]}
          pagination={pagination}
        />
      </section>
      {selected ? (
        <aside
          aria-labelledby="booking-detail-heading"
          className={frontOffice.inspector}
          onKeyDown={(event) => {
            if (
              event.key === "Escape" &&
              !event.defaultPrevented &&
              !cancellingId
            )
              closeDetails();
          }}
          ref={detail}
          tabIndex={-1}
        >
          <div className={frontOffice.inspectorHeader}>
            <div>
              <h2 id="booking-detail-heading">Detail booking</h2>
              <span>{selected.bookingCode}</span>
            </div>
            <button
              aria-label="Tutup detail"
              className={settings.secondary}
              onClick={closeDetails}
              type="button"
            >
              ×
            </button>
          </div>
          <div className={frontOffice.inspectorBody}>
            <div className={frontOffice.identity}>
              <strong>{selected.bookerName}</strong>
              {selected.bookerEmail ? <span>{selected.bookerEmail}</span> : null}
              {selected.bookingPlatform ? (
                <span>
                  {bookingPlatformLabels[selected.bookingPlatform]}
                  {selected.platformReference ? ` · ${selected.platformReference}` : ""}
                </span>
              ) : null}
              <span
                className={frontOffice.badge}
                data-status={selectedDisplayStatus}
              >
                {bookingStatusLabel(selectedDisplayStatus)}
              </span>
            </div>
            <div
              aria-label="Bagian detail booking"
              className={frontOffice.detailTabs}
              role="group"
            >
              {(
                [
                  ["stay", "Check-in & Kamar"],
                  ["folio", "Tagihan"],
                  ["payment", "Pembayaran"],
                ] as const
              ).map(([key, label]) => (
                <button
                  aria-controls="booking-detail-panel"
                  aria-pressed={key === section}
                  className={settings.secondary}
                  key={key}
                  onClick={() => setSection(key)}
                  type="button"
                >
                  {label}
                </button>
              ))}
            </div>
            <div className={frontOffice.detailPanel} id="booking-detail-panel">
              {section === "stay" ? (
                <BookingRooms
                  booking={selected}
                  roomMaster={roomMaster}
                  onOpen={onOpenOperation}
                />
              ) : null}
              {section === "folio" ? (
                <BookingBill
                  booking={selected}
                  key={selected.id}
                  onOpen={onOpenOperation}
                  onPayment={() => setSection("payment")}
                  revision={revision}
                />
              ) : null}
              {section === "payment" ? (
                <BookingPayments
                  booking={selected}
                  key={selected.id}
                  onChanged={onChanged}
                  paymentInstructions={paymentInstructions}
                  revision={revision}
                  setNotice={setNotice}
                />
              ) : null}
            </div>
            {selectedHasActiveStay ? (
              <div className={frontOffice.detailFooter}>
                <p>
                  Tamu sudah check-in. Tinjau tagihan, lalu proses checkout di
                  Check-in &amp; Kamar.
                </p>
              </div>
            ) : ["DRAFT", "ON_HOLD", "CONFIRMED"].includes(selected.status) ? (
              <div className={frontOffice.detailFooter}>
                <button
                  className={settings.quiet}
                  onClick={() => {
                    setCancelReason("");
                    setCancellingId(selected.id);
                  }}
                  type="button"
                >
                  Batalkan booking
                </button>
              </div>
            ) : null}
          </div>
        </aside>
      ) : null}
      <ReasonDialog
        confirmLabel="Batalkan booking"
        description={
          selected?.bookingPlatform
            ? "Tangani pembatalan dan refund biaya kamar melalui platform terkait. Tangani pesanan POS secara terpisah."
            : "Jika pembayaran sudah diterima, proses refund secara manual sesuai kebijakan. Tangani pesanan POS secara terpisah."
        }
        label="Alasan pembatalan"
        onCancel={() => {
          setCancellingId("");
          setCancelReason("");
        }}
        onChange={setCancelReason}
        onConfirm={() => void cancel()}
        open={Boolean(cancellingId)}
        title="Batalkan booking?"
        value={cancelReason}
      />
    </div>
  );
}

function BookingRooms({
  booking,
  roomMaster,
  onOpen,
}: {
  booking: Booking;
  roomMaster: RoomMaster;
  onOpen: (section: BookingSection, booking: Booking, room?: RoomLine) => void;
}) {
  return (
    <div className={frontOffice.detailStack}>
      <h3>Kamar dalam booking</h3>
      {booking.rooms.length ? (
        booking.rooms.map((room) => {
          const type = roomMaster.roomTypes.find(
            (item) => item.roomTypeId === room.roomTypeId,
          );
          const canManage =
            isActiveReservationRoom(room) &&
            !["CANCELLED", "COMPLETED", "EXPIRED"].includes(booking.status);
          return (
            <div className={frontOffice.room} key={room.reservationRoomId}>
              <strong>{type?.nameId ?? type?.code ?? "Kamar"}</strong>
              <span>{stayDates(room.checkInDate, room.checkoutDate)}</span>
              <span>
                {room.roomNumber
                  ? `Kamar ${room.roomNumber}`
                  : "Nomor kamar belum dialokasikan"}
              </span>
              {room.stayStatus ? (
                <span>Status inap · {human(room.stayStatus)}</span>
              ) : null}
              {canManage ? (
                <button
                  className={settings.secondary}
                  onClick={() => onOpen(room.roomUnitId ? "stay" : "allocation", booking, room)}
                  type="button"
                >
                  {room.roomNumber ? "Kelola masa inap" : "Alokasikan kamar"}
                </button>
              ) : null}
            </div>
          );
        })
      ) : (
        <p>Belum ada kamar di booking ini.</p>
      )}
    </div>
  );
}

type FolioEntry = {
  id: string;
  category: string;
  description: string;
  entryType: string;
  totalAmountIdr: string;
};

function useBookingDetail<T>(url: string | null, revision: number) {
  const [result, setResult] = useState<{
    url: string;
    revision: number;
    data?: T;
    error?: boolean;
  }>();
  useEffect(() => {
    if (!url) return;
    const controller = new AbortController();
    void fetch(url, { cache: "no-store", signal: controller.signal })
      .then(async (response) => {
        if (!response.ok) throw new Error("Data booking gagal dimuat.");
        const data = (await response.json()) as T;
        if (!controller.signal.aborted) setResult({ url, revision, data });
      })
      .catch(() => {
        if (!controller.signal.aborted)
          setResult({ url, revision, error: true });
      });
    return () => controller.abort();
  }, [url, revision]);
  return result?.url === url && result.revision === revision
    ? result
    : undefined;
}

function BookingBill({
  booking,
  onOpen,
  onPayment,
  revision,
}: {
  booking: Booking;
  onOpen: (section: BookingSection, booking: Booking) => void;
  onPayment: () => void;
  revision: number;
}) {
  const result = useBookingDetail<{
    entries: FolioEntry[];
    balanceIdr: number;
  }>(
    booking.folioId
      ? `/api/staff/folios?folioId=${encodeURIComponent(booking.folioId)}`
      : null,
    revision,
  );
  if (bookingClosed(booking)) {
    const paid = Number(booking.verifiedPaymentIdr ?? 0);
    return (
      <div className={frontOffice.detailStack}>
        <h3>Tagihan</h3>
        <p>
          {booking.status === "CANCELLED"
            ? "Booking ini dibatalkan, jadi tidak ada tagihan yang perlu dibayar."
            : "Batas pembayaran booking ini sudah lewat, jadi tidak ada tagihan yang perlu dibayar."}
        </p>
        {paid >= 0.5 ? (
          <>
            <dl className={frontOffice.amounts}>
              <div>
                <dt>Pembayaran yang sudah diterima</dt>
                <dd>{formatIdr(paid)}</dd>
              </div>
            </dl>
            <p>
              Selesaikan pengembalian dana sesuai kebijakan pembatalan, lalu
              catat di dokumen booking.
            </p>
            <div className={frontOffice.actions}>
              <button
                className={settings.secondary}
                onClick={() => onOpen("folio", booking)}
                type="button"
              >
                Kelola dokumen
              </button>
            </div>
          </>
        ) : null}
      </div>
    );
  }
  if (!booking.folioId) return <p>Tagihan booking belum tersedia.</p>;
  const charges = result?.data?.entries.filter(
    (entry) =>
      !["PAYMENT", "PAYMENT_REVERSAL", "REFUND"].includes(entry.category),
  );
  const balance = Number(result?.data?.balanceIdr ?? booking.folioBalanceIdr);

  return (
    <div className={frontOffice.detailStack}>
      <h3>Rincian tagihan</h3>
      {booking.bookingPlatform ? (
        <p>
          Biaya kamar dibayar via {bookingPlatformLabels[booking.bookingPlatform]}.
          {booking.platformDealTotalIdr != null
            ? ` Harga deal ${formatIdr(booking.platformDealTotalIdr)}.`
            : ""}
        </p>
      ) : null}
      {result?.error ? (
        <p role="status">
          Rincian tagihan gagal dimuat. Gunakan Perbarui data untuk mencoba
          lagi.
        </p>
      ) : null}
      {!result ? <p role="status">Memuat rincian tagihan…</p> : null}
      {charges?.length === 0 ? <p>Belum ada biaya tercatat.</p> : null}
      {charges?.length ? (
        <dl className={frontOffice.amounts}>
          {charges.map((charge) => (
            <div key={charge.id}>
              <dt>{charge.description}</dt>
              <dd>
                {formatIdr(
                  Number(charge.totalAmountIdr) *
                    (charge.entryType === "DEBIT" ? 1 : -1),
                )}
              </dd>
            </div>
          ))}
        </dl>
      ) : null}
      <dl className={frontOffice.amounts}>
        <div>
          <dt>Total tagihan</dt>
          <dd>{formatIdr(booking.folioChargeTotalIdr)}</dd>
        </div>
        <div>
          <dt>Pembayaran terverifikasi</dt>
          <dd>{formatIdr(booking.verifiedPaymentIdr)}</dd>
        </div>
        <div>
          <dt>{balance < 0 ? "Kelebihan bayar" : "Sisa pembayaran"}</dt>
          <dd>{formatIdr(Math.abs(balance))}</dd>
        </div>
      </dl>
      <div className={frontOffice.actions}>
        {balance > 0 && !["CANCELLED", "EXPIRED"].includes(booking.status) ? (
          <button
            className={settings.primary}
            onClick={onPayment}
            type="button"
          >
            Buka pembayaran
          </button>
        ) : null}
        <button
          className={settings.secondary}
          onClick={() => onOpen("folio", booking)}
          type="button"
        >
          Kelola dokumen
        </button>
      </div>
    </div>
  );
}

function BookingPayments({
  booking,
  onChanged,
  paymentInstructions,
  revision,
  setNotice,
}: {
  booking: Booking;
  onChanged: () => Promise<void>;
  paymentInstructions: Commercial["paymentInstructions"];
  revision: number;
  setNotice: (notice: Notice) => void;
}) {
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(20);
  const result = useBookingDetail<{
    payments: Payment[];
    pagination: PaginationMeta;
  }>(
    booking.folioId
      ? `/api/staff/payments?folioId=${encodeURIComponent(booking.folioId)}&page=${page}&pageSize=${pageSize}`
      : null,
    revision,
  );
  const pendingPayments = useBookingDetail<{ payments: Payment[] }>(
    booking.folioId
      ? `/api/staff/payments?folioId=${encodeURIComponent(booking.folioId)}&status=PENDING_VERIFICATION`
      : null,
    revision,
  );
  const [verifyingPayment, setVerifyingPayment] = useState("");
  const [verificationNotice, setVerificationNotice] = useState<Notice>(null);
  async function verifyExisting(paymentId: string) {
    if (verifyingPayment) return;
    setVerifyingPayment(paymentId);
    setVerificationNotice(null);
    try {
      await mutate("/api/staff/payments", {
        action: "REVIEW",
        paymentId,
        decision: "VERIFY",
        reason: "Dana diterima dan diverifikasi oleh staf",
      });
      await onChanged();
      setVerificationNotice({ tone: "success", message: "Pembayaran terverifikasi." });
    } catch (error) {
      setVerificationNotice({
        tone: "error",
        message: error instanceof Error ? error.message : "Verifikasi pembayaran gagal.",
      });
    } finally {
      setVerifyingPayment("");
    }
  }
  if (!booking.folioId) return <p>Tagihan booking belum tersedia.</p>;
  return (
    <div className={frontOffice.detailStack}>
      <strong>{balanceSummary(booking)}</strong>
      {verificationNotice ? (
        <p className={frontOffice.paymentNotice} data-tone={verificationNotice.tone} role={verificationNotice.tone === "error" ? "alert" : "status"}>
          {verificationNotice.message}
        </p>
      ) : null}
      {!bookingClosed(booking) && !pendingPayments ? (
        <p role="status">Memeriksa pembayaran yang sudah tercatat…</p>
      ) : null}
      {!bookingClosed(booking) && pendingPayments?.error ? (
        <p role="status">Pembayaran belum dapat dimuat. Gunakan Perbarui data untuk mencoba lagi.</p>
      ) : null}
      {!bookingClosed(booking) && pendingPayments?.data?.payments.length ? (
        <section className={frontOffice.detailStack}>
          <h3>Pembayaran menunggu verifikasi</h3>
          <p>Cocokkan nominal dengan dana yang diterima.</p>
          {pendingPayments.data.payments.map((payment) => (
            <div className={styles.paymentReviewRow} key={payment.id}>
              <div>
                <strong>{payment.paymentCode}</strong>
                <small>{paymentMethodLabel(payment.method)} · {formatIdr(payment.amountIdr)}</small>
              </div>
              <button
                className={settings.primary}
                disabled={Boolean(verifyingPayment)}
                onClick={() => void verifyExisting(payment.id)}
                type="button"
              >
                {verifyingPayment === payment.id ? "Memverifikasi…" : "Verifikasi pembayaran"}
              </button>
            </div>
          ))}
        </section>
      ) : null}
      {!bookingClosed(booking) && pendingPayments?.data?.payments.length === 0 &&
      Number(booking.folioBalanceIdr) > 0 ? (
        <PaymentRecordForm
          booking={booking}
          onChanged={onChanged}
          paymentInstructions={paymentInstructions}
          setNotice={setNotice}
        />
      ) : null}
      <h3>Riwayat pembayaran</h3>
      {!result ? (
        <p role="status">Memuat pembayaran…</p>
      ) : result.error ? (
        <p role="status">
          Riwayat pembayaran gagal dimuat. Gunakan Perbarui data untuk mencoba
          lagi.
        </p>
      ) : result.data?.payments.length ? (
        <>
          <dl className={frontOffice.amounts}>
            {result.data.payments.map((payment) => (
              <div key={payment.id}>
                <dt>
                  {payment.paymentCode}
                  <small>
                    {paymentMethodLabel(payment.method)}
                    {" · "}
                    {paymentStatusLabels[payment.status] ??
                      human(payment.status)}
                  </small>
                </dt>
                <dd>{formatIdr(payment.amountIdr)}</dd>
              </div>
            ))}
          </dl>
          <PaginationControls
            onPageChange={setPage}
            onPageSizeChange={(size) => {
              setPage(1);
              setPageSize(size);
            }}
            pageSizes={[20, 50, 100]}
            pagination={result.data.pagination}
          />
        </>
      ) : (
        <p>Belum ada pembayaran tercatat.</p>
      )}
    </div>
  );
}

function PaymentRecordForm({
  booking,
  initialBooking,
  bookings = [],
  paymentInstructions,
  onChanged,
  setNotice,
}: {
  booking?: Booking;
  initialBooking?: Booking;
  bookings?: Booking[];
  paymentInstructions: Commercial["paymentInstructions"];
  onChanged: () => Promise<void>;
  setNotice: (notice: Notice) => void;
}) {
  const [reservationId, setReservationId] = useState(initialBooking?.id ?? "");
  const initialBalance = Number(
    (booking ?? initialBooking)?.folioBalanceIdr ?? 0,
  );
  const [amount, setAmount] = useState(
    initialBalance > 0 ? String(Math.round(initialBalance)) : "",
  );
  const [method, setMethod] = useState("BANK_TRANSFER");
  const [paymentInstructionVersionId, setPaymentInstructionVersionId] =
    useState("");
  const needsDestination = method === "BANK_TRANSFER" || method === "QRIS";
  const destinations = paymentInstructions.filter((instruction) =>
    method === "QRIS"
      ? instruction.method === "QRIS"
      : instruction.method !== "QRIS",
  );
  // One destination of the chosen kind is picked for the staff member; a
  // choice that belongs to the other method never carries over.
  const destinationId =
    destinations.length === 1
      ? destinations[0].paymentInstructionVersionId
      : destinations.some(
            (instruction) =>
              instruction.paymentInstructionVersionId ===
              paymentInstructionVersionId,
          )
        ? paymentInstructionVersionId
        : "";
  const [reference, setReference] = useState("");
  const [notes, setNotes] = useState("");
  const pending = useRef(false);
  const paymentAttempt = useRef<{
    signature: string;
    key: string;
    receivedAt: string;
  } | null>(null);
  const [busy, setBusy] = useState(false);
  const [localNotice, setLocalNotice] = useState<Notice>(null);
  const notify = booking ? setLocalNotice : setNotice;
  async function record(event: React.FormEvent) {
    event.preventDefault();
    const target = booking?.id ?? reservationId;
    if (pending.current) return;
    if (
      !target ||
      !Number.isSafeInteger(Number(amount)) ||
      Number(amount) < 1
    ) {
      notify({
        tone: "error",
        message: booking
          ? "Isi nominal pembayaran yang valid."
          : "Pilih booking dan isi nominal pembayaran yang valid.",
      });
      return;
    }
    if (needsDestination && !destinationId) {
      notify({
        tone: "error",
        message:
          method === "QRIS"
            ? "Pilih QRIS KOOKA yang menerima pembayaran."
            : "Pilih rekening KOOKA yang menerima transfer.",
      });
      return;
    }
    pending.current = true;
    setBusy(true);
    try {
      const body = {
        action: "RECORD_AND_VERIFY",
        reservationId: target,
        amountIdr: Number(amount),
        method,
        paymentInstructionVersionId: needsDestination ? destinationId : null,
        reference: reference || null,
        notes: notes || null,
      };
      const signature = JSON.stringify(body);
      if (paymentAttempt.current?.signature !== signature) {
        paymentAttempt.current = {
          signature,
          key: idempotencyKey("verify-payment"),
          receivedAt: new Date().toISOString(),
        };
      }
      const { key, receivedAt } = paymentAttempt.current;
      await mutate("/api/staff/payments", { ...body, receivedAt }, key);
      paymentAttempt.current = null;
      notify({
        tone: "success",
        message: "Pembayaran sudah dicatat dan terverifikasi.",
      });
      setAmount("");
      setReference("");
      setNotes("");
      await onChanged();
    } catch (error) {
      notify({
        tone: "error",
        message:
          error instanceof Error ? error.message : "Verifikasi pembayaran gagal.",
      });
    } finally {
      pending.current = false;
      setBusy(false);
    }
  }
  const referenceField = (
    <label>
      Referensi
      <input
        value={reference}
        onChange={(event) => setReference(event.target.value)}
      />
    </label>
  );
  const notesField = (
    <label>
      Catatan
      <textarea
        value={notes}
        onChange={(event) => setNotes(event.target.value)}
      />
    </label>
  );
  return (
    <form
      className={booking ? frontOffice.paymentForm : styles.staffForm}
      onSubmit={record}
    >
      {!booking ? (
        <div className={styles.fieldGroup}>
          <span>Booking</span>
          <KookaSelect
            ariaLabel="Booking untuk pembayaran"
            onChange={(value) => {
              setReservationId(value);
              const booking = bookings.find((item) => item.id === value);
              if (booking && Number(booking.folioBalanceIdr) > 0)
                setAmount(String(Math.round(Number(booking.folioBalanceIdr))));
              else setAmount("");
            }}
            options={bookings
              .filter(
                (booking) => !["CANCELLED", "EXPIRED"].includes(booking.status),
              )
              .map((booking) => ({
                value: booking.id,
                label: `${booking.bookingCode} — ${booking.bookerName}`,
                description: `${human(booking.status)} · Saldo ${formatIdr(booking.folioBalanceIdr)}`,
              }))}
            placeholder="Pilih booking"
            value={reservationId}
          />
        </div>
      ) : null}
      <div className={booking ? frontOffice.paymentFields : styles.formGrid}>
        <label>
          Nominal IDR
          <MoneyInput
            ariaLabel="Nominal pembayaran IDR"
            className={booking ? frontOffice.paymentAmount : undefined}
            onChange={setAmount}
            required
            value={amount}
          />
        </label>
        <div className={styles.fieldGroup}>
          <span>Metode</span>
          <KookaSelect
            ariaLabel="Metode pembayaran manual"
            onChange={setMethod}
            options={paymentMethods}
            value={method}
          />
        </div>
        {needsDestination ? (
          <div className={styles.fieldGroup}>
            <span>{method === "QRIS" ? "QRIS penerima" : "Rekening penerima"}</span>
            {destinations.length ? (
              <KookaSelect
                ariaLabel={
                  method === "QRIS"
                    ? "QRIS KOOKA penerima pembayaran"
                    : "Rekening KOOKA penerima transfer"
                }
                onChange={setPaymentInstructionVersionId}
                options={destinations.map((instruction) => ({
                  value: instruction.paymentInstructionVersionId,
                  label:
                    method === "QRIS"
                      ? instruction.accountHolder
                      : instruction.bankName,
                  description:
                    method === "QRIS"
                      ? "QRIS, semua bank dan e-wallet"
                      : `${instruction.accountHolder}, rekening berakhir ${instruction.accountNumberLast4}`,
                }))}
                placeholder={
                  method === "QRIS" ? "Pilih QRIS" : "Pilih rekening penerima"
                }
                value={destinationId}
              />
            ) : (
              <small>
                {method === "QRIS"
                  ? "Belum ada QRIS aktif. Tambahkan di Pengaturan → Harga & pembayaran → Metode pembayaran."
                  : "Belum ada rekening transfer aktif."}
              </small>
            )}
          </div>
        ) : null}
        {!booking ? referenceField : null}
      </div>
      {booking ? (
        <details className={frontOffice.paymentNotes}>
          <summary>Referensi dan catatan</summary>
          <div className={frontOffice.paymentFields}>
            {referenceField}
            {notesField}
          </div>
        </details>
      ) : (
        notesField
      )}
      <p className={styles.formHint}>Cocokkan nominal dan metode dengan dana yang benar-benar diterima.</p>
      <button
        className={booking ? settings.primary : styles.primaryButton}
        disabled={busy}
        type="submit"
      >
        {busy ? "Memverifikasi…" : "Verifikasi pembayaran"}
      </button>
      {booking && localNotice ? (
        <p
          className={frontOffice.paymentNotice}
          data-tone={localNotice.tone}
          role={localNotice.tone === "error" ? "alert" : "status"}
        >
          {localNotice.message}
        </p>
      ) : null}
    </form>
  );
}

function PaymentPanel({
  bookings,
  initialBooking,
  paymentInstructions,
  loadPaymentPage,
  paymentPagination,
  paymentRows,
  payments,
  setNotice,
  onChanged,
}: {
  bookings: Booking[];
  initialBooking?: Booking;
  paymentInstructions: Commercial["paymentInstructions"];
  loadPaymentPage: (
    page: number,
    pageSize: number,
    search?: string,
    status?: string,
  ) => Promise<void>;
  paymentPagination: PaginationMeta;
  paymentRows: Payment[];
  payments: Payment[];
  setNotice: (notice: Notice) => void;
  onChanged: () => Promise<void>;
}) {
  const [reviewTarget, setReviewTarget] = useState<{
    paymentId: string;
    decision: "VERIFY" | "REJECT";
  } | null>(null);
  const [reviewReason, setReviewReason] = useState("");
  const [historySearch, setHistorySearch] = useState("");
  const [historyStatus, setHistoryStatus] = useState("ALL");
  const refreshHistory = async (page: number, pageSize: number) => {
    try {
      await loadPaymentPage(
        page,
        pageSize,
        historySearch.trim(),
        historyStatus,
      );
    } catch (error) {
      setNotice({
        tone: "error",
        message:
          error instanceof Error
            ? error.message
            : "Riwayat pembayaran gagal dimuat.",
      });
    }
  };
  async function review() {
    if (!reviewTarget || reviewReason.trim().length < 3) return;
    try {
      await mutate("/api/staff/payments", {
        action: "REVIEW",
        paymentId: reviewTarget.paymentId,
        decision: reviewTarget.decision,
        reason: reviewReason.trim(),
      });
      setNotice({
        tone: "success",
        message:
          reviewTarget.decision === "VERIFY"
            ? "Pembayaran terverifikasi."
            : "Pembayaran ditolak.",
      });
      setReviewTarget(null);
      setReviewReason("");
      await onChanged();
    } catch (error) {
      setNotice({
        tone: "error",
        message:
          error instanceof Error ? error.message : "Review pembayaran gagal.",
      });
    }
  }
  return (
    <div className={styles.actionGrid}>
      <section className={styles.formCard}>
        <div className={styles.panelHeader}>
          <h2>Verifikasi pembayaran</h2>
        </div>
        <PaymentRecordForm
          bookings={bookings}
          initialBooking={initialBooking}
          onChanged={onChanged}
          paymentInstructions={paymentInstructions}
          setNotice={setNotice}
        />
      </section>
      <section className={styles.panel}>
        <div className={styles.panelHeader}>
          <h2>Pembayaran menunggu verifikasi</h2>
          <span className={styles.countPill}>
            {
              payments.filter(
                (payment) => payment.status === "PENDING_VERIFICATION",
              ).length
            }
          </span>
        </div>
        <div className={styles.queueList}>
          {payments
            .filter((payment) => payment.status === "PENDING_VERIFICATION")
            .map((payment) => (
              <div className={styles.paymentReviewRow} key={payment.id}>
                <div>
                  <strong>
                    {payment.paymentCode} · {payment.bookingCode}
                  </strong>
                  <small>
                    {payment.bookerName} · {paymentMethodLabel(payment.method)}
                  </small>
                </div>
                <strong>{formatIdr(payment.amountIdr)}</strong>
                <div>
                  <button
                    className={styles.secondaryButton}
                    onClick={() => {
                      setReviewReason("");
                      setReviewTarget({
                        paymentId: payment.id,
                        decision: "REJECT",
                      });
                    }}
                    type="button"
                  >
                    Tolak
                  </button>
                  <button
                    className={styles.primaryButton}
                    onClick={() => {
                      setReviewReason("");
                      setReviewTarget({
                        paymentId: payment.id,
                        decision: "VERIFY",
                      });
                    }}
                    type="button"
                  >
                    Verifikasi
                  </button>
                </div>
              </div>
            ))}
        </div>
      </section>
      <section className={`${styles.panel} ${styles.actionGridWide}`}>
        <div className={styles.panelHeader}>
          <h2>Riwayat pembayaran</h2>
          <span className={styles.countPill}>
            {paymentPagination.totalItems}
          </span>
        </div>
        <form
          className={styles.historyFilters}
          onSubmit={(event) => {
            event.preventDefault();
            void refreshHistory(1, paymentPagination.pageSize);
          }}
        >
          <input
            aria-label="Cari pembayaran"
            onChange={(event) => setHistorySearch(event.target.value)}
            placeholder="Cari kode pembayaran, booking, atau tamu"
            type="search"
            value={historySearch}
          />
          <KookaSelect
            ariaLabel="Filter status pembayaran"
            onChange={setHistoryStatus}
            options={[
              { value: "ALL", label: "Semua status" },
              {
                value: "PENDING_VERIFICATION",
                label: "Menunggu verifikasi",
              },
              { value: "VERIFIED", label: "Terverifikasi" },
              { value: "REJECTED", label: "Ditolak" },
              { value: "VOIDED", label: "Dibatalkan" },
            ]}
            value={historyStatus}
          />
          <button className={styles.secondaryButton} type="submit">
            Terapkan
          </button>
        </form>
        <div className={styles.tableWrap}>
          <table className={styles.workTable}>
            <thead>
              <tr>
                <th>Kode / booking</th>
                <th>Tamu</th>
                <th>Nominal</th>
                <th>Metode</th>
                <th>Status</th>
              </tr>
            </thead>
            <tbody>
              {paymentRows.map((payment) => (
                <tr key={payment.id}>
                  <td>
                    <strong>{payment.paymentCode}</strong>
                    <br />
                    <small>{payment.bookingCode}</small>
                  </td>
                  <td>{payment.bookerName}</td>
                  <td>{formatIdr(payment.amountIdr)}</td>
                  <td>{paymentMethodLabel(payment.method)}</td>
                  <td>
                    <span className={styles.statusPill}>
                      {human(payment.status)}
                    </span>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <PaginationControls
          onPageChange={(page) =>
            void refreshHistory(page, paymentPagination.pageSize)
          }
          onPageSizeChange={(pageSize) => void refreshHistory(1, pageSize)}
          pageSizes={[20, 50, 100]}
          pagination={paymentPagination}
        />
      </section>
      <ReasonDialog
        confirmLabel={
          reviewTarget?.decision === "VERIFY"
            ? "Verifikasi pembayaran"
            : "Tolak pembayaran"
        }
        description="Catatan ini akan menjadi bagian dari riwayat verifikasi pembayaran."
        label={
          reviewTarget?.decision === "VERIFY"
            ? "Catatan verifikasi"
            : "Alasan penolakan"
        }
        onCancel={() => {
          setReviewTarget(null);
          setReviewReason("");
        }}
        onChange={setReviewReason}
        onConfirm={() => void review()}
        open={Boolean(reviewTarget)}
        title={
          reviewTarget?.decision === "VERIFY"
            ? "Verifikasi pembayaran?"
            : "Tolak pembayaran?"
        }
        value={reviewReason}
      />
    </div>
  );
}

function StayPanel({
  initialReservationRoomId,
  initialStayAction,
  stays,
  roomMaster,
  setNotice,
  onChanged,
  onOpenPayment,
  onOpenAllocation,
}: {
  initialReservationRoomId: string;
  initialStayAction: string;
  stays: Array<{ booking: Booking; room: RoomLine }>;
  roomMaster: RoomMaster;
  setNotice: (notice: Notice) => void;
  onChanged: () => Promise<void>;
  onOpenPayment: (booking: Booking) => void;
  onOpenAllocation: (booking: Booking, room: RoomLine) => void;
}) {
  const [reservationRoomId, setReservationRoomId] = useState(
    initialReservationRoomId,
  );
  const [action, setAction] = useState(
    ["CHECK_OUT", "MARK_NO_SHOW", "RELEASE_NO_SHOW"].includes(initialStayAction)
      ? initialStayAction
      : "MARK_DUE_IN",
  );
  const [wizardOpen, setWizardOpen] = useState(
    Boolean(initialReservationRoomId) && initialStayAction === "CHECK_IN",
  );
  const [stayReason, setStayReason] = useState("");
  const [moveRoomUnitId, setMoveRoomUnitId] = useState("");
  const [moveReason, setMoveReason] = useState("");
  const [maintenanceRoomUnitId, setMaintenanceRoomUnitId] = useState("");
  const [maintenanceReason, setMaintenanceReason] = useState("");
  const [priceTreatment, setPriceTreatment] = useState("NO_CHANGE");
  const [adjustment, setAdjustment] = useState("0");
  const [blockDialogOpen, setBlockDialogOpen] = useState(false);
  const [blockStartsOn, setBlockStartsOn] = useState(toJakartaDateString());
  const [blockEndsOn, setBlockEndsOn] = useState(
    nextDate(toJakartaDateString()),
  );
  const selected = stays.find(
    ({ room }) => room.reservationRoomId === reservationRoomId,
  );
  const selectedRoomStayId = selected?.room.roomStayId ?? "";
  const selectedRoomType = roomMaster.roomTypes.find(
    (roomType) => roomType.roomTypeId === selected?.room.roomTypeId,
  );
  const selectedRoomUnit = roomMaster.roomUnits.find(
    (roomUnit) => roomUnit.id === selected?.room.roomUnitId,
  );
  const jakartaToday = toJakartaDateString();
  const moveEffectiveOn =
    selected?.room.checkInDate && selected.room.checkInDate > jakartaToday
      ? selected.room.checkInDate
      : jakartaToday;
  const moveRooms = assignableRooms(
    roomMaster,
    selected?.room.roomTypeId,
    moveEffectiveOn,
    selected?.room.checkoutDate,
  );
  const canStartCheckIn =
    Boolean(selectedRoomUnit) &&
    ["", "NOT_STARTED", "DUE_IN", "NO_SHOW"].includes(
      selected?.room.stayStatus ?? "",
    );
  async function transition(event: React.FormEvent) {
    event.preventDefault();
    if (!selectedRoomStayId) return;
    try {
      await mutate("/api/staff/stays", {
        action,
        roomStayId: selectedRoomStayId,
        reason: reasonOrDefault(
          stayReason,
          `${stayActionLabels[action] ?? "Perubahan status"} oleh Front Office`,
        ),
        overrideReadiness: false,
        departureOutcome: action === "CHECK_OUT" ? "CLEARED" : undefined,
      });
      setNotice({
        tone: "success",
        message: "Status masa inap berhasil diperbarui.",
      });
      await onChanged();
    } catch (error) {
      setNotice({
        tone: "error",
        message:
          error instanceof Error ? error.message : "Status gagal diperbarui.",
      });
    }
  }
  async function move(event: React.FormEvent) {
    event.preventDefault();
    if (!selectedRoomStayId) return;
    try {
      await mutate("/api/staff/room-board", {
        action: "MOVE",
        roomStayId: selectedRoomStayId,
        toRoomUnitId: moveRoomUnitId,
        effectiveOn: moveEffectiveOn,
        reason: reasonOrDefault(moveReason, "Pindah kamar oleh Front Office"),
        priceTreatment,
        priceAdjustmentIdr: Number(adjustment),
        incidentalNoCharge: priceTreatment === "NO_CHANGE",
      });
      setNotice({
        tone: "success",
        message: "Perpindahan kamar dan perlakuan harga berhasil dicatat.",
      });
      await onChanged();
    } catch (error) {
      setNotice({
        tone: "error",
        message: error instanceof Error ? error.message : "Pindah kamar gagal.",
      });
    }
  }
  async function blockRoomUnit() {
    if (!maintenanceRoomUnitId || blockEndsOn <= blockStartsOn) return;
    try {
      await mutate("/api/staff/room-board", {
        action: "BLOCK",
        roomUnitId: maintenanceRoomUnitId,
        blockType: "MAINTENANCE",
        startsOn: blockStartsOn,
        endsOn: blockEndsOn,
        reason: reasonOrDefault(maintenanceReason, "Maintenance kamar"),
      });
      setBlockDialogOpen(false);
      setNotice({
        tone: "success",
        message: "Kamar diblokir dari inventory pada periode yang dipilih.",
      });
      await onChanged();
    } catch (error) {
      setNotice({
        tone: "error",
        message: error instanceof Error ? error.message : "Blokir kamar gagal.",
      });
    }
  }
  return (
    <div className={`${styles.actionGrid} ${styles.stayActionGrid}`}>
      <section className={`${styles.formCard} ${styles.actionGridWide}`}>
        <div className={styles.panelHeader}>
          <h2>Pilih masa inap</h2>
        </div>
        <div className={styles.staffForm}>
          <div className={styles.fieldGroup}>
            <span>Booking / kamar</span>
            <KookaSelect
              ariaLabel="Booking atau kamar yang sedang diinapkan"
              onChange={(value) => {
                setReservationRoomId(value);
                const nextStay = stays.find(
                  ({ room }) => room.reservationRoomId === value,
                );
                setAction(
                  ["IN_HOUSE", "DUE_OUT"].includes(
                    nextStay?.room.stayStatus ?? "",
                  )
                    ? "CHECK_OUT"
                    : "MARK_DUE_IN",
                );
                setWizardOpen(false);
                setMoveRoomUnitId("");
                setMoveReason("");
              }}
              options={stays.map(({ booking, room }, index) => ({
                value: room.reservationRoomId,
                label: `${booking.bookingCode} — ${booking.bookerName}`,
                description: `${
                  roomMaster.roomTypes.find(
                    (roomType) => roomType.roomTypeId === room.roomTypeId,
                  )?.nameId ?? `Kamar ${index + 1}`
                } · ${
                  room.roomUnitId
                    ? `nomor ${
                        roomMaster.roomUnits.find(
                          (unit) => unit.id === room.roomUnitId,
                        )?.roomNumber ?? "tersimpan"
                      } · ${human(room.stayStatus)}`
                    : "belum dialokasikan"
                }`,
              }))}
              placeholder="Pilih tamu"
              value={reservationRoomId}
            />
            {selected && !selected.room.roomUnitId ? (
              <button
                className={styles.secondaryButton}
                onClick={() => onOpenAllocation(selected.booking, selected.room)}
                type="button"
              >
                Buka Alokasi Kamar
              </button>
            ) : null}
            {selected ? (
              <div className={styles.selectionSummary}>
                <span>
                  Tipe kamar
                  <strong>{selectedRoomType?.nameId ?? "Belum dinamai"}</strong>
                </span>
                <span>
                  Nomor kamar
                  <strong>
                    {selectedRoomUnit?.roomNumber ?? "Belum dialokasikan"}
                  </strong>
                </span>
                <span>
                  Registrasi
                  <strong>
                    {selected.room.registrationStatus
                      ? human(selected.room.registrationStatus)
                      : "Belum ada data"}
                  </strong>
                </span>
                <span>
                  Sisa tagihan
                  <strong
                    className={
                      Number(selected.booking.folioBalanceIdr) > 0
                        ? styles.balanceOutstanding
                        : styles.balanceSettled
                    }
                  >
                    {formatIdr(selected.booking.folioBalanceIdr)}
                  </strong>
                </span>
              </div>
            ) : null}
            {canStartCheckIn ? (
              <button
                className={styles.primaryButton}
                onClick={() => setWizardOpen(true)}
                type="button"
              >
                Mulai check-in
              </button>
            ) : selected && roomHasActiveStay(selected.room) ? (
              <small className={styles.formHint}>
                Tamu ini sudah check-in. Gunakan Checkout & no-show atau Pindah
                kamar di bawah.
              </small>
            ) : null}
          </div>
        </div>
      </section>
      <section className={styles.formCard} id="stay-transition" tabIndex={-1}>
        <div className={styles.panelHeader}>
          <h2>Checkout & no-show</h2>
        </div>
        <form className={styles.staffForm} onSubmit={transition}>
          <div className={styles.fieldGroup}>
            <span>Aksi</span>
            <KookaSelect
              ariaLabel="Aksi masa inap"
              onChange={setAction}
              options={[
                { value: "MARK_DUE_IN", label: "Tandai due-in" },
                { value: "MARK_DUE_OUT", label: "Tandai due-out" },
                { value: "CHECK_OUT", label: "Checkout" },
                {
                  value: "MARK_NO_SHOW",
                  label: "Tandai no-show",
                  description: "Kamar tetap ditahan",
                },
                { value: "REOPEN_NO_SHOW", label: "Buka kembali no-show" },
                { value: "RELEASE_NO_SHOW", label: "Lepaskan kamar no-show" },
              ]}
              value={action}
            />
          </div>
          <label>
            Alasan / catatan (opsional)
            <textarea
              value={stayReason}
              onChange={(event) => setStayReason(event.target.value)}
            />
          </label>
          <button
            className={styles.primaryButton}
            disabled={
              !selectedRoomStayId ||
              !selected?.room.roomUnitId ||
              (action === "CHECK_OUT" &&
                Math.abs(Number(selected?.booking.folioBalanceIdr ?? 0)) >= 0.5)
            }
            type="submit"
          >
            Proses status
          </button>
          {action === "CHECK_OUT" &&
          Math.abs(Number(selected?.booking.folioBalanceIdr ?? 0)) >= 0.5 ? (
            <div className={styles.checkoutBalanceWarning}>
              <strong>Checkout belum dapat dilakukan</strong>
              <span>
                Sisa tagihan masih{" "}
                {formatIdr(selected?.booking.folioBalanceIdr ?? 0)}. Catat
                pelunasan, lalu verifikasi pembayarannya sebelum checkout.
              </span>
              <button
                className={styles.secondaryButton}
                type="button"
                onClick={() => {
                  if (selected) onOpenPayment(selected.booking);
                }}
              >
                Buka pembayaran
              </button>
            </div>
          ) : null}
        </form>
      </section>
      <section className={styles.formCard}>
        <div className={styles.panelHeader}>
          <h2>Registrasi tamu (opsional)</h2>
          {selected?.room.registrationStatus ? (
            <span className={styles.statusPill}>
              {human(selected.room.registrationStatus)}
            </span>
          ) : null}
        </div>
        {selected?.room.registrationItems?.length ? (
          <div className={styles.savedRegistration}>
            <strong>Data tamu yang sudah tersimpan</strong>
            <ul>
              {selected.room.registrationItems.map((item) => (
                <li key={item.captureType}>
                  <span>{captureLabel(item.captureType)}</span>
                  <b>{human(item.outcome)}</b>
                </li>
              ))}
              {selected.room.identityNumberLast4 ? (
                <li>
                  <span>{selected.room.identityType ?? "Identitas"}</span>
                  <b>•••• {selected.room.identityNumberLast4}</b>
                </li>
              ) : null}
            </ul>
            <small>
              Nomor identitas ditampilkan sebagian untuk melindungi data tamu.
            </small>
          </div>
        ) : selected ? (
          <p className={styles.registrationEmpty}>
            Belum ada foto identitas, foto tamu, atau tanda tangan yang
            disimpan.
          </p>
        ) : null}
        <p className={styles.registrationHint}>
          Foto identitas, foto tamu, dan tanda tangan diambil lewat tombol
          Mulai check-in.
        </p>
      </section>
      <section className={`${styles.formCard} ${styles.roomMoveCard}`}>
        <div className={styles.panelHeader}>
          <h2>Pindah kamar</h2>
        </div>
        {!selected?.room.roomUnitId ? (
          <p className={styles.registrationEmpty}>
            Pindah kamar baru tersedia setelah nomor kamar pertama dialokasikan.
          </p>
        ) : (
          <form className={styles.staffForm} onSubmit={move}>
            <div className={styles.fieldGroup}>
              <span>Kamar tujuan baru</span>
              <KookaSelect
                ariaLabel="Kamar tujuan pindah"
                emptyMessage="Tidak ada kamar kompatibel yang tersedia."
                onChange={setMoveRoomUnitId}
                options={moveRooms
                  .filter((room) => room.id !== selected.room.roomUnitId)
                  .map((room) => ({
                    value: room.id,
                    label: `Kamar ${room.roomNumber}`,
                    description: [
                      roomMaster.roomTypes.find(
                        (type) => type.roomTypeId === room.roomTypeId,
                      )?.nameId,
                      room.occupancyStatus ? human(room.occupancyStatus) : null,
                      room.housekeepingStatus
                        ? human(room.housekeepingStatus)
                        : null,
                      room.serviceabilityStatus
                        ? human(room.serviceabilityStatus)
                        : null,
                    ]
                      .filter(Boolean)
                      .join(" · "),
                  }))}
                placeholder="Pilih kamar tujuan baru"
                value={moveRoomUnitId}
              />
            </div>
            <div className={styles.formGrid}>
              <div className={styles.fieldGroup}>
                <span>Perlakuan harga</span>
                <KookaSelect
                  ariaLabel="Perlakuan harga pindah kamar"
                  onChange={setPriceTreatment}
                  options={[
                    {
                      value: "NO_CHANGE",
                      label: "Insidentil, tanpa perubahan",
                    },
                    { value: "CHARGE", label: "Tambahan harga" },
                    { value: "CREDIT", label: "Kredit / kompensasi" },
                  ]}
                  value={priceTreatment}
                />
              </div>
              {priceTreatment !== "NO_CHANGE" ? (
                <label>
                  Nominal IDR
                  <MoneyInput
                    ariaLabel="Nominal penyesuaian pindah kamar"
                    onChange={setAdjustment}
                    value={adjustment}
                  />
                </label>
              ) : null}
            </div>
            <label>
              Alasan pindah kamar (opsional)
              <textarea
                value={moveReason}
                onChange={(event) => setMoveReason(event.target.value)}
              />
            </label>
            <button
              className={styles.primaryButton}
              disabled={
                !selectedRoomStayId ||
                !moveRoomUnitId
              }
              type="submit"
            >
              Pindahkan kamar
            </button>
          </form>
        )}
      </section>
      <section className={`${styles.formCard} ${styles.maintenanceCard}`}>
        <div className={styles.panelHeader}>
          <h2>Blokir kamar / maintenance</h2>
        </div>
        <div className={styles.staffForm}>
          <div className={styles.fieldGroup}>
            <span>Nomor kamar</span>
            <KookaSelect
              ariaLabel="Nomor kamar untuk maintenance"
              emptyMessage="Belum ada kamar fisik aktif."
              onChange={setMaintenanceRoomUnitId}
              options={roomMaster.roomUnits
                .filter((room) => room.status === "ACTIVE")
                .map((room) => ({
                  value: room.id,
                  label: `Kamar ${room.roomNumber}`,
                  description: room.serviceabilityStatus
                    ? human(room.serviceabilityStatus)
                    : undefined,
                }))}
              placeholder="Pilih nomor kamar"
              value={maintenanceRoomUnitId}
            />
          </div>
          <label>
            Alasan maintenance (opsional)
            <textarea
              value={maintenanceReason}
              onChange={(event) => setMaintenanceReason(event.target.value)}
            />
          </label>
          <button
            className={styles.secondaryButton}
            disabled={
              !maintenanceRoomUnitId
            }
            onClick={() => {
              const today = toJakartaDateString();
              setBlockStartsOn(today);
              setBlockEndsOn(nextDate(today));
              setBlockDialogOpen(true);
            }}
            type="button"
          >
            Atur periode maintenance
          </button>
        </div>
      </section>
      <ActionDialog
        confirmDisabled={
          !maintenanceRoomUnitId || blockEndsOn <= blockStartsOn
        }
        confirmLabel="Blokir kamar"
        description="Kamar tidak akan tersedia untuk alokasi selama periode maintenance ini."
        onCancel={() => setBlockDialogOpen(false)}
        onConfirm={() => void blockRoomUnit()}
        open={blockDialogOpen}
        title="Atur periode maintenance"
      >
        <div className={styles.formGrid}>
          <div className={styles.fieldGroup}>
            <span>Mulai</span>
            <DateField
              ariaLabel="Tanggal mulai maintenance"
              onChange={(value) => {
                setBlockStartsOn(value);
                if (blockEndsOn <= value) setBlockEndsOn(nextDate(value));
              }}
              value={blockStartsOn}
            />
          </div>
          <div className={styles.fieldGroup}>
            <span>Selesai</span>
            <DateField
              ariaLabel="Tanggal selesai maintenance"
              min={nextDate(blockStartsOn)}
              onChange={setBlockEndsOn}
              value={blockEndsOn}
            />
          </div>
        </div>
      </ActionDialog>
      {wizardOpen && canStartCheckIn && selected && selectedRoomUnit ? (
        <CheckInWizard
          adults={selected.room.adults}
          allocatedUnit={selectedRoomUnit}
          availableUnits={[]}
          balanceIdr={Number(selected.booking.folioBalanceIdr ?? 0)}
          bookingCode={selected.booking.bookingCode}
          capturedTypes={(selected.room.registrationItems ?? [])
            .filter((item) => item.outcome === "CAPTURED")
            .map((item) => item.captureType)}
          checkInDate={selected.room.checkInDate}
          checkoutDate={selected.room.checkoutDate}
          childCount={selected.room.children}
          guestName={selected.booking.bookerName}
          key={selected.room.reservationRoomId}
          mutate={mutate}
          onClose={() => setWizardOpen(false)}
          onCompleted={async (message) => {
            setNotice({ tone: "success", message });
            await onChanged();
          }}
          reservationRoomId={selected.room.reservationRoomId}
          roomStayId={selected.room.roomStayId}
          roomTypeName={selectedRoomType?.nameId ?? "Kamar"}
        />
      ) : null}
    </div>
  );
}

function FolioPanel({
  bookings,
  initialBooking,
  setNotice,
  onChanged,
}: {
  bookings: Booking[];
  initialBooking?: Booking;
  setNotice: (notice: Notice) => void;
  onChanged: () => Promise<void>;
}) {
  const [folioId, setFolioId] = useState(initialBooking?.folioId ?? "");
  const [documentType, setDocumentType] = useState("INVOICE");
  const [scope, setScope] = useState("COMBINED");
  const [recipientName, setRecipientName] = useState(
    initialBooking?.bookerName ?? "",
  );
  const [recipientEmail, setRecipientEmail] = useState(
    initialBooking?.bookerEmail ?? "",
  );
  const [amount, setAmount] = useState("");
  const [description, setDescription] = useState("");
  const [reason, setReason] = useState("");
  const [destination, setDestination] = useState("");
  const [documents, setDocuments] = useState<FolioDocument[]>([]);
  const [checkingDocumentId, setCheckingDocumentId] = useState("");
  const selectedBooking = bookings.find(
    (booking) => booking.folioId === folioId,
  );

  useEffect(() => {
    if (!folioId) return;
    const controller = new AbortController();
    void fetch(`/api/staff/folios?folioId=${encodeURIComponent(folioId)}`, {
      cache: "no-store",
      signal: controller.signal,
    })
      .then(async (response) => {
        const result = (await response.json()) as {
          documents?: FolioDocument[];
          error?: { message?: string };
        };
        if (!response.ok)
          throw new Error(result.error?.message ?? "Dokumen gagal dimuat.");
        setDocuments(result.documents ?? []);
      })
      .catch((error: unknown) => {
        if (error instanceof DOMException && error.name === "AbortError")
          return;
        setNotice({
          tone: "error",
          message:
            error instanceof Error ? error.message : "Dokumen gagal dimuat.",
        });
      });
    return () => controller.abort();
  }, [folioId, setNotice]);

  async function checkPdf(documentId: string) {
    setCheckingDocumentId(documentId);
    try {
      for (let attempt = 0; attempt < 24; attempt += 1) {
        const response = await fetch(
          `/api/staff/financial-documents/${documentId}?status=1`,
          { cache: "no-store" },
        );
        const result = (await response.json()) as
          FolioDocument | { error?: { message?: string } };
        if (!response.ok && response.status !== 202)
          throw new Error(
            "error" in result
              ? (result.error?.message ?? "Status PDF gagal diperiksa.")
              : "Status PDF gagal diperiksa.",
          );
        if ("documentId" in result) {
          setDocuments((current) =>
            current.map((document) =>
              document.documentId === documentId
                ? { ...document, ...result }
                : document,
            ),
          );
          if (result.ready) {
            setNotice({
              tone: "success",
              message: `${human(result.documentType)} ${result.documentNumber ?? ""} siap dibuka dan dicetak.`,
            });
            return;
          }
          if (result.renderStatus === "FAILED") {
            setNotice({
              tone: "error",
              message:
                "Pembuatan PDF gagal. Tekan Buat PDF lagi untuk mengulang proses.",
            });
            return;
          }
        }
        await new Promise((resolve) => window.setTimeout(resolve, 750));
      }
      setNotice({
        tone: "error",
        message:
          "PDF masih diproses. Gunakan tombol Periksa PDF beberapa saat lagi.",
      });
    } catch (error) {
      setNotice({
        tone: "error",
        message:
          error instanceof Error
            ? error.message
            : "Status PDF gagal diperiksa.",
      });
    } finally {
      setCheckingDocumentId("");
    }
  }

  async function retryPdf(documentId: string) {
    setCheckingDocumentId(documentId);
    try {
      await mutate(`/api/staff/financial-documents/${documentId}`, {
        action: "RETRY_RENDER",
      });
      setDocuments((current) =>
        current.map((document) =>
          document.documentId === documentId
            ? { ...document, renderStatus: "PROCESSING" }
            : document,
        ),
      );
      setNotice({
        tone: "success",
        message: "Pembuatan PDF diulang. Dokumen sedang disiapkan.",
      });
      await checkPdf(documentId);
    } catch (error) {
      setNotice({
        tone: "error",
        message:
          error instanceof Error
            ? error.message
            : "Pembuatan PDF gagal diulang.",
      });
    } finally {
      setCheckingDocumentId("");
    }
  }

  async function issue(event: React.FormEvent) {
    event.preventDefault();
    try {
      const result = await mutate("/api/staff/folios", {
        action: "ISSUE_DOCUMENT",
        folioId,
        documentType,
        scope,
        recipientName,
        recipientEmail:
          documentType === "INVOICE" && recipientEmail
            ? recipientEmail
            : undefined,
        language: "id",
      });
      const documentId = String(result.documentId ?? "");
      const documentNumber = String(result.documentNumber ?? "");
      const supersededDocumentIds = Array.isArray(result.supersededDocumentIds)
        ? result.supersededDocumentIds.map(String)
        : [];
      if (documentId) {
        setDocuments((current) => {
          const history = current
            .filter((document) => document.documentId !== documentId)
            .map((document) =>
              supersededDocumentIds.includes(document.documentId)
                ? { ...document, documentStatus: "SUPERSEDED" }
                : document,
            );
          return [
            {
              documentId,
              documentNumber,
              documentType,
              documentStatus: "ISSUED",
              issuedAt: new Date().toISOString(),
              versionId: String(result.versionId ?? ""),
              versionNumber: 1,
              totalIdr: String(result.totalIdr ?? "0"),
              renderedFileId: null,
              ready: false,
              renderStatus: "PROCESSING",
            },
            ...history,
          ];
        });
        void checkPdf(documentId);
      }
      setNotice({
        tone: "success",
        message: supersededDocumentIds.length
          ? `${human(documentType)} revisi berhasil diterbitkan. Dokumen lama otomatis tidak berlaku.`
          : `${human(documentType)} berhasil diterbitkan. PDF sedang disiapkan.`,
      });
    } catch (error) {
      setNotice({
        tone: "error",
        message:
          error instanceof Error ? error.message : "Dokumen gagal diterbitkan.",
      });
    }
  }
  async function postDamage(event: React.FormEvent) {
    event.preventDefault();
    if (!selectedBooking) return;
    if (!amount || Number(amount) < 1) {
      setNotice({
        tone: "error",
        message: "Isi nominal kerusakan yang valid.",
      });
      return;
    }
    try {
      await mutate("/api/staff/operations", {
        action: "ASSESS_DAMAGE",
        reservationId: selectedBooking.id,
        description,
        decision: "APPROVED",
        amountIdr: Number(amount),
        reason,
        serviceDate: toJakartaDateString(),
      });
      setNotice({
        tone: "success",
        message:
          "Biaya kerusakan ditambahkan ke tagihan dan tercatat di audit.",
      });
      await onChanged();
    } catch (error) {
      setNotice({
        tone: "error",
        message:
          error instanceof Error ? error.message : "Biaya gagal ditambahkan.",
      });
    }
  }
  async function refund(event: React.FormEvent) {
    event.preventDefault();
    if (!amount || Number(amount) < 1) {
      setNotice({ tone: "error", message: "Isi nominal refund yang valid." });
      return;
    }
    try {
      await mutate("/api/staff/folios", {
        action: "REQUEST_REFUND",
        folioId,
        amountIdr: Number(amount),
        reason,
        destination,
      });
      setNotice({
        tone: "success",
        message: "Refund manual dibuat dan menunggu transfer.",
      });
      await onChanged();
    } catch (error) {
      setNotice({
        tone: "error",
        message:
          error instanceof Error ? error.message : "Refund gagal dibuat.",
      });
    }
  }
  return (
    <div className={styles.actionGrid}>
      <section className={`${styles.formCard} ${styles.actionGridWide}`}>
        <div className={styles.panelHeader}>
          <h2>Pilih tagihan booking</h2>
        </div>
        <div className={styles.staffForm}>
          <div className={styles.fieldGroup}>
            <span>Booking</span>
            <KookaSelect
              ariaLabel="Tagihan booking"
              onChange={(value) => {
                const booking = bookings.find((item) => item.folioId === value);
                setDocuments([]);
                setFolioId(value);
                setRecipientName(booking?.bookerName ?? "");
                setRecipientEmail(booking?.bookerEmail ?? "");
              }}
              options={bookings
                .filter((booking) => booking.folioId)
                .map((booking) => ({
                  value: booking.folioId ?? "",
                  label: `${booking.bookingCode} — ${booking.bookerName}`,
                  description: folioBookingDescription(booking),
                }))}
              placeholder="Pilih booking"
              value={folioId}
            />
          </div>
        </div>
      </section>
      <section className={styles.formCard}>
        <div className={styles.panelHeader}>
          <h2>Terbitkan dokumen</h2>
        </div>
        <form className={styles.staffForm} onSubmit={issue}>
          <div className={styles.formGrid}>
            <div className={styles.fieldGroup}>
              <span>Jenis</span>
              <KookaSelect
                ariaLabel="Jenis dokumen tagihan"
                onChange={(value) => {
                  setDocumentType(value);
                  if (value !== "INVOICE") setRecipientEmail("");
                }}
                options={[
                  { value: "PROFORMA", label: "Proforma" },
                  { value: "INVOICE", label: "Invoice" },
                  { value: "RECEIPT", label: "Receipt" },
                  { value: "REFUND_NOTE", label: "Refund note" },
                  { value: "FOLIO_STATEMENT", label: "Rincian tagihan" },
                ]}
                value={documentType}
              />
            </div>
            <div className={styles.fieldGroup}>
              <span>Cakupan</span>
              <KookaSelect
                ariaLabel="Cakupan dokumen tagihan"
                onChange={setScope}
                options={[
                  { value: "COMBINED", label: "Gabungan semua tagihan" },
                  { value: "ROOM_ONLY", label: "Kamar saja" },
                ]}
                value={scope}
              />
            </div>
            <label>
              Nama penerima
              <input
                required
                value={recipientName}
                onChange={(event) => setRecipientName(event.target.value)}
              />
            </label>
            {documentType === "INVOICE" ? (
              <label>
                Email penerima invoice
                <input
                  type="email"
                  value={recipientEmail}
                  onChange={(event) => setRecipientEmail(event.target.value)}
                />
              </label>
            ) : (
              <p className={styles.inlineHint}>
                Dokumen ini hanya dibuat sebagai PDF. Pengiriman email hanya
                tersedia untuk invoice.
              </p>
            )}
          </div>
          <button
            className={styles.primaryButton}
            disabled={!folioId}
            type="submit"
          >
            {documents.some(
              (document) =>
                document.documentType === documentType &&
                document.documentStatus === "ISSUED",
            )
              ? "Terbitkan PDF revisi"
              : "Terbitkan PDF"}
          </button>
          <p className={styles.inlineHint}>
            Jika ada tambahan tagihan, terbitkan kembali. Invoice terbaru
            menjadi aktif dan invoice sebelumnya tetap tersimpan sebagai arsip
            tidak berlaku.
          </p>
        </form>
      </section>
      <section className={styles.formCard}>
        <div className={styles.panelHeader}>
          <h2>Dokumen yang sudah diterbitkan</h2>
        </div>
        <div className={styles.documentPrintList}>
          {!folioId ? (
            <p className={styles.inlineHint}>Pilih booking terlebih dahulu.</p>
          ) : documents.length === 0 ? (
            <p className={styles.inlineHint}>
              Belum ada invoice atau dokumen untuk booking ini.
            </p>
          ) : (
            documents.map((document) => (
              <article
                className={styles.documentPrintItem}
                key={document.documentId}
              >
                <div>
                  <div className={styles.documentPrintMeta}>
                    <span>{human(document.documentType)}</span>
                    <span
                      className={
                        document.documentStatus === "ISSUED"
                          ? styles.documentStatusActive
                          : styles.documentStatusArchived
                      }
                    >
                      {document.documentStatus === "ISSUED"
                        ? "Aktif"
                        : document.documentStatus === "SUPERSEDED"
                          ? "Tidak berlaku · digantikan"
                          : human(document.documentStatus)}
                    </span>
                  </div>
                  <strong>
                    {document.documentNumber ?? "Nomor sedang disiapkan"}
                  </strong>
                  <small>{formatIdr(document.totalIdr)}</small>
                </div>
                {document.ready ? (
                  <a
                    className={styles.documentPrintButton}
                    href={`/api/staff/financial-documents/${document.documentId}`}
                    rel="noreferrer"
                    target="_blank"
                  >
                    {document.documentStatus === "ISSUED"
                      ? "Buka & print PDF"
                      : "Buka arsip PDF"}
                  </a>
                ) : (
                  <button
                    className={styles.secondaryButton}
                    disabled={checkingDocumentId === document.documentId}
                    onClick={() =>
                      void (document.renderStatus === "FAILED"
                        ? retryPdf(document.documentId)
                        : checkPdf(document.documentId))
                    }
                    type="button"
                  >
                    {checkingDocumentId === document.documentId
                      ? "Menyiapkan PDF…"
                      : document.renderStatus === "FAILED"
                        ? "Buat PDF lagi"
                        : "Periksa PDF"}
                  </button>
                )}
              </article>
            ))
          )}
        </div>
      </section>
      <section className={styles.formCard}>
        <div className={styles.panelHeader}>
          <h2>Biaya kerusakan</h2>
        </div>
        <form className={styles.staffForm} onSubmit={postDamage}>
          <label>
            Barang / kerusakan
            <input
              required
              value={description}
              onChange={(event) => setDescription(event.target.value)}
            />
          </label>
          <label>
            Nominal IDR
            <MoneyInput
              ariaLabel="Nominal biaya kerusakan"
              onChange={setAmount}
              required
              value={amount}
            />
          </label>
          <label>
            Alasan / pemeriksaan
            <textarea
              required
              minLength={3}
              value={reason}
              onChange={(event) => setReason(event.target.value)}
            />
          </label>
          <button
            className={styles.primaryButton}
            disabled={!folioId}
            type="submit"
          >
            Tambahkan ke tagihan
          </button>
        </form>
      </section>
      <section className={styles.formCard}>
        <div className={styles.panelHeader}>
          <h2>Refund manual</h2>
        </div>
        <form className={styles.staffForm} onSubmit={refund}>
          <label>
            Nominal IDR
            <MoneyInput
              ariaLabel="Nominal refund manual"
              onChange={setAmount}
              required
              value={amount}
            />
          </label>
          <label>
            Tujuan transfer
            <input
              required
              placeholder="Bank, nama, dan nomor rekening"
              value={destination}
              onChange={(event) => setDestination(event.target.value)}
            />
          </label>
          <label>
            Alasan
            <textarea
              required
              minLength={3}
              value={reason}
              onChange={(event) => setReason(event.target.value)}
            />
          </label>
          <button
            className={styles.primaryButton}
            disabled={!folioId}
            type="submit"
          >
            Buat refund
          </button>
        </form>
      </section>
    </div>
  );
}
