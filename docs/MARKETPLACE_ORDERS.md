# Marketplace FBS orders

## Physical SKU and external listings

- `merch_products.id` is the physical inventory identity, shared by Ozon and WB.
- WB does not create a second stock SKU. `merch_wb_listings` connects `nmID + chrtID`
  and the size barcodes to an existing SKU: `vendorCode + techSize` (2XL = XXL).
- Exact SKU or legacy alias must resolve to exactly one product. Ambiguous/missing
  mappings and a mismatch between the order barcode and the size are blocked and visible.
- Ozon and WB orders live in separate tables. WB is not mixed into Ozon finance/analytics
  and is not projected into Chestny Znak. WB controls bypass marking explicitly.

## Synchronization

The existing background worker processes `wb_orders_sync`. It loads the complete WB
catalog, new FBS orders, 60-day history in 30-day windows and current statuses. Saved
active orders are rechecked even outside that history window. Incomplete status responses
fail before changing the local queue. No stock is deducted during synchronization.

Each WB assembly task represents one unit; tasks from one basket are kept separate
because their sizes, stickers and cancellations are independent. Prices are displayed
using `convertedPrice / 100` only when `convertedCurrencyCode = 643`, otherwise RUB
`price / 100`. Foreign amounts are never mislabeled as rubles. This is the order amount,
not financial revenue or seller payout.

WB pagination cursors exceed the safe JS integer range. Their original JSON token is
preserved using the JSON.parse source context (Node.js 22.3+).

## Inventory and production

The page always loads BOTH channels before resource allocation. Marketplace/status/search
tabs filter only the display. A single urgency queue allocates finished goods, blank garments
and prints across both channels. An incomplete production kit does not hold resources.
WB API does not provide a shipping deadline in these responses; no deadline is invented.
Known deadlines sort first, otherwise source creation time and a stable order ID are used.

Existing transactional stock/production/workshop logic is reused through an internal
SQL-table allow-list. Order/inventory row locks, retry on serialization/deadlock, idempotency
keys and the audit trail are shared. Sync preserves shipped and workshop-linked item identity.
Cancellation releases only soft allocation, never automatically refunds a physical write-off.

WB actions are LOCAL stock accounting. They do not add tasks to supplies, hand a supply
to WB or claim physical pickup acceptance. Those remain in the seller cabinet. A completed
or cancelled remote WB task cannot be newly written off through the active queue.

## Labels

WB stickers become available after the task is added to a supply (`confirm`). The API
returns PNG/SVG/ZPL, not PDF. The original PNG sticker is embedded without redrawing its
barcode into a 58x40 mm PDF. Single or selected tasks can be printed; mixed marketplace
PDFs contain the original Ozon PDF followed by WB stickers. Incomplete results are rejected.

## Checks and rollout

1. `npx tsx scripts/check-marketplace-orders.ts`
2. `npm run check:ozon-order-allocation`
3. `NODE_OPTIONS=--conditions=react-server npx tsx scripts/check-wb-orders-db.ts`
   against a disposable `getomerch_stage9_wb_*` database only.
4. TypeScript/build, protected route checks and desktop/mobile UI inspection.
5. Apply migration 0025 before activating the release; provision WB token server-side.
6. First live sync: compare API tasks, size mapping and unchanged inventory/movement counts.

Official contract: https://dev.wildberries.ru/openapi/orders-fbs
Live verified read-only endpoints: `/api/v3/orders/new`, `/api/v3/orders`,
`/api/v3/orders/status`, `/api/v3/orders/stickers?type=png&width=58&height=40`,
`/content/v2/get/cards/list`.
