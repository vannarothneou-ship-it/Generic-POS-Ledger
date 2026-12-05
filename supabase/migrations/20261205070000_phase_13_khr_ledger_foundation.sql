-- Phase 13: additive KHR-functional ledger foundation.
-- This migration is intentionally not wired to the existing localStorage POS.
-- Apply only to a reviewed Supabase project after backup and environment validation.

begin;

create table if not exists public.ledger_entities (
  id uuid primary key default gen_random_uuid(),
  name text not null check (length(btrim(name)) between 1 and 160),
  functional_currency char(3) not null default 'KHR'
    check (functional_currency = 'KHR'),
  created_at timestamptz not null default now()
);

create table if not exists public.ledger_entity_memberships (
  entity_id uuid not null references public.ledger_entities(id) on delete restrict,
  user_id uuid not null references auth.users(id) on delete restrict,
  member_role text not null check (member_role in ('OWNER', 'ACCOUNTANT', 'OPERATOR', 'VIEWER')),
  created_at timestamptz not null default now(),
  primary key (entity_id, user_id)
);

create table if not exists public.ledger_accounts (
  id uuid primary key default gen_random_uuid(),
  entity_id uuid not null references public.ledger_entities(id) on delete restrict,
  code text not null check (length(btrim(code)) between 1 and 32),
  name text not null check (length(btrim(name)) between 1 and 160),
  account_type text not null check (account_type in ('ASSET', 'LIABILITY', 'EQUITY', 'REVENUE', 'EXPENSE')),
  normal_balance text not null check (normal_balance in ('DEBIT', 'CREDIT')),
  currency_policy text not null default 'KHR_ONLY'
    check (currency_policy in ('KHR_ONLY', 'MULTI_CURRENCY')),
  is_active boolean not null default true,
  created_at timestamptz not null default now(),
  unique (entity_id, code),
  unique (entity_id, id)
);

create table if not exists public.ledger_journal_entries (
  id uuid primary key default gen_random_uuid(),
  entity_id uuid not null references public.ledger_entities(id) on delete restrict,
  posting_date date not null,
  status text not null default 'DRAFT'
    check (status in ('DRAFT', 'POSTED', 'REVERSED')),
  source_type text not null check (length(btrim(source_type)) between 1 and 64),
  source_id text not null check (length(btrim(source_id)) between 1 and 160),
  event_key text not null check (length(btrim(event_key)) between 1 and 96),
  idempotency_key text not null check (length(btrim(idempotency_key)) between 1 and 160),
  description text not null default '',
  created_by uuid not null references auth.users(id) on delete restrict,
  created_at timestamptz not null default now(),
  posted_at timestamptz,
  reversal_of_entry_id uuid,
  unique (entity_id, id),
  unique (entity_id, idempotency_key),
  unique (entity_id, reversal_of_entry_id),
  foreign key (entity_id, reversal_of_entry_id)
    references public.ledger_journal_entries(entity_id, id) on delete restrict,
  check ((status = 'DRAFT' and posted_at is null) or
         (status in ('POSTED', 'REVERSED') and posted_at is not null)),
  check (reversal_of_entry_id is null or reversal_of_entry_id <> id)
);

create table if not exists public.ledger_journal_lines (
  id uuid primary key default gen_random_uuid(),
  entity_id uuid not null,
  journal_entry_id uuid not null,
  line_number integer not null check (line_number > 0),
  account_id uuid not null,
  debit_khr bigint not null default 0 check (debit_khr >= 0),
  credit_khr bigint not null default 0 check (credit_khr >= 0),
  source_currency char(3) not null check (source_currency in ('KHR', 'USD')),
  source_amount_minor bigint not null check (source_amount_minor > 0),
  fx_rate_khr_per_usd numeric(20, 8),
  fx_rate_source text,
  fx_rate_at timestamptz,
  memo text not null default '',
  created_at timestamptz not null default now(),
  foreign key (entity_id, journal_entry_id)
    references public.ledger_journal_entries(entity_id, id) on delete restrict,
  foreign key (entity_id, account_id)
    references public.ledger_accounts(entity_id, id) on delete restrict,
  unique (journal_entry_id, line_number),
  check ((debit_khr > 0 and credit_khr = 0) or
         (credit_khr > 0 and debit_khr = 0)),
  check (
    (source_currency = 'KHR' and fx_rate_khr_per_usd is null
      and fx_rate_source is null and fx_rate_at is null)
    or
    (source_currency = 'USD' and fx_rate_khr_per_usd is not null
      and fx_rate_khr_per_usd > 0
      and fx_rate_source is not null and length(btrim(fx_rate_source)) > 0
      and fx_rate_at is not null)
  ),
  check (source_currency <> 'KHR' or source_amount_minor = debit_khr + credit_khr)
);

