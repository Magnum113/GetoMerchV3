import "server-only";
import { PDFDocument } from "pdf-lib";
import { AdminApiError } from "@/lib/admin/http";
import { queryServerDatabase as query } from "@/lib/db/pool";
import { wbRequest } from "@/lib/wb/client";

export async function fetchWbLabelPdf(ids: string[], signal?: AbortSignal) {
  const rows = (await query<{ id: string; external_order_id: string; supplier_status: string; status: string }>(
    "SELECT id,external_order_id::text,supplier_status,status FROM merch_wb_orders WHERE id=ANY($1::uuid[])", [ids],
  )).rows;
  if (rows.length !== ids.length) throw new AdminApiError(404, "not_found", "Не все заказы WB найдены.");
  if (rows.some(o => o.status === "cancelled" || !["confirm", "complete"].includes(o.supplier_status))) {
    throw new AdminApiError(409, "conflict", "Добавьте новые заказы в поставку в кабинете WB, затем синхронизируйте. WB выдаёт этикетки после подтверждения сборки.");
  }
  const byId = new Map(rows.map(o => [o.id, o]));
  const ordered = ids.map(id => Number(byId.get(id)!.external_order_id));
  const data = await wbRequest<{ stickers: Array<{ orderId: number; file: string }> }>(
    "/api/v3/orders/stickers?type=png&width=58&height=40", { orders: ordered }, { signal },
  );
  const stickers = new Map(data.stickers.map(s => [s.orderId, s.file]));
  if (ordered.some(id => !stickers.has(id))) throw new AdminApiError(502, "upstream_error", "WB вернул не все этикетки. Неполный PDF не сохранён.");
  const pdf = await PDFDocument.create();
  for (const id of ordered) {
    // Embed the original WB sticker and barcode, not a locally redrawn label.
    const png = Buffer.from(stickers.get(id)!, "base64");
    if (png.length > 5_000_000) throw new Error("WB sticker exceeds size limit");
    const image = await pdf.embedPng(png);
    const width = 58 * 72 / 25.4, height = 40 * 72 / 25.4;
    pdf.addPage([width, height]).drawImage(image, { x: 0, y: 0, width, height });
  }
  return pdf.save();
}
