-- Phase 13: additive KHR ledger foundation.
-- This migration creates an isolated ledger schema only. It does not migrate or
-- connect existing POS/localStorage records, seed accounts, or change checkout.

begin;

create extension if not exists pgcrypto;

create table if not exists public.ledger_entities (
  id uuid primary key default gen_random_uuid(),
  name text not null check (length(trim(name)) between 1 and 160),
  functional_currency text not null default 'KHR' check (functional_currency = 'KHR'),
  created_at timestamptz not null default now()
);

create table if not exists public.ledger_entity_members (
  entity_id uuid not null references public.ledger_entities(id) on delete restrict,
  user_id uuid not null references auth.users(id) on delete restrict,
  member_role text not null check (member_role in ('OWNER','ACCOUNTANT','OPERATOR','VIEWER')),
  created_at timestamptz not null default now(),
  primary key (entity_id, user_id)
);

create table if not exists public.ledger_accounts (
  id uuid primary key default gen_random_uuid(),
  entity_id uuid not null references public.ledger_entities(id) on delete restrict,
  code text not null check (length(trim(code)) between 1 and 32),
  name text not null check (length(trim(name)) between 1 and 160),
  account_type text not null check (account_type in ('ASSET','LIABILITY','EQUITY','REVENUE','EXPENSE')),
  normal_balance text not null check (normal_balance in ('DEBIT','CREDIT')),
  currency_policy text not null default 'MULTI_CURRENCY'
    check (currency_policy in ('KHR_ONLY','MULTI_CURRENCY')),
  is_active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (entity_id, code),
  unique (entity_id, id)
);

create table if not exists public.ledger_journal_entries (
  id uuid primary key default gen_random_uuid(),
  entity_id uuid not null references public.ledger_entities(id) on delete restrict,
  entry_number text not null check (length(trim(entry_number)) between 1 and 64),
  posting_date date not null,
  status text not null default 'POSTED' check (status in ('POSTED','REVERSED')),
  source_type text not null check (length(trim(source_type)) between 1 and 64),
  source_id text not null check (length(trim(source_id)) between 1 and 160),
  event_key text not null check (length(trim(event_key)) between 1 and 100),
  idempotency_key text not null check (length(trim(idempotency_key)) between 1 and 160),
  request_fingerprint text not null check (length(trim(request_fingerprint)) between 1 and 256),
  description text not null default '',
  reversal_of_entry_id uuid,
  created_by uuid not null references auth.users(id) on delete restrict,
  created_at timestamptz not null default now(),
  posted_at timestamptz not null default now(),
  unique (entity_id, entry_number),
  unique (entity_id, idempotency_key),
  unique (entity_id, source_type, source_id, event_key),
  unique (entity_id, id),
  foreign key (entity_id, reversal_of_entry_id)
    references public.ledger_journal_entries(entity_id, id) on delete restrict,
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
  source_currency text not null check (source_currency in ('KHR','USD')),
  source_amount_minor bigint not null check (source_amount_minor > 0),
  fx_rate_khr_per_usd numeric(20,8),
  fx_rate_source text,
  fx_rate_at timestamptz,
  memo text not null default '',
  created_at timestamptz not null default now(),
  foreign key (entity_id, journal_entry_id)
    references public.ledger_journal_entries(entity_id, id) on delete restrict,
  foreign key (entity_id, account_id)
    references public.ledger_accounts(entity_id, id) on delete restrict,
  unique (journal_entry_id, line_number),
  check ((debit_khr > 0 and credit_khr = 0) or (credit_khr > 0 and debit_khr = 0)),
  check (
    (source_currency = 'KHR' and fx_rate_khr_per_usd is null
      and fx_rate_source is null and fx_rate_at is null)
    or
    (source_currency = 'USD' and fx_rate_khr_per_usd > 0
      and fx_rate_source is not null and length(trim(fx_rate_source)) > 0
      and fx_rate_at is not null)
  )
);

create table if not exists public.ledger_source_event_links (
  entity_id uuid not null,
  source_type text not null,
  source_id text not null,
  event_key text not null,
  journal_entry_id uuid not null,
  created_at timestamptz not null default now(),
  primary key (entity_id, source_type, source_id, event_key),
  unique (journal_entry_id),
  foreign key (entity_id, journal_entry_id)
    references public.ledger_journal_entries(entity_id, id) on delete restrict
);

