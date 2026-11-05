"use client";
import { downloadPdfResponse } from "@/lib/ozon/package-label-client";

export async function downloadWbLabels(orders: readonly { id: string }[]) {
  const response = await fetch("/api/admin/wb/orders/labels", {
    method: "POST", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ orderIds: orders.map(o => o.id) }), cache: "no-store",
  });
  await downloadPdfResponse(response, `wb-labels-${orders.length}-58x40.pdf`);
}
