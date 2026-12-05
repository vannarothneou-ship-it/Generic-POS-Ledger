-- Phase 15: immutable journal reversals, controlled payment allocations,
-- and ledger reconciliation views. Additive only; no live POS wiring.
begin;

create table if not exists public.ledger_payment_receipts (
  id uuid primary key default gen_random_uuid(),
  entity_id uuid not null references public.ledger_entities(id) on delete restrict,
  source_type text not null check (length(btrim(source_type)) between 1 and 64),
  source_id text not null check (length(btrim(source_id)) between 1 and 160),
  currency char(3) not null check (currency in ('KHR', 'USD')),
  received_amount_minor bigint not null check (received_amount_minor > 0),
  received_khr bigint not null check (received_khr > 0),
  fx_rate_khr_per_usd numeric(20,8),
  fx_rate_source text,
  fx_rate_at timestamptz,
  created_by uuid not null references auth.users(id) on delete restrict,
  created_at timestamptz not null default now(),
  unique (entity_id, source_type, source_id),
  unique (entity_id, id),
  check (
    (currency = 'KHR' and received_amount_minor = received_khr
      and fx_rate_khr_per_usd is null and fx_rate_source is null and fx_rate_at is null)
    or
    (currency = 'USD' and fx_rate_khr_per_usd > 0
      and fx_rate_source is not null and length(btrim(fx_rate_source)) > 0
      and fx_rate_at is not null
      and received_khr = round((received_amount_minor::numeric * fx_rate_khr_per_usd) / 100)::bigint)
  )
);

create table if not exists public.ledger_payment_allocation_events (
  id uuid primary key default gen_random_uuid(),
  entity_id uuid not null,
  receipt_id uuid not null,
  target_type text not null check (length(btrim(target_type)) between 1 and 64),
  target_id text not null check (length(btrim(target_id)) between 1 and 160),
  action text not null check (action in ('ALLOCATE', 'UNALLOCATE')),
  amount_minor bigint not null check (amount_minor > 0),
  amount_khr bigint not null check (amount_khr > 0),
  idempotency_key text not null check (length(btrim(idempotency_key)) between 1 and 160),
  request_fingerprint text not null check (length(btrim(request_fingerprint)) between 1 and 256),
  created_by uuid not null references auth.users(id) on delete restrict,
  created_at timestamptz not null default now(),
  foreign key (entity_id, receipt_id)
    references public.ledger_payment_receipts(entity_id, id) on delete restrict,
  unique (entity_id, idempotency_key)
);

create index if not exists ledger_payment_allocation_receipt_idx
  on public.ledger_payment_allocation_events(entity_id, receipt_id, created_at);
create index if not exists ledger_payment_allocation_target_idx
  on public.ledger_payment_allocation_events(entity_id, target_type, target_id);

alter table public.ledger_payment_receipts enable row level security;
alter table public.ledger_payment_allocation_events enable row level security;
revoke all on table public.ledger_payment_receipts, public.ledger_payment_allocation_events
  from public, anon, authenticated;
grant select on table public.ledger_payment_receipts, public.ledger_payment_allocation_events
  to authenticated;

drop policy if exists ledger_payment_receipts_member_read on public.ledger_payment_receipts;
create policy ledger_payment_receipts_member_read on public.ledger_payment_receipts
for select to authenticated using (exists (
  select 1 from public.ledger_entity_memberships m
  where m.entity_id = ledger_payment_receipts.entity_id and m.user_id = (select auth.uid())
));

drop policy if exists ledger_payment_allocations_member_read on public.ledger_payment_allocation_events;
create policy ledger_payment_allocations_member_read on public.ledger_payment_allocation_events
for select to authenticated using (exists (
  select 1 from public.ledger_entity_memberships m
  where m.entity_id = ledger_payment_allocation_events.entity_id and m.user_id = (select auth.uid())
));

create or replace function public.ledger_guard_allocation_event_mutation()
returns trigger language plpgsql set search_path = pg_catalog, public as $$
begin
  raise exception 'Payment allocation events are immutable; append a compensating event';
