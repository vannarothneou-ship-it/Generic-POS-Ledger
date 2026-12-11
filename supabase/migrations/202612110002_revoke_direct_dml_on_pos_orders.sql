-- Enforce RPC-only writes on POS order tables (prevent direct PostgREST DML bypassing void immutability / audit rules).
revoke insert, update, delete, truncate on public.batch_orders from anon, authenticated;
revoke insert, update, delete, truncate on public.batch_order_lines from anon, authenticated;
revoke insert, update, delete, truncate on public.order_revisions from anon, authenticated;
revoke select on public.batch_orders from anon;
revoke select on public.batch_order_lines from anon;
revoke select on public.order_revisions from anon;
grant select on public.batch_orders to authenticated;
grant select on public.batch_order_lines to authenticated;
grant select on public.order_revisions to authenticated;