create table if not exists public.ledger_payment_allocations (
  id uuid primary key default gen_random_uuid(),
  entity_id uuid not null references public.ledger_entities(id) on delete restrict,
  payment_source_type text not null,
  payment_source_id text not null,
  order_source_type text not null,
  order_source_id text not null,
  allocation_sequence integer not null check (allocation_sequence > 0),
  currency text not null check (currency in ('KHR','USD')),
  amount_minor bigint not null check (amount_minor > 0),
  fx_rate_khr_per_usd numeric(20,8),
  created_by uuid not null references auth.users(id) on delete restrict,
  created_at timestamptz not null default now(),
  unique (entity_id, payment_source_type, payment_source_id, allocation_sequence),
  check ((currency = 'KHR' and fx_rate_khr_per_usd is null)
      or (currency = 'USD' and fx_rate_khr_per_usd > 0))
);

create table if not exists public.ledger_idempotency_records (
  entity_id uuid not null references public.ledger_entities(id) on delete restrict,
  operation text not null,
  idempotency_key text not null,
  request_fingerprint text not null,
  journal_entry_id uuid,
  created_at timestamptz not null default now(),
  primary key (entity_id, operation, idempotency_key),
  foreign key (entity_id, journal_entry_id)
    references public.ledger_journal_entries(entity_id, id) on delete restrict
);

create index if not exists ledger_journal_entries_entity_date_idx
  on public.ledger_journal_entries(entity_id, posting_date, entry_number);
create index if not exists ledger_journal_lines_account_idx
  on public.ledger_journal_lines(entity_id, account_id, journal_entry_id);
create index if not exists ledger_allocations_payment_idx
  on public.ledger_payment_allocations(entity_id, payment_source_type, payment_source_id);

-- Posted journals are append-only. Account metadata may be deactivated, not deleted.
create or replace function public.ledger_reject_immutable_change()
returns trigger language plpgsql set search_path = public, pg_temp as $$
begin
  raise exception 'Posted ledger records are immutable; create a reversal instead'
    using errcode = '55000';
end;
$$;

drop trigger if exists ledger_journal_entries_immutable on public.ledger_journal_entries;
create trigger ledger_journal_entries_immutable
  before update or delete on public.ledger_journal_entries
  for each row execute function public.ledger_reject_immutable_change();

drop trigger if exists ledger_journal_lines_immutable on public.ledger_journal_lines;
create trigger ledger_journal_lines_immutable
  before update or delete on public.ledger_journal_lines
  for each row execute function public.ledger_reject_immutable_change();

create or replace function public.ledger_reject_account_delete()
returns trigger language plpgsql set search_path = public, pg_temp as $$
begin
  raise exception 'Ledger accounts cannot be deleted; deactivate the account'
    using errcode = '55000';
end;
$$;

drop trigger if exists ledger_accounts_no_delete on public.ledger_accounts;
create trigger ledger_accounts_no_delete
  before delete on public.ledger_accounts
  for each row execute function public.ledger_reject_account_delete();

-- Atomic, idempotent KHR-balanced posting boundary. No direct table-write policy
-- is granted to authenticated clients; this function checks entity membership.
create or replace function public.ledger_post_journal(
  p_entity_id uuid,
  p_entry_number text,
  p_posting_date date,
  p_source_type text,
  p_source_id text,
  p_event_key text,
  p_idempotency_key text,
  p_request_fingerprint text,
  p_description text,
  p_lines jsonb,
  p_reversal_of_entry_id uuid default null
) returns uuid
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_actor uuid := auth.uid();
  v_existing public.ledger_journal_entries%rowtype;
  v_entry_id uuid := gen_random_uuid();
  v_line jsonb;
  v_line_no integer := 0;
  v_account_id uuid;
  v_debit bigint;
  v_credit bigint;
  v_currency text;
  v_source_amount bigint;
  v_rate numeric(20,8);
  v_debit_total numeric := 0;
  v_credit_total numeric := 0;
  v_count integer := 0;