end;
$$;
drop trigger if exists ledger_payment_allocation_event_immutable on public.ledger_payment_allocation_events;
create trigger ledger_payment_allocation_event_immutable
before update or delete on public.ledger_payment_allocation_events
for each row execute function public.ledger_guard_allocation_event_mutation();

create or replace function public.ledger_guard_receipt_mutation()
returns trigger language plpgsql set search_path = pg_catalog, public as $$
begin
  raise exception 'Payment receipt evidence is immutable';
end;
$$;
drop trigger if exists ledger_payment_receipt_immutable on public.ledger_payment_receipts;
create trigger ledger_payment_receipt_immutable
before update or delete on public.ledger_payment_receipts
for each row execute function public.ledger_guard_receipt_mutation();

create or replace function public.ledger_record_payment_receipt(
  p_entity_id uuid, p_source_type text, p_source_id text, p_currency text,
  p_received_amount_minor bigint, p_received_khr bigint,
  p_fx_rate_khr_per_usd numeric, p_fx_rate_source text, p_fx_rate_at timestamptz
)
returns uuid language plpgsql security definer set search_path = pg_catalog, public as $$
declare
  v_actor uuid := auth.uid();
  v_role text;
  v_id uuid;
begin
  if v_actor is null then raise exception 'Authentication required'; end if;
  select member_role into v_role from public.ledger_entity_memberships
    where entity_id = p_entity_id and user_id = v_actor for share;
  if not found or v_role not in ('OWNER', 'ACCOUNTANT') then
    raise exception 'Insufficient ledger permission';
  end if;
  if nullif(btrim(p_source_type), '') is null or nullif(btrim(p_source_id), '') is null
    or p_received_amount_minor is null or p_received_amount_minor <= 0
    or p_received_khr is null or p_received_khr <= 0 then
    raise exception 'Invalid payment receipt';
  end if;
  if p_currency = 'KHR' then
    if p_received_amount_minor <> p_received_khr or p_fx_rate_khr_per_usd is not null
      or p_fx_rate_source is not null or p_fx_rate_at is not null then
      raise exception 'KHR receipt must be 1:1 and must not include FX evidence';
    end if;
  elsif p_currency = 'USD' then
    if p_fx_rate_khr_per_usd is null or p_fx_rate_khr_per_usd <= 0
      or nullif(btrim(p_fx_rate_source), '') is null or p_fx_rate_at is null
      or p_received_khr <> round((p_received_amount_minor::numeric * p_fx_rate_khr_per_usd) / 100)::bigint then
      raise exception 'USD receipt requires matching immutable FX evidence';
    end if;
  else
    raise exception 'Unsupported receipt currency';
  end if;
  insert into public.ledger_payment_receipts (
    entity_id, source_type, source_id, currency, received_amount_minor, received_khr,
    fx_rate_khr_per_usd, fx_rate_source, fx_rate_at, created_by
  ) values (
    p_entity_id, p_source_type, p_source_id, p_currency, p_received_amount_minor, p_received_khr,
    p_fx_rate_khr_per_usd, nullif(btrim(p_fx_rate_source), ''), p_fx_rate_at, v_actor
  ) returning id into v_id;
  return v_id;
end;
$$;

create or replace function public.ledger_allocate_payment(
  p_receipt_id uuid, p_target_type text, p_target_id text, p_action text,
  p_amount_minor bigint, p_amount_khr bigint,
  p_idempotency_key text, p_request_fingerprint text
)
returns uuid language plpgsql security definer set search_path = pg_catalog, public as $$
declare
  v_actor uuid := auth.uid();
  v_receipt public.ledger_payment_receipts%rowtype;
  v_role text;
  v_existing public.ledger_payment_allocation_events%rowtype;
  v_receipt_allocated_minor numeric;
  v_receipt_allocated_khr numeric;
  v_target_allocated_minor numeric;
  v_target_allocated_khr numeric;
  v_expected_khr bigint;
  v_id uuid;
