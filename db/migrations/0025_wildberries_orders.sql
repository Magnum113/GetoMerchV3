-- WB listings identify sizes independently of the physical inventory SKU.
CREATE TABLE public.merch_wb_listings (
  nm_id bigint NOT NULL,
  chrt_id bigint NOT NULL,
  seller_article text NOT NULL,
  tech_size text NOT NULL,
  barcodes text[] NOT NULL,
  title text NOT NULL,
  product_id uuid REFERENCES public.merch_products(id) ON DELETE RESTRICT,
  mapping_error text,
  synced_at timestamptz NOT NULL,
  PRIMARY KEY (nm_id, chrt_id)
);
CREATE INDEX merch_wb_listings_product_idx ON public.merch_wb_listings(product_id);

CREATE TABLE public.merch_wb_orders (
  id uuid DEFAULT gen_random_uuid() PRIMARY KEY,
  external_order_id bigint NOT NULL UNIQUE,
  posting_number text NOT NULL UNIQUE,
  status text NOT NULL,
  supplier_status text NOT NULL,
  wb_status text NOT NULL,
  source_created_at timestamptz NOT NULL,
  shipment_date timestamptz,
  external_warehouse_id bigint NOT NULL,
  supply_id text,
  total_price numeric(14,2),
  synced_at timestamptz NOT NULL,
  shipped_at timestamptz,
  shipped_from_warehouse_id uuid REFERENCES public.merch_warehouses(id),
  workshop_order_id uuid REFERENCES public.merch_workshop_orders(id),
  notes text,
  created_at timestamptz DEFAULT clock_timestamp() NOT NULL,
  CHECK (external_order_id > 0)
);
CREATE INDEX merch_wb_orders_queue_idx ON public.merch_wb_orders(status, source_created_at, id);
CREATE TABLE public.merch_wb_order_items (
  id uuid DEFAULT gen_random_uuid() PRIMARY KEY,
  order_id uuid NOT NULL UNIQUE REFERENCES public.merch_wb_orders(id) ON DELETE RESTRICT,
  nm_id bigint NOT NULL,
  chrt_id bigint NOT NULL,
  barcode text,
  seller_article text NOT NULL,
  offer_id text NOT NULL,
  name text NOT NULL,
  quantity integer NOT NULL CHECK (quantity = 1),
  price numeric(14,2),
  product_id uuid REFERENCES public.merch_products(id) ON DELETE RESTRICT,
  mapping_error text,
  source_active boolean DEFAULT true NOT NULL,
  shipped_from_warehouse_id uuid REFERENCES public.merch_warehouses(id),
  created_at timestamptz DEFAULT clock_timestamp() NOT NULL
);
CREATE INDEX merch_wb_order_items_product_idx ON public.merch_wb_order_items(product_id);

-- Keep the existing job contract, adding a single core worker job.
ALTER TABLE getomerch_jobs.jobs ADD CONSTRAINT jobs_wb_type_check
  CHECK (type = 'wb_orders_sync' OR type = ANY (ARRAY[
    'ozon_orders_sync','ozon_finance_sync','ozon_prices_sync','ozon_import_preview','ozon_import_apply',
    'marking_prepare_assignment','marking_ozon_validate','marking_ozon_submit','marking_ozon_poll',
    'marking_crpt_auth_refresh','marking_crpt_code_status_sync','marking_crpt_application_submit',
    'marking_crpt_introduction_submit','marking_crpt_document_poll','marking_withdrawal_submit',
    'marking_return_to_circulation_submit','marking_returns_sync','marking_reconcile',
    'marking_suz_order_submit','marking_suz_order_poll'
  ]));
ALTER TABLE getomerch_jobs.jobs DROP CONSTRAINT jobs_type_check;
ALTER TABLE getomerch_jobs.jobs RENAME CONSTRAINT jobs_wb_type_check TO jobs_type_check;

REVOKE ALL ON public.merch_wb_listings, public.merch_wb_orders, public.merch_wb_order_items FROM PUBLIC, getomerch_app;
GRANT SELECT, INSERT, UPDATE ON public.merch_wb_listings, public.merch_wb_orders, public.merch_wb_order_items TO getomerch_app;
GRANT SELECT ON public.merch_wb_listings, public.merch_wb_orders, public.merch_wb_order_items TO getomerch_backup;
