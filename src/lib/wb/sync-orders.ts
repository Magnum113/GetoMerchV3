import "server-only";

import { queryServerDatabase as query } from "@/lib/db/pool";
import { withServerDatabaseTransaction } from "@/lib/db/transaction";
import type { JobExecutionContext } from "@/lib/jobs/execution";
import { wbRequest } from "@/lib/wb/client";
import { matchWbProduct, wbOrderStatus, wbRublePrice, wbSizeSku, type WbCard, type WbOrder, type WbStatus, type WbSyncResult } from "@/lib/wb/domain";

export async function executeWbOrdersSync(context: JobExecutionContext): Promise<WbSyncResult> {
  const { signal } = context;
  const scope = context.job.payload.scope === "all" ? "all" : "active";
  const cards: WbCard[] = [];
  let cursor: Record<string, unknown> = { limit: 100 };
  for (let page = 0; ; page++) {
    if (page > 200) throw new Error("Каталог WB превысил лимит безопасной загрузки.");
    const data = await wbRequest<{ cards: WbCard[]; cursor: { total: number; updatedAt: string; nmID: number } }>("/content/v2/get/cards/list", { settings: { cursor, filter: { withPhoto: -1 } } }, { content: true, signal });
    cards.push(...data.cards);
    if (data.cursor.total < 100) break;
    cursor = { limit: 100, updatedAt: data.cursor.updatedAt, nmID: data.cursor.nmID };
  }
  const products = (await query<{ id: string; sku: string | null; legacy_skus: string[] | null }>("SELECT id, sku, legacy_skus FROM merch_products WHERE is_blank = false ORDER BY id")).rows;
  const productById = new Map(products.map(product => [product.id, product]));
  const listings = cards.flatMap(card => card.sizes.map(size => {
    const sku = wbSizeSku(card.vendorCode, size.techSize);
    const productId = matchWbProduct(sku, products);
    return {
      nm_id: card.nmID, chrt_id: size.chrtID, seller_article: card.vendorCode,
      tech_size: size.techSize, barcodes: size.skus, title: card.title,
      product_id: productId, mapping_error: productId ? null : `Нет однозначного SKU: ${sku ?? `${card.vendorCode} / ${size.techSize}`}`,
      offer_id: (productId ? productById.get(productId)?.sku : null) ?? sku ?? card.vendorCode,
    };
  }));
  const bySize = new Map(listings.map(l => [`${l.nm_id}:${l.chrt_id}`, l]));
  await context.report({ phase: "catalog", listings: listings.length }, "wb_catalog_loaded");
  const fresh = await wbRequest<{ orders: WbOrder[] }>("/api/v3/orders/new", undefined, { signal });
  const snapshots = new Map(fresh.orders.filter(o => o.deliveryType === "fbs").map(o => [o.id, o]));
  // Two 30-day windows: WB limits each history request to 30 days.
  const now = Math.floor(Date.now() / 1000);
  for (let window = 0; window < 2; window++) {
    let next = "0";
    const end = now - window * 30 * 86400;
    for (let page = 0; ; page++) {
      if (page > 100) throw new Error("История WB превысила лимит безопасной загрузки.");
      const data = await wbRequest<{ orders: WbOrder[]; next: string }>(`/api/v3/orders?limit=1000&next=${next}&dateFrom=${end - 30 * 86400}&dateTo=${end}`, undefined, { signal });
      for (const order of data.orders) if (order.deliveryType === "fbs") snapshots.set(order.id, order);
      if (data.orders.length < 1000) break;
      if (!/^\d+$/.test(data.next) || data.next === next) throw new Error("Некорректный курсор WB.");
      next = data.next;
    }
  }
  // Recheck saved active orders even after they disappear from /orders/new or the history window.
  const saved = (await query<{ external_order_id: string }>("SELECT external_order_id::text FROM merch_wb_orders WHERE status IN ('awaiting_packaging','awaiting_deliver','wb_unknown') ORDER BY external_order_id")).rows;
  const ids = [...new Set([...snapshots.keys(), ...saved.map(o => Number(o.external_order_id))])];
  const statuses = new Map<number, WbStatus>();
  for (let i = 0; i < ids.length; i += 1000) {
    const data = await wbRequest<{ orders: WbStatus[] }>("/api/v3/orders/status", { orders: ids.slice(i, i + 1000) }, { signal });
    for (const status of data.orders) statuses.set(status.id, status);
  }
  if (ids.some(id => !statuses.has(id))) throw new Error("WB вернул не все статусы. Синхронизация остановлена без изменения резервов.");
  const result: WbSyncResult = { scope, fetched: snapshots.size, created: 0, updated: 0, unmatchedItems: 0, unmatchedSamples: [], mappedListings: listings.filter(l => l.product_id).length, unmappedListings: listings.filter(l => !l.product_id).length };
  await context.report({ phase: "apply", fetched: snapshots.size }, "wb_orders_loaded");
  // Serialize WB snapshots and stock operations on the same order rows. No stock deltas here.
  await withServerDatabaseTransaction(async tx => {
    await tx("SELECT pg_advisory_xact_lock(hashtextextended('wb-orders-sync', 0))");
    for (const listing of listings) {
      await tx(`INSERT INTO merch_wb_listings (nm_id,chrt_id,seller_article,tech_size,barcodes,title,product_id,mapping_error,synced_at)
        VALUES ($1,$2,$3,$4,$5::text[],$6,$7::uuid,$8,clock_timestamp())
        ON CONFLICT (nm_id,chrt_id) DO UPDATE SET seller_article=EXCLUDED.seller_article,tech_size=EXCLUDED.tech_size,
          barcodes=EXCLUDED.barcodes,title=EXCLUDED.title,product_id=EXCLUDED.product_id,mapping_error=EXCLUDED.mapping_error,synced_at=EXCLUDED.synced_at`,
      [listing.nm_id, listing.chrt_id, listing.seller_article, listing.tech_size, listing.barcodes, listing.title, listing.product_id, listing.mapping_error]);
    }
    for (const order of snapshots.values()) {
      signal.throwIfAborted();
      const status = statuses.get(order.id)!;
      const listing = bySize.get(`${order.nmId}:${order.chrtId}`);
      const barcodeMatches = listing && order.skus.some(sku => listing.barcodes.includes(sku));
      const productId = barcodeMatches ? listing.product_id : null;
      const mappingError = !listing ? "Размер WB отсутствует в каталоге" : !barcodeMatches ? "Штрихкод заказа не совпадает с размером WB" : listing.mapping_error;
      if (!productId) { result.unmatchedItems++; result.unmatchedSamples.push(`${order.id}: ${mappingError}`); }
      const price = wbRublePrice(order);
      const existing = (await tx<{ id: string; shipped_at: string | null; workshop_order_id: string | null }>("SELECT id, shipped_at, workshop_order_id FROM merch_wb_orders WHERE external_order_id=$1 FOR UPDATE", [order.id])).rows[0];
      const row = (await tx<{ id: string }>(`INSERT INTO merch_wb_orders (external_order_id,posting_number,status,supplier_status,wb_status,source_created_at,external_warehouse_id,supply_id,total_price,synced_at)
        VALUES ($1,$2,$3,$4,$5,$6::timestamptz,$7,$8,$9,clock_timestamp())
        ON CONFLICT (external_order_id) DO UPDATE SET status=EXCLUDED.status,supplier_status=EXCLUDED.supplier_status,
          wb_status=EXCLUDED.wb_status,supply_id=EXCLUDED.supply_id,total_price=EXCLUDED.total_price,synced_at=EXCLUDED.synced_at RETURNING id`,
      [order.id, String(order.id), wbOrderStatus(status), status.supplierStatus, status.wbStatus, order.createdAt, order.warehouseId, order.supplyId ?? null, price])).rows[0];
      if (existing) result.updated++; else result.created++;
      // A fulfilled/production-linked item's identity is immutable: syncing must not change what was deducted.
      await tx(`INSERT INTO merch_wb_order_items (order_id,nm_id,chrt_id,barcode,seller_article,offer_id,name,quantity,price,product_id,mapping_error)
        VALUES ($1::uuid,$2,$3,$4,$5,$6,$7,1,$8,$9::uuid,$10)
        ON CONFLICT (order_id) DO UPDATE SET price=EXCLUDED.price,
          product_id=CASE WHEN $11 THEN merch_wb_order_items.product_id ELSE EXCLUDED.product_id END,
          offer_id=CASE WHEN $11 THEN merch_wb_order_items.offer_id ELSE EXCLUDED.offer_id END,
          mapping_error=CASE WHEN $11 THEN merch_wb_order_items.mapping_error ELSE EXCLUDED.mapping_error END`,
      [row.id, order.nmId, order.chrtId, order.skus[0] ?? null, order.article, listing?.offer_id ?? order.article, listing?.title ?? order.article, price, productId, mappingError, Boolean(existing?.shipped_at || existing?.workshop_order_id)]);
    }
    for (const id of ids.filter(id => !snapshots.has(id))) {
      const s = statuses.get(id)!;
      await tx("UPDATE merch_wb_orders SET status=$2,supplier_status=$3,wb_status=$4,synced_at=clock_timestamp() WHERE external_order_id=$1", [id, wbOrderStatus(s), s.supplierStatus, s.wbStatus]);
    }
  });
  result.unmatchedSamples = result.unmatchedSamples.slice(0, 20);
  await context.report({ phase: "complete", ...result }, "wb_orders_synced");
  return result;
}
