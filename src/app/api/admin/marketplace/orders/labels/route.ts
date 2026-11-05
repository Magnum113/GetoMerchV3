import { NextRequest, NextResponse } from "next/server";
import { PDFDocument } from "pdf-lib";
import { requireAdminSession } from "@/lib/admin/auth";
import { AdminApiError, adminErrorResponse } from "@/lib/admin/http";
import { queryServerDatabase as query } from "@/lib/db/pool";
import { fetchWbLabelPdf } from "@/lib/wb/labels";
import { fetchOzonPackageLabelBundle } from "@/lib/ozon/package-label";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";
export async function POST(request: NextRequest) {
  try {
    await requireAdminSession();
    const body = await request.json().catch(() => null);
    const orders: unknown = body?.orders;
    if (!Array.isArray(orders) || orders.length < 1 || orders.length > 100
      || orders.some(o => !o || !["ozon", "wb"].includes(o.marketplace) || typeof o.id !== "string" || !/^[0-9a-f]{8}-[0-9a-f-]{27}$/i.test(o.id))
      || new Set(orders.map(o => o.id)).size !== orders.length) {
      throw new AdminApiError(400, "bad_request", "Выберите от 1 до 100 заказов без повторов.");
    }
    const wbIds = orders.filter(o => o.marketplace === "wb").map(o => o.id as string);
    const ozonIds = orders.filter(o => o.marketplace === "ozon").map(o => o.id as string);
    const documents: Uint8Array[] = [];
    if (ozonIds.length) {
      const rows = (await query<{ id: string; posting_number: string; source: string; status: string }>("SELECT id,posting_number,source,status FROM merch_ozon_orders WHERE id=ANY($1::uuid[])", [ozonIds])).rows;
      if (rows.length !== ozonIds.length) throw new AdminApiError(404, "not_found", "Не все заказы Ozon найдены.");
      if (rows.some(o => o.source !== "fbs" || !["awaiting_deliver", "acceptance_in_progress"].includes(o.status))) throw new AdminApiError(409, "conflict", "Не все заказы Ozon готовы к печати этикеток.");
      const byId = new Map(rows.map(o => [o.id, o.posting_number]));
      documents.push(await fetchOzonPackageLabelBundle(ozonIds.map(id => byId.get(id)!), { signal: request.signal }));
    }
    if (wbIds.length) documents.push(await fetchWbLabelPdf(wbIds, request.signal));
    const pdf = await PDFDocument.create();
    for (const bytes of documents) {
      const source = await PDFDocument.load(bytes);
      for (const page of await pdf.copyPages(source, source.getPageIndices())) pdf.addPage(page);
    }
    return new NextResponse(Buffer.from(await pdf.save()), { headers: {
      "Content-Type": "application/pdf", "Content-Disposition": `attachment; filename="marketplace-labels-${orders.length}.pdf"`,
      "Cache-Control": "no-store, private", "X-Content-Type-Options": "nosniff",
    } });
  } catch (error) { return adminErrorResponse(error); }
}