begin
  if v_actor is null then raise exception 'Authentication required'; end if;
  select * into v_receipt from public.ledger_payment_receipts where id = p_receipt_id for update;
  if not found then raise exception 'Payment receipt not found'; end if;
  select member_role into v_role from public.ledger_entity_memberships
    where entity_id = v_receipt.entity_id and user_id = v_actor for share;
  if not found or v_role not in ('OWNER', 'ACCOUNTANT') then
    raise exception 'Insufficient ledger permission';
  end if;
  if nullif(btrim(p_target_type), '') is null or nullif(btrim(p_target_id), '') is null
    or p_amount_minor is null or p_amount_minor <= 0
    or p_amount_khr is null or p_amount_khr <= 0
    or nullif(btrim(p_idempotency_key), '') is null
    or nullif(btrim(p_request_fingerprint), '') is null
    or p_action not in ('ALLOCATE', 'UNALLOCATE') then
    raise exception 'Invalid payment allocation request';
  end if;
  perform pg_advisory_xact_lock(hashtextextended(
    v_receipt.entity_id::text || ':payment_allocation:' || p_idempotency_key, 0
  ));
  select * into v_existing from public.ledger_payment_allocation_events
    where entity_id = v_receipt.entity_id and idempotency_key = p_idempotency_key;
  if found then
    if v_existing.request_fingerprint <> p_request_fingerprint then
      raise exception 'Allocation idempotency key reused with different request';
    end if;
    return v_existing.id;
  end if;
  if v_receipt.currency = 'KHR' then
    v_expected_khr := p_amount_minor;
  else
    v_expected_khr := round((p_amount_minor::numeric * v_receipt.fx_rate_khr_per_usd) / 100)::bigint;
  end if;
  if p_amount_khr <> v_expected_khr then
    raise exception 'Allocation KHR carrying value does not match receipt currency and captured rate';
  end if;

  select coalesce(sum(case when action = 'ALLOCATE' then amount_minor else -amount_minor end), 0),
         coalesce(sum(case when action = 'ALLOCATE' then amount_khr else -amount_khr end), 0)
    into v_receipt_allocated_minor, v_receipt_allocated_khr
    from public.ledger_payment_allocation_events where entity_id = v_receipt.entity_id
      and receipt_id = p_receipt_id;
  select coalesce(sum(case when action = 'ALLOCATE' then amount_minor else -amount_minor end), 0),
         coalesce(sum(case when action = 'ALLOCATE' then amount_khr else -amount_khr end), 0)
    into v_target_allocated_minor, v_target_allocated_khr
    from public.ledger_payment_allocation_events where entity_id = v_receipt.entity_id
      and receipt_id = p_receipt_id and target_type = p_target_type and target_id = p_target_id;

  if p_action = 'ALLOCATE' then
    if v_receipt_allocated_minor + p_amount_minor > v_receipt.received_amount_minor
      or v_receipt_allocated_khr + p_amount_khr > v_receipt.received_khr then
      raise exception 'Allocation exceeds unapplied receipt balance';
    end if;
  else
    if v_target_allocated_minor < p_amount_minor or v_target_allocated_khr < p_amount_khr then
      raise exception 'Unallocation exceeds amount previously allocated to this target';
    end if;
  end if;
  insert into public.ledger_payment_allocation_events (
    entity_id, receipt_id, target_type, target_id, action, amount_minor, amount_khr,
    idempotency_key, request_fingerprint, created_by
  ) values (
    v_receipt.entity_id, p_receipt_id, p_target_type, p_target_id, p_action,
    p_amount_minor, p_amount_khr, p_idempotency_key, p_request_fingerprint, v_actor
  ) returning id into v_id;
  return v_id;
end;
$$;