-- Quantity and KHR carrying-value totals for each account/currency pair.
-- Debit and credit totals are retained separately to preserve account-normal-balance semantics.
create table if not exists public.ledger_account_currency_totals (
  entity_id uuid not null,
  account_id uuid not null,
  currency char(3) not null check (currency in ('KHR', 'USD')),
  debit_source_minor bigint not null default 0 check (debit_source_minor >= 0),
  credit_source_minor bigint not null default 0 check (credit_source_minor >= 0),
  debit_khr bigint not null default 0 check (debit_khr >= 0),
  credit_khr bigint not null default 0 check (credit_khr >= 0),
  updated_at timestamptz not null default now(),
  primary key (entity_id, account_id, currency),
  foreign key (entity_id, account_id)
    references public.ledger_accounts(entity_id, id) on delete restrict
);

create table if not exists public.ledger_source_event_links (
  id uuid primary key default gen_random_uuid(),
  entity_id uuid not null,
  source_type text not null,
  source_id text not null,
  event_key text not null,
  journal_entry_id uuid not null,
  created_at timestamptz not null default now(),
  foreign key (entity_id, journal_entry_id)
    references public.ledger_journal_entries(entity_id, id) on delete restrict,
  unique (entity_id, source_type, source_id, event_key),
  unique (journal_entry_id)
);

create table if not exists public.ledger_idempotency_records (
  id uuid primary key default gen_random_uuid(),
  entity_id uuid not null references public.ledger_entities(id) on delete restrict,
  operation text not null check (length(btrim(operation)) between 1 and 64),
  idempotency_key text not null check (length(btrim(idempotency_key)) between 1 and 160),
  request_fingerprint text not null check (length(btrim(request_fingerprint)) between 1 and 256),
  journal_entry_id uuid,
  created_at timestamptz not null default now(),
  foreign key (entity_id, journal_entry_id)
    references public.ledger_journal_entries(entity_id, id) on delete restrict,
  unique (entity_id, operation, idempotency_key)
);

create index if not exists ledger_journal_entries_entity_date_idx
  on public.ledger_journal_entries(entity_id, posting_date desc, created_at desc);
create index if not exists ledger_journal_lines_account_idx
  on public.ledger_journal_lines(entity_id, account_id);
create index if not exists ledger_source_event_source_idx
  on public.ledger_source_event_links(entity_id, source_type, source_id);

-- Posted journal headers and lines are append-only. Corrections must use reversals.
create or replace function public.ledger_guard_journal_header_mutation()
returns trigger
language plpgsql
set search_path = pg_catalog, public
as $$
begin
  if tg_op = 'DELETE' then
    if old.status <> 'DRAFT' then
      raise exception 'Posted or reversed journal entries are immutable';
    end if;
    return old;
  end if;

  if old.status <> 'DRAFT' then
    raise exception 'Posted or reversed journal entries are immutable';
  end if;
  return new;
end;
$$;

drop trigger if exists ledger_journal_header_immutable on public.ledger_journal_entries;
create trigger ledger_journal_header_immutable
before update or delete on public.ledger_journal_entries
for each row execute function public.ledger_guard_journal_header_mutation();

create or replace function public.ledger_guard_journal_line_mutation()
returns trigger
language plpgsql
set search_path = pg_catalog, public
as $$
declare
  v_entry_id uuid;
  v_status text;
begin
  v_entry_id := case when tg_op = 'DELETE' then old.journal_entry_id else new.journal_entry_id end;
  select status into v_status
    from public.ledger_journal_entries
    where id = v_entry_id;
  if v_status is distinct from 'DRAFT' then
    raise exception 'Journal lines may only be changed while the parent entry is DRAFT';
  end if;
  if tg_op = 'DELETE' then return old; end if;
  return new;
