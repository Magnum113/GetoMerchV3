import { productBlankKey, type OrderResourceAllocationInput } from "@/lib/ozon/order-resource-allocation";
import type { OzonOrder, Product, Warehouse } from "@/lib/types";

type PreparationInput = Pick<OrderResourceAllocationInput, "orders" | "productStock" | "printStock" | "blankByKey" | "warehouseNameById"> & {
  ownWarehouse?: Warehouse;
  defaultWorkshop?: Warehouse;
};

type Material = { key: string; label: string };
type Destination = { id: string; name: string };
type Action = "prepare" | "transfer" | "order";
type PlanLine = Material & { orderId: string; action: Action; quantity: number; destination?: Destination };
type Demand = {
  quantity: number;
  blankId?: string;
  blank: Material;
  print?: Material;
  workshop?: Destination;
};

const ownDestination: Destination = { id: "own", name: "Свой цех" };

export function planOrderPreparation(input: PreparationInput) {
  const stock = new Map([...input.productStock].map(([id, rows]) => [id, new Map(rows)]));
  const ownId = input.ownWarehouse?.id;
  const defaultWorkshop = input.defaultWorkshop && { id: input.defaultWorkshop.id, name: input.defaultWorkshop.name };
  const ownPrints = new Map([...input.printStock].map(([id, rows]) => [id, ownId ? rows.get(ownId) ?? 0 : 0]));
  const lines: PlanLine[] = [];
  const unresolved = new Map<string, number>();
  const pending = new Map<string, Demand[]>();
  const missingPlainProduct = new Set<string>();

  const add = (orderId: string, action: Action, material: Material, quantity: number, destination?: Destination) => {
    if (quantity > 0) lines.push({ ...material, orderId, action, quantity, destination });
  };
  const flag = (orderId: string) => unresolved.set(orderId, (unresolved.get(orderId) ?? 0) + 1);

  function demandFor(product: Product, quantity: number): Demand {
    const key = productBlankKey(product.category_id, product.fabric_id, product.color_id, product.size_id);
    const blank = input.blankByKey.get(key);
    return {
      quantity,
      blankId: blank?.id,
      blank: { key: `blank:${key}`, label: `Заготовка · ${variantLabel(blank ?? product)}` },
    };
  }

  function coverInWorkshop(demand: Demand, warehouseId?: string) {
    if (demand.blankId) demand.quantity -= take(stock.get(demand.blankId), warehouseId, demand.quantity);
  }

  function planMaterials(orderId: string, demand: Demand) {
    const { quantity, blankId, blank, print, workshop } = demand;
    const ownBlanks = take(blankId ? stock.get(blankId) : undefined, ownId, quantity);
    add(orderId, workshop ? "transfer" : "prepare", blank, ownBlanks, workshop);
    add(orderId, "order", blank, quantity - ownBlanks, workshop ?? ownDestination);
    if (print && ownId) {
      const available = take(ownPrints, print.key, quantity);
      add(orderId, "prepare", print, available);
      add(orderId, "order", print, quantity - available, ownDestination);
    }
  }

  // Sent/ready workshop jobs haven't been deducted from inventory yet. Cover
  // their needs at that workshop before offering its stock to new jobs.
  const workshopBacklog: { orderId: string; demand: Demand }[] = [];
  const remainingOrders: OzonOrder[] = [];
  for (const order of input.orders) {
    const workshop = order.workshop_order;
    if (workshop?.status !== "sent" && workshop?.status !== "ready") {
      remainingOrders.push(order);
      continue;
    }
    const destination = { id: workshop.workshop_id, name: input.warehouseNameById.get(workshop.workshop_id) ?? "Цех вышивки" };
    for (const item of order.items ?? []) {
      if (!item.product) { flag(order.id); continue; }
      const demand = { ...demandFor(item.product, item.quantity), workshop: destination };
      coverInWorkshop(demand, workshop.workshop_id);
      if (demand.quantity) workshopBacklog.push({ orderId: order.id, demand });
    }
  }

  // Protect received workshop pieces and reserve finished items before planning
  // new work; quantities of unfinished orders never include existing finished units.
  const readyFirst = [
    ...remainingOrders.filter((order) => order.workshop_order?.status === "received"),
    ...remainingOrders.filter((order) => order.workshop_order?.status !== "received"),
  ];
  const unfinished = new Map<string, { product: Product; quantity: number }[]>();
  for (const order of readyFirst) {
    const items = [];
    for (const item of order.items ?? []) {
      const product = item.product;
      if (!product) { flag(order.id); continue; }
      let quantity = item.quantity;
      const byWarehouse = stock.get(product.id);
      for (const warehouseId of byWarehouse?.keys() ?? []) {
        quantity -= take(byWarehouse, warehouseId, quantity);
        if (quantity === 0) break;
      }
      if (quantity > 0) items.push({ product, quantity });
    }
    unfinished.set(order.id, items);
  }
  for (const { orderId, demand } of workshopBacklog) planMaterials(orderId, demand);

  for (const order of remainingOrders) {
    const orderDemands: Demand[] = [];
    for (const { product, quantity } of unfinished.get(order.id) ?? []) {
      const demand = demandFor(product, quantity);
      if (product.is_blank) {
        add(order.id, "order", demand.blank, quantity, ownDestination);
        missingPlainProduct.add(order.id);
        continue;
      }
      if (product.decoration_type?.made_at === "workshop") {
        if (!defaultWorkshop) { flag(order.id); continue; }
        demand.workshop = defaultWorkshop;
        coverInWorkshop(demand, defaultWorkshop.id);
      } else {
        if (!product.design_id || !ownId) { flag(order.id); continue; }
        demand.print = { key: product.design_id, label: `Принт · ${product.design?.name ?? product.sku ?? "Без названия"}` };
      }
      if (demand.quantity > 0) orderDemands.push(demand);
    }
    if (orderDemands.length > 0) pending.set(order.id, orderDemands);
  }

  // Complete kits get first claim on own stock. Then count the remaining
  // materials independently to produce a complete list of shortages.
  for (const [orderId, demands] of pending) {
    if (unresolved.has(orderId) || missingPlainProduct.has(orderId) || !canPrepare(demands)) continue;
    for (const demand of demands) planMaterials(orderId, demand);
    pending.delete(orderId);
  }
  for (const [orderId, demands] of pending) {
    for (const demand of demands) planMaterials(orderId, demand);
  }

  function canPrepare(demands: Demand[]) {
    if (!ownId) return false;
    const blanks = new Map<string, number>();
    const prints = new Map<string, number>();
    for (const { blankId, print, quantity } of demands) {
      if (!blankId) return false;
      const blankQuantity = (blanks.get(blankId) ?? 0) + quantity;
      if (blankQuantity > (stock.get(blankId)?.get(ownId) ?? 0)) return false;
      blanks.set(blankId, blankQuantity);
      if (print) {
        const printQuantity = (prints.get(print.key) ?? 0) + quantity;
        if (printQuantity > (ownPrints.get(print.key) ?? 0)) return false;
        prints.set(print.key, printQuantity);
      }
    }
    return true;
  }

  return { lines, unresolved };
}

