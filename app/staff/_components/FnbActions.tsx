"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  useEffect,
  useRef,
  useState,
  useTransition,
  type FormEvent,
} from "react";

import {
  cardLast4Pattern,
  edcBankNameMaxLength,
  fnbPaymentLabel,
  fnbPaymentMethods,
  type FnbPaymentMethod,
} from "../../../src/modules/commerce/fnb-payment";
import type {
  FoodOrderListItem,
  FoodOrderPaymentFilter,
  getFoodOrderPage,
} from "../../../src/modules/commerce/fnb-service";
import type { PublicMenuCategory } from "../../../src/modules/content/contracts";
import pos from "../fnb-pos.module.css";
import FnbDialog from "./FnbDialog";
import FnbOrderList, { canPrintOrder, idr } from "./FnbOrderList";
import FnbReceiptPrint from "./FnbReceiptPrint";
import StaffNotice, { type StaffNoticeMessage } from "./StaffNotice";
import { KookaSelect, MoneyInput } from "./FormControls";

type RoomGuest = {
  roomStayId: string;
  roomNumber: string;
  leadGuestName: string;
};
type DraftItem = {
  lineId: number;
  menuItemId: string;
  quantity: number;
  notes: string;
};
type CreatedOrder = {
  orderId: string;
  orderCode: string;
  orderTotalIdr: number;
};
type PayableOrder = CreatedOrder & { customerName: string };
type Dialog =
  | { kind: "notes" | "printer" | "hold" | "charge" }
  | { kind: "payment"; order?: PayableOrder }
  | { kind: "details" | "cancel"; order: FoodOrderListItem }
  | { kind: "receipt"; orderId: string };

const dialogTitles = {
  notes: "Catatan pesanan",
  printer: "Printer thermal",
  hold: "Simpan belum bayar",
  charge: "Bebankan ke kamar",
  payment: "Pembayaran",
  details: "Rincian pesanan",
  cancel: "Batalkan pesanan",
};

function draftQuantity(items: DraftItem[], menuItemId: string) {
  return items.reduce(
    (sum, line) => (line.menuItemId === menuItemId ? sum + line.quantity : sum),
    0,
  );
}

