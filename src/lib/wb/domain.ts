export type WbCard = {
  nmID: number; vendorCode: string; title: string;
  sizes: Array<{ chrtID: number; techSize: string; skus: string[] }>;
};
export type WbOrder = {
  id: number; article: string; nmId: number; chrtId: number; skus: string[];
  createdAt: string; warehouseId: number; supplyId?: string; deliveryType: string;
  price: number; convertedPrice?: number; currencyCode: number; convertedCurrencyCode?: number;
};
export type WbStatus = { id: number; supplierStatus: string; wbStatus: string };

export function wbOrderStatus(status: WbStatus): string {
  if (status.supplierStatus.startsWith("cancel") || ["canceled", "canceled_by_client", "declined_by_client", "defect", "canceled_by_carrier"].includes(status.wbStatus)) return "cancelled";
  if (status.wbStatus === "sold") return "delivered";
  if (["sorted", "ready_for_pickup", "accepted_by_carrier", "sent_to_carrier", "postponed_delivery"].includes(status.wbStatus)) return "delivering";
  if (status.supplierStatus === "complete") return "sent_by_seller";
  if (status.supplierStatus === "new" && status.wbStatus === "waiting") return "awaiting_packaging";
  if (status.supplierStatus === "confirm" && status.wbStatus === "waiting") return "awaiting_deliver";
  return "wb_unknown";
}

export function wbRublePrice(order: WbOrder): number | null {
  const value = order.convertedCurrencyCode === 643 ? order.convertedPrice
    : order.currencyCode === 643 ? order.price : undefined;
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 0 ? value / 100 : null;
}

export function wbSizeSku(article: string, size: string) {
  const normalized = size.trim().toUpperCase().replace(/^2XL$/, "XXL");
  if (!["XS", "S", "M", "L", "XL", "XXL", "XXXL"].includes(normalized)) return null;
  return article.endsWith(`-${normalized}`) ? article : `${article}-${normalized}`;
}

export function matchWbProduct(sku: string | null, products: Array<{ id: string; sku: string | null; legacy_skus?: string[] | null }>) {
  const normalize = (value: string) => value.replace(/-2XL$/, "-XXL");
  const target = sku ? normalize(sku) : null;
  const ids = new Set(products.filter(p => target != null && (
    (p.sku != null && normalize(p.sku) === target)
    || p.legacy_skus?.some(alias => normalize(alias) === target)
  )).map(p => p.id));
  return ids.size === 1 ? [...ids][0] : null;
}

export type WbSyncResult = {
  scope: "active" | "all"; fetched: number; created: number; updated: number;
  unmatchedItems: number; unmatchedSamples: string[]; mappedListings: number; unmappedListings: number;
};
