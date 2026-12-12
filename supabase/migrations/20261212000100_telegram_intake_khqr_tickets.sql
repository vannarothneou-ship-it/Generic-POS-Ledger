-- Defense-in-Depth Telegram Intake, Finance Verifier, Bakong KHQR,
-- Rate Limiting & Append-Only Audit Log Schema
-- Idempotent migration: safe to run repeatedly in Supabase SQL Editor or via CLI.

-- 1. Webhook Update Idempotency
create table if not exists public.processed_webhook_updates (
  bot_type text not null check (bot_type in ('CUSTOMER', 'ADMIN')),
  update_id bigint not null,
  chat_id text null,
  processed_at timestamptz not null default now(),
  primary key (bot_type, update_id)
);

create index if not exists idx_processed_webhook_updates_processed_at
  on public.processed_webhook_updates (processed_at desc);

-- 2. Sliding/Fixed Window Rate Limiting Buckets
create table if not exists public.rate_limit_buckets (
  bucket_key text primary key,
  window_start timestamptz not null,
  hit_count integer not null default 1 check (hit_count >= 1)
);

-- 3. Tickets Ledger with Bakong KHQR & Winner Payout Extensions
create table if not exists public.tickets (
  id uuid primary key default gen_random_uuid(),
  ticket_code text not null unique,
  source text not null default 'POS_MANUAL'
    check (source in ('POS_MANUAL', 'TELEGRAM_BOT')),
  telegram_chat_id text null,
  customer_name text null,
  session_id text not null default 'PM_1630',
  draw_date text not null,
  lines jsonb not null default '[]'::jsonb,
  payment_status text not null default 'PAID'
    check (payment_status in ('UNPAID', 'PAID', 'EXPIRED', 'CANCELED')),
  expected_amount numeric(14, 2) null check (expected_amount is null or expected_amount > 0),
  expected_currency text null check (expected_currency is null or expected_currency in ('USD', 'KHR')),
  exchange_rate_khr_per_usd numeric(12, 2) not null default 4050 check (exchange_rate_khr_per_usd > 0),
  expected_amount_khr bigint not null default 0 check (expected_amount_khr >= 0),
  expected_amount_usd numeric(14, 2) not null default 0 check (expected_amount_usd >= 0),
  settled_amount numeric(14, 2) null check (settled_amount is null or settled_amount > 0),
  settled_currency text null check (settled_currency is null or settled_currency in ('USD', 'KHR')),
  khqr_string text null,
  khqr_md5 text null unique,
  khqr_expires_at timestamptz null,
  paid_at timestamptz null,
  verifier_flags jsonb not null default '[]'::jsonb,
  win_status text not null default 'PENDING_DRAW'
    check (win_status in ('PENDING_DRAW', 'LOST', 'WON_UNPAID', 'WON_PAID')),
  payout_amount_usd numeric(14, 2) not null default 0 check (payout_amount_usd >= 0),
  payout_amount_khr numeric(14, 2) not null default 0 check (payout_amount_khr >= 0),
  winner_notified_at timestamptz null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- Ensure columns exist if tickets table already existed prior to this migration
alter table public.tickets add column if not exists source text not null default 'POS_MANUAL';
alter table public.tickets add column if not exists telegram_chat_id text null;
alter table public.tickets add column if not exists payment_status text not null default 'PAID';
alter table public.tickets add column if not exists expected_amount numeric(14, 2) null;
alter table public.tickets add column if not exists expected_currency text null;
alter table public.tickets add column if not exists settled_amount numeric(14, 2) null;
alter table public.tickets add column if not exists settled_currency text null;
alter table public.tickets add column if not exists khqr_string text null;
alter table public.tickets add column if not exists khqr_md5 text null;
alter table public.tickets add column if not exists khqr_expires_at timestamptz null;
alter table public.tickets add column if not exists paid_at timestamptz null;
alter table public.tickets add column if not exists verifier_flags jsonb not null default '[]'::jsonb;
alter table public.tickets add column if not exists win_status text not null default 'PENDING_DRAW';
alter table public.tickets add column if not exists payout_amount_usd numeric(14, 2) not null default 0;
alter table public.tickets add column if not exists payout_amount_khr numeric(14, 2) not null default 0;
alter table public.tickets add column if not exists winner_notified_at timestamptz null;

create unique index if not exists idx_tickets_khqr_md5_unique
  on public.tickets (khqr_md5)
  where khqr_md5 is not null;

create index if not exists idx_tickets_session_date_status
  on public.tickets (draw_date, session_id, payment_status, win_status);

create index if not exists idx_tickets_telegram_chat_created
  on public.tickets (telegram_chat_id, created_at desc);

-- 4. Telegram Customer Conversation Sessions
create table if not exists public.telegram_sessions (
  chat_id text primary key,
  customer_name text null,
  username text null,
  state text not null default 'IDLE'
    check (state in ('IDLE', 'AWAITING_CONFIRMATION', 'AWAITING_PAYMENT')),
  active_ticket_id uuid null references public.tickets (id) on delete set null,
  draft_payload jsonb null,
  updated_at timestamptz not null default now()
);

-- 5. Immutable Append-Only Audit Logs
create table if not exists public.audit_logs (
  id uuid primary key default gen_random_uuid(),
  event_type text not null,
  actor_type text not null
    check (actor_type in ('CUSTOMER_TG', 'ADMIN_TG', 'BAKONG_API', 'SYSTEM_CRON', 'POS_UI')),
  actor_id text null,
  ticket_id uuid null references public.tickets (id) on delete set null,
  before_state jsonb null,
  after_state jsonb null,
  metadata jsonb null,
  created_at timestamptz not null default now()
);

create index if not exists idx_audit_logs_created_at
  on public.audit_logs (created_at desc);

create index if not exists idx_audit_logs_ticket_id
  on public.audit_logs (ticket_id, created_at desc);

-- Trigger enforcing append-only immutability on audit_logs
create or replace function public.prevent_audit_log_mutation()
returns trigger
language plpgsql
as $$
begin
  raise exception 'audit_logs is append-only';
end;
$$;

drop trigger if exists trg_audit_logs_append_only_update on public.audit_logs;
create trigger trg_audit_logs_append_only_update
  before update on public.audit_logs
  for each row execute function public.prevent_audit_log_mutation();

drop trigger if exists trg_audit_logs_append_only_delete on public.audit_logs;
create trigger trg_audit_logs_append_only_delete
  before delete on public.audit_logs
  for each row execute function public.prevent_audit_log_mutation();

-- Atomic payment settlement transition: ONLY transitions UNPAID -> PAID once.
create or replace function public.settle_ticket_payment(
  p_ticket_id uuid,
  p_settled_amount numeric,
  p_settled_currency text
)
returns setof public.tickets
language sql
security definer
set search_path = public
as $$
  update public.tickets
     set payment_status = 'PAID',
         paid_at = now(),
         settled_amount = p_settled_amount,
         settled_currency = p_settled_currency,
         updated_at = now()
   where id = p_ticket_id
     and payment_status = 'UNPAID'
  returning *;
$$;

revoke all on function public.settle_ticket_payment(uuid, numeric, text) from public;
grant execute on function public.settle_ticket_payment(uuid, numeric, text) to service_role;

-- Atomic rate-limit window incrementer RPC
create or replace function public.increment_rate_limit(
  p_bucket_key text,
  p_max_hits integer,
  p_window_seconds integer
)
returns table (allowed boolean, current_hits integer, reset_at timestamptz)
language plpgsql
security definer
set search_path = public
as $$
declare
  v_now timestamptz := now();
  v_cutoff timestamptz := v_now - make_interval(secs => p_window_seconds);
  v_hits integer;
  v_win timestamptz;
begin
  insert into public.rate_limit_buckets (bucket_key, window_start, hit_count)
  values (p_bucket_key, v_now, 1)
  on conflict (bucket_key) do update
    set window_start = case
          when public.rate_limit_buckets.window_start <= v_cutoff then v_now
          else public.rate_limit_buckets.window_start
        end,
        hit_count = case
          when public.rate_limit_buckets.window_start <= v_cutoff then 1
          else public.rate_limit_buckets.hit_count + 1
        end
  returning public.rate_limit_buckets.hit_count, public.rate_limit_buckets.window_start
  into v_hits, v_win;

  return query
    select (v_hits <= p_max_hits), v_hits, (v_win + make_interval(secs => p_window_seconds));
end;
$$;

revoke all on function public.increment_rate_limit(text, integer, integer) from public;
grant execute on function public.increment_rate_limit(text, integer, integer) to service_role;

-- Row Level Security (RLS) & Locked-Down Privileges
alter table public.processed_webhook_updates enable row level security;
alter table public.rate_limit_buckets enable row level security;
alter table public.telegram_sessions enable row level security;
alter table public.audit_logs enable row level security;
alter table public.tickets enable row level security;

-- Revoke direct write privileges from anon and authenticated roles
revoke insert, update, delete on public.processed_webhook_updates from anon, authenticated;
revoke insert, update, delete on public.rate_limit_buckets from anon, authenticated;
revoke insert, update, delete on public.telegram_sessions from anon, authenticated;
revoke insert, update, delete on public.audit_logs from anon, authenticated;
revoke insert, update, delete on public.tickets from anon, authenticated;
revoke select on public.processed_webhook_updates, public.rate_limit_buckets, public.telegram_sessions, public.audit_logs from anon;

drop policy if exists "service_role_all_processed_webhook_updates" on public.processed_webhook_updates;
create policy "service_role_all_processed_webhook_updates"
  on public.processed_webhook_updates
  for all
  to service_role
  using (true)
  with check (true);

drop policy if exists "service_role_all_rate_limit_buckets" on public.rate_limit_buckets;
create policy "service_role_all_rate_limit_buckets"
  on public.rate_limit_buckets
  for all
  to service_role
  using (true)
  with check (true);

drop policy if exists "service_role_all_telegram_sessions" on public.telegram_sessions;
create policy "service_role_all_telegram_sessions"
  on public.telegram_sessions
  for all
  to service_role
  using (true)
  with check (true);

drop policy if exists "service_role_all_audit_logs" on public.audit_logs;
create policy "service_role_all_audit_logs"
  on public.audit_logs
  for all
  to service_role
  using (true)
  with check (true);

drop policy if exists "service_role_all_tickets" on public.tickets;
create policy "service_role_all_tickets"
  on public.tickets
  for all
  to service_role
  using (true)
  with check (true);
