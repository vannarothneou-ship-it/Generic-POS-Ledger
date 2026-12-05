-- Phase 13B: close the first-pass ledger provisioning, FX, and reversal gaps.
-- Additive hardening only. Existing POS flows remain disconnected.

begin;

-- A journal may be reversed at most once, even when concurrent requests use
-- different idempotency keys.
create unique index if not exists ledger_one_reversal_per_entry_uq
  on public.ledger_journal_entries(entity_id, reversal_of_entry_id)
  where reversal_of_entry_id is not null;

-- Controlled entity provisioning: creator becomes the initial OWNER atomically.
create or replace function public.ledger_create_entity(p_name text)
returns uuid
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_actor uuid := auth.uid();
  v_entity_id uuid := gen_random_uuid();
begin
  if v_actor is null then
    raise exception 'Authentication required' using errcode = '28000';
  end if;
  if p_name is null or length(trim(p_name)) not between 1 and 160 then
    raise exception 'Entity name must contain 1 to 160 characters' using errcode = '22023';
  end if;

  insert into public.ledger_entities(id, name)
  values (v_entity_id, trim(p_name));

  insert into public.ledger_entity_members(entity_id, user_id, member_role)
  values (v_entity_id, v_actor, 'OWNER');

  return v_entity_id;
end;
$$;

-- Account provisioning is limited to owners/accountants in the same entity.
create or replace function public.ledger_create_account(
  p_entity_id uuid,
  p_code text,
  p_name text,
  p_account_type text,
  p_normal_balance text,
  p_currency_policy text default 'MULTI_CURRENCY'
) returns uuid
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_actor uuid := auth.uid();
  v_account_id uuid := gen_random_uuid();
begin
  if v_actor is null then
    raise exception 'Authentication required' using errcode = '28000';
  end if;
  if not exists (
    select 1 from public.ledger_entity_members m
    where m.entity_id = p_entity_id and m.user_id = v_actor
      and m.member_role in ('OWNER','ACCOUNTANT')
  ) then
    raise exception 'Not authorized to manage this ledger chart' using errcode = '42501';
  end if;
  if p_code is null or length(trim(p_code)) not between 1 and 32
     or p_name is null or length(trim(p_name)) not between 1 and 160
     or p_account_type not in ('ASSET','LIABILITY','EQUITY','REVENUE','EXPENSE')
     or p_normal_balance not in ('DEBIT','CREDIT')
     or p_currency_policy not in ('KHR_ONLY','MULTI_CURRENCY') then
    raise exception 'Invalid ledger account definition' using errcode = '22023';
  end if;

  insert into public.ledger_accounts(
    id, entity_id, code, name, account_type, normal_balance, currency_policy
  ) values (
    v_account_id, p_entity_id, trim(p_code), trim(p_name),
    p_account_type, p_normal_balance, p_currency_policy
  );

  return v_account_id;
end;
$$;

-- Replace the initial writer with serialized idempotency claims, exact FX
-- conversion checks, and an exact one-time reversal guard.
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
  v_original public.ledger_journal_entries%rowtype;
  v_entry_id uuid := gen_random_uuid();
  v_line jsonb;
  v_line_no integer := 0;
  v_account_id uuid;
  v_debit bigint;
  v_credit bigint;
  v_currency text;
  v_source_amount bigint;
  v_rate numeric(20,8);
  v_fx_source text;
  v_fx_at timestamptz;
  v_expected_khr numeric;
  v_debit_total numeric := 0;
  v_credit_total numeric := 0;
  v_original_line_count integer;
  v_input_line_count integer;