export default function FnbActions({
  categories,
  canManageCharge,
  view,
  history,
  payment,
  status,
  search,
}: {
  categories: PublicMenuCategory[];
  canManageCharge: boolean;
  view: "register" | "orders";
  history: Awaited<ReturnType<typeof getFoodOrderPage>> | null;
  payment: FoodOrderPaymentFilter;
  status: string;
  search: string;
}) {
  const router = useRouter();
  const [refreshing, refresh] = useTransition();
  const [working, setWorking] = useState(false);
  const [dialog, setDialog] = useState<Dialog | null>(null);
  const [notice, setNotice] = useState<{
    error?: boolean;
    message: string;
  } | null>(null);
  const [success, setSuccess] = useState<StaffNoticeMessage>(null);
  const operation = useRef(false);
  const requestKeys = useRef(new Map<string, string>());
  const nextLine = useRef(0);
  const [query, setQuery] = useState("");
  const [categoryId, setCategoryId] = useState("");
  const [items, setItems] = useState<DraftItem[]>([]);
  const [settlement, setSettlement] = useState<"STANDALONE" | "ROOM_CHARGE">(
    "STANDALONE",
  );
  const [roomStayId, setRoomStayId] = useState("");
  const [rooms, setRooms] = useState<RoomGuest[]>([]);
  const [roomState, setRoomState] = useState<"idle" | "ready" | "error">(
    "idle",
  );
  const [roomReload, setRoomReload] = useState(0);
  const [orderNotes, setOrderNotes] = useState("");
  const [noteDraft, setNoteDraft] = useState("");
  const [customerName, setCustomerName] = useState("");
  const [method, setMethod] = useState<FnbPaymentMethod>("CASH");
  const [received, setReceived] = useState("");
  const [edcBankName, setEdcBankName] = useState("");
  const [edcCardLast4, setEdcCardLast4] = useState("");
  const [cancelReason, setCancelReason] = useState("");
  const busy = working || refreshing;

  useEffect(() => {
    if (view !== "register" || dialog) return;
    function refreshMenu() {
      if (document.visibilityState === "visible" && !operation.current)
        router.refresh();
    }
    window.addEventListener("focus", refreshMenu);
    const timer = window.setInterval(refreshMenu, 15_000);
    return () => {
      window.removeEventListener("focus", refreshMenu);
      window.clearInterval(timer);
    };
  }, [dialog, router, view]);

  useEffect(() => {
    if (settlement !== "ROOM_CHARGE" || view !== "register") return;
    const controller = new AbortController();
    void fetch("/api/staff/fnb/room-guests", {
      signal: controller.signal,
      cache: "no-store",
    })
      .then(async (response) => {
        if (!response.ok) throw new Error("Data kamar gagal dimuat.");
        const result = (await response.json()) as { rooms?: RoomGuest[] };
        setRooms(result.rooms ?? []);
        setRoomState("ready");
      })
      .catch(() => {
        if (!controller.signal.aborted) setRoomState("error");
      });
    return () => controller.abort();
  }, [roomReload, settlement, view]);

  async function send<T>(body: Record<string, unknown>): Promise<T> {
    const payload = JSON.stringify(body);
    let key = requestKeys.current.get(payload);
    if (!key) {
      // getRandomValues is also available for tablets using development over HTTP.
      const bytes = crypto.getRandomValues(new Uint8Array(16));
      key =
        "fnb:" +
        Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join(
          "",
        );
      requestKeys.current.set(payload, key);
    }
    const response = await fetch("/api/staff/fnb/orders", {
      method: "POST",
      headers: { "Content-Type": "application/json", "Idempotency-Key": key },
      body: payload,
    });
    const result = await response.json().catch(() => null);
    if (!response.ok || !result)
      throw new Error(
        typeof result?.error === "string"
          ? result.error
          : (result?.error?.message ?? "Pesanan gagal diproses."),
      );
    requestKeys.current.delete(payload);
    return result as T;
  }

  async function run(work: () => Promise<void>) {
    if (operation.current) return;
    operation.current = true;
    setWorking(true);
    setNotice(null);
    try {
      await work();
    } catch (error) {
      setNotice({
        error: true,
        message:
          error instanceof Error ? error.message : "Tindakan gagal diproses.",
      });
    } finally {
      operation.current = false;
      setWorking(false);
    }
  }

  function open(next: Dialog) {
    setNotice(null);
    setDialog(next);
  }

  function close() {
    setNotice(null);
    setDialog(null);
  }

  const categoryOptions = categories.filter((category) =>
    category.items.some((item) => item.available),
  );
  const visibleMenu = categoryOptions
    .filter((category) => !categoryId || category.id === categoryId)
    .flatMap((category) =>
      category.items.map((item) => ({ ...item, category: category.name })),
    )
    .filter(
      (item) =>
        item.available &&
        `${item.name} ${item.code}`
          .toLocaleLowerCase("id-ID")
          .includes(query.trim().toLocaleLowerCase("id-ID")),
    );
  const menuById = new Map(
    categories.flatMap((category) =>
      category.items.map((item) => [item.id, item]),
    ),
  );
  const quantities = new Map<string, number>();
  for (const line of items)
    quantities.set(
      line.menuItemId,
      (quantities.get(line.menuItemId) ?? 0) + line.quantity,
    );
  const itemCount = items.reduce((count, line) => count + line.quantity, 0);
  const estimate = items.reduce(
    (total, line) =>
      total +
      line.quantity * (menuById.get(line.menuItemId)?.estimatedTotalIdr ?? 0),
    0,
  );
  const room = rooms.find((entry) => entry.roomStayId === roomStayId);
  const canSave =
    itemCount > 0 &&
    [...quantities].every(([id, quantity]) => {
      const item = menuById.get(id);
      return (
        item?.available && (!item.stock || quantity <= item.stock.quantity)
      );
    });
  const paymentOrder = dialog?.kind === "payment" ? dialog.order : undefined;
  const paymentTotal = paymentOrder?.orderTotalIdr ?? estimate;
  const customer = customerName.trim();
  const detailTotals =
    dialog?.kind === "details"
      ? dialog.order.items.reduce(
          (total, item) => ({
            tax: total.tax + Number(item.taxAmountIdr),
            service: total.service + Number(item.serviceChargeAmountIdr),
            discount: total.discount + Number(item.discountAmountIdr),
          }),
          { tax: 0, service: 0, discount: 0 },
        )
      : null;
  const canConfirmPayment = Boolean(
    customer &&
    paymentTotal > 0 &&
    (method !== "CASH" || Number(received) >= paymentTotal) &&
    (method !== "EDC" ||
      (edcBankName.trim() && cardLast4Pattern.test(edcCardLast4))),
  );
  const noticeContent = notice ? (
    <p
      className={pos.notice}
      data-error={Boolean(notice.error)}
      role={notice.error ? "alert" : "status"}
    >
      {notice.message}
    </p>
  ) : null;

  function addItem(menuItemId: string) {
    const lineId = nextLine.current++;
    const item = menuById.get(menuItemId);
    if (!item?.available) return;
    setItems((current) => {
      if (
        item.stock &&
        draftQuantity(current, menuItemId) >= item.stock.quantity
      )
        return current;
      const original = current.find(
        (line) => line.menuItemId === menuItemId && !line.notes.trim(),
      );
      if (original)
        return current.map((line) =>
          line.lineId === original.lineId
            ? { ...line, quantity: Math.min(100, line.quantity + 1) }
            : line,
        );
      if (current.length >= 50) return current;
      return [...current, { lineId, menuItemId, quantity: 1, notes: "" }];
    });
  }

  function changeQuantity(lineId: number, delta: number) {
    setItems((current) => {
      const line = current.find((entry) => entry.lineId === lineId);
      const item = line && menuById.get(line.menuItemId);
      if (
        delta > 0 &&
        (!item?.available ||
          (item.stock &&
            draftQuantity(current, item.id) >= item.stock.quantity))
      )
        return current;
      return current
        .map((line) =>
          line.lineId === lineId
            ? { ...line, quantity: Math.min(100, line.quantity + delta) }
            : line,
        )
        .filter((line) => line.quantity > 0);
    });
  }

  async function saveDraft(name?: string) {
    const chargedRoom = settlement === "ROOM_CHARGE" ? room : undefined;
    const result = await send<CreatedOrder>({
      action: "CREATE_POS_ORDER",
      settlementRoute: settlement,
      customerName: chargedRoom ? undefined : name,
      notes: orderNotes.trim() || undefined,
      roomStayId: chargedRoom?.roomStayId,
      expectedRoomNumber: chargedRoom?.roomNumber,
      expectedLeadGuestName: chargedRoom?.leadGuestName,
      items: items.map((line) => ({
        menuItemId: line.menuItemId,
        quantity: line.quantity,
        notes: line.notes.trim() || undefined,
      })),
    }).catch((error: unknown) => {
      refresh(() => router.refresh());
      throw error;
    });
    setItems([]);
    setOrderNotes("");
    setRoomStayId("");
    return result;
  }

  function saveWithoutPayment(event: FormEvent) {
    event.preventDefault();
    if (!canSave || (settlement === "ROOM_CHARGE" ? !room : !customer)) return;
    void run(async () => {
      const order = await saveDraft(customer);
      setDialog(null);
      setSuccess({
        tone: "success",
        message: `${order.orderCode} berhasil disimpan.`,
      });
      if (settlement === "STANDALONE" && order.orderTotalIdr > 0)
        router.push("/staff/fnb?view=orders&payment=UNPAID");
      else router.push("/staff/fnb?view=orders");
      refresh(() => router.refresh());
    });
  }

  function beginPayment(order?: FoodOrderListItem) {
    const existing = order
      ? {
          orderId: order.id,
          orderCode: order.orderCode,
          orderTotalIdr: Number(order.orderTotalIdr),
          customerName: order.customerName ?? "",
        }
      : undefined;
    setCustomerName(existing?.customerName ?? "");
    setMethod("CASH");
    setEdcBankName("");
    setEdcCardLast4("");
    setReceived(String(existing?.orderTotalIdr ?? estimate));
    open({ kind: "payment", order: existing });
  }

  function confirmPayment() {
    if (!canConfirmPayment || (!paymentOrder && !canSave)) return;
    void run(async () => {
      let payable = paymentOrder;
      if (!payable) {
        const saved = await saveDraft(customer);
        payable = { ...saved, customerName: customer };
        setDialog({ kind: "payment", order: payable });
        if (saved.orderTotalIdr !== paymentTotal) {
          setReceived(String(saved.orderTotalIdr));
          refresh(() => router.refresh());
          setNotice({
            error: true,
            message:
              "Total berubah. Periksa total terbaru sebelum mengonfirmasi.",
          });
          return;
        }
      }
      try {
        await send({
          action: "RECORD_STANDALONE_PAYMENT",
          foodOrderId: payable.orderId,
          method,
          amountIdr: payable.orderTotalIdr,
          ...(method === "EDC"
            ? { edcBankName: edcBankName.trim(), edcCardLast4 }
            : {}),
          recipientName: customer,
        });
      } catch (error) {
        refresh(() => router.refresh());
        throw error;
      }
      setEdcBankName("");
      setEdcCardLast4("");
      open({ kind: "receipt", orderId: payable.orderId });
      refresh(() => router.refresh());
    });
  }

  function cancelOrder(event: FormEvent) {
    event.preventDefault();
    if (dialog?.kind !== "cancel" || cancelReason.trim().length < 3) return;
    const { order } = dialog;
    void run(async () => {
      const result = await send<{
        paidStandaloneRequiresRefund: boolean;
        returnedStockUnits?: number;
        reversalIds?: string[];
      }>({
        action: "CANCEL_ORDER",
        foodOrderId: order.id,
        reason: cancelReason.trim(),
      });
      setDialog(null);
      setSuccess({
        tone: "success",
        message: [
          `${order.orderCode} dibatalkan.`,
          order.settlementRoute === "ROOM_CHARGE" && result.reversalIds?.length
            ? "Tagihan kamar sudah dikoreksi."
            : "",
          result.returnedStockUnits
            ? `${result.returnedStockUnits} unit dikembalikan ke stok.`
            : "",
          result.paidStandaloneRequiresRefund
            ? "Pembayaran perlu direfund."
            : "",
        ]
          .filter(Boolean)
          .join(" "),
      });
      refresh(() => router.refresh());
    });
  }

  return (
    <div
      className={pos.workspace}
      data-pos-register={view === "register" ? "" : undefined}
    >
      <StaffNotice notice={success} onDismiss={() => setSuccess(null)} />
      <header className={pos.pageHeader}>
        <div className={pos.brand}>
          <strong>KOOKA</strong>
          <h1>F&amp;B POS</h1>
        </div>
        <nav aria-label="Area F&B">
          <Link
            href="/staff/fnb"
            aria-current={view === "register" ? "page" : undefined}
          >
            Kasir
          </Link>
          <Link
            href="/staff/fnb?view=orders"
            aria-current={view === "orders" ? "page" : undefined}
          >
            Pesanan
          </Link>
        </nav>
        <button
          className={pos.printerButton}
          onClick={() => open({ kind: "printer" })}
          type="button"
        >
          RawBT <small>58 mm</small>
        </button>
      </header>

      {!dialog ? noticeContent : null}
      <div className={pos.register} hidden={view !== "register"}>
        <section aria-labelledby="pos-menu" className={pos.catalog}>
          <div className={pos.catalogHeader}>
            <h2 id="pos-menu">Menu</h2>
            <label className={pos.search}>
              <input
                aria-label="Cari menu"
                onChange={(event) => setQuery(event.target.value)}
                placeholder="Cari menu"
                type="search"
                value={query}
              />
            </label>
          </div>
          {categoryOptions.length ? (
            <div
              aria-label="Kategori menu"
              className={pos.categories}
              role="group"
            >
              <button
                aria-pressed={!categoryId}
                onClick={() => setCategoryId("")}
                type="button"
              >
                Semua
              </button>
              {categoryOptions.map((category) => (
                <button
                  aria-pressed={categoryId === category.id}
                  key={category.id}
                  onClick={() => setCategoryId(category.id)}
                  type="button"
                >
                  {category.name}
                </button>
              ))}
            </div>
          ) : null}
          {visibleMenu.length ? (
            <div className={pos.menuGrid}>
              {visibleMenu.map((item) => {
                const original = items.find(
                  (line) => line.menuItemId === item.id && !line.notes.trim(),
                );
                const lineAtLimit = original
                  ? original.quantity >= 100
                  : items.length >= 50;
                const soldOut = item.stock?.quantity === 0;
                const stockAtLimit = Boolean(
                  item.stock &&
                  (quantities.get(item.id) ?? 0) >= item.stock.quantity,
                );
                return (
                  <button
                    aria-label={
                      soldOut
                        ? `${item.name}, stok habis`
                        : stockAtLimit
                          ? `${item.name}, batas stok tercapai`
                          : `Tambah ${item.name}`
                    }
                    className={pos.menuItem}
                    data-sold-out={soldOut}
                    disabled={busy || lineAtLimit || stockAtLimit}
                    key={item.id}
                    onClick={() => addItem(item.id)}
                    type="button"
                  >
                    <span className={pos.menuCategory}>{item.category}</span>
                    <span className={pos.menuItemName}>{item.name}</span>
                    {item.stock ? (
                      <span
                        className={pos.menuStock}
                        data-stock-state={
                          soldOut
                            ? "empty"
                            : item.stock.quantity <= 2
                              ? "low"
                              : "available"
                        }
                      >
                        {soldOut
                          ? "Stok habis"
                          : `Sisa ${item.stock.quantity} ${item.stock.unit}`}
                      </span>
                    ) : null}
                    {item.description ? (
                      <span className={pos.menuDescription}>
                        {item.description}
                      </span>
                    ) : null}
                    <span className={pos.menuItemFooter}>
                      <strong>{idr(item.estimatedTotalIdr)}</strong>
                      {!stockAtLimit && !lineAtLimit ? (
                        <span aria-hidden="true">+</span>
                      ) : null}
                    </span>
                    {stockAtLimit && !soldOut ? (
                      <small className={pos.cartStockWarning}>
                        Batas stok tercapai
                      </small>
                    ) : null}
                  </button>
                );
              })}
            </div>
          ) : (
            <p className={pos.empty}>
              {categoryOptions.length
                ? "Menu tidak ditemukan."
                : "Belum ada menu aktif."}
            </p>
          )}
        </section>

        <section aria-labelledby="pos-cart" className={pos.cart}>
          <div className={pos.cartHeader}>
            <div>
              <h2 id="pos-cart">Pesanan baru</h2>
              <small aria-live="polite">{itemCount} item</small>
            </div>
            <button
              className={pos.printButton}
              onClick={() => {
                setNoteDraft(orderNotes);
                open({ kind: "notes" });
              }}
              type="button"
            >
              Catatan
            </button>
          </div>
          <div className={pos.cartBody}>
            {canManageCharge ? (
              <div
                aria-label="Jenis pembayaran"
                className={pos.settlement}
                role="group"
              >
                <button
                  aria-pressed={settlement === "STANDALONE"}
                  disabled={busy}
                  onClick={() => setSettlement("STANDALONE")}
                  type="button"
                >
                  Bayar di kasir
                </button>
                <button
                  aria-pressed={settlement === "ROOM_CHARGE"}
                  disabled={busy}
                  onClick={() => setSettlement("ROOM_CHARGE")}
                  type="button"
                >
                  Ke kamar
                </button>
              </div>
            ) : null}
            {settlement === "ROOM_CHARGE" ? (
              <div className={pos.checkoutField}>
                <span>Kamar / tamu</span>
                <KookaSelect
                  ariaLabel="Kamar dan tamu"
                  disabled={busy || roomState !== "ready"}
                  emptyMessage="Tidak ada tamu dengan izin tagihan kamar."
                  onChange={setRoomStayId}
                  options={rooms.map((entry) => ({
                    value: entry.roomStayId,
                    label: `Kamar ${entry.roomNumber} — ${entry.leadGuestName}`,
                  }))}
                  placeholder={
                    roomState === "idle"
                      ? "Memuat kamar…"
                      : "Pilih kamar dan tamu"
                  }
                  value={roomStayId}
                />
                {roomState === "error" ? (
                  <button
                    className={pos.printButton}
                    onClick={() => setRoomReload((count) => count + 1)}
                    type="button"
                  >
                    Muat ulang kamar
                  </button>
                ) : null}
              </div>
            ) : null}
            {items.length ? (
              <ul className={pos.cartList}>
                {items.map((line) => {
                  const item = menuById.get(line.menuItemId);
                  const name = item?.name ?? "Menu tidak tersedia";
                  const price = item?.estimatedTotalIdr ?? 0;
                  const quantity = quantities.get(line.menuItemId) ?? 0;
                  const stockAtLimit = Boolean(
                    item?.stock && quantity >= item.stock.quantity,
                  );
                  return (
                    <li className={pos.cartItem} key={line.lineId}>
                      <div className={pos.cartItemHeading}>
                        <strong>{name}</strong>
                        <small>{idr(price)}</small>
                      </div>
                      <div className={pos.cartItemActions}>
                        <div
                          aria-label={`Jumlah ${name}`}
                          className={pos.stepper}
                          role="group"
                        >
                          <button
                            aria-label={`Kurangi ${name}`}
                            disabled={busy}
                            onClick={() => changeQuantity(line.lineId, -1)}
                            type="button"
                          >
                            −
                          </button>
                          <output>{line.quantity}</output>
                          <button
                            aria-label={`Tambah jumlah ${name}`}
                            disabled={
                              busy ||
                              !item?.available ||
                              line.quantity >= 100 ||
                              stockAtLimit
                            }
                            onClick={() => changeQuantity(line.lineId, 1)}
                            type="button"
                          >
                            +
                          </button>
                        </div>
                        <strong>{idr(price * line.quantity)}</strong>
                      </div>
                      {item?.stock && quantity > item.stock.quantity ? (
                        <small className={pos.cartStockWarning} role="status">
                          {item.stock.quantity
                            ? `Sisa ${item.stock.quantity} ${item.stock.unit}. Kurangi jumlah pesanan.`
                            : "Stok habis. Hapus item dari pesanan."}
                        </small>
                      ) : null}
                      <details className={pos.notes}>
                        <summary>{line.notes || "Catatan item"}</summary>
                        <input
                          aria-label={`Catatan ${name}`}
                          disabled={busy}
                          maxLength={500}
                          value={line.notes}
                          onChange={(event) => {
                            const notes = event.target.value;
                            setItems((current) =>
                              current.map((item) =>
                                item.lineId === line.lineId
                                  ? { ...item, notes }
                                  : item,
                              ),
                            );
                          }}
                        />
                      </details>
                    </li>
                  );
                })}
              </ul>
            ) : (
              <p className={pos.cartEmpty}>Ketuk menu untuk mulai.</p>
            )}
            {orderNotes ? <p className={pos.cartNote}>{orderNotes}</p> : null}
          </div>
          <div className={pos.checkout}>
            <div className={pos.cartTotal}>
              <span>Estimasi total</span>
              <strong aria-live="polite">{idr(estimate)}</strong>
            </div>
            {settlement === "ROOM_CHARGE" ? (
              <button
                className={pos.save}
                disabled={busy || !canSave || !room}
                onClick={() => open({ kind: "charge" })}
                type="button"
              >
                Simpan ke kamar
              </button>
            ) : (
              <>
                {canManageCharge ? (
                  <button
                    className={pos.save}
                    disabled={busy || !canSave || estimate <= 0}
                    onClick={() => beginPayment()}
                    type="button"
                  >
                    Lanjut bayar
                  </button>
                ) : null}
                <button
                  className={pos.printButton}
                  disabled={busy || !canSave}
                  onClick={() => {
                    setCustomerName("");
                    open({ kind: "hold" });
                  }}
                  type="button"
                >
                  {itemCount > 0 && estimate === 0
                    ? "Simpan pesanan"
                    : "Simpan belum bayar"}
                </button>
              </>
            )}
          </div>
        </section>
      </div>

      {history && view === "orders" ? (
        <FnbOrderList
          busy={busy}
          canManageCharge={canManageCharge}
          orders={history.orders}
          onDetails={(order) => open({ kind: "details", order })}
          onPay={beginPayment}
          onPrint={(orderId) => open({ kind: "receipt", orderId })}
          pagination={history.pagination}
          payment={payment}
          search={search}
          status={status}
          unpaidTotal={history.unpaidTotal}
        />
      ) : null}

      {dialog?.kind === "receipt" ? (
        <FnbReceiptPrint
          key={dialog.orderId}
          onClose={close}
          orderId={dialog.orderId}
        />
      ) : null}
      {dialog && dialog.kind !== "receipt" ? (
        <FnbDialog
          busy={working}
          onClose={close}
          title={
            dialog.kind === "payment" && dialog.order
              ? `Bayar ${dialog.order.orderCode}`
              : dialogTitles[dialog.kind]
          }
        >
          {noticeContent}
          {dialog.kind === "notes" ? (
            <form
              className={pos.dialogForm}
              onSubmit={(event) => {
                event.preventDefault();
                setOrderNotes(noteDraft.trim());
                close();
              }}
            >
              <label className={pos.checkoutField}>
                Catatan
                <textarea
                  maxLength={2000}
                  rows={3}
                  value={noteDraft}
                  onChange={(event) => setNoteDraft(event.target.value)}
                />
              </label>
              <button className={pos.save} type="submit">
                Simpan catatan
              </button>
            </form>
          ) : null}
          {dialog.kind === "printer" ? (
            <p>
              Pasangkan Blueprint BP-ECO58D via Bluetooth dan pilih printernya
              di RawBT pada tablet Android.
            </p>
          ) : null}
          {dialog.kind === "hold" || dialog.kind === "charge" ? (
            <form className={pos.dialogForm} onSubmit={saveWithoutPayment}>
              <div className={pos.cartTotal}>
                <span>Estimasi total</span>
                <strong>{idr(estimate)}</strong>
              </div>
              {dialog.kind === "charge" && room ? (
                <p>
                  Kamar {room.roomNumber} · {room.leadGuestName}
                </p>
              ) : (
                <label className={pos.checkoutField}>
                  Nama pelanggan
                  <input
                    autoComplete="off"
                    maxLength={160}
                    onChange={(event) => setCustomerName(event.target.value)}
                    required
                    value={customerName}
                  />
                </label>
              )}
              <button
                className={pos.save}
                disabled={
                  working || (dialog.kind === "charge" ? !room : !customer)
                }
                type="submit"
              >
                {dialog.kind === "charge"
                  ? "Konfirmasi tagihan kamar"
                  : "Simpan pesanan"}
              </button>
            </form>
          ) : null}
          {dialog.kind === "payment" ? (
            <form
              className={pos.dialogForm}
              onSubmit={(event) => event.preventDefault()}
            >
              <div className={pos.cartTotal}>
                <span>{paymentOrder ? "Total bayar" : "Estimasi total"}</span>
                <strong>{idr(paymentTotal)}</strong>
              </div>
              <label className={pos.checkoutField}>
                Nama pelanggan
                <input
                  autoComplete="off"
                  disabled={working}
                  maxLength={160}
                  onChange={(event) => setCustomerName(event.target.value)}
                  required
                  value={customerName}
                />
              </label>
              <label className={pos.checkoutField}>
                Metode pembayaran
                <KookaSelect
                  disabled={working}
                  onChange={(next) => {
                    const nextMethod = next as FnbPaymentMethod;
                    setMethod(nextMethod);
                    if (nextMethod !== "EDC") {
                      setEdcBankName("");
                      setEdcCardLast4("");
                    }
                  }}
                  options={fnbPaymentMethods.map((option) => ({
                    value: option,
                    label: fnbPaymentLabel(option),
                  }))}
                  value={method}
                />
              </label>
              {method === "CASH" ? (
                <>
                  <label className={pos.checkoutField}>
                    Uang diterima
                    <MoneyInput
                      ariaLabel="Uang diterima"
                      disabled={working}
                      onChange={setReceived}
                      value={received}
                    />
                  </label>
                  <div className={pos.cartTotal}>
                    <span>Kembalian</span>
                    <output>
                      {idr(Math.max(0, Number(received) - paymentTotal))}
                    </output>
                  </div>
                </>
              ) : null}
              {method === "EDC" ? (
                <>
                  <label className={pos.checkoutField}>
                    Nama bank
                    <input
                      autoComplete="off"
                      disabled={working}
                      maxLength={edcBankNameMaxLength}
                      onChange={(event) => setEdcBankName(event.target.value)}
                      placeholder="Contoh: BCA"
                      required
                      value={edcBankName}
                    />
                  </label>
                  <label className={pos.checkoutField}>
                    4 digit terakhir kartu
                    <input
                      autoComplete="off"
                      disabled={working}
                      inputMode="numeric"
                      onChange={(event) => {
                        if (/^[0-9]{0,4}$/u.test(event.target.value)) {
                          setEdcCardLast4(event.target.value);
                        }
                      }}
                      pattern="[0-9]{4}"
                      placeholder="Contoh: 0123"
                      required
                      value={edcCardLast4}
                    />
                  </label>
                </>
              ) : null}
              <button
                className={pos.save}
                disabled={working || !canConfirmPayment}
                onClick={(event) => {
                  if (event.currentTarget.form?.reportValidity())
                    confirmPayment();
                }}
                type="button"
              >
                Konfirmasi pembayaran
              </button>
            </form>
          ) : null}
          {dialog.kind === "details" ? (
            <div className={pos.dialogForm}>
              <strong>{dialog.order.orderCode}</strong>
              <p>{dialog.order.customerName ?? "Pelanggan"}</p>
              <ul className={pos.detailsItems}>
                {dialog.order.items.map((item) => (
                  <li key={item.id}>
                    <div>
                      <strong>
                        {Number(item.quantity)} × {item.name}
                      </strong>
                      <small>{idr(item.unitPriceIdr)} / item</small>
                      {item.notes ? <small>{item.notes}</small> : null}
                    </div>
                    <span>{idr(item.totalIdr)}</span>
                  </li>
                ))}
              </ul>
              {dialog.order.notes ? <p>{dialog.order.notes}</p> : null}
              {detailTotals?.service ? (
                <p>Service {idr(detailTotals.service)}</p>
              ) : null}
              {detailTotals?.tax ? <p>Pajak {idr(detailTotals.tax)}</p> : null}
              {detailTotals?.discount ? (
                <p>Diskon {idr(detailTotals.discount)}</p>
              ) : null}
              <div className={pos.cartTotal}>
                <span>Total tagihan</span>
                <strong>{idr(dialog.order.orderTotalIdr)}</strong>
              </div>
              {canManageCharge && canPrintOrder(dialog.order) ? (
                <button
                  className={pos.printButton}
                  onClick={() =>
                    open({ kind: "receipt", orderId: dialog.order.id })
                  }
                  type="button"
                >
                  Cetak Nota
                </button>
              ) : null}
              {["ENTERED", "ACCEPTED", "PREPARING", "READY"].includes(
                dialog.order.status,
              ) ? (
                <button
                  className={pos.remove}
                  onClick={() => {
                    setCancelReason("");
                    open({ kind: "cancel", order: dialog.order });
                  }}
                  type="button"
                >
                  Batalkan pesanan
                </button>
              ) : null}
            </div>
          ) : null}
          {dialog.kind === "cancel" ? (
            <form className={pos.dialogForm} onSubmit={cancelOrder}>
              <p>{dialog.order.orderCode}</p>
              {dialog.order.settlementRoute === "ROOM_CHARGE" ? (
                <p className={pos.dialogHint}>
                  Pembatalan pesanan ini juga mengoreksi tagihan kamar.
                </p>
              ) : null}
              <label className={pos.checkoutField}>
                Alasan pembatalan
                <textarea
                  disabled={working}
                  maxLength={1000}
                  onChange={(event) => setCancelReason(event.target.value)}
                  required
                  rows={3}
                  value={cancelReason}
                />
              </label>
              {(dialog.order.stockDeductedUnits ?? 0) > 0 ? (
                <p className={pos.dialogHint}>
                  Stok yang sempat terpotong dikembalikan otomatis untuk produk
                  dengan Pantau stok aktif di Pengaturan.
                </p>
              ) : null}
              <button
                className={pos.save}
                disabled={working || cancelReason.trim().length < 3}
                type="submit"
              >
                Konfirmasi pembatalan
              </button>
            </form>
          ) : null}
        </FnbDialog>
      ) : null}
    </div>
  );
}
