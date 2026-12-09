-- Generic-POS-Ledger — Normalized Multi-Tenant Postgres Schema with RLS
-- Follows Supabase Postgres best practices:
--   * bigint for all whole-riel KHR monetary values (no 32-bit overflow)
--   * explicit CHECK constraints so financial math cannot drift
--   * explicit B-tree indexes on all foreign keys and (entity_id, date, session)
--   * Row Level Security on every table using cached (SELECT auth.uid())

-- 1. Entities & Memberships
create table if not exists public.ledger_entities (
  id uuid primary key default gen_random_uuid(),
  name text not null check (char_length(trim(name)) between 1 and 120),
  host_name text not null default 'POS Ledger',
  created_at timestamptz not null default now()
);

create table if not exists public.ledger_memberships (
  entity_id uuid not null references public.ledger_entities(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  role text not null check (role in ('OWNER', 'CASHIER', 'AUDITOR')),
  created_at timestamptz not null default now(),
  primary key (entity_id, user_id)
);

create index if not exists idx_ledger_memberships_user_id
  on public.ledger_memberships(user_id);

-- Cached membership check for RLS policies (initPlan-friendly)
create or replace function public.is_ledger_member(p_entity_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1
    from public.ledger_memberships m
    where m.entity_id = p_entity_id
      and m.user_id = (select auth.uid())
  );
$$;

-- 2. Exchange Rates Audit Log
create table if not exists public.exchange_rates (
  id uuid primary key default gen_random_uuid(),
  entity_id uuid not null references public.ledger_entities(id) on delete cascade,
  rate_khr_per_usd integer not null check (rate_khr_per_usd >= 100),
  effective_at timestamptz not null default now(),
  set_by uuid references auth.users(id)
);

create index if not exists idx_exchange_rates_entity_effective
  on public.exchange_rates(entity_id, effective_at desc);

-- 3. Buyers / Agents
create table if not exists public.buyers (
  id text not null,
  entity_id uuid not null references public.ledger_entities(id) on delete cascade,
  name text not null check (char_length(trim(name)) between 1 and 120),
  phone text,
  role text not null check (role in ('AGENT', 'WALK_IN', 'VIP')),
  discount_percent numeric(5,2) not null default 0 check (discount_percent between 0 and 100),
  rate_factor_t2 numeric(8,2) not null default 80 check (rate_factor_t2 >= 0),
  rate_factor_t3 numeric(8,2) not null default 700 check (rate_factor_t3 >= 0),
  default_payment_mode text not null default 'CASH' check (default_payment_mode in ('CASH', 'CREDIT')),
  allow_credit_overflow boolean not null default true,
  session_budget_limit_khr bigint check (session_budget_limit_khr is null or session_budget_limit_khr >= 0),
  notes text,
  version integer not null default 1 check (version >= 1),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  primary key (entity_id, id)
);

create index if not exists idx_buyers_entity_id on public.buyers(entity_id);

-- 4. Batch Orders (Tickets)
create table if not exists public.batch_orders (
  id text not null,
  entity_id uuid not null references public.ledger_entities(id) on delete cascade,
  window_date date not null,
  session text not null check (session in ('PM_1630', 'EV_1830')),
  buyer_id text not null,
  buyer_name text not null,
  discount_percent numeric(5,2) not null default 0 check (discount_percent between 0 and 100),
  rate_factor_t2 numeric(8,2) not null default 80 check (rate_factor_t2 >= 0),
  rate_factor_t3 numeric(8,2) not null default 700 check (rate_factor_t3 >= 0),
  payment_mode text not null check (payment_mode in ('CASH', 'CREDIT')),
  total_expanded_entries integer not null check (total_expanded_entries > 0),
  gross_total_khr bigint not null check (gross_total_khr > 0),
  discount_amount_khr bigint not null check (discount_amount_khr >= 0 and discount_amount_khr <= gross_total_khr),
  net_total_khr bigint not null check (net_total_khr = gross_total_khr - discount_amount_khr),
  paid_amount_khr bigint not null default 0 check (paid_amount_khr >= 0 and paid_amount_khr <= net_total_khr),
  status text not null check (status in ('ACTIVE', 'VOIDED')),
  version integer not null default 1 check (version >= 1),
  void_reason text check (void_reason is null or char_length(void_reason) <= 240),
  voided_at timestamptz,
  rollover_from_order_id text,
  settlement_cleared boolean not null default false,
  settlement_cleared_at timestamptz,
  idempotency_key text not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  primary key (entity_id, id),
  unique (entity_id, idempotency_key),
  foreign key (entity_id, buyer_id) references public.buyers(entity_id, id),
  check (payment_mode <> 'CASH' or paid_amount_khr = net_total_khr)
);

create index if not exists idx_batch_orders_entity_date_session
  on public.batch_orders(entity_id, window_date, session);
create index if not exists idx_batch_orders_entity_buyer
  on public.batch_orders(entity_id, buyer_id);

-- 5. Normalized Batch Order Lines
create table if not exists public.batch_order_lines (
  id text not null,
  entity_id uuid not null,
  order_id text not null,
  line_index integer not null check (line_index >= 0),
  raw_input text not null,
  normalized_code text not null,
  sku_tier text not null check (sku_tier in ('TIER_2', 'TIER_3')),
  allocation_mode text not null check (allocation_mode in ('CHANNEL', 'LO')),
  posts text[] not null default '{}',
  lo_regions text[],
  lo_slot_count integer check (lo_slot_count is null or lo_slot_count > 0),
  expanded_numbers text[] not null check (cardinality(expanded_numbers) > 0),
  currency text not null check (currency in ('KHR', 'USD')),
  original_amount numeric(14,2) not null check (original_amount > 0),
  exchange_rate_khr_per_usd integer check (exchange_rate_khr_per_usd is null or exchange_rate_khr_per_usd > 0),
  unit_rate_khr bigint not null check (unit_rate_khr > 0),
  line_gross_khr bigint not null check (line_gross_khr > 0),
  primary key (entity_id, order_id, id),
  foreign key (entity_id, order_id) references public.batch_orders(entity_id, id) on delete cascade
);

create index if not exists idx_batch_order_lines_order
  on public.batch_order_lines(entity_id, order_id);

-- 6. Immutable Order Revision Audit Log
create table if not exists public.order_revisions (
  id uuid primary key default gen_random_uuid(),
  entity_id uuid not null,
  order_id text not null,
  version integer not null check (version >= 1),
  reason text not null check (char_length(trim(reason)) between 1 and 240),
  previous_gross_khr bigint not null,
  new_gross_khr bigint not null,
  previous_net_khr bigint not null,
  new_net_khr bigint not null,
  edited_by uuid references auth.users(id),
  edited_at timestamptz not null default now(),
  foreign key (entity_id, order_id) references public.batch_orders(entity_id, id) on delete cascade
);

create index if not exists idx_order_revisions_order
  on public.order_revisions(entity_id, order_id, version desc);

-- 7. Draw Window Results
create table if not exists public.window_results (
  entity_id uuid not null references public.ledger_entities(id) on delete cascade,
  window_date date not null,
  session text not null check (session in ('PM_1630', 'EV_1830')),
  posts_json jsonb not null,
  regions_json jsonb,
  post_overrides_json jsonb not null default '{}'::jsonb,
  active_main_region_id text not null default 'S1',
  status text not null check (status in ('UNENTERED', 'DRAFT', 'CONFIRMED')),
  source_label text,
  fetched_at timestamptz,
  confirmed_at timestamptz,
  version integer not null default 1 check (version >= 1),
  updated_at timestamptz not null default now(),
  primary key (entity_id, window_date, session)
);

-- 8. Append-Only Ledger Payments & Allocations
create table if not exists public.ledger_payments (
  id text not null,
  entity_id uuid not null references public.ledger_entities(id) on delete cascade,
  payment_date date not null,
  buyer_id text not null,
  buyer_name text not null,
  amount_khr bigint not null,
  direction text not null check (direction in ('COLLECT_CREDIT', 'PAY_SETTLEMENT', 'ROLLOVER_APPLIED', 'REVERSAL')),
  reversal_of_payment_id text,
  reversal_reason text check (reversal_reason is null or char_length(reversal_reason) <= 240),
  note text not null default '',
  idempotency_key text not null,
  created_by uuid references auth.users(id),
  created_at timestamptz not null default now(),
  primary key (entity_id, id),
  unique (entity_id, idempotency_key),
  foreign key (entity_id, buyer_id) references public.buyers(entity_id, id),
  check (
    (direction = 'COLLECT_CREDIT' and amount_khr > 0) or
    (direction = 'PAY_SETTLEMENT' and amount_khr < 0) or
    (direction = 'REVERSAL' and amount_khr = 0 and reversal_of_payment_id is not null) or
    (direction = 'ROLLOVER_APPLIED')
  )
);

create index if not exists idx_ledger_payments_entity_date
  on public.ledger_payments(entity_id, payment_date desc);
create index if not exists idx_ledger_payments_entity_buyer
  on public.ledger_payments(entity_id, buyer_id);
create unique index if not exists idx_ledger_payments_single_reversal
  on public.ledger_payments(entity_id, reversal_of_payment_id)
  where reversal_of_payment_id is not null;

create table if not exists public.payment_allocations (
  id uuid primary key default gen_random_uuid(),
  entity_id uuid not null,
  payment_id text not null,
  order_id text not null,
  amount_khr bigint not null check (amount_khr > 0),
  foreign key (entity_id, payment_id) references public.ledger_payments(entity_id, id) on delete cascade,
  foreign key (entity_id, order_id) references public.batch_orders(entity_id, id)
);

create index if not exists idx_payment_allocations_payment
  on public.payment_allocations(entity_id, payment_id);
create index if not exists idx_payment_allocations_order
  on public.payment_allocations(entity_id, order_id);

-- 9. Row Level Security on Every Table
alter table public.ledger_entities enable row level security;
alter table public.ledger_memberships enable row level security;
alter table public.exchange_rates enable row level security;
alter table public.buyers enable row level security;
alter table public.batch_orders enable row level security;
alter table public.batch_order_lines enable row level security;
alter table public.order_revisions enable row level security;
alter table public.window_results enable row level security;
alter table public.ledger_payments enable row level security;
alter table public.payment_allocations enable row level security;

create policy ledger_entities_member_select on public.ledger_entities
  for select to authenticated using (public.is_ledger_member(id));

create policy ledger_memberships_self_select on public.ledger_memberships
  for select to authenticated using (user_id = (select auth.uid()));

create policy exchange_rates_member_all on public.exchange_rates
  for all to authenticated
  using (public.is_ledger_member(entity_id))
  with check (public.is_ledger_member(entity_id));

create policy buyers_member_all on public.buyers
  for all to authenticated
  using (public.is_ledger_member(entity_id))
  with check (public.is_ledger_member(entity_id));

create policy batch_orders_member_all on public.batch_orders
  for all to authenticated
  using (public.is_ledger_member(entity_id))
  with check (public.is_ledger_member(entity_id));

create policy batch_order_lines_member_all on public.batch_order_lines
  for all to authenticated
  using (public.is_ledger_member(entity_id))
  with check (public.is_ledger_member(entity_id));

create policy order_revisions_member_select on public.order_revisions
  for select to authenticated using (public.is_ledger_member(entity_id));

create policy window_results_member_all on public.window_results
  for all to authenticated
  using (public.is_ledger_member(entity_id))
  with check (public.is_ledger_member(entity_id));

create policy ledger_payments_member_all on public.ledger_payments
  for all to authenticated
  using (public.is_ledger_member(entity_id))
  with check (public.is_ledger_member(entity_id));

create policy payment_allocations_member_select on public.payment_allocations
  for select to authenticated using (public.is_ledger_member(entity_id));