-- The original journal is never changed. A reversal is a new, equal-and-opposite
-- posted journal linked by reversal_of_entry_id; the unique constraint allows one reversal.
create or replace function public.ledger_reverse_journal(
  p_original_journal_id uuid, p_posting_date date,
  p_idempotency_key text, p_request_fingerprint text, p_reason text
)
returns uuid language plpgsql security definer set search_path = pg_catalog, public as $$
declare
  v_actor uuid := auth.uid();
  v_original public.ledger_journal_entries%rowtype;
  v_role text;
  v_existing_fingerprint text;
  v_existing_id uuid;
  v_reversal_id uuid;
  v_line record;
  v_line_number integer := 0;
begin
  if v_actor is null then raise exception 'Authentication required'; end if;
  select * into v_original from public.ledger_journal_entries
    where id = p_original_journal_id for update;
  if not found then raise exception 'Original journal not found'; end if;
  select member_role into v_role from public.ledger_entity_memberships
    where entity_id = v_original.entity_id and user_id = v_actor for share;
  if not found or v_role not in ('OWNER', 'ACCOUNTANT') then
    raise exception 'Insufficient ledger permission';
  end if;
  if v_original.status <> 'POSTED' then raise exception 'Only posted journals can be reversed'; end if;
  if p_posting_date is null or nullif(btrim(p_idempotency_key), '') is null
    or nullif(btrim(p_request_fingerprint), '') is null
    or nullif(btrim(p_reason), '') is null then raise exception 'Invalid reversal request'; end if;
  perform pg_advisory_xact_lock(hashtextextended(
    v_original.entity_id::text || ':ledger_reverse_journal:' || p_idempotency_key, 0
  ));
  select request_fingerprint, journal_entry_id into v_existing_fingerprint, v_existing_id
    from public.ledger_idempotency_records
    where entity_id = v_original.entity_id and operation = 'REVERSE_JOURNAL'
      and idempotency_key = p_idempotency_key;
  if found then
    if v_existing_fingerprint <> p_request_fingerprint then
      raise exception 'Reversal idempotency key reused with different request';
    end if;
    return v_existing_id;
  end if;
  if exists (select 1 from public.ledger_journal_entries
    where entity_id = v_original.entity_id and reversal_of_entry_id = v_original.id) then
    raise exception 'Journal has already been reversed';
  end if;
  insert into public.ledger_journal_entries (
    entity_id, posting_date, status, source_type, source_id, event_key,
    idempotency_key, description, created_by, reversal_of_entry_id
  ) values (
    v_original.entity_id, p_posting_date, 'DRAFT', 'JOURNAL_REVERSAL',
    v_original.id::text, 'REVERSAL_POSTED', p_idempotency_key,
    'Reversal of ' || v_original.id::text || ': ' || p_reason, v_actor, v_original.id
  ) returning id into v_reversal_id;

  for v_line in select * from public.ledger_journal_lines
    where journal_entry_id = v_original.id order by line_number
  loop
    v_line_number := v_line_number + 1;
    insert into public.ledger_journal_lines (
      entity_id, journal_entry_id, line_number, account_id, debit_khr, credit_khr,
      source_currency, source_amount_minor, fx_rate_khr_per_usd,
      fx_rate_source, fx_rate_at, memo
    ) values (
      v_original.entity_id, v_reversal_id, v_line_number, v_line.account_id,
      v_line.credit_khr, v_line.debit_khr, v_line.source_currency,
      v_line.source_amount_minor, v_line.fx_rate_khr_per_usd,
      v_line.fx_rate_source, v_line.fx_rate_at, 'Reversal: ' || v_line.memo
    );
    insert into public.ledger_account_currency_totals (
      entity_id, account_id, currency, debit_source_minor, credit_source_minor,
      debit_khr, credit_khr, updated_at
    ) values (
      v_original.entity_id, v_line.account_id, v_line.source_currency,
      case when v_line.credit_khr > 0 then v_line.source_amount_minor else 0 end,
      case when v_line.debit_khr > 0 then v_line.source_amount_minor else 0 end,
      v_line.credit_khr, v_line.debit_khr, now()
    ) on conflict (entity_id, account_id, currency) do update
      set debit_source_minor = ledger_account_currency_totals.debit_source_minor + excluded.debit_source_minor,
          credit_source_minor = ledger_account_currency_totals.credit_source_minor + excluded.credit_source_minor,
          debit_khr = ledger_account_currency_totals.debit_khr + excluded.debit_khr,
          credit_khr = ledger_account_currency_totals.credit_khr + excluded.credit_khr,
          updated_at = now();
  end loop;

  update public.ledger_journal_entries set status = 'POSTED', posted_at = now()
    where id = v_reversal_id and status = 'DRAFT';
  insert into public.ledger_source_event_links (
    entity_id, source_type, source_id, event_key, journal_entry_id
  ) values (v_original.entity_id, 'JOURNAL_REVERSAL', v_original.id::text,
    'REVERSAL_POSTED', v_reversal_id);
  insert into public.ledger_idempotency_records (
    entity_id, operation, idempotency_key, request_fingerprint, journal_entry_id
  ) values (v_original.entity_id, 'REVERSE_JOURNAL', p_idempotency_key,
    p_request_fingerprint, v_reversal_id);
  return v_reversal_id;
