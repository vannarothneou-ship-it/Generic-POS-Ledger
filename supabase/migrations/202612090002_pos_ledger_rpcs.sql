-- Generic-POS-Ledger — Atomic Server-Side RPCs
-- Enforces idempotency, optimistic concurrency (expected_version), and
-- server-side KHR arithmetic so financial math cannot drift across clients.

create or replace function public.pos_save_order(
  p_entity_id uuid,
  p_order_id text,
  p_window_date date,
  p_session text,
  p_buyer_id text,
  p_payment_mode text,
  p_lines jsonb,
  p_idempotency_key text,
  p_expected_version integer default null,
  p_edit_reason text default null,
  p_rollover_from_order_id text default null
)
returns public.batch_orders
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_buyer public.buyers%rowtype;
  v_existing public.batch_orders%rowtype;
  v_result public.batch_orders%rowtype;
  v_line jsonb;
  v_idx integer := 0;
  v_gross_total bigint := 0;
  v_discount_amount bigint := 0;
  v_net_total bigint := 0;
  v_paid_amount bigint := 0;
  v_expanded_entries integer := 0;
  v_line_gross bigint;
  v_unit_rate bigint;
  v_slot_count integer;
  v_num_count integer;
begin
  if not public.is_ledger_member(p_entity_id) then
    raise exception 'Unauthorized entity access' using errcode = '42501';
  end if;

  -- Idempotent replay check
  select * into v_existing
  from public.batch_orders
  where entity_id = p_entity_id and idempotency_key = p_idempotency_key;
  if found then
    return v_existing;
  end if;

  if p_lines is null or jsonb_typeof(p_lines) <> 'array' or jsonb_array_length(p_lines) = 0 then
    raise exception 'At least one bet line is required' using errcode = '22023';
  end if;

  select * into v_buyer
  from public.buyers
  where entity_id = p_entity_id and id = p_buyer_id;
  if not found then
    raise exception 'Customer not found' using errcode = '23503';
  end if;

  -- Recompute all line & order totals server-side in whole riel (bigint)
  for v_line in select * from jsonb_array_elements(p_lines) loop
    v_unit_rate := (v_line->>'unitRateKHR')::bigint;
    v_num_count := jsonb_array_length(v_line->'expandedNumbers');
    if (v_line->>'allocationMode') = 'LO' then
      v_slot_count := coalesce((v_line->>'loSlotCount')::integer, 1);
    else
      v_slot_count := jsonb_array_length(v_line->'posts');
    end if;
    if v_unit_rate <= 0 or v_num_count <= 0 or v_slot_count <= 0 then
      raise exception 'Invalid line rate, numbers, or posts' using errcode = '22023';
    end if;
    v_line_gross := v_unit_rate * v_num_count * v_slot_count;
    v_gross_total := v_gross_total + v_line_gross;
    v_expanded_entries := v_expanded_entries + (v_num_count * v_slot_count);
  end loop;

  v_discount_amount := round((v_gross_total::numeric * v_buyer.discount_percent) / 100.0)::bigint;
  v_net_total := v_gross_total - v_discount_amount;
  v_paid_amount := case when p_payment_mode = 'CASH' then v_net_total else 0 end;

  if p_expected_version is not null then
    -- Edit existing order with optimistic version lock
    select * into v_existing
    from public.batch_orders
    where entity_id = p_entity_id and id = p_order_id
    for update;

    if not found then
      raise exception 'Order not found for edit' using errcode = 'P0002';
    end if;
    if v_existing.status <> 'ACTIVE' then
      raise exception 'Voided orders cannot be edited' using errcode = 'P0001';
    end if;
    if v_existing.version <> p_expected_version then
      raise exception 'VERSION_CONFLICT: Order was modified by another device' using errcode = '40001';
    end if;
    if v_existing.paid_amount_khr > 0 or v_existing.settlement_cleared then
      raise exception 'Order has financial activity and cannot be edited' using errcode = 'P0001';
    end if;

    insert into public.order_revisions (
      entity_id, order_id, version, reason,
      previous_gross_khr, new_gross_khr, previous_net_khr, new_net_khr, edited_by
    ) values (
      p_entity_id, p_order_id, v_existing.version,
      coalesce(nullif(trim(p_edit_reason), ''), 'Updated order lines/rates'),
      v_existing.gross_total_khr, v_gross_total, v_existing.net_total_khr, v_net_total,
      (select auth.uid())
    );

    update public.batch_orders
    set buyer_id = v_buyer.id,
        buyer_name = v_buyer.name,
        discount_percent = v_buyer.discount_percent,
        rate_factor_t2 = v_buyer.rate_factor_t2,
        rate_factor_t3 = v_buyer.rate_factor_t3,
        payment_mode = p_payment_mode,
        total_expanded_entries = v_expanded_entries,
        gross_total_khr = v_gross_total,
        discount_amount_khr = v_discount_amount,
        net_total_khr = v_net_total,
        paid_amount_khr = v_paid_amount,
        version = v_existing.version + 1,
        idempotency_key = p_idempotency_key,
        updated_at = now()
    where entity_id = p_entity_id and id = p_order_id
    returning * into v_result;

    delete from public.batch_order_lines
    where entity_id = p_entity_id and order_id = p_order_id;
  else
    insert into public.batch_orders (
      id, entity_id, window_date, session, buyer_id, buyer_name,
      discount_percent, rate_factor_t2, rate_factor_t3, payment_mode,
      total_expanded_entries, gross_total_khr, discount_amount_khr,
      net_total_khr, paid_amount_khr, status, version,
      rollover_from_order_id, idempotency_key
    ) values (
      p_order_id, p_entity_id, p_window_date, p_session, v_buyer.id, v_buyer.name,
      v_buyer.discount_percent, v_buyer.rate_factor_t2, v_buyer.rate_factor_t3, p_payment_mode,
      v_expanded_entries, v_gross_total, v_discount_amount,
      v_net_total, v_paid_amount, 'ACTIVE', 1,
      p_rollover_from_order_id, p_idempotency_key
    )
    returning * into v_result;
  end if;

  for v_line in select * from jsonb_array_elements(p_lines) loop
    v_unit_rate := (v_line->>'unitRateKHR')::bigint;
    v_num_count := jsonb_array_length(v_line->'expandedNumbers');
    v_slot_count := case
      when (v_line->>'allocationMode') = 'LO' then coalesce((v_line->>'loSlotCount')::integer, 1)
      else jsonb_array_length(v_line->'posts')
    end;
    insert into public.batch_order_lines (
      id, entity_id, order_id, line_index, raw_input, normalized_code,
      sku_tier, allocation_mode, posts, lo_regions, lo_slot_count,
      expanded_numbers, currency, original_amount, exchange_rate_khr_per_usd,
      unit_rate_khr, line_gross_khr
    ) values (
      coalesce(v_line->>'id', 'ln_' || v_idx::text),
      p_entity_id, p_order_id, v_idx,
      coalesce(v_line->>'rawInput', ''),
      coalesce(v_line->>'normalizedCode', ''),
      v_line->>'skuTier',
      coalesce(v_line->>'allocationMode', 'CHANNEL'),
      coalesce(array(select jsonb_array_elements_text(v_line->'posts')), '{}'),
      case when v_line ? 'loRegions' then array(select jsonb_array_elements_text(v_line->'loRegions')) else null end,
      (v_line->>'loSlotCount')::integer,
      array(select jsonb_array_elements_text(v_line->'expandedNumbers')),
      coalesce(v_line->>'currency', 'KHR'),
      (v_line->>'originalAmount')::numeric(14,2),
      (v_line->>'exchangeRateKHRPerUSD')::integer,
      v_unit_rate,
      v_unit_rate * v_num_count * v_slot_count
    );
    v_idx := v_idx + 1;
  end loop;

  return v_result;
