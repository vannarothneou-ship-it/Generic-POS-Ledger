-- Run after bootstrap_auth.sql and the Phase 13 migration.
-- This suite exercises actual PostgreSQL constraints, RLS and posting transactions.
insert into auth.users (id) values
  ('11111111-1111-4111-8111-111111111111'),
  ('22222222-2222-4222-8222-222222222222'),
  ('33333333-3333-4333-8333-333333333333');

insert into public.ledger_entities (id, name) values
  ('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', 'Primary test entity'),
  ('bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb', 'Isolated test entity');

insert into public.ledger_entity_memberships (entity_id, user_id, member_role) values
  ('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', '11111111-1111-4111-8111-111111111111', 'OWNER'),
  ('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', '22222222-2222-4222-8222-222222222222', 'OPERATOR'),
  ('bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb', '33333333-3333-4333-8333-333333333333', 'OWNER');

insert into public.ledger_accounts
  (id, entity_id, code, name, account_type, normal_balance, currency_policy)
values
  ('10000000-0000-4000-8000-000000000001', 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
   '1000', 'USD cash', 'ASSET', 'DEBIT', 'MULTI_CURRENCY'),
  ('20000000-0000-4000-8000-000000000002', 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
   '4000', 'Sales revenue', 'REVENUE', 'CREDIT', 'KHR_ONLY');

set role authenticated;
select set_config('request.jwt.claim.sub', '11111111-1111-4111-8111-111111111111', false);

do $$
declare
  v_journal_id uuid;
  v_retry_id uuid;
  v_failed boolean;
  v_count bigint;
  v_debit_source bigint;
  v_debit_khr bigint;
begin
  select count(*) into v_count
  from public.ledger_entities
  where id = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
  if v_count <> 1 then raise exception 'Member cannot read own entity'; end if;

  select count(*) into v_count
  from public.ledger_entities
  where id = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
  if v_count <> 0 then raise exception 'Cross-entity read isolation failed'; end if;

  if has_table_privilege(current_user, 'public.ledger_journal_entries', 'INSERT') then
    raise exception 'Authenticated role unexpectedly has direct journal INSERT privilege';
  end if;
  if not has_table_privilege(current_user, 'public.ledger_journal_entries', 'SELECT') then
    raise exception 'Authenticated role is missing journal SELECT privilege';
  end if;

  v_journal_id := public.ledger_post_journal(
    'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
    date '2026-12-05', 'POS_SALE', 'sale-001', 'SALE_POSTED',
    'idem-001', 'fingerprint-001', 'Integration test sale',
    jsonb_build_array(
      jsonb_build_object(
        'account_id', '10000000-0000-4000-8000-000000000001',
        'debit_khr', 40000, 'credit_khr', 0,
        'source_currency', 'USD', 'source_amount_minor', 1000,
        'fx_rate_khr_per_usd', 4000, 'fx_rate_source', 'test-fixture',
        'fx_rate_at', '2026-12-05T00:00:00Z'
      ),
      jsonb_build_object(
        'account_id', '20000000-0000-4000-8000-000000000002',
        'debit_khr', 0, 'credit_khr', 40000,
        'source_currency', 'KHR', 'source_amount_minor', 40000
      )
    )
  );

  v_retry_id := public.ledger_post_journal(
    'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
    date '2026-12-05', 'POS_SALE', 'sale-001', 'SALE_POSTED',
    'idem-001', 'fingerprint-001', 'Integration test sale',
    jsonb_build_array(
      jsonb_build_object(
        'account_id', '10000000-0000-4000-8000-000000000001',
        'debit_khr', 40000, 'credit_khr', 0,
        'source_currency', 'USD', 'source_amount_minor', 1000,
        'fx_rate_khr_per_usd', 4000, 'fx_rate_source', 'test-fixture',
        'fx_rate_at', '2026-12-05T00:00:00Z'
      ),
      jsonb_build_object(
        'account_id', '20000000-0000-4000-8000-000000000002',
        'debit_khr', 0, 'credit_khr', 40000,
        'source_currency', 'KHR', 'source_amount_minor', 40000
      )
    )
  );
  if v_retry_id <> v_journal_id then raise exception 'Idempotent retry created a different journal'; end if;

  select debit_source_minor, debit_khr into v_debit_source, v_debit_khr
  from public.ledger_account_currency_totals
  where entity_id = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'
    and account_id = '10000000-0000-4000-8000-000000000001'
    and currency = 'USD';
  if v_debit_source <> 1000 or v_debit_khr <> 40000 then
    raise exception 'USD quantity/carrying-value subledger is incorrect';
  end if;

  v_failed := false;
  begin
    perform public.ledger_post_journal(
      'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
      date '2026-12-05', 'POS_SALE', 'sale-001', 'SALE_POSTED',
      'idem-001', 'different-fingerprint', 'Changed retry',
      jsonb_build_array(
        jsonb_build_object(
          'account_id', '10000000-0000-4000-8000-000000000001',
          'debit_khr', 40000, 'credit_khr', 0,
          'source_currency', 'USD', 'source_amount_minor', 1000,
          'fx_rate_khr_per_usd', 4000, 'fx_rate_source', 'test-fixture',
          'fx_rate_at', '2026-12-05T00:00:00Z'
        ),
        jsonb_build_object(
          'account_id', '20000000-0000-4000-8000-000000000002',
          'debit_khr', 0, 'credit_khr', 40000,
          'source_currency', 'KHR', 'source_amount_minor', 40000
        )
      )
    );
  exception when others then
    v_failed := true;
  end;
  if not v_failed then raise exception 'Changed idempotency payload was accepted'; end if;

  v_failed := false;
  begin
    perform public.ledger_post_journal(
      'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
      date '2026-12-05', 'POS_SALE', 'sale-001', 'SALE_POSTED',
      'idem-duplicate-source', 'fingerprint-duplicate-source', 'Duplicate source',
      jsonb_build_array(
        jsonb_build_object(
          'account_id', '10000000-0000-4000-8000-000000000001',
          'debit_khr', 40000, 'credit_khr', 0,
          'source_currency', 'USD', 'source_amount_minor', 1000,
          'fx_rate_khr_per_usd', 4000, 'fx_rate_source', 'test-fixture',
          'fx_rate_at', '2026-12-05T00:00:00Z'
        ),
        jsonb_build_object(
          'account_id', '20000000-0000-4000-8000-000000000002',
          'debit_khr', 0, 'credit_khr', 40000,
          'source_currency', 'KHR', 'source_amount_minor', 40000
        )
      )
    );
  exception when others then
    v_failed := true;
  end;
  if not v_failed then raise exception 'Duplicate source event was accepted'; end if;

  v_failed := false;
  begin
    perform public.ledger_post_journal(
      'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
      date '2026-12-05', 'POS_SALE', 'sale-unbalanced', 'SALE_POSTED',
      'idem-unbalanced', 'fingerprint-unbalanced', 'Unbalanced test',
      jsonb_build_array(
        jsonb_build_object(
          'account_id', '10000000-0000-4000-8000-000000000001',
          'debit_khr', 40000, 'credit_khr', 0,
          'source_currency', 'USD', 'source_amount_minor', 1000,
          'fx_rate_khr_per_usd', 4000, 'fx_rate_source', 'test-fixture',
          'fx_rate_at', '2026-12-05T00:00:00Z'
        ),
        jsonb_build_object(
          'account_id', '20000000-0000-4000-8000-000000000002',
          'debit_khr', 0, 'credit_khr', 39999,
          'source_currency', 'KHR', 'source_amount_minor', 39999
        )
      )
    );
  exception when others then
    v_failed := true;
  end;
  if not v_failed then raise exception 'Unbalanced journal was accepted'; end if;

  select count(*) into v_count
  from public.ledger_journal_entries
  where entity_id = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'
    and source_id = 'sale-unbalanced';
  if v_count <> 0 then raise exception 'Failed posting left a journal header behind'; end if;

  select debit_source_minor, debit_khr into v_debit_source, v_debit_khr
  from public.ledger_account_currency_totals
  where entity_id = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'
    and account_id = '10000000-0000-4000-8000-000000000001'
    and currency = 'USD';
  if v_debit_source <> 1000 or v_debit_khr <> 40000 then
    raise exception 'Failed posting leaked subledger changes';
  end if;

  v_failed := false;
  begin
    perform public.ledger_post_journal(
      'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
      date '2026-12-05', 'POS_SALE', 'sale-bad-fx', 'SALE_POSTED',
      'idem-bad-fx', 'fingerprint-bad-fx', 'Bad FX conversion',
      jsonb_build_array(
        jsonb_build_object(
          'account_id', '10000000-0000-4000-8000-000000000001',
          'debit_khr', 40001, 'credit_khr', 0,
          'source_currency', 'USD', 'source_amount_minor', 1000,
          'fx_rate_khr_per_usd', 4000, 'fx_rate_source', 'test-fixture',
          'fx_rate_at', '2026-12-05T00:00:00Z'
        ),
        jsonb_build_object(
          'account_id', '20000000-0000-4000-8000-000000000002',
          'debit_khr', 0, 'credit_khr', 40001,
          'source_currency', 'KHR', 'source_amount_minor', 40001
        )
      )
    );
  exception when others then
    v_failed := true;
  end;
  if not v_failed then raise exception 'Incorrect USD-to-KHR conversion was accepted'; end if;