begin
  if v_actor is null then
    raise exception 'Authentication required' using errcode = '28000';
  end if;
  if p_entity_id is null
     or p_entry_number is null or length(trim(p_entry_number)) not between 1 and 64
     or p_posting_date is null
     or p_source_type is null or length(trim(p_source_type)) not between 1 and 64
     or p_source_id is null or length(trim(p_source_id)) not between 1 and 160
     or p_event_key is null or length(trim(p_event_key)) not between 1 and 100
     or p_idempotency_key is null or length(trim(p_idempotency_key)) not between 1 and 160
     or p_request_fingerprint is null or length(trim(p_request_fingerprint)) not between 1 and 256 then
    raise exception 'Required journal identity fields are missing or invalid' using errcode = '22023';
  end if;
  if not exists (
    select 1 from public.ledger_entity_members m
    where m.entity_id = p_entity_id and m.user_id = v_actor
      and m.member_role in ('OWNER','ACCOUNTANT')
  ) then
    raise exception 'Not authorized to post to this ledger entity' using errcode = '42501';
  end if;
  if p_lines is null or jsonb_typeof(p_lines) <> 'array'
     or jsonb_array_length(p_lines) < 2 or jsonb_array_length(p_lines) > 500 then
    raise exception 'A journal requires between 2 and 500 lines' using errcode = '22023';
  end if;

  -- Serialize retries and concurrent duplicate requests before checking the key.
  perform pg_advisory_xact_lock(
    hashtextextended(p_entity_id::text || ':post:' || p_idempotency_key, 0)
  );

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

  if p_reversal_of_entry_id is not null then
    perform pg_advisory_xact_lock(
      hashtextextended(p_entity_id::text || ':reverse:' || p_reversal_of_entry_id::text, 0)
    );

    select * into v_original
    from public.ledger_journal_entries
    where entity_id = p_entity_id and id = p_reversal_of_entry_id
    for update;

    if not found then
      raise exception 'Reversal target does not exist in this entity' using errcode = '23503';
    end if;
    if v_original.reversal_of_entry_id is not null then
      raise exception 'A reversal entry cannot itself be reversed through this writer' using errcode = '22023';
    end if;
    if exists (
      select 1 from public.ledger_journal_entries
      where entity_id = p_entity_id and reversal_of_entry_id = p_reversal_of_entry_id
    ) then
      raise exception 'Journal entry has already been reversed' using errcode = '23505';
    end if;

    select count(*) into v_original_line_count
    from public.ledger_journal_lines
    where entity_id = p_entity_id and journal_entry_id = p_reversal_of_entry_id;
    v_input_line_count := jsonb_array_length(p_lines);

    if v_original_line_count <> v_input_line_count or exists (
      select 1
      from public.ledger_journal_lines original_line
      left join lateral (
        select value
        from jsonb_array_elements(p_lines) with ordinality as reversal(value, line_ordinal)
        where reversal.line_ordinal = original_line.line_number
      ) reversal_line on true
      where original_line.entity_id = p_entity_id
        and original_line.journal_entry_id = p_reversal_of_entry_id
        and (
          reversal_line.value is null
          or (reversal_line.value->>'account_id')::uuid <> original_line.account_id
          or coalesce((reversal_line.value->>'debit_khr')::bigint,0) <> original_line.credit_khr
          or coalesce((reversal_line.value->>'credit_khr')::bigint,0) <> original_line.debit_khr
          or reversal_line.value->>'source_currency' <> original_line.source_currency
          or (reversal_line.value->>'source_amount_minor')::bigint <> original_line.source_amount_minor
          or nullif(reversal_line.value->>'fx_rate_khr_per_usd','')::numeric
               is distinct from original_line.fx_rate_khr_per_usd
          or nullif(reversal_line.value->>'fx_rate_source','')
               is distinct from original_line.fx_rate_source
          or nullif(reversal_line.value->>'fx_rate_at','')::timestamptz
               is distinct from original_line.fx_rate_at
        )
    ) then
      raise exception 'Reversal lines must exactly invert the original journal' using errcode = '22023';
    end if;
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
    v_fx_source := nullif(v_line->>'fx_rate_source','');
    v_fx_at := nullif(v_line->>'fx_rate_at','')::timestamptz;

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

    if v_currency = 'KHR' then
      if v_rate is not null or v_fx_source is not null or v_fx_at is not null
         or v_line ? 'fx_rate_source' or v_line ? 'fx_rate_at' then
        raise exception 'KHR source lines must not carry FX evidence' using errcode = '22023';
      end if;
      v_expected_khr := v_source_amount::numeric;
    else
      if v_rate is null or v_rate <= 0 or v_fx_source is null or v_fx_at is null then
        raise exception 'USD source lines require positive rate, source, and timestamp evidence' using errcode = '22023';
      end if;
      -- USD source_amount_minor is cents. Round once to the nearest whole riel.
      v_expected_khr := round(v_source_amount::numeric * v_rate / 100, 0);
    end if;

    if (v_debit::numeric + v_credit::numeric) <> v_expected_khr then
      raise exception 'KHR line amount does not match source amount and FX snapshot' using errcode = '22023';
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
    v_entry_id, p_entity_id, trim(p_entry_number), p_posting_date, trim(p_source_type),
    trim(p_source_id), trim(p_event_key), trim(p_idempotency_key),
    trim(p_request_fingerprint), coalesce(p_description,''), p_reversal_of_entry_id, v_actor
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
  ) values (p_entity_id, trim(p_source_type), trim(p_source_id), trim(p_event_key), v_entry_id);

  insert into public.ledger_idempotency_records (
    entity_id, operation, idempotency_key, request_fingerprint, journal_entry_id
  ) values (p_entity_id, 'POST_JOURNAL', trim(p_idempotency_key), trim(p_request_fingerprint), v_entry_id);

  return v_entry_id;
end;
$$;

revoke all on function public.ledger_create_entity(text) from public, anon;
grant execute on function public.ledger_create_entity(text) to authenticated;
revoke all on function public.ledger_create_account(uuid,text,text,text,text,text) from public, anon;
grant execute on function public.ledger_create_account(uuid,text,text,text,text,text) to authenticated;
revoke all on function public.ledger_post_journal(
  uuid,text,date,text,text,text,text,text,text,jsonb,uuid
) from public, anon;
grant execute on function public.ledger_post_journal(
  uuid,text,date,text,text,text,text,text,text,jsonb,uuid
) to authenticated;

commit;
