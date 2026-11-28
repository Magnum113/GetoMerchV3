import { ArrowRightLeft, ClipboardList, PackageOpen, ShoppingCart, TriangleAlert } from "lucide-react";
import { Card, CardContent, CardHeader } from "@/components/ui/card";
import type { summarizeOrderPreparation } from "@/lib/marketplace/order-preparation";

const sections = [
  { key: "prepare", title: "Подготовить у себя", icon: PackageOpen },
  { key: "transfer", title: "Переместить в цех", icon: ArrowRightLeft },
  { key: "order", title: "Заказать", icon: ShoppingCart },
] as const;

type Summary = ReturnType<typeof summarizeOrderPreparation>;

function MaterialRows({ rows, showDestination = false }: { rows: Summary["order"]; showDestination?: boolean }) {
  return (
    <ul className="divide-y">
      {rows.map((row) => (
        <li key={row.key} className="grid grid-cols-[minmax(0,1fr)_auto] items-start gap-2 py-1.5 text-sm">
          <div className="min-w-0 break-words [overflow-wrap:anywhere]">
            {row.label}
            {showDestination && row.destination && <div className="text-xs text-muted-foreground">{row.destination.name}</div>}
          </div>
          <span className="whitespace-nowrap font-semibold tabular-nums">{row.quantity} шт.</span>
        </li>
      ))}
    </ul>
  );
}

export function OrderPreparationSummary({ summary, scope }: {
  summary: Summary;
  scope: string;
}) {
  const visibleSections = sections.filter(({ key }) => summary[key].length > 0);
  if (!visibleSections.length && !summary.unresolved) return null;
  const purchasesByDestination = new Map<string, { name: string; rows: Summary["order"] }>();
  for (const row of summary.order) {
    const id = row.destination?.id ?? "unknown";
    const group = purchasesByDestination.get(id) ?? { name: row.destination?.name ?? "Место назначения не указано", rows: [] };
    group.rows.push(row);
    purchasesByDestination.set(id, group);
  }

  return (
    <Card className="mb-3 min-w-0 rounded-lg" role="region" aria-labelledby="order-preparation-title">
      <CardHeader className="gap-1 space-y-0 px-4 py-3 sm:px-5">
        <h2 id="order-preparation-title" className="flex items-center gap-2 text-sm font-semibold">
          <ClipboardList className="size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
          Подготовка к заказам
        </h2>
        <p className="text-xs text-muted-foreground">Активные заказы · {scope}</p>
      </CardHeader>
      <CardContent className="px-4 pb-4 pt-0 sm:px-5">
        {visibleSections.length > 0 && (
          <div className="grid grid-cols-[repeat(auto-fit,minmax(min(100%,16rem),1fr))] gap-x-6 gap-y-4">
            {visibleSections.map(({ key, title, icon: Icon }) => (
              <section key={key} className="min-w-0">
                <h3 className="mb-1 flex items-center gap-2 text-sm font-medium">
                  <Icon className={`size-4 shrink-0 ${key === "order" ? "text-amber-700 dark:text-amber-400" : "text-muted-foreground"}`} aria-hidden="true" />
                  {title}
                </h3>
                {key === "order" ? (
                  <div className="grid gap-2">
                    {[...purchasesByDestination].map(([id, { name, rows }]) => (
                      <div key={id} className="min-w-0">
                        <h4 className="border-b py-1.5 text-xs font-semibold text-muted-foreground [overflow-wrap:anywhere]">{name}</h4>
                        <MaterialRows rows={rows} />
                      </div>
                    ))}
                  </div>
                ) : <MaterialRows rows={summary[key]} showDestination={key === "transfer"} />}
              </section>
            ))}
          </div>
        )}
        {summary.unresolved > 0 && (
          <p className={`flex items-start gap-2 text-xs text-muted-foreground ${visibleSections.length ? "mt-3 border-t pt-3" : ""}`}>
            <TriangleAlert className="size-4 shrink-0 text-amber-700 dark:text-amber-400" aria-hidden="true" />
            <span>Не удалось рассчитать материалы: {summary.unresolved} поз. Проверьте SKU, дизайн и склады.</span>
          </p>
        )}
      </CardContent>
    </Card>
  );
}
