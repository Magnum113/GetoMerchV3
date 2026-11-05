import assert from "node:assert/strict";
import { wbOrderStatus, wbRublePrice, wbSizeSku, matchWbProduct, type WbOrder } from "@/lib/wb/domain";
import { isActiveOrder, canDownloadMarketplaceLabel, urgencyCompare } from "@/lib/marketplace/orders";
import { allocateOrderResources, productBlankKey } from "@/lib/ozon/order-resource-allocation";
import type { OzonOrder, Product } from "@/lib/types";

assert.equal(wbSizeSku("D8-TSH-EMB-WHT", "2XL"), "D8-TSH-EMB-WHT-XXL");
assert.equal(wbSizeSku("D8-TSH-EMB-WHT-S", "S"), "D8-TSH-EMB-WHT-S");
assert.equal(wbSizeSku("D8", "46"), null);
assert.equal(matchWbProduct("D8-L", [{ id: "one", sku: "D8-L" }]), "one");
assert.equal(matchWbProduct("D8-L", [{ id: "one", sku: "D8-L" }, { id: "two", sku: "other", legacy_skus: ["D8-L"] }]), null);
assert.equal(matchWbProduct(null, [{ id: "one", sku: null }]), null);
assert.equal(matchWbProduct("D2-TSH-EMB-BLK-XXL", [{ id: "one", sku: "D2-TSH-EMB-BLK-2XL" }]), "one");
assert.equal(matchWbProduct("D18-HDY-EMB-BLK-REG-NF-XXL", [{ id: "one", sku: "D18-HDY-EMB-BLK-REG-NF-2XL" }]), "one");
assert.equal(matchWbProduct("D2-XXL", [{ id: "one", sku: "D2-2XL" }, { id: "two", sku: "D2-XXL" }]), null);
assert.equal(wbRublePrice({ currencyCode: 933, price: 8742, convertedCurrencyCode: 643, convertedPrice: 239557 } as WbOrder), 2395.57);
assert.equal(wbRublePrice({ currencyCode: 933, price: 8742, convertedCurrencyCode: 933, convertedPrice: 8742 } as WbOrder), null);
assert.equal(wbRublePrice({ currencyCode: 643, price: 530000 } as WbOrder), 5300);
for (const [supplierStatus, wbStatus, expected] of [
  ["new", "waiting", "awaiting_packaging"], ["confirm", "waiting", "awaiting_deliver"],
  ["complete", "waiting", "sent_by_seller"], ["complete", "sorted", "delivering"],
  ["complete", "sold", "delivered"], ["confirm", "declined_by_client", "cancelled"],
  ["complete", "canceled_by_client", "cancelled"], ["cancel", "waiting", "cancelled"],
  ["unexpected", "future_status", "wb_unknown"],
]) assert.equal(wbOrderStatus({ id: 1, supplierStatus, wbStatus }), expected);

const finished = { id: "finished", category_id: "category", fabric_id: "fabric", color_id: "color", size_id: "L", design_id: "design", decoration_type: { made_at: "own" } } as Product;
const blank = { ...finished, id: "blank", is_blank: true } as Product;
const order = (id: string, marketplace: "ozon" | "wb", status = "awaiting_packaging"): OzonOrder => ({
  id, marketplace, posting_number: id, status, source: "fbs", shipped_at: null,
  in_process_at: "2026-11-05T00:00:00Z", created_at: "2026-11-05T00:00:00Z",
  items: [{ id: `item-${id}`, quantity: 1, product: finished, product_id: finished.id }],
} as OzonOrder);
const ozon = order("1", "ozon"), wb = order("2", "wb");
function allocate(orders: OzonOrder[], stock = 1) {
  return allocateOrderResources({ orders: orders.filter(isActiveOrder).sort(urgencyCompare),
    productStock: new Map([["finished", new Map([["own", 0]])], ["blank", new Map([["own", stock]])]]),
    printStock: new Map([["design", new Map([["own", 1]])]]),
    blankByKey: new Map([[productBlankKey("category", "fabric", "color", "L"), blank]]),
    warehouseTypeById: new Map([["own", "own"]]), warehouseNameById: new Map([["own", "Own"]]),
  });
}
let result = allocate([wb, ozon]);
assert.equal(result.get("item-1")?.canOwnProduce, true);
assert.equal(result.get("item-2")?.canOwnProduce, false, "WB cannot reserve the last blank/print already allocated to Ozon");
result = allocate([{ ...ozon, status: "cancelled" }, wb]);
assert.equal(result.get("item-2")?.canOwnProduce, true, "Cancellation releases the shared soft allocation");
assert.equal(isActiveOrder(order("3", "wb", "wb_unknown")), false);
assert.equal(isActiveOrder({ ...wb, shipped_at: "2026-11-05T01:00:00Z" }), false);
assert.equal(canDownloadMarketplaceLabel(wb), false);
assert.equal(canDownloadMarketplaceLabel({ ...wb, wb: { supplierStatus: "confirm", status: "waiting", supplyId: "supply" } }), true);
console.log("Marketplace domain, currency, mapping, status and cross-channel allocation checks passed");
