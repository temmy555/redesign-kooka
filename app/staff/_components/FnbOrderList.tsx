"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";

import type {
  FoodOrderListItem,
  FoodOrderPaymentFilter,
} from "../../../src/modules/commerce/fnb-service";
import type { PaginationMeta } from "../../../src/platform/pagination";
import pos from "../fnb-pos.module.css";
import PaginationControls from "./PaginationControls";

const statusLabels = {
  ENTERED: "Baru",
  PREPARING: "Diproses",
  SERVED: "Disajikan",
  CANCELLED: "Dibatalkan",
} as const;

export type PosStatus = "PREPARING" | "SERVED";

function displayStatus(status: string): keyof typeof statusLabels {
  if (status === "ENTERED" || status === "CANCELLED") return status;
  if (status === "SERVED" || status === "COMPLETED") return "SERVED";
  return "PREPARING";
}

export function paymentState(order: FoodOrderListItem) {
  const paid = Number(order.paidAmountIdr);
  const total = Number(order.orderTotalIdr);
  if (order.status === "CANCELLED") return paid > 0 ? "REFUND" : "CANCELLED";
  if (order.settlementRoute === "ROOM_CHARGE") return "ROOM";
  if (!total) return "NO_CHARGE";
  return paid >= total ? "PAID" : "UNPAID";
}

const paymentLabels = {
  PAID: "Lunas",
  UNPAID: "Belum bayar",
  ROOM: "Tagihan kamar",
  NO_CHARGE: "Tanpa tagihan",
  REFUND: "Perlu refund",
  CANCELLED: "Dibatalkan",
};

export function canPrintOrder(order: FoodOrderListItem) {
  return (
    paymentState(order) === "PAID" &&
    Number(order.paidAmountIdr) === Number(order.orderTotalIdr) &&
    order.receiptStatus === "ISSUED"
  );
}

const filterLabels: Record<FoodOrderPaymentFilter, string> = {
  ALL: "Semua",
  UNPAID: "Belum bayar",
  PAID: "Lunas",
};

const dateFormat = new Intl.DateTimeFormat("id-ID", {
  timeZone: "Asia/Jakarta",
  day: "numeric",
  month: "short",
  hour: "2-digit",
  minute: "2-digit",
});

export function idr(value: string | number) {
  return `Rp${Number(value).toLocaleString("id-ID")}`;
}