end;
$$;

drop trigger if exists ledger_journal_line_immutable on public.ledger_journal_lines;
create trigger ledger_journal_line_immutable
before insert or update or delete on public.ledger_journal_lines
for each row execute function public.ledger_guard_journal_line_mutation();

-- Read access is entity-scoped. There are deliberately no direct client write policies.
alter table public.ledger_entities enable row level security;
alter table public.ledger_entity_memberships enable row level security;
alter table public.ledger_accounts enable row level security;
alter table public.ledger_journal_entries enable row level security;
alter table public.ledger_journal_lines enable row level security;
alter table public.ledger_account_currency_totals enable row level security;
alter table public.ledger_source_event_links enable row level security;
alter table public.ledger_idempotency_records enable row level security;

-- Make the intended client privilege boundary explicit rather than relying on
-- project-wide default privileges. service_role remains an administrative path.
revoke all on table
  public.ledger_entities,
  public.ledger_entity_memberships,
  public.ledger_accounts,
  public.ledger_journal_entries,
  public.ledger_journal_lines,
  public.ledger_account_currency_totals,
  public.ledger_source_event_links,
  public.ledger_idempotency_records
from public, anon, authenticated;

grant select on table
  public.ledger_entities,
  public.ledger_entity_memberships,
  public.ledger_accounts,
  public.ledger_journal_entries,
  public.ledger_journal_lines,
  public.ledger_account_currency_totals,
  public.ledger_source_event_links,
  public.ledger_idempotency_records
to authenticated;

drop policy if exists ledger_entities_member_read on public.ledger_entities;
create policy ledger_entities_member_read on public.ledger_entities
for select to authenticated
using (exists (
  select 1 from public.ledger_entity_memberships m
  where m.entity_id = ledger_entities.id and m.user_id = (select auth.uid())
));

drop policy if exists ledger_membership_self_read on public.ledger_entity_memberships;
create policy ledger_membership_self_read on public.ledger_entity_memberships
for select to authenticated
using (user_id = (select auth.uid()));

drop policy if exists ledger_accounts_member_read on public.ledger_accounts;
create policy ledger_accounts_member_read on public.ledger_accounts
for select to authenticated
using (exists (
  select 1 from public.ledger_entity_memberships m
  where m.entity_id = ledger_accounts.entity_id and m.user_id = (select auth.uid())
));

drop policy if exists ledger_journal_entries_member_read on public.ledger_journal_entries;
create policy ledger_journal_entries_member_read on public.ledger_journal_entries
for select to authenticated
using (exists (
  select 1 from public.ledger_entity_memberships m
  where m.entity_id = ledger_journal_entries.entity_id and m.user_id = (select auth.uid())
));

drop policy if exists ledger_journal_lines_member_read on public.ledger_journal_lines;
create policy ledger_journal_lines_member_read on public.ledger_journal_lines
for select to authenticated
using (exists (
  select 1 from public.ledger_entity_memberships m
  where m.entity_id = ledger_journal_lines.entity_id and m.user_id = (select auth.uid())
));

drop policy if exists ledger_account_currency_totals_member_read on public.ledger_account_currency_totals;
create policy ledger_account_currency_totals_member_read on public.ledger_account_currency_totals
for select to authenticated
using (exists (
  select 1 from public.ledger_entity_memberships m
  where m.entity_id = ledger_account_currency_totals.entity_id and m.user_id = (select auth.uid())
));

drop policy if exists ledger_source_links_member_read on public.ledger_source_event_links;
create policy ledger_source_links_member_read on public.ledger_source_event_links
for select to authenticated
using (exists (
  select 1 from public.ledger_entity_memberships m
  where m.entity_id = ledger_source_event_links.entity_id and m.user_id = (select auth.uid())
));

drop policy if exists ledger_idempotency_member_read on public.ledger_idempotency_records;
create policy ledger_idempotency_member_read on public.ledger_idempotency_records
for select to authenticated
using (exists (
  select 1 from public.ledger_entity_memberships m
  where m.entity_id = ledger_idempotency_records.entity_id and m.user_id = (select auth.uid())
));

