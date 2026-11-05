import "server-only";

export class WbApiError extends Error {
  constructor(readonly status: number, path: string) {
    super(`Wildberries ${path}: HTTP ${status}${status === 401 || status === 403 ? ". Проверьте токен и доступ к разделу Маркетплейс/Контент." : ""}`);
  }
}

export async function wbRequest<T>(path: string, body?: unknown, options: { content?: boolean; signal?: AbortSignal } = {}): Promise<T> {
  const token = process.env.WILDBERRIES_API_TOKEN?.trim();
  if (!token) throw new Error("WILDBERRIES_API_TOKEN не настроен на сервере.");
  for (let attempt = 0; ; attempt++) {
    options.signal?.throwIfAborted();
    const response = await fetch(`https://${options.content ? "content-api" : "marketplace-api"}.wildberries.ru${path}`, {
      method: body === undefined ? "GET" : "POST",
      headers: { Authorization: token, "Content-Type": "application/json" },
      body: body === undefined ? undefined : JSON.stringify(body),
      cache: "no-store", signal: AbortSignal.any([AbortSignal.timeout(30_000), ...(options.signal ? [options.signal] : [])]),
    });
    if ((response.status === 429 || response.status >= 500) && attempt < 3) {
      await response.body?.cancel();
      const retry = Number(response.headers.get("x-ratelimit-retry") ?? response.headers.get("retry-after"));
      await new Promise(resolve => setTimeout(resolve, Math.min(30_000, Math.max(1_000 * 2 ** attempt, Number.isFinite(retry) ? retry * 1000 : 0))));
      continue;
    }
    if (!response.ok) throw new WbApiError(response.status, path.split("?")[0]);
    // WB's pagination cursor exceeds Number.MAX_SAFE_INTEGER. Preserve its JSON token.
    return JSON.parse(await response.text(), ((key: string, value: unknown, context?: { source?: string }) => {
      if (key !== "next" || typeof value !== "number") return value;
      if (context?.source) return context.source;
      if (Number.isSafeInteger(value)) return String(value);
      throw new Error("Node.js не поддерживает точный курсор WB. Требуется Node.js 22.3+.");
    }) as (key: string, value: unknown) => unknown) as T;
  }
}
