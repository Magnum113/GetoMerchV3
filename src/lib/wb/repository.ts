import "server-only";

import { queryServerDatabase as query } from "@/lib/db/pool";
import { PostgresCatalogRepository } from "@/lib/db/repositories/catalog";
import { PostgresProductRepository } from "@/lib/db/repositories/products";
import { PostgresWorkshopRepository } from "@/lib/db/repositories/workshop";
import type { OzonOrder, OzonOrderItem } from "@/lib/types";

export async function listWbOrders(limit: number, offset: number) {
  const rows = (await query<OzonOrder & { supplier_status: string; wb_status: string; supply_id: string | null }>(`
    SELECT id, posting_number, external_order_id::float8 AS order_id,
      NULL::text AS order_number, status, wb_status AS substatus,
      source_created_at AS ozon_created_at, source_created_at AS in_process_at,
      shipment_date, 'FBS' AS delivery_method, NULL::text AS warehouse_name,
      NULL::text AS customer_name, total_price::float8 AS total_price, 'fbs' AS source,
      synced_at, shipped_at, shipped_from_warehouse_id, workshop_order_id,
      notes, created_at, supplier_status, wb_status, supply_id
    FROM merch_wb_orders ORDER BY source_created_at DESC, id DESC LIMIT $1 OFFSET $2
  `, [limit + 1, offset])).rows;
  const hasMore = rows.length > limit;
  const orders = rows.slice(0, limit);
  const items = orders.length ? (await query<OzonOrderItem & { nm_id: string; chrt_id: string; barcode: string | null; mapping_error: string | null }>(`
    SELECT id, order_id, offer_id, NULL::text AS ozon_sku, name, quantity,
      price::float8 AS price, product_id, nm_id::text, chrt_id::text, barcode, mapping_error
    FROM merch_wb_order_items WHERE order_id = ANY($1::uuid[]) ORDER BY order_id, id
  `, [orders.map(o => o.id)])).rows : [];
  const catalog = new PostgresCatalogRepository(query);
  const productRepository = new PostgresProductRepository(query, catalog);
  const workshopRepository = new PostgresWorkshopRepository(query, catalog, productRepository);
  const products = new Map((await productRepository.listByIds([...new Set(items.flatMap(i => i.product_id ? [i.product_id] : []))])).map(p => [p.id, p]));
  const workshops = new Map(await Promise.all([...new Set(orders.flatMap(o => o.workshop_order_id ? [o.workshop_order_id] : []))].map(async id => [id, await workshopRepository.get(id)] as const)));
  return {
    hasMore,
    rows: orders.map(({ supplier_status, wb_status, supply_id, ...order }): OzonOrder => ({
      ...order, marketplace: "wb", wb: { supplierStatus: supplier_status, status: wb_status, supplyId: supply_id },
      workshop_order: order.workshop_order_id ? workshops.get(order.workshop_order_id) ?? null : null,
      items: items.filter(i => i.order_id === order.id).map(({ nm_id, chrt_id, barcode, mapping_error, ...item }) => ({
        ...item, product: item.product_id ? products.get(item.product_id) ?? null : null,
        wb: { nmId: nm_id, chrtId: chrt_id, barcode, mappingError: mapping_error },
      })),
    })),
  };
}
