"use client";

import { useId, useMemo, useRef, useState, type FormEvent } from "react";
import { ChevronRight, Plus, Search } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { api } from "@/lib/api";
import type { Inventory, Product, Warehouse } from "@/lib/types";
import { errorMessage } from "@/lib/utils";

type TransferProps = {
  inventory: Inventory[];
  warehouses: Warehouse[];
  initial: { fromWarehouseId?: string; productId?: string };
  onClose: () => void;
  onDone: () => void;
};

function productDetails(product: Product) {
  const title = [product.category?.name, product.fabric?.name, product.color?.name, product.size?.name]
    .filter(Boolean).join(" · ") || "Изделие";
  const design = product.is_blank ? "Заготовка"
    : [product.decoration_type?.name, product.design?.name].filter(Boolean).join(": ") || "Готовое изделие";
  return { title, design };
}

const normalize = (value: string) => value.toLowerCase().replaceAll("ё", "е");

function StockProduct({ product }: { product: Product }) {
  const { title, design } = productDetails(product);
  return (
    <span className="block min-w-0 [overflow-wrap:anywhere]">
      <span className="block font-medium">{title}</span>
      <span title={design} className="line-clamp-2 text-xs font-normal text-muted-foreground">{design}</span>
      {product.sku && <span className="block font-mono text-xs font-normal text-muted-foreground">{product.sku}</span>}
    </span>
  );
}