begin
  if v_actor is null then
    raise exception 'Authentication required' using errcode = '28000';
  end if;

  if not exists (
    select 1 from public.ledger_entity_members m
    where m.entity_id = p_entity_id and m.user_id = v_actor
      and m.member_role in ('OWNER','ACCOUNTANT')
  ) then
    raise exception 'Not authorized to post to this ledger entity' using errcode = '42501';
  end if;

  if p_lines is null or jsonb_typeof(p_lines) <> 'array'
     or jsonb_array_length(p_lines) < 2 then
    raise exception 'A journal requires at least two lines' using errcode = '22023';
  end if;

  select * into v_existing
  from public.ledger_journal_entries
  where entity_id = p_entity_id and idempotency_key = p_idempotency_key
  for update;

  if found then
    if v_existing.request_fingerprint <> p_request_fingerprint then
      raise exception 'Idempotency key reused with a different request' using errcode = '22023';
    end if;
    return v_existing.id;
  end if;

  if exists (
    select 1 from public.ledger_journal_entries
    where entity_id = p_entity_id and source_type = p_source_type
      and source_id = p_source_id and event_key = p_event_key
  ) then
    raise exception 'Source event has already been posted' using errcode = '23505';
  end if;

  if p_reversal_of_entry_id is not null and not exists (
    select 1 from public.ledger_journal_entries
    where entity_id = p_entity_id and id = p_reversal_of_entry_id
  ) then
    raise exception 'Reversal target does not exist in this entity' using errcode = '23503';
  end if;

  for v_line in select value from jsonb_array_elements(p_lines)
  loop
    v_line_no := v_line_no + 1;
    v_account_id := (v_line->>'account_id')::uuid;
    v_debit := coalesce((v_line->>'debit_khr')::bigint, 0);
    v_credit := coalesce((v_line->>'credit_khr')::bigint, 0);
    v_currency := v_line->>'source_currency';
    v_source_amount := (v_line->>'source_amount_minor')::bigint;
    v_rate := nullif(v_line->>'fx_rate_khr_per_usd','')::numeric;

    if v_debit < 0 or v_credit < 0
       or not ((v_debit > 0 and v_credit = 0) or (v_credit > 0 and v_debit = 0)) then
      raise exception 'Each journal line must have exactly one positive KHR side' using errcode = '22023';
    end if;
    if v_source_amount is null or v_source_amount <= 0 then
      raise exception 'Source amount must be a positive integer in minor units' using errcode = '22023';
    end if;
    if v_currency not in ('KHR','USD') then
      raise exception 'Unsupported source currency' using errcode = '22023';
    end if;
    if v_currency = 'KHR' and (v_rate is not null or v_line ? 'fx_rate_source' or v_line ? 'fx_rate_at') then
      raise exception 'KHR source lines must not carry an FX rate' using errcode = '22023';
    end if;
    if v_currency = 'USD' and (
      v_rate is null or v_rate <= 0
      or coalesce(v_line->>'fx_rate_source','') = ''
      or nullif(v_line->>'fx_rate_at','') is null
    ) then
      raise exception 'USD source lines require positive rate, source, and timestamp evidence' using errcode = '22023';
    end if;
    if not exists (
      select 1 from public.ledger_accounts a
      where a.entity_id = p_entity_id and a.id = v_account_id and a.is_active
        and (a.currency_policy = 'MULTI_CURRENCY' or v_currency = 'KHR')
    ) then
      raise exception 'Journal line references an inactive, foreign, or currency-incompatible account' using errcode = '23503';
    end if;

    v_debit_total := v_debit_total + v_debit;
    v_credit_total := v_credit_total + v_credit;
  end loop;

  if v_debit_total <= 0 or v_debit_total <> v_credit_total then
    raise exception 'Journal must balance in whole KHR' using errcode = '22023';
  end if;

  insert into public.ledger_journal_entries (
    id, entity_id, entry_number, posting_date, source_type, source_id,
    event_key, idempotency_key, request_fingerprint, description,
    reversal_of_entry_id, created_by
  ) values (
    v_entry_id, p_entity_id, p_entry_number, p_posting_date, p_source_type, p_source_id,
    p_event_key, p_idempotency_key, p_request_fingerprint, coalesce(p_description,''),
    p_reversal_of_entry_id, v_actor
  );

  v_line_no := 0;
  for v_line in select value from jsonb_array_elements(p_lines)
  loop
    v_line_no := v_line_no + 1;
    insert into public.ledger_journal_lines (
      entity_id, journal_entry_id, line_number, account_id, debit_khr, credit_khr,
      source_currency, source_amount_minor, fx_rate_khr_per_usd, fx_rate_source,
      fx_rate_at, memo
    ) values (
      p_entity_id, v_entry_id, v_line_no, (v_line->>'account_id')::uuid,
      coalesce((v_line->>'debit_khr')::bigint,0),
      coalesce((v_line->>'credit_khr')::bigint,0),
      v_line->>'source_currency',
      (v_line->>'source_amount_minor')::bigint,
      nullif(v_line->>'fx_rate_khr_per_usd','')::numeric,
      nullif(v_line->>'fx_rate_source',''),
      nullif(v_line->>'fx_rate_at','')::timestamptz,
      coalesce(v_line->>'memo','')
    );
  end loop;

  insert into public.ledger_source_event_links (
    entity_id, source_type, source_id, event_key, journal_entry_id
  ) values (p_entity_id, p_source_type, p_source_id, p_event_key, v_entry_id);

  insert into public.ledger_idempotency_records (
    entity_id, operation, idempotency_key, request_fingerprint, journal_entry_id
  ) values (p_entity_id, 'POST_JOURNAL', p_idempotency_key, p_request_fingerprint, v_entry_id);

  return v_entry_id;
