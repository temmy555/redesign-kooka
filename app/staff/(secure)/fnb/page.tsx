import {
  getFoodOrderPage,
  getPublicMenu,
} from "../../../../src/modules/commerce/fnb-service";
import { getActivePermissionCodes } from "../../../../src/platform/authorization";
import { parsePagination } from "../../../../src/platform/pagination";
import { getActivePropertyId } from "../../../../src/platform/property";
import { requireCurrentSession } from "../../../../src/platform/session";
import FnbActions from "../../_components/FnbActions";
import styles from "../../staff.module.css";

export const dynamic = "force-dynamic";

export default async function FnbPage({
  searchParams = Promise.resolve({}),
}: {
  searchParams?: Promise<Record<string, string | string[] | undefined>>;
} = {}) {
  const session = await requireCurrentSession();
  const propertyId = await getActivePropertyId();
  const permissions = await getActivePermissionCodes(
    session.user.id,
    propertyId,
  );
  if (!permissions.has("fnb.order.manage"))
    return (
      <section className={styles.accessState}>
        <h1>Akses dibatasi</h1>
        <p>Akun Anda tidak memiliki permission F&B.</p>
      </section>
    );

  const query = await searchParams;
  const value = (name: string) => {
    const current = query[name];
    return Array.isArray(current) ? current[0] : current;
  };
  const search = value("search")?.trim().slice(0, 120) ?? "";
  const status = value("status")?.trim().slice(0, 40) || "ALL";
  const paymentQuery = value("payment");
  const payment =
    paymentQuery === "PAID" || paymentQuery === "UNPAID" ? paymentQuery : "ALL";
  const view =
    value("view") === "orders" ||
    (!value("view") &&
      (search || status !== "ALL" || value("page") || paymentQuery))
      ? "orders"
      : "register";
  const pagination = parsePagination(
    { page: value("page"), pageSize: value("pageSize") },
    { defaultPageSize: 10, allowedPageSizes: [10, 20, 50] },
  );
  const [menu, history] = await Promise.all([
    getPublicMenu({ propertyId, locale: "id", includeStock: true }),
    view === "orders"
      ? getFoodOrderPage({
          propertyId,
          session,
          page: pagination.page,
          pageSize: pagination.pageSize,
          search,
          status,
          payment,
        })
      : null,
  ]);
  return (
    <FnbActions
      canManageCharge={permissions.has("fnb.charge.manage")}
      categories={menu.categories}
      history={history}
      payment={payment}
      search={search}
      status={status}
      view={view}
    />
  );
}
