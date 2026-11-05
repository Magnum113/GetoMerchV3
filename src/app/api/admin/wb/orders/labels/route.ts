import { NextRequest, NextResponse } from "next/server";
import { requireAdminSession } from "@/lib/admin/auth";
import { AdminApiError, adminErrorResponse } from "@/lib/admin/http";
import { WbApiError } from "@/lib/wb/client";
import { fetchWbLabelPdf } from "@/lib/wb/labels";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";
export async function POST(request: NextRequest) {
  try {
    await requireAdminSession();
    const body = await request.json().catch(() => null);
    const ids: unknown = body?.orderIds;
    if (!Array.isArray(ids) || ids.length < 1 || ids.length > 100 || new Set(ids).size !== ids.length
      || ids.some(id => typeof id !== "string" || !/^[0-9a-f]{8}-[0-9a-f-]{27}$/i.test(id))) {
      throw new AdminApiError(400, "bad_request", "Выберите от 1 до 100 заказов WB без повторов.");
    }
    const bytes = await fetchWbLabelPdf(ids as string[], request.signal);
    return new NextResponse(Buffer.from(bytes), { headers: {
      "Content-Type": "application/pdf", "Content-Disposition": `attachment; filename="wb-labels-${ids.length}-58x40.pdf"`,
      "Cache-Control": "no-store, private", "X-Content-Type-Options": "nosniff",
    } });
  } catch (error) {
    return adminErrorResponse(error instanceof WbApiError ? new AdminApiError(502, "upstream_error", error.message) : error);
  }
}
