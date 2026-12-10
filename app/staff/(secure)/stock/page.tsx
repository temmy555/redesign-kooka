import { getTrackedMenuStock } from "../../../../src/modules/commerce/menu-stock-service";
import { getActivePermissionCodes } from "../../../../src/platform/authorization";
import { getActivePropertyId } from "../../../../src/platform/property";
import { requireCurrentSession } from "../../../../src/platform/session";
import StockWorkspace from "../../_components/StockWorkspace";
import styles from "../../staff.module.css";

export const dynamic = "force-dynamic";

export default async function StockPage({
  searchParams,
}: {
  searchParams: Promise<{ item?: string | string[] }>;
}) {
  const session = await requireCurrentSession();
  const propertyId = await getActivePropertyId();
  const permissions = await getActivePermissionCodes(session.user.id, propertyId);
  if (!permissions.has("commercial.view"))
    return (
      <section className={styles.accessState}>
        <h1>Akses dibatasi</h1>
        <p>Akun Anda belum memiliki akses untuk melihat stok F&amp;B.</p>
      </section>
    );

  const [{ item }, items] = await Promise.all([
    searchParams,
    getTrackedMenuStock({ propertyId, session }),
  ]);
  return (
    <StockWorkspace
      canManage={permissions.has("commercial.manage")}
      initialItemId={typeof item === "string" ? item : undefined}
      items={items}
    />
  );
}