end;
$$;

-- OPERATOR may read but cannot post.
select set_config('request.jwt.claim.sub', '22222222-2222-4222-8222-222222222222', false);
do $$
declare
  v_failed boolean := false;
begin
  begin
    perform public.ledger_post_journal(
      'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
      date '2026-12-05', 'POS_SALE', 'operator-attempt', 'SALE_POSTED',
      'idem-operator', 'fingerprint-operator', 'Unauthorized attempt',
      '[]'::jsonb
    );
  exception when others then v_failed := true;
  end;
  if not v_failed then raise exception 'OPERATOR role was allowed to post'; end if;
end;
$$;

-- A different entity member cannot read the first entity.
select set_config('request.jwt.claim.sub', '33333333-3333-4333-8333-333333333333', false);
do $$
declare
  v_count bigint;
begin
  select count(*) into v_count
  from public.ledger_journal_entries
  where entity_id = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
  if v_count <> 0 then raise exception 'Cross-entity journal read was not isolated'; end if;
end;
$$;

reset role;

-- Owner-level direct SQL verifies append-only trigger behavior independently
-- of the authenticated role's lack of direct write privileges.
do $$
declare
  v_journal_id uuid;
  v_line_id uuid;
  v_failed boolean;
begin
  select id into v_journal_id
  from public.ledger_journal_entries
  where entity_id = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'
    and source_id = 'sale-001';

  select id into v_line_id
  from public.ledger_journal_lines
  where journal_entry_id = v_journal_id
  order by line_number
  limit 1;

  v_failed := false;
  begin
    update public.ledger_journal_entries
    set description = 'tampered'
    where id = v_journal_id;
  exception when others then v_failed := true;
  end;
  if not v_failed then raise exception 'Posted journal header was mutable'; end if;

  v_failed := false;
  begin
    delete from public.ledger_journal_lines where id = v_line_id;
  exception when others then v_failed := true;
  end;
  if not v_failed then raise exception 'Posted journal line was deletable'; end if;
end;
$$;

select 'Phase 14 PostgreSQL integration tests passed' as result;
