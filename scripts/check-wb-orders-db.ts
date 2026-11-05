import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { getServerDatabasePool, closeServerDatabasePool, queryServerDatabase as query } from "@/lib/db/pool";
import { dispatchServerAdminMutation } from "@/lib/db/mutations/service";
import { executeWbOrdersSync } from "@/lib/wb/sync-orders";
import { listWbOrders } from "@/lib/wb/repository";
import type { JobExecutionContext } from "@/lib/jobs/execution";
import type { WbOrder, WbStatus } from "@/lib/wb/domain";

async function main() {
  const pool = getServerDatabasePool();
  const db = (await pool.query("SELECT current_database() AS name")).rows[0].name;
  if (!/^getomerch_stage9_wb_[a-z0-9_]+$/.test(db)) throw new Error("Refusing tests outside a disposable getomerch_stage9_wb_* database");
  // Baseline ACLs are normally installed by ops/getomerch-postgres-bootstrap.
  await pool.query(`GRANT SELECT,INSERT,UPDATE,DELETE ON merch_warehouses,merch_product_categories,merch_fabric_types,
    merch_colors,merch_sizes,merch_designs,merch_decoration_types,merch_products,merch_inventory,
    merch_print_inventory,merch_transactions,merch_workshop_orders,merch_workshop_order_items,
    merch_ozon_orders,merch_ozon_order_items TO getomerch_app`);
  await pool.query("GRANT USAGE,SELECT ON ALL SEQUENCES IN SCHEMA public TO getomerch_app");
  const id = async (sql: string, values: unknown[] = []) => (await pool.query(sql + " RETURNING id", values)).rows[0].id as string;
  const wh = await id("INSERT INTO merch_warehouses(name,type) VALUES ('Own','own')");
  const workshop = await id("INSERT INTO merch_warehouses(name,type) VALUES ('Workshop','workshop')");
  const category = await id("INSERT INTO merch_product_categories(name,slug) VALUES ('T-shirt','tshirt')");
  const fabric = await id("INSERT INTO merch_fabric_types(name,slug) VALUES ('Cotton','regular')");
  const color = await id("INSERT INTO merch_colors(name) VALUES ('Black')");
  const size = await id("INSERT INTO merch_sizes(name) VALUES ('XXL')");
  const design = await id("INSERT INTO merch_designs(name,type,code) VALUES ('Test','print','D99')");
  const decoration = await id("INSERT INTO merch_decoration_types(name,slug,made_at) VALUES ('Print','print','own')");
  const blank = await id("INSERT INTO merch_products(category_id,fabric_id,color_id,size_id,sku,is_blank) VALUES ($1,$2,$3,$4,'BLANK-S',true)", [category, fabric, color, size]);
  const product = await id("INSERT INTO merch_products(category_id,fabric_id,color_id,size_id,design_id,decoration_type_id,sku) VALUES ($1,$2,$3,$4,$5,$6,'D99-TSH-PRT-BLK-2XL')", [category, fabric, color, size, design, decoration]);
  await pool.query("INSERT INTO merch_inventory(product_id,warehouse_id,quantity) VALUES ($1,$3,0),($2,$3,4)", [product, blank, wh]);
  await pool.query("INSERT INTO merch_print_inventory(design_id,warehouse_id,quantity) VALUES ($1,$2,4)", [design, wh]);
  // All application queries run with the real restricted role, including new pool connections.
  pool.on("connect", client => { void client.query("SET ROLE getomerch_app"); });
  await pool.query("SET ROLE getomerch_app");

  const external: WbOrder[] = [101, 102, 103].map(id => ({ id, article: "D99-TSH-PRT-BLK", nmId: 99, chrtId: 1, skus: ["barcode"], createdAt: "2026-11-04T12:00:00Z", warehouseId: 1, deliveryType: "fbs", price: 530000, currencyCode: 643 }));
  const status = new Map<number, WbStatus>(external.map(o => [o.id, { id: o.id, supplierStatus: "new", wbStatus: "waiting" }]));
  const originalFetch = globalThis.fetch;
  let omitStatus = false;
  globalThis.fetch = async (input, init) => {
    const url = String(input);
    let data: unknown;
    if (url.includes("/content/v2/get/cards/list")) data = { cards: [{ nmID: 99, vendorCode: "D99-TSH-PRT-BLK", title: "Test", sizes: [{ chrtID: 1, techSize: "XXL", skus: ["barcode"] }] }], cursor: { total: 1 } };
    else if (url.endsWith("/orders/new")) data = { orders: external.filter(o => status.get(o.id)?.supplierStatus === "new") };
    else if (url.includes("/orders?")) data = { orders: external, next: 0 };
    else if (url.endsWith("/orders/status")) {
      const ids = JSON.parse(String(init?.body)).orders as number[];
      data = { orders: ids.filter(id => !omitStatus || id !== 103).map(id => status.get(id)) };
    } else throw new Error("Unexpected external request: " + url);
    return new Response(JSON.stringify(data), { headers: { "Content-Type": "application/json" } });
  };
  process.env.WILDBERRIES_API_TOKEN = "test-only";
  const context = { job: { id: randomUUID(), payload: { scope: "active" } }, signal: new AbortController().signal, report: async () => {} } as unknown as JobExecutionContext;
  const snapshot = async () => (await query("SELECT (SELECT sum(quantity) FROM merch_inventory)::int AS stock,(SELECT count(*) FROM merch_transactions)::int AS movements")).rows[0];
  const before = await snapshot();
  assert.equal((await executeWbOrdersSync(context)).created, 3);
  assert.equal((await executeWbOrdersSync(context)).created, 0);
  assert.deepEqual(await snapshot(), before);
  const rows = (await listWbOrders(200, 0)).rows;
  assert.equal(rows.length, 3);
  assert.equal(rows[0].marketplace, "wb");
  assert.equal(rows[0].items?.[0].product_id, product);
  assert.equal(rows[0].items?.[0].offer_id, "D99-TSH-PRT-BLK-2XL");
  const ids = new Map(rows.map(o => [Number(o.posting_number), o.id]));
  const mutation = (action: string, args: unknown[], key = randomUUID(), faultAfter?: string) => dispatchServerAdminMutation(action, args, { actor: "wb-test", sessionId: "test", requestId: randomUUID(), idempotencyKey: key, faultAfter });
  omitStatus = true;
  await assert.rejects(executeWbOrdersSync(context), /не все статусы/);
  assert.deepEqual(await snapshot(), before);
  omitStatus = false;
  status.set(103, { id: 103, supplierStatus: "cancel", wbStatus: "canceled" });
  await executeWbOrdersSync(context);
  await assert.rejects(mutation("shipWbOrder", [ids.get(103), wh]));
  await assert.rejects(mutation("fulfillWbViaProduction", [{ orderId: ids.get(101), ownWarehouseId: wh }], randomUUID(), "after_production"));
  assert.deepEqual(await snapshot(), before, "Production fault rolls back materials and movements");
  const key = randomUUID();
  const args = [{ orderId: ids.get(101), ownWarehouseId: wh }];
  await mutation("fulfillWbViaProduction", args, key);
  const deducted = await snapshot();
  await mutation("fulfillWbViaProduction", args, key);
  assert.deepEqual(await snapshot(), deducted, "Retry is idempotent");
  await assert.rejects(mutation("shipWbOrder", [ids.get(101), wh]));
  await executeWbOrdersSync(context);
  assert.ok((await listWbOrders(200, 0)).rows.find(o => o.id === ids.get(101))?.shipped_at);
  assert.deepEqual(await snapshot(), deducted, "Sync never resets physical shipment");
  await mutation("unshipWbOrder", [ids.get(101)]);
  await assert.rejects(mutation("unshipWbOrder", [ids.get(101)]));

  const ozon = await id("INSERT INTO merch_ozon_orders(posting_number,status,source,synced_at) VALUES ('TEST-OZON','awaiting_deliver','fbs',now())");
  await pool.query("INSERT INTO merch_ozon_order_items(order_id,offer_id,source_item_key,quantity,product_id) VALUES ($1,'D99-TSH-PRT-BLK-S','test-item',1,$2)", [ozon, product]);
  const race = await Promise.allSettled([mutation("shipWbOrder", [ids.get(102), wh]), mutation("shipOzonOrder", [ozon, wh])]);
  assert.equal(race.filter(r => r.status === "fulfilled").length, 1, "Only one channel can deduct the last unit");
  assert.equal((await query("SELECT quantity FROM merch_inventory WHERE product_id=$1 AND warehouse_id=$2", [product, wh])).rows[0].quantity, 0);

  // Reuse the stock engine's workshop path, preserving the exact target SKU.
  await pool.query("UPDATE merch_decoration_types SET made_at='workshop',slug='embroidery' WHERE id=$1", [decoration]);
  await pool.query("UPDATE merch_designs SET type='embroidery' WHERE id=$1", [design]);
  await mutation("createWorkshopOrderFromWb", [{ orderId: ids.get(101), workshopId: workshop, ownWarehouseId: wh }]);
  await mutation("fulfillWbViaWorkshop", [{ orderId: ids.get(101), ownWarehouseId: wh }]);
  assert.ok((await listWbOrders(200, 0)).rows.find(o => o.id === ids.get(101))?.shipped_at);
  globalThis.fetch = originalFetch;
  console.log("WB PostgreSQL restricted-role sync, cancellation, idempotency, rollback, production, workshop and Ozon/WB stock-race checks passed");
}

main().catch(error => { console.error(error); process.exitCode = 1; }).finally(closeServerDatabasePool);