export function summarizeOrderPreparation(plan: ReturnType<typeof planOrderPreparation>, orders: OzonOrder[]) {
  const ids = new Set(orders.map((order) => order.id));
  type SummaryRow = Omit<PlanLine, "orderId" | "action">;
  const groups: Record<Action, Map<string, SummaryRow>> = {
    prepare: new Map(), transfer: new Map(), order: new Map(),
  };
  for (const { orderId, action, key, label, quantity, destination } of plan.lines) {
    if (!ids.has(orderId)) continue;
    const rowKey = `${key}|${destination?.id ?? ""}`;
    const group = groups[action];
    const row = group.get(rowKey);
    group.set(rowKey, { key: rowKey, label, destination, quantity: (row?.quantity ?? 0) + quantity });
  }
  const sort = (rows: Map<string, SummaryRow>) => [...rows.values()]
    .sort((a, b) => a.label.localeCompare(b.label, "ru", { numeric: true }));
  return {
    prepare: sort(groups.prepare),
    transfer: sort(groups.transfer),
    order: sort(groups.order),
    unresolved: orders.reduce((sum, order) => sum + (plan.unresolved.get(order.id) ?? 0), 0),
  };
}

function take(stock: Map<string, number> | undefined, key: string | undefined, quantity: number) {
  if (!stock || !key) return 0;
  const available = Math.max(0, stock.get(key) ?? 0);
  const taken = Math.min(available, quantity);
  if (taken > 0) stock.set(key, available - taken);
  return taken;
}

function variantLabel(product: Product) {
  const details = [product.category?.name, product.fabric?.name, product.color?.name, product.size?.name];
  return details.every(Boolean) ? details.join(" · ") : product.sku ?? details.filter(Boolean).join(" · ");
}
