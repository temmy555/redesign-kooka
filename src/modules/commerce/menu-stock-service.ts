import "server-only";

import { and, asc, desc, eq, sql } from "drizzle-orm";

import { getDatabase } from "../../db";
import {
  foodOrders,
  menuCategories,
  menuItems,
  menuItemStockMovements,
} from "../../db/schema";
import { recordAuditEvent } from "../../platform/audit";
import { requirePermission } from "../../platform/authorization";
import { AppError } from "../../platform/errors";
import { withIdempotency } from "../../platform/idempotency";
import { stableRequestHash } from "../booking/domain";
import type { FnbStaffSession } from "./fnb-service";
import {
  fnbStockMaximum,
  fnbStockReceiptLimit,
  type FnbStockUnit,
} from "./fnb-stock";

export async function getMenuStockHistory(params: {
  propertyId: string;
  session: FnbStaffSession;
  menuItemId: string;
}) {
  await requirePermission(params.session, params.propertyId, "commercial.view");
  return getDatabase()
    .select({
      id: menuItemStockMovements.id,
      quantityDelta: menuItemStockMovements.quantityDelta,
      isCorrection: menuItemStockMovements.isCorrection,
      unit: menuItemStockMovements.stockUnit,
      note: menuItemStockMovements.note,
      createdAt: menuItemStockMovements.createdAt,
      orderCode: foodOrders.orderCode,
    })
    .from(menuItemStockMovements)
    .innerJoin(menuItems, eq(menuItems.id, menuItemStockMovements.menuItemId))
    .innerJoin(menuCategories, eq(menuCategories.id, menuItems.categoryId))
    .leftJoin(foodOrders, eq(foodOrders.id, menuItemStockMovements.foodOrderId))
    .where(
      and(
        eq(menuItemStockMovements.menuItemId, params.menuItemId),
        eq(menuCategories.propertyId, params.propertyId),
      ),
    )
    .orderBy(
      desc(menuItemStockMovements.createdAt),
      desc(menuItemStockMovements.id),
    )
    .limit(20);
}

export async function getTrackedMenuStock(params: {
  propertyId: string;
  session: FnbStaffSession;
}) {
  await requirePermission(params.session, params.propertyId, "commercial.view");
  const now = new Date();
  return getDatabase()
    .select({
      id: menuItems.id,
      code: menuItems.code,
      name: sql<string>`coalesce((
        select v.name_id from menu_item_versions v
        where v.menu_item_id = menu_items.id
        order by case when v.lifecycle_status = 'ACTIVE'
          and v.effective_from <= ${now}
          and (v.effective_to is null or v.effective_to > ${now})
          then 0 else 1 end, v.version_number desc
        limit 1
      ), menu_items.code)`,
      category: menuCategories.nameId,
      quantity: menuItems.stockQuantity,
      unit: menuItems.stockUnit,
    })
    .from(menuItems)
    .innerJoin(menuCategories, eq(menuCategories.id, menuItems.categoryId))
    .where(and(eq(menuCategories.propertyId, params.propertyId), eq(menuItems.stockTracked, true)))
    .orderBy(asc(menuCategories.sortOrder), asc(menuCategories.nameId), asc(menuItems.sortOrder), asc(menuItems.code));
}

const stockAuditActions = {
  ADD_STOCK: "commercial.menu.stock.add",
  CORRECT_STOCK: "commercial.menu.stock.correct",
  SET_STOCK_TRACKING: "commercial.menu.stock.tracking.set",
} as const;