export default function FnbOrderList({
  orders,
  unpaidTotal,
  pagination,
  payment,
  search,
  status,
  busy,
  canManageCharge,
  onStatus,
  onDetails,
  onPay,
  onPrint,
}: {
  orders: FoodOrderListItem[];
  unpaidTotal: number;
  pagination: PaginationMeta;
  payment: FoodOrderPaymentFilter;
  search: string;
  status: string;
  busy: boolean;
  canManageCharge: boolean;
  onStatus: (order: FoodOrderListItem, status: PosStatus) => void;
  onDetails: (order: FoodOrderListItem) => void;
  onPay: (order: FoodOrderListItem) => void;
  onPrint: (orderId: string) => void;
}) {
  const router = useRouter();
  function filterUrl(nextPayment: FoodOrderPaymentFilter, nextSearch = search) {
    const query = new URLSearchParams({ view: "orders", payment: nextPayment });
    if (nextSearch) query.set("search", nextSearch);
    if (status !== "ALL") query.set("status", status);
    if (pagination.pageSize !== 10)
      query.set("pageSize", String(pagination.pageSize));
    return `/staff/fnb?${query}`;
  }

  return (
    <section aria-labelledby="fnb-orders" className={pos.orders}>
      <div className={pos.ordersHeading}>
        <h2 id="fnb-orders">Pesanan</h2>
        <form
          onSubmit={(event) => {
            event.preventDefault();
            const query = String(
              new FormData(event.currentTarget).get("search") ?? "",
            ).trim();
            router.replace(filterUrl(payment, query));
          }}
        >
          <input
            aria-label="Cari pesanan"
            defaultValue={search}
            key={search}
            maxLength={120}
            name="search"
            placeholder="Nomor atau nama tamu"
            type="search"
          />
          <button className={pos.printButton} type="submit">
            Cari
          </button>
        </form>
      </div>
      <nav aria-label="Filter pembayaran" className={pos.categories}>
        {(Object.keys(filterLabels) as FoodOrderPaymentFilter[]).map(
          (filter) => (
            <Link
              aria-current={payment === filter ? "page" : undefined}
              href={filterUrl(filter)}
              key={filter}
            >
              {filterLabels[filter]}
              {filter === "UNPAID" ? <span>{unpaidTotal}</span> : null}
            </Link>
          ),
        )}
      </nav>
      <div className={pos.orderLabels} aria-hidden="true">
        <span>Pesanan</span>
        <span>Status order</span>
        <span>Pembayaran</span>
        <span>Total</span>
      </div>
      {orders.length ? (
        orders.map((order) => {
          const current = displayStatus(order.status);
          const settlement = paymentState(order);
          const editable = current === "ENTERED" || current === "PREPARING";
          const count = order.items.reduce(
            (sum, line) => sum + Number(line.quantity),
            0,
          );
          return (
            <article
              aria-label={order.orderCode}
              className={pos.orderRow}
              key={order.id}
            >
              <div className={pos.orderName}>
                <button
                  className={pos.orderDetailsButton}
                  onClick={() => onDetails(order)}
                  type="button"
                >
                  {order.orderCode}
                </button>
                <small>
                  {order.customerName ??
                    (order.settlementRoute === "ROOM_CHARGE"
                      ? "Tamu kamar"
                      : "Pelanggan")}{" "}
                  · {count} item
                </small>
                {order.createdAt ? (
                  <small>{dateFormat.format(new Date(order.createdAt))}</small>
                ) : null}
              </div>
              <div>
                <span className={pos.orderMobileLabel}>Status order</span>
                {editable ? (
                  <select
                    aria-label={`Status order ${order.orderCode}`}
                    className={pos.orderStatus}
                    disabled={busy}
                    value={current}
                    onChange={(event) => {
                      const next = event.target.value;
                      if (next === "PREPARING" || next === "SERVED")
                        onStatus(order, next);
                    }}
                  >
                    {current === "ENTERED" ? (
                      <option value="ENTERED" disabled>
                        Baru
                      </option>
                    ) : null}
                    <option value="PREPARING">Diproses</option>
                    <option value="SERVED">Disajikan</option>
                  </select>
                ) : (
                  <span className={pos.orderStatusText}>
                    {statusLabels[current]}
                  </span>
                )}
              </div>
              <div>
                <span className={pos.orderMobileLabel}>Pembayaran</span>
                <span className={pos.paymentBadge} data-state={settlement}>
                  {paymentLabels[settlement]}
                </span>
              </div>
              <strong className={pos.orderAmount}>
                {idr(order.orderTotalIdr)}
              </strong>
              <div className={pos.orderAction}>
                {canManageCharge &&
                settlement === "UNPAID" &&
                Number(order.paidAmountIdr) === 0 ? (
                  <button
                    className={pos.save}
                    disabled={busy}
                    onClick={() => onPay(order)}
                    type="button"
                  >
                    Bayar
                  </button>
                ) : null}
                {canManageCharge && canPrintOrder(order) ? (
                  <button
                    className={pos.printButton}
                    onClick={() => onPrint(order.id)}
                    type="button"
                  >
                    Cetak Nota
                  </button>
                ) : null}
              </div>
            </article>
          );
        })
      ) : (
        <p className={pos.empty}>Tidak ada pesanan yang cocok.</p>
      )}
      <PaginationControls pageSizes={[10, 20, 50]} pagination={pagination} />
    </section>
  );
}
