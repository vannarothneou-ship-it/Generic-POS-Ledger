-- Phase 15 integration tests; run after Phase 13 migration and bootstrap_auth.sql.
insert into auth.users (id) values
 ('44444444-4444-4444-8444-444444444444')
on conflict do nothing;
insert into public.ledger_entity_memberships (entity_id, user_id, member_role)
values ('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
 '44444444-4444-4444-8444-444444444444', 'OWNER')
on conflict do nothing;

set role authenticated;
select set_config('request.jwt.claim.sub', '44444444-4444-4444-8444-444444444444', false);

do $$
declare
  v_original uuid;
  v_reversal uuid;
  v_retry uuid;
  v_receipt uuid;
  v_allocation uuid;
  v_failed boolean;
  v_count bigint;
  v_delta bigint;
begin
  select id into v_original from public.ledger_post_journal(
    'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', date '2026-12-05',
    'POS_SALE', 'phase15-sale', 'SALE_POSTED', 'phase15-sale-idem',
    'phase15-sale-fp', 'Phase 15 reversal fixture',
    jsonb_build_array(
      jsonb_build_object('account_id','10000000-0000-4000-8000-000000000001',
        'debit_khr',40000,'credit_khr',0,'source_currency','USD',
        'source_amount_minor',1000,'fx_rate_khr_per_usd',4000,
        'fx_rate_source','test-fixture','fx_rate_at','2026-12-05T00:00:00Z'),
      jsonb_build_object('account_id','20000000-0000-4000-8000-000000000002',
        'debit_khr',0,'credit_khr',40000,'source_currency','KHR',
        'source_amount_minor',40000)
    )
  ) as id;

  v_reversal := public.ledger_reverse_journal(v_original, date '2026-12-05',
    'phase15-reverse-idem','phase15-reverse-fp','Test correction');
  v_retry := public.ledger_reverse_journal(v_original, date '2026-12-05',
    'phase15-reverse-idem','phase15-reverse-fp','Test correction');
  if v_retry <> v_reversal then raise exception 'Reversal retry did not return original reversal'; end if;
  select count(*) into v_count from public.ledger_journal_entries
    where reversal_of_entry_id = v_original and status = 'POSTED';
  if v_count <> 1 then raise exception 'Expected exactly one posted reversal'; end if;
  select count(*) into v_count from public.ledger_journal_lines
    where journal_entry_id = v_reversal and debit_khr = 40000 and credit_khr = 0
      and source_currency = 'KHR';
  if v_count <> 1 then raise exception 'Reversal did not invert KHR line'; end if;

  v_failed := false;
  begin
    perform public.ledger_reverse_journal(v_original, date '2026-12-05',
      'phase15-reverse-second','phase15-reverse-second-fp','Duplicate reversal');
  exception when others then v_failed := true;
  end;
  if not v_failed then raise exception 'Second reversal was accepted'; end if;

  v_receipt := public.ledger_record_payment_receipt(
    'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa','POS_PAYMENT','receipt-15',
    'USD',2000,80000,4000,'test-fixture','2026-12-05T00:00:00Z');
  v_allocation := public.ledger_allocate_payment(v_receipt,'POS_ORDER','order-15',
    'ALLOCATE',1200,48000,'alloc-15-1','alloc-fp-15-1');
  if v_allocation is null then raise exception 'Allocation was not recorded'; end if;
  perform public.ledger_allocate_payment(v_receipt,'POS_ORDER','order-15',
    'UNALLOCATE',200,8000,'alloc-15-2','alloc-fp-15-2');
  v_failed := false;
  begin
    perform public.ledger_allocate_payment(v_receipt,'POS_ORDER','order-15',
      'ALLOCATE',1000,40000,'alloc-15-3','alloc-fp-15-3');
  exception when others then v_failed := true;
  end;
  if not v_failed then raise exception 'Over-allocation was accepted'; end if;
  v_failed := false;
  begin
    perform public.ledger_allocate_payment(v_receipt,'POS_ORDER','order-15',
      'UNALLOCATE',1100,44000,'alloc-15-4','alloc-fp-15-4');
  exception when others then v_failed := true;
  end;
  if not v_failed then raise exception 'Over-unallocation was accepted'; end if;

  select count(*) into v_count from public.ledger_account_currency_reconciliation
    where entity_id = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'
      and (debit_source_delta <> 0 or credit_source_delta <> 0
        or debit_khr_delta <> 0 or credit_khr_delta <> 0);
  if v_count <> 0 then raise exception 'Account/currency reconciliation has non-zero deltas'; end if;

  v_failed := false;
  begin
    update public.ledger_payment_receipts set received_khr = 1 where id = v_receipt;
  exception when others then v_failed := true;
  end;
  if not v_failed then raise exception 'Receipt evidence was mutable'; end if;
end;
$$;
reset role;
select 'Phase 15 PostgreSQL integration tests passed' as result;