export async function updateMenuStock(
  params: {
    propertyId: string;
    session: FnbStaffSession;
    idempotencyKey: string;
    menuItemId: string;
  } & (
    | { action: "SET_STOCK_TRACKING"; tracked: boolean; unit: FnbStockUnit }
    | { action: "ADD_STOCK"; quantity: number; note?: string }
    | { action: "CORRECT_STOCK"; quantity: number; expectedQuantity: number; expectedUnit: FnbStockUnit; note: string }
  ),
) {
  await requirePermission(
    params.session,
    params.propertyId,
    "commercial.manage",
  );
  const updatingQuantity = params.action !== "SET_STOCK_TRACKING";
  if (
    params.action === "ADD_STOCK" &&
    (!Number.isInteger(params.quantity) ||
      params.quantity < 1 ||
      params.quantity > fnbStockReceiptLimit)
  ) {
    throw new AppError("VALIDATION_ERROR", "Jumlah stok masuk tidak valid.");
  }
  if (params.action === "CORRECT_STOCK" &&
      (!Number.isInteger(params.quantity) || params.quantity < 0 || params.quantity > fnbStockMaximum || params.note.trim().length < 3))
    throw new AppError("VALIDATION_ERROR", "Isi jumlah stok fisik dan alasan koreksi yang valid.");
  const scope = stockAuditActions[params.action];
  return withIdempotency(
    {
      scope,
      key: params.idempotencyKey,
      requestHash: stableRequestHash({ ...params, session: undefined }),
      ownerUserId: params.session.user.id,
    },
    async (tx) => {
      const [before] = await tx
        .select({
          tracked: menuItems.stockTracked,
          quantity: menuItems.stockQuantity,
          unit: menuItems.stockUnit,
        })
        .from(menuItems)
        .innerJoin(menuCategories, eq(menuCategories.id, menuItems.categoryId))
        .where(
          and(
            eq(menuItems.id, params.menuItemId),
            eq(menuCategories.propertyId, params.propertyId),
          ),
        )
        .limit(1)
        .for("update", { of: menuItems });
      if (!before)
        throw new AppError("NOT_FOUND", "Item menu tidak ditemukan.");
      if (updatingQuantity && !before.tracked)
        throw new AppError(
          "CONFLICT",
          "Produk ini tidak lagi dipantau. Aktifkan Pantau stok di Pengaturan Menu F&B.",
        );
      if (params.action === "CORRECT_STOCK" &&
          (before.quantity !== params.expectedQuantity || before.unit !== params.expectedUnit))
        throw new AppError("CONFLICT", "Stok berubah sejak koreksi dibuka. Periksa jumlah terbaru sebelum menyimpan.");
      const after = { ...before };
      if (params.action === "ADD_STOCK") after.quantity += params.quantity;
      else if (params.action === "CORRECT_STOCK") after.quantity = params.quantity;
      else {
        after.tracked = params.tracked;
        if (params.tracked) after.unit = params.unit;
      }
      if (after.quantity > fnbStockMaximum)
        throw new AppError(
          "VALIDATION_ERROR",
          "Jumlah stok melebihi batas penyimpanan.",
        );
      await tx
        .update(menuItems)
        .set({
          stockTracked: after.tracked,
          stockQuantity: after.quantity,
          stockUnit: after.unit,
          updatedAt: new Date(),
          updatedByUserId: params.session.user.id,
        })
        .where(eq(menuItems.id, params.menuItemId));
      const quantityDelta = after.quantity - before.quantity;
      if (updatingQuantity && quantityDelta !== 0) {
        await tx.insert(menuItemStockMovements).values({
          menuItemId: params.menuItemId,
          quantityDelta,
          isCorrection: params.action === "CORRECT_STOCK",
          stockUnit: after.unit,
          note: params.note?.trim() || null,
          createdByUserId: params.session.user.id,
        });
      }
      await recordAuditEvent(
        {
          propertyId: params.propertyId,
          actorUserId: params.session.user.id,
          actorType: "user",
          action: scope,
          targetType: "menu_item",
          targetId: params.menuItemId,
          before,
          after,
          reason: updatingQuantity ? params.note?.trim() || undefined : undefined,
          result: "SUCCESS",
        },
        tx,
      );
      return {
        resultType: "menu_item",
        resultId: params.menuItemId,
        response: after,
      };
    },
  );
}
