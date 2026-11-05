WITH tables(name) AS (VALUES ('merch_wb_listings'),('merch_wb_orders'),('merch_wb_order_items'))
SELECT
  'wb_' || name || '_acl' AS check_name,
  has_table_privilege('getomerch_app','public.' || name,'SELECT,INSERT,UPDATE')
    AND NOT has_table_privilege('getomerch_app','public.' || name,'DELETE')
    AND has_table_privilege('getomerch_backup','public.' || name,'SELECT') AS ok,
  'restricted app access; backup read' AS actual,
  'restricted app access; backup read' AS expected
FROM tables
UNION ALL
SELECT 'wb_job_registered',
  position('wb_orders_sync' IN pg_get_constraintdef(oid)) > 0,
  pg_get_constraintdef(oid), 'wb_orders_sync allowed'
FROM pg_constraint WHERE conrelid='getomerch_jobs.jobs'::regclass AND conname='jobs_type_check';
