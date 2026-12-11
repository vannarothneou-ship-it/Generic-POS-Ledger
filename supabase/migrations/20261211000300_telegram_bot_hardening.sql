-- Forward-only hardening migration for Telegram Result Auto-Post Bot:
-- 1. Adds atomic claim/observability/stability/retry columns on telegram_posted_draws.
-- 2. Adds scheduler heartbeat tracking on telegram_bot_config.
-- 3. Tightens RLS: removes permissive `using (true)` authenticated policies so only
--    server-side `service_role` (verified via admin JWT allow-list in API) can read/write.

alter table public.telegram_bot_config
  add column if not exists last_cron_at timestamptz,
  add column if not exists last_heartbeat_alert_at timestamptz;

alter table public.telegram_posted_draws
  add column if not exists status text not null default 'posted',
  add column if not exists attempts integer not null default 0,
  add column if not exists next_retry_at timestamptz,
  add column if not exists last_error text,
  add column if not exists payload_hash text,
  add column if not exists result_detected_at timestamptz,
  add column if not exists latency_ms integer,
  add column if not exists partial_alerted_at timestamptz,
  add column if not exists updated_at timestamptz not null default now();

alter table public.telegram_posted_draws
  alter column posted_at drop not null,
  alter column posted_at drop default;

do $$
begin
  if not exists (
    select 1
    from pg_constraint
    where conname = 'telegram_posted_draws_status_check'
  ) then
    alter table public.telegram_posted_draws
      add constraint telegram_posted_draws_status_check
      check (
        status in (
          'observing',
          'claiming',
          'posted',
          'failed',
          'skipped_late',
          'partial_alerted'
        )
      );
  end if;
end $$;

create index if not exists idx_telegram_posted_draws_status_retry
  on public.telegram_posted_draws (draw_date desc, status, next_retry_at);

-- Tighten RLS: drop permissive authenticated read/write policies (no `using (true)`).
-- All admin reads/writes go through the authenticated server API using service_role.
drop policy if exists "authenticated_read_telegram_bot_config" on public.telegram_bot_config;
drop policy if exists "authenticated_write_telegram_bot_config" on public.telegram_bot_config;
drop policy if exists "authenticated_read_telegram_posted_draws" on public.telegram_posted_draws;
drop policy if exists "authenticated_write_telegram_posted_draws" on public.telegram_posted_draws;

revoke all on table public.telegram_bot_config from anon, authenticated;
revoke all on table public.telegram_posted_draws from anon, authenticated;