end;
$$;

create or replace function public.pos_void_order(
  p_entity_id uuid,
  p_order_id text,
  p_reason text,
  p_expected_version integer
)
returns public.batch_orders
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_order public.batch_orders%rowtype;
begin
  if not public.is_ledger_member(p_entity_id) then
    raise exception 'Unauthorized entity access' using errcode = '42501';
  end if;
  if p_reason is null or char_length(trim(p_reason)) = 0 or char_length(trim(p_reason)) > 240 then
    raise exception 'Void reason is required (max 240 chars)' using errcode = '22023';
  end if;

  select * into v_order
  from public.batch_orders
  where entity_id = p_entity_id and id = p_order_id
  for update;

  if not found then
    raise exception 'Order not found' using errcode = 'P0002';
  end if;
  if v_order.version <> p_expected_version then
    raise exception 'VERSION_CONFLICT: Order was modified by another device' using errcode = '40001';
  end if;
  if v_order.status <> 'ACTIVE' then
    raise exception 'Only active orders can be voided' using errcode = 'P0001';
  end if;
  if v_order.paid_amount_khr > 0 or v_order.settlement_cleared then
    raise exception 'Order has financial activity; reverse payments before voiding' using errcode = 'P0001';
  end if;

  update public.batch_orders
  set status = 'VOIDED',
      void_reason = trim(p_reason),
      voided_at = now(),
      version = v_order.version + 1,
      updated_at = now()
  where entity_id = p_entity_id and id = p_order_id
  returning * into v_order;

  return v_order;