end;
$$;

-- RLS defaults to deny. Authenticated members can read only their entity.
do $$
declare t text;
begin
  foreach t in array array[
    'ledger_entities','ledger_entity_members','ledger_accounts',
    'ledger_journal_entries','ledger_journal_lines','ledger_source_event_links',
    'ledger_payment_allocations','ledger_idempotency_records'
  ] loop
    execute format('alter table public.%I enable row level security', t);
  end loop;
end $$;

drop policy if exists ledger_entities_member_read on public.ledger_entities;
create policy ledger_entities_member_read on public.ledger_entities
  for select to authenticated using (
    exists (select 1 from public.ledger_entity_members m
      where m.entity_id = id and m.user_id = auth.uid())
  );

drop policy if exists ledger_members_self_read on public.ledger_entity_members;
create policy ledger_members_self_read on public.ledger_entity_members
  for select to authenticated using (user_id = auth.uid());

drop policy if exists ledger_accounts_member_read on public.ledger_accounts;
create policy ledger_accounts_member_read on public.ledger_accounts
  for select to authenticated using (
    exists (select 1 from public.ledger_entity_members m
      where m.entity_id = ledger_accounts.entity_id and m.user_id = auth.uid())
  );

drop policy if exists ledger_entries_member_read on public.ledger_journal_entries;
create policy ledger_entries_member_read on public.ledger_journal_entries
  for select to authenticated using (
    exists (select 1 from public.ledger_entity_members m
      where m.entity_id = ledger_journal_entries.entity_id and m.user_id = auth.uid())
  );

drop policy if exists ledger_lines_member_read on public.ledger_journal_lines;
create policy ledger_lines_member_read on public.ledger_journal_lines
  for select to authenticated using (
    exists (select 1 from public.ledger_entity_members m
      where m.entity_id = ledger_journal_lines.entity_id and m.user_id = auth.uid())
  );

drop policy if exists ledger_source_links_member_read on public.ledger_source_event_links;
create policy ledger_source_links_member_read on public.ledger_source_event_links
  for select to authenticated using (
    exists (select 1 from public.ledger_entity_members m
      where m.entity_id = ledger_source_event_links.entity_id and m.user_id = auth.uid())
  );

drop policy if exists ledger_allocations_member_read on public.ledger_payment_allocations;
create policy ledger_allocations_member_read on public.ledger_payment_allocations
  for select to authenticated using (
    exists (select 1 from public.ledger_entity_members m
      where m.entity_id = ledger_payment_allocations.entity_id and m.user_id = auth.uid())
  );

drop policy if exists ledger_idempotency_member_read on public.ledger_idempotency_records;
create policy ledger_idempotency_member_read on public.ledger_idempotency_records
  for select to authenticated using (
    exists (select 1 from public.ledger_entity_members m
      where m.entity_id = ledger_idempotency_records.entity_id and m.user_id = auth.uid())
  );

revoke all on public.ledger_entities, public.ledger_entity_members, public.ledger_accounts,
  public.ledger_journal_entries, public.ledger_journal_lines, public.ledger_source_event_links,
  public.ledger_payment_allocations, public.ledger_idempotency_records from anon, authenticated;
grant select on public.ledger_entities, public.ledger_entity_members, public.ledger_accounts,
  public.ledger_journal_entries, public.ledger_journal_lines, public.ledger_source_event_links,
  public.ledger_payment_allocations, public.ledger_idempotency_records to authenticated;

revoke all on function public.ledger_post_journal(
  uuid,text,date,text,text,text,text,text,text,jsonb,uuid
) from public, anon;
grant execute on function public.ledger_post_journal(
  uuid,text,date,text,text,text,text,text,text,jsonb,uuid
) to authenticated;

commit;
