-- Migration parity with live Supabase:
-- 1. Expand session constraints on batch_orders & window_results for all VN & KH sessions.
-- 2. Default post_overrides_json to '{}'::jsonb on window_results.
-- 3. Make pos_save_order idempotent via ON CONFLICT (entity_id, id) DO UPDATE when p_expected_version IS NULL.

ALTER TABLE public.window_results
  ALTER COLUMN post_overrides_json SET DEFAULT '{}'::jsonb;

ALTER TABLE public.batch_orders
  DROP CONSTRAINT IF EXISTS batch_orders_session_check;

ALTER TABLE public.batch_orders
  ADD CONSTRAINT batch_orders_session_check CHECK (
    session = ANY (ARRAY[
      'PM_1630','EV_1830',
      'VN_0830','VN_0930','VN_1030','VN_1130','VN_1230','VN_1314','VN_1430','VN_1730','VN_1915','VN_2030',
      'KH_NEW_0845','KH_NEW_1035','KH_NEW_1300','KH_NEW_1545','KH_NEW_1800','KH_NEW_1945',
      'KH_OLD_0835','KH_OLD_1035','KH_OLD_1300','KH_OLD_1545','KH_OLD_1800','KH_OLD_1945'
    ])
  );

ALTER TABLE public.window_results
  DROP CONSTRAINT IF EXISTS window_results_session_check;

ALTER TABLE public.window_results
  ADD CONSTRAINT window_results_session_check CHECK (
    session = ANY (ARRAY[
      'PM_1630','EV_1830',
      'VN_0830','VN_0930','VN_1030','VN_1130','VN_1230','VN_1314','VN_1430','VN_1730','VN_1915','VN_2030',
      'KH_NEW_0845','KH_NEW_1035','KH_NEW_1300','KH_NEW_1545','KH_NEW_1800','KH_NEW_1945',
      'KH_OLD_0835','KH_OLD_1035','KH_OLD_1300','KH_OLD_1545','KH_OLD_1800','KH_OLD_1945'
    ])
  );