end;
$$;

create or replace function public.pos_record_credit_collection(
  p_entity_id uuid,
  p_payment_id text,
  p_payment_date date,
  p_buyer_id text,
  p_amount_khr bigint,
  p_note text,
  p_idempotency_key text,
  p_target_order_id text default null
)
returns public.ledger_payments
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_existing public.ledger_payments%rowtype;
  v_payment public.ledger_payments%rowtype;
  v_buyer_name text;
  v_order record;
  v_remaining bigint := p_amount_khr;
  v_alloc bigint;
begin
  if not public.is_ledger_member(p_entity_id) then
    raise exception 'Unauthorized entity access' using errcode = '42501';
  end if;
  if p_amount_khr <= 0 then
    raise exception 'Collection amount must be positive' using errcode = '22023';
  end if;

  select * into v_existing
  from public.ledger_payments
  where entity_id = p_entity_id and idempotency_key = p_idempotency_key;
  if found then
    return v_existing;
  end if;

  select name into v_buyer_name
  from public.buyers
  where entity_id = p_entity_id and id = p_buyer_id;
  if not found then
    raise exception 'Customer not found' using errcode = '23503';
  end if;

  insert into public.ledger_payments (
    id, entity_id, payment_date, buyer_id, buyer_name,
    amount_khr, direction, note, idempotency_key, created_by
  ) values (
    p_payment_id, p_entity_id, p_payment_date, p_buyer_id, v_buyer_name,
    p_amount_khr, 'COLLECT_CREDIT', coalesce(nullif(trim(p_note), ''), 'Credit collection'),
    p_idempotency_key, (select auth.uid())
  )
  returning * into v_payment;

  for v_order in
    select id, net_total_khr, paid_amount_khr
    from public.batch_orders
    where entity_id = p_entity_id
      and buyer_id = p_buyer_id
      and status = 'ACTIVE'
      and payment_mode = 'CREDIT'
      and paid_amount_khr < net_total_khr
    order by
      case when p_target_order_id is not null and id = p_target_order_id then 0 else 1 end,
      window_date asc,
      created_at asc,
      id asc
    for update
  loop
    exit when v_remaining = 0;
    v_alloc := least(v_remaining, v_order.net_total_khr - v_order.paid_amount_khr);
    if v_alloc > 0 then
      insert into public.payment_allocations (entity_id, payment_id, order_id, amount_khr)
      values (p_entity_id, p_payment_id, v_order.id, v_alloc);

      update public.batch_orders
      set paid_amount_khr = paid_amount_khr + v_alloc,
          version = version + 1,
          updated_at = now()
      where entity_id = p_entity_id and id = v_order.id;

      v_remaining := v_remaining - v_alloc;
    end if;
  end loop;

  if v_remaining > 0 then
    raise exception 'Payment exceeds outstanding credit balance by % KHR', v_remaining using errcode = 'P0001';
  end if;

  return v_payment;
end;
$$;