end;
$$;

revoke all on function public.ledger_record_payment_receipt(uuid,text,text,text,bigint,bigint,numeric,text,timestamptz) from public;
revoke all on function public.ledger_allocate_payment(uuid,text,text,text,bigint,bigint,text,text) from public;
revoke all on function public.ledger_reverse_journal(uuid,date,text,text,text) from public;
grant execute on function public.ledger_record_payment_receipt(uuid,text,text,text,bigint,bigint,numeric,text,timestamptz) to authenticated;
grant execute on function public.ledger_allocate_payment(uuid,text,text,text,bigint,bigint,text,text) to authenticated;
grant execute on function public.ledger_reverse_journal(uuid,date,text,text,text) to authenticated;

-- Reconciliation views compare persisted account/currency totals with immutable
-- journal-line sums. A non-zero delta is a hard exception requiring investigation.
create or replace view public.ledger_account_currency_reconciliation with (security_invoker = true) as
with line_totals as (
  select l.entity_id, l.account_id, l.source_currency as currency,
    sum(case when l.debit_khr > 0 then l.source_amount_minor else 0 end)::numeric as debit_source_minor,
    sum(case when l.credit_khr > 0 then l.source_amount_minor else 0 end)::numeric as credit_source_minor,
    sum(l.debit_khr)::numeric as debit_khr,
    sum(l.credit_khr)::numeric as credit_khr
  from public.ledger_journal_lines l
  join public.ledger_journal_entries j on j.id = l.journal_entry_id
  where j.status = 'POSTED'
  group by l.entity_id, l.account_id, l.source_currency
)
select coalesce(t.entity_id, x.entity_id) as entity_id,
  coalesce(t.account_id, x.account_id) as account_id,
  coalesce(t.currency, x.currency) as currency,
  coalesce(t.debit_source_minor, 0) as stored_debit_source_minor,
  coalesce(x.debit_source_minor, 0) as journal_debit_source_minor,
  coalesce(t.credit_source_minor, 0) as stored_credit_source_minor,
  coalesce(x.credit_source_minor, 0) as journal_credit_source_minor,
  coalesce(t.debit_khr, 0) as stored_debit_khr,
  coalesce(x.debit_khr, 0) as journal_debit_khr,
  coalesce(t.credit_khr, 0) as stored_credit_khr,
  coalesce(x.credit_khr, 0) as journal_credit_khr,
  coalesce(t.debit_source_minor, 0) - coalesce(x.debit_source_minor, 0) as debit_source_delta,
  coalesce(t.credit_source_minor, 0) - coalesce(x.credit_source_minor, 0) as credit_source_delta,
  coalesce(t.debit_khr, 0) - coalesce(x.debit_khr, 0) as debit_khr_delta,
  coalesce(t.credit_khr, 0) - coalesce(x.credit_khr, 0) as credit_khr_delta
from public.ledger_account_currency_totals t
full join line_totals x using (entity_id, account_id, currency);

grant select on public.ledger_account_currency_reconciliation to authenticated;

commit;
