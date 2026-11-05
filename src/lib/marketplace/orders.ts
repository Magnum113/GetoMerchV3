import type { OzonOrder } from "@/lib/types";

export const POST_SHIPMENT_STATUSES = new Set([
  "delivering", "delivered", "driver_pickup", "sent_by_seller", "arbitration", "client_arbitration", "not_accepted",
]);
export const TERMINAL_STATUSES = new Set([...POST_SHIPMENT_STATUSES, "cancelled", "wb_unknown"]);
export function marketplaceName(order: OzonOrder) { return order.marketplace === "wb" ? "WB" : "Ozon"; }
export function isActiveOrder(order: OzonOrder) {
  return order.source !== "fbo" && !order.shipped_at && !TERMINAL_STATUSES.has(order.status);
}
export function urgencyCompare(a: OzonOrder, b: OzonOrder) {
  const deadline = (order: OzonOrder) => order.shipment_date ? Date.parse(order.shipment_date) : Infinity;
  const da = deadline(a), db = deadline(b);
  if (da !== db) return da - db;
  const created = (order: OzonOrder) => Date.parse(order.in_process_at ?? order.created_at);
  return created(a) - created(b) || a.id.localeCompare(b.id);
}
export function canDownloadMarketplaceLabel(order: OzonOrder) {
  if (order.marketplace === "wb") return order.status !== "cancelled" && ["confirm", "complete"].includes(order.wb?.supplierStatus ?? "");
  return order.source !== "fbo" && ["awaiting_deliver", "acceptance_in_progress"].includes(order.status);
}
export function wbStatusLabel(order: OzonOrder) {
  if (order.status === "cancelled") return "Отменён";
  if (order.status === "delivered") return "Выкуплен";
  if (order.status === "delivering") return "В доставке WB";
  if (order.status === "sent_by_seller") return "Поставка передана в доставку";
  if (order.status === "awaiting_packaging") return "Новый";
  if (order.status === "awaiting_deliver") return "На сборке";
  return "Проверить статус WB";
}
