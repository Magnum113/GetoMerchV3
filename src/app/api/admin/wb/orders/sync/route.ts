import { NextRequest } from "next/server";
import { adminErrorResponse, adminJson } from "@/lib/admin/http";
import { enqueueOzonJob } from "@/lib/jobs/http";

export const dynamic = "force-dynamic";
export async function POST(request: NextRequest) {
  try {
    const scope = request.nextUrl.searchParams.get("scope") === "all" ? "all" : "active";
    const queued = await enqueueOzonJob(request, { type: "wb_orders_sync", dedupeKey: `wb-orders:${scope}`, payload: { scope }, maxAttempts: 3 });
    return adminJson({ queued: true, jobId: queued.job.id, reused: queued.reused }, { status: 202 });
  } catch (error) { return adminErrorResponse(error); }
}
