import { NextRequest } from "next/server";
import { requireAdminSession } from "@/lib/admin/auth";
import { adminErrorResponse, adminJson, parseLimitParam, parseOffsetParam } from "@/lib/admin/http";
import { listWbOrders } from "@/lib/wb/repository";

export const dynamic = "force-dynamic";
export async function GET(request: NextRequest) {
  try {
    await requireAdminSession();
    const limit = parseLimitParam(request.nextUrl.searchParams.get("limit"), { defaultValue: 200, max: 500 });
    const offset = parseOffsetParam(request.nextUrl.searchParams.get("offset"));
    const page = await listWbOrders(limit, offset);
    return adminJson({ data: page.rows, meta: { hasMore: page.hasMore, nextOffset: page.hasMore ? offset + limit : null } });
  } catch (error) { return adminErrorResponse(error); }
}