export function InventoryTransferDialog({ inventory, warehouses, initial, onClose, onDone }: TransferProps) {
  const id = useId();
  const [fromId, setFromId] = useState(() => {
    const preset = warehouses.find((w) => w.id === initial.fromWarehouseId);
    if (preset) return preset.id;
    const stocked = new Set(inventory.filter((row) => row.quantity > 0 && row.product).map((row) => row.warehouse_id));
    return (warehouses.find((w) => w.type === "own" && stocked.has(w.id))
      ?? warehouses.find((w) => stocked.has(w.id)) ?? warehouses[0])?.id ?? "";
  });
  const [destination, setDestination] = useState("");
  const [productId, setProductId] = useState(initial.productId ?? "");
  const [search, setSearch] = useState("");
  const [quantity, setQuantity] = useState("1");
  const [showNotes, setShowNotes] = useState(false);
  const [notes, setNotes] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const opener = useRef<HTMLElement | null>(null);
  const searchInput = useRef<HTMLInputElement>(null);
  const quantityInput = useRef<HTMLInputElement>(null);
  const notesInput = useRef<HTMLTextAreaElement>(null);

  const destinations = warehouses.filter((w) => w.id !== fromId);
  const toId = destinations.some((w) => w.id === destination) ? destination
    : destinations.length === 1 ? destinations[0].id : "";
  const stock = useMemo(() => inventory.filter(
    (row): row is Inventory & { product: Product } => row.warehouse_id === fromId && row.quantity > 0 && !!row.product,
  ), [inventory, fromId]);
  const selected = stock.find((row) => row.product_id === productId);
  const matches = useMemo(() => {
    const terms = normalize(search.trim()).split(/\s+/).filter(Boolean);
    if (!terms.length) return stock;
    return stock.filter(({ product }) => {
      const { title, design } = productDetails(product);
      const text = normalize([title, design, product.sku, ...(product.legacy_skus ?? [])].join(" "));
      return terms.every((term) => text.includes(term));
    });
  }, [search, stock]);
  const amount = Number(quantity);
  const amountError = quantity === "" || !selected ? "" : !Number.isSafeInteger(amount) || amount < 1
    ? "Введите целое количество от 1."
    : amount > selected.quantity ? `На складе только ${selected.quantity} шт.` : "";
  const canSubmit = !busy && !!selected && !!toId && !!fromId && quantity !== "" && !amountError;

  function changeSource(next: string) {
    setFromId(next);
    if (next === toId) setDestination("");
    if (!inventory.some((row) => row.warehouse_id === next && row.product_id === productId && row.quantity > 0)) {
      setProductId("");
    }
    setSearch("");
    setQuantity("1");
    setError("");
  }

  function chooseProduct(next: string) {
    setProductId(next);
    setSearch("");
    setQuantity("1");
    setError("");
    requestAnimationFrame(() => (next ? quantityInput : searchInput).current?.focus());
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!canSubmit || !selected) return;
    setBusy(true);
    setError("");
    try {
      await api.transfer({
        productId: selected.product_id,
        fromWarehouseId: fromId,
        toWarehouseId: toId,
        quantity: amount,
        notes: notes.trim(),
      });
    } catch (cause) {
      setError(errorMessage(cause));
      setBusy(false);
      return;
    }
    toast.success(`Перемещено ${amount} шт.`);
    onClose();
    onDone();
  }

  return (
    <Dialog open onOpenChange={(open) => { if (!open && !busy) onClose(); }}>
      <DialogContent
        className="flex w-[calc(100%_-_2rem)] max-w-lg flex-col p-4 sm:p-6"
        onOpenAutoFocus={(event) => {
          opener.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
          const input = selected ? quantityInput.current : searchInput.current;
          if (input) {
            event.preventDefault();
            input.focus();
          }
        }}
        onCloseAutoFocus={(event) => {
          if (opener.current?.isConnected) {
            event.preventDefault();
            opener.current.focus();
          }
        }}
      >
        <DialogHeader className="shrink-0 pr-6 text-left">
          <DialogTitle>Перемещение между складами</DialogTitle>
          <DialogDescription className="sr-only">Выбор склада, товара и количества для перемещения.</DialogDescription>
        </DialogHeader>

        <form className="flex min-h-0 flex-col gap-4" onSubmit={submit} noValidate aria-busy={busy}>
          <fieldset disabled={busy} className="min-h-0 min-w-0 space-y-4 overflow-y-auto overscroll-contain p-0.5">
            {warehouses.length < 2 ? (
              <p className="text-sm text-muted-foreground">Для перемещения нужен второй склад.</p>
            ) : (
              <>
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                  <div className="grid min-w-0 grid-cols-[3rem_minmax(0,1fr)] items-center gap-2 sm:block sm:space-y-1.5">
                    <Label htmlFor={`${id}-from`}>Откуда</Label>
                    <Select value={fromId} onValueChange={changeSource} disabled={busy}>
                      <SelectTrigger id={`${id}-from`}><SelectValue placeholder="Склад списания" /></SelectTrigger>
                      <SelectContent>
                        {warehouses.map((w) => <SelectItem key={w.id} value={w.id}>{w.name}</SelectItem>)}
                      </SelectContent>
                    </Select>
                  </div>
                  <div className="grid min-w-0 grid-cols-[3rem_minmax(0,1fr)] items-center gap-2 sm:block sm:space-y-1.5">
                    <Label htmlFor={`${id}-to`}>Куда</Label>
                    <Select value={toId} onValueChange={(value) => { setDestination(value); setError(""); }} disabled={busy}>
                      <SelectTrigger id={`${id}-to`}><SelectValue placeholder="Склад назначения" /></SelectTrigger>
                      <SelectContent>
                        {destinations.map((w) => <SelectItem key={w.id} value={w.id}>{w.name}</SelectItem>)}
                      </SelectContent>
                    </Select>
                  </div>
                </div>

                {selected ? (
                  <div className="space-y-1.5">
                    <div className="flex flex-wrap items-center justify-between gap-x-3">
                      <span className="text-sm font-medium">Товар</span>
                      <Button type="button" variant="ghost" size="sm" onClick={() => chooseProduct("")}>Изменить товар</Button>
                    </div>
                    <div className="rounded-md border px-3 py-2.5 text-sm">
                      <StockProduct product={selected.product} />
                      <p className="mt-1.5 text-xs text-muted-foreground">На складе: <span className="font-medium tabular-nums text-foreground">{selected.quantity} шт.</span></p>
                    </div>
                  </div>
                ) : (
                  <div className="space-y-2">
                    {stock.length > 0 ? (
                      <>
                        <Label htmlFor={`${id}-search`}>Товар на складе</Label>
                        <div className="relative">
                          <Search aria-hidden="true" className="absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
                          <Input ref={searchInput} id={`${id}-search`} type="search" className="pl-9" placeholder="Название, размер или артикул" value={search} onChange={(event) => setSearch(event.target.value)} />
                        </div>
                        {matches.length > 0 ? (
                          <ul className="max-h-56 divide-y overflow-y-auto overscroll-contain rounded-md border" aria-label="Товары с остатком">
                            {matches.map((row) => (
                              <li key={row.id}>
                                <Button type="button" variant="ghost" className="h-auto min-h-11 w-full justify-between gap-3 whitespace-normal rounded-none px-3 py-2 text-left focus-visible:ring-inset" onClick={() => chooseProduct(row.product_id)}>
                                  <StockProduct product={row.product} />
                                  <span className="flex shrink-0 items-center gap-1 text-xs tabular-nums">
                                    {row.quantity} шт. <ChevronRight aria-hidden="true" className="text-muted-foreground" />
                                  </span>
                                </Button>
                              </li>
                            ))}
                          </ul>
                        ) : <p className="text-sm text-muted-foreground">По этому запросу ничего не найдено.</p>}
                      </>
                    ) : <p className="text-sm text-muted-foreground">На выбранном складе нет изделий с остатком.</p>}
                  </div>
                )}

                {selected && (
                  <>
                    <div className="space-y-1.5">
                      <Label htmlFor={`${id}-quantity`}>Количество</Label>
                      <div className="flex flex-wrap items-center gap-2">
                        <Input ref={quantityInput} id={`${id}-quantity`} type="number" inputMode="numeric" min={1} max={selected.quantity} step={1}
                          value={quantity} className="w-24 tabular-nums" onChange={(event) => { setQuantity(event.target.value); setError(""); }}
                          aria-invalid={!!amountError} aria-describedby={amountError ? `${id}-quantity-error` : undefined} />
                        {selected.quantity > 1 && <Button type="button" variant="outline" onClick={() => { setQuantity(String(selected.quantity)); setError(""); }}>Весь остаток</Button>}
                      </div>
                      {amountError && <p id={`${id}-quantity-error`} className="text-sm text-destructive" role="status">{amountError}</p>}
                    </div>
                    {showNotes ? (
                      <div className="space-y-1.5">
                        <Label htmlFor={`${id}-notes`}>Комментарий</Label>
                        <Textarea ref={notesInput} id={`${id}-notes`} rows={2} maxLength={5000} value={notes} onChange={(event) => setNotes(event.target.value)} />
                      </div>
                    ) : (
                      <Button type="button" variant="ghost" size="sm" className="-ml-2" onClick={() => {
                        setShowNotes(true);
                        requestAnimationFrame(() => notesInput.current?.focus());
                      }}>
                        <Plus aria-hidden="true" /> Добавить комментарий
                      </Button>
                    )}
                  </>
                )}
              </>
            )}
            {error && <p className="text-sm text-destructive" role="alert">{error}</p>}
          </fieldset>
          <DialogFooter className="shrink-0 flex-row flex-wrap justify-end sm:space-x-0">
            <Button type="button" variant="outline" onClick={onClose} disabled={busy}>Отмена</Button>
            <Button type="submit" disabled={!canSubmit}>{busy ? "Перемещаем…" : "Переместить"}</Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