-- Atomic posting entry point. The caller supplies already-converted KHR line values
-- and immutable source-currency/rate evidence. It never trusts client-side totals.
create or replace function public.ledger_post_journal(
  p_entity_id uuid,
  p_posting_date date,
  p_source_type text,
  p_source_id text,
  p_event_key text,
  p_idempotency_key text,
  p_request_fingerprint text,
  p_description text,
  p_lines jsonb
)
returns uuid
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  v_actor uuid := auth.uid();
  v_member_role text;
  v_existing_fingerprint text;
  v_existing_journal_id uuid;
  v_journal_id uuid;
  v_line jsonb;
  v_line_number integer := 0;
  v_account_id uuid;
  v_account_active boolean;
  v_account_policy text;
  v_debit bigint;
  v_credit bigint;
  v_currency text;
  v_source_amount bigint;
  v_rate numeric(20, 8);
  v_rate_source text;
  v_rate_at timestamptz;
  v_total_debit numeric := 0;
  v_total_credit numeric := 0;
  v_line_count integer := 0;
begin
  if v_actor is null then
    raise exception 'Authentication required';
  end if;
  select member_role into v_member_role
    from public.ledger_entity_memberships
    where entity_id = p_entity_id and user_id = v_actor
    for share;
  if not found or v_member_role not in ('OWNER', 'ACCOUNTANT') then
    raise exception 'Insufficient ledger permission';
  end if;
  if p_posting_date is null
    or nullif(btrim(p_source_type), '') is null
    or nullif(btrim(p_source_id), '') is null
    or nullif(btrim(p_event_key), '') is null
    or nullif(btrim(p_idempotency_key), '') is null
    or nullif(btrim(p_request_fingerprint), '') is null
    or jsonb_typeof(p_lines) <> 'array'
    or jsonb_array_length(p_lines) < 2 then
    raise exception 'Invalid journal request';
  end if;

  -- Serialize retries for the same entity/key before checking idempotency.
  perform pg_advisory_xact_lock(hashtextextended(
    p_entity_id::text || ':ledger_post_journal:' || p_idempotency_key, 0
  ));

  select request_fingerprint, journal_entry_id
    into v_existing_fingerprint, v_existing_journal_id
    from public.ledger_idempotency_records
    where entity_id = p_entity_id
      and operation = 'POST_JOURNAL'
      and idempotency_key = p_idempotency_key;

  if found then
    if v_existing_fingerprint <> p_request_fingerprint then
      raise exception 'Idempotency key was already used with a different request';
    end if;
    if v_existing_journal_id is null then
      raise exception 'Incomplete idempotency record; investigate before retrying';
    end if;
    return v_existing_journal_id;
  end if;

  if exists (
    select 1 from public.ledger_source_event_links l
    where l.entity_id = p_entity_id
      and l.source_type = p_source_type
      and l.source_id = p_source_id
      and l.event_key = p_event_key
  ) then
    raise exception 'Source event has already been posted';
  end if;

  insert into public.ledger_journal_entries (
    entity_id, posting_date, status, source_type, source_id, event_key,
    idempotency_key, description, created_by
  ) values (
    p_entity_id, p_posting_date, 'DRAFT', p_source_type, p_source_id, p_event_key,
    p_idempotency_key, coalesce(p_description, ''), v_actor
  ) returning id into v_journal_id;

  for v_line in select value from jsonb_array_elements(p_lines)
  loop
    v_line_number := v_line_number + 1;
    v_account_id := (v_line->>'account_id')::uuid;
    v_debit := coalesce((v_line->>'debit_khr')::bigint, 0);
    v_credit := coalesce((v_line->>'credit_khr')::bigint, 0);
    v_currency := v_line->>'source_currency';
    v_source_amount := (v_line->>'source_amount_minor')::bigint;
    v_rate := nullif(v_line->>'fx_rate_khr_per_usd', '')::numeric(20, 8);
    v_rate_source := nullif(btrim(v_line->>'fx_rate_source'), '');
    v_rate_at := nullif(v_line->>'fx_rate_at', '')::timestamptz;

    select is_active, currency_policy
      into v_account_active, v_account_policy
      from public.ledger_accounts
      where id = v_account_id and entity_id = p_entity_id
      for share;

    if not found or not v_account_active then
      raise exception 'Line % references a missing or inactive account', v_line_number;
    end if;
    if v_debit < 0 or v_credit < 0
      or not ((v_debit > 0 and v_credit = 0) or (v_credit > 0 and v_debit = 0)) then
      raise exception 'Line % must have exactly one positive KHR side', v_line_number;
    end if;
    if v_source_amount is null or v_source_amount <= 0 then
      raise exception 'Line % must have a positive source amount in minor units', v_line_number;
    end if;
    if v_currency = 'KHR' then
      if v_rate is not null or v_rate_source is not null or v_rate_at is not null then
        raise exception 'KHR lines must not carry a foreign exchange rate';
      end if;
      if v_source_amount <> (v_debit + v_credit) then
        raise exception 'KHR line % source amount must equal its KHR debit or credit', v_line_number;
      end if;
    elsif v_currency = 'USD' then
      if v_rate is null or v_rate <= 0 or v_rate_source is null or v_rate_at is null then
        raise exception 'USD lines require a positive immutable rate, source, and timestamp';
      end if;
      if (case when v_debit > 0 then v_debit else v_credit end)
          <> round((v_source_amount::numeric * v_rate) / 100)::bigint then
        raise exception 'USD line % KHR value does not match its cents and captured rate', v_line_number;
      end if;
    else
      raise exception 'Unsupported source currency on line %', v_line_number;
    end if;
    if v_account_policy = 'KHR_ONLY' and v_currency <> 'KHR' then
      raise exception 'Account % accepts KHR source currency only', v_account_id;
    end if;

    insert into public.ledger_journal_lines (
      entity_id, journal_entry_id, line_number, account_id,
      debit_khr, credit_khr, source_currency, source_amount_minor,
      fx_rate_khr_per_usd, fx_rate_source, fx_rate_at, memo
    ) values (
      p_entity_id, v_journal_id, v_line_number, v_account_id,
      v_debit, v_credit, v_currency, v_source_amount,
      v_rate, v_rate_source, v_rate_at, coalesce(v_line->>'memo', '')
    );

    insert into public.ledger_account_currency_totals (
      entity_id, account_id, currency,
      debit_source_minor, credit_source_minor, debit_khr, credit_khr, updated_at
    ) values (
      p_entity_id, v_account_id, v_currency,
      case when v_debit > 0 then v_source_amount else 0 end,
      case when v_credit > 0 then v_source_amount else 0 end,
      v_debit, v_credit, now()
    )
    on conflict (entity_id, account_id, currency) do update
      set debit_source_minor = public.ledger_account_currency_totals.debit_source_minor + excluded.debit_source_minor,
          credit_source_minor = public.ledger_account_currency_totals.credit_source_minor + excluded.credit_source_minor,
          debit_khr = public.ledger_account_currency_totals.debit_khr + excluded.debit_khr,
          credit_khr = public.ledger_account_currency_totals.credit_khr + excluded.credit_khr,
          updated_at = now();

    v_total_debit := v_total_debit + v_debit;
    v_total_credit := v_total_credit + v_credit;
    v_line_count := v_line_count + 1;
  end loop;

  if v_line_count < 2 or v_total_debit <= 0 or v_total_debit <> v_total_credit then
    raise exception 'Journal must contain at least two lines and balance exactly in KHR';
  end if;

  update public.ledger_journal_entries
    set status = 'POSTED', posted_at = now()
    where id = v_journal_id and status = 'DRAFT';

  insert into public.ledger_source_event_links (
    entity_id, source_type, source_id, event_key, journal_entry_id
  ) values (
    p_entity_id, p_source_type, p_source_id, p_event_key, v_journal_id
  );

  insert into public.ledger_idempotency_records (
    entity_id, operation, idempotency_key, request_fingerprint, journal_entry_id
  ) values (
    p_entity_id, 'POST_JOURNAL', p_idempotency_key, p_request_fingerprint, v_journal_id
  );

  return v_journal_id;
end;
$$;

revoke all on function public.ledger_post_journal(uuid, date, text, text, text, text, text, text, jsonb) from public;
grant execute on function public.ledger_post_journal(uuid, date, text, text, text, text, text, text, jsonb) to authenticated;

commit;
