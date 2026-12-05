-- Run with: supabase test db
-- Requires the Supabase local database and pgTAP extension.
begin;

create extension if not exists pgtap with schema extensions;
select plan(14);

insert into auth.users (
  id, aud, role, email, encrypted_password, email_confirmed_at,
  raw_app_meta_data, raw_user_meta_data, created_at, updated_at
) values (
  'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
  'authenticated', 'authenticated', 'ledger-test@example.invalid', '',
  now(), '{}'::jsonb, '{}'::jsonb, now(), now()
), (
  'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',
  'authenticated', 'authenticated', 'ledger-operator@example.invalid', '',
  now(), '{}'::jsonb, '{}'::jsonb, now(), now()
), (
  'cccccccc-cccc-4ccc-8ccc-cccccccccccc',
  'authenticated', 'authenticated', 'ledger-other-entity@example.invalid', '',
  now(), '{}'::jsonb, '{}'::jsonb, now(), now()
) on conflict (id) do nothing;

select set_config('request.jwt.claim.sub', 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', true);
select set_config('request.jwt.claim.role', 'authenticated', true);

create temporary table test_ledger_ids (
  entity_id uuid,
  cash_account_id uuid,
  revenue_account_id uuid,
  original_entry_id uuid,
  reversal_entry_id uuid
);

-- RLS assertions switch to the authenticated role and still need fixture IDs.
grant select on test_ledger_ids to authenticated;

insert into test_ledger_ids(entity_id)
select public.ledger_create_entity('Ledger integration test');

insert into public.ledger_entity_members(entity_id, user_id, member_role)
select entity_id, 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb', 'OPERATOR'
from test_ledger_ids
on conflict (entity_id, user_id) do nothing;

insert into public.ledger_entities(id, name)
values ('dddddddd-dddd-4ddd-8ddd-dddddddddddd', 'Isolated entity test')
on conflict (id) do nothing;

insert into public.ledger_entity_members(entity_id, user_id, member_role)
values (
  'dddddddd-dddd-4ddd-8ddd-dddddddddddd',
  'cccccccc-cccc-4ccc-8ccc-cccccccccccc',
  'OWNER'
) on conflict (entity_id, user_id) do nothing;

update test_ledger_ids
set cash_account_id = public.ledger_create_account(
  entity_id, '1000', 'Test cash', 'ASSET', 'DEBIT', 'MULTI_CURRENCY'
);

update test_ledger_ids
set revenue_account_id = public.ledger_create_account(
  entity_id, '4000', 'Test revenue', 'REVENUE', 'CREDIT', 'MULTI_CURRENCY'
);

select ok(
  (select count(*) = 1 from public.ledger_entity_members m
   join test_ledger_ids t on t.entity_id = m.entity_id
   where m.user_id = auth.uid() and m.member_role = 'OWNER'),
  'entity creator is provisioned as owner'
);

select lives_ok($$
  with ids as (select * from test_ledger_ids)
  select public.ledger_post_journal(
    ids.entity_id, 'TEST-001', current_date, 'TEST', 'source-1', 'sale',
    'test:source-1:sale', 'fingerprint-1', 'KHR test sale',
    jsonb_build_array(
      jsonb_build_object('account_id', ids.cash_account_id, 'debit_khr', 1000,
        'credit_khr', 0, 'source_currency', 'KHR', 'source_amount_minor', 1000),
      jsonb_build_object('account_id', ids.revenue_account_id, 'debit_khr', 0,
        'credit_khr', 1000, 'source_currency', 'KHR', 'source_amount_minor', 1000)
    )
  ) from ids
$$, 'balanced KHR journal posts');

update test_ledger_ids
set original_entry_id = (
  select id from public.ledger_journal_entries
  where entity_id = test_ledger_ids.entity_id and idempotency_key = 'test:source-1:sale'
);

select is(
  (select public.ledger_post_journal(
    t.entity_id, 'IGNORED-RETRY', current_date, 'TEST', 'source-1', 'sale',
    'test:source-1:sale', 'fingerprint-1', 'retry',
    jsonb_build_array(
      jsonb_build_object('account_id', t.cash_account_id, 'debit_khr', 1000,
        'credit_khr', 0, 'source_currency', 'KHR', 'source_amount_minor', 1000),
      jsonb_build_object('account_id', t.revenue_account_id, 'debit_khr', 0,
        'credit_khr', 1000, 'source_currency', 'KHR', 'source_amount_minor', 1000)
    )
  ) from test_ledger_ids t),
  (select original_entry_id from test_ledger_ids),
  'same idempotency key and fingerprint returns original entry'
);

select throws_ok($$
  select public.ledger_post_journal(
    t.entity_id, 'TEST-BAD-FX', current_date, 'TEST', 'source-fx', 'sale',
    'test:source-fx:sale', 'fingerprint-fx', 'invalid FX',
    jsonb_build_array(
      jsonb_build_object('account_id', t.cash_account_id, 'debit_khr', 3999,
        'credit_khr', 0, 'source_currency', 'USD', 'source_amount_minor', 100,
        'fx_rate_khr_per_usd', 4000, 'fx_rate_source', 'test-rate',
        'fx_rate_at', now()),
      jsonb_build_object('account_id', t.revenue_account_id, 'debit_khr', 0,
        'credit_khr', 3999, 'source_currency', 'USD', 'source_amount_minor', 100,
        'fx_rate_khr_per_usd', 4000, 'fx_rate_source', 'test-rate',
        'fx_rate_at', now())
    )
  ) from test_ledger_ids t
$$, '22023', 'KHR line amount does not match source amount and FX snapshot', 'USD KHR amount must match cents and rate snapshot');

select lives_ok($$
  with ids as (select * from test_ledger_ids)
  select public.ledger_post_journal(
    ids.entity_id, 'TEST-USD-001', current_date, 'TEST', 'source-usd', 'sale',
    'test:source-usd:sale', 'fingerprint-usd', 'USD converted sale',
    jsonb_build_array(
      jsonb_build_object('account_id', ids.cash_account_id, 'debit_khr', 4000,
        'credit_khr', 0, 'source_currency', 'USD', 'source_amount_minor', 100,
        'fx_rate_khr_per_usd', 4000, 'fx_rate_source', 'test-rate',
        'fx_rate_at', now()),
      jsonb_build_object('account_id', ids.revenue_account_id, 'debit_khr', 0,
        'credit_khr', 4000, 'source_currency', 'USD', 'source_amount_minor', 100,
        'fx_rate_khr_per_usd', 4000, 'fx_rate_source', 'test-rate',
        'fx_rate_at', now())
    )
  ) from ids
$$, '100 USD cents at 4,000 KHR/USD posts as 4,000 KHR');

select lives_ok($$
  with ids as (select * from test_ledger_ids)
  select public.ledger_post_journal(
    ids.entity_id, 'TEST-REV-001', current_date, 'REVERSAL', 'source-1', 'reversal',
    'test:reverse:source-1', 'fingerprint-reversal', 'Exact reversal',
    jsonb_build_array(
      jsonb_build_object('account_id', ids.cash_account_id, 'debit_khr', 0,
        'credit_khr', 1000, 'source_currency', 'KHR', 'source_amount_minor', 1000),
      jsonb_build_object('account_id', ids.revenue_account_id, 'debit_khr', 1000,
        'credit_khr', 0, 'source_currency', 'KHR', 'source_amount_minor', 1000)
    ),
    ids.original_entry_id
  ) from ids
$$, 'exact inversion posts as a reversal');

update test_ledger_ids
set reversal_entry_id = (
  select id from public.ledger_journal_entries
  where entity_id = test_ledger_ids.entity_id and reversal_of_entry_id = original_entry_id
);

select throws_ok($$
  select public.ledger_post_journal(
    t.entity_id, 'TEST-REV-002', current_date, 'REVERSAL', 'source-1', 'reversal-again',
    'test:reverse:source-1:again', 'fingerprint-reversal-again', 'Second reversal',
    jsonb_build_array(
      jsonb_build_object('account_id', t.cash_account_id, 'debit_khr', 0,
        'credit_khr', 1000, 'source_currency', 'KHR', 'source_amount_minor', 1000),
      jsonb_build_object('account_id', t.revenue_account_id, 'debit_khr', 1000,
        'credit_khr', 0, 'source_currency', 'KHR', 'source_amount_minor', 1000)
    ),
    t.original_entry_id
  ) from test_ledger_ids t
$$, '23505', 'Journal entry has already been reversed', 'a journal can be reversed only once');

-- Verify that the journal-header source identity read used by the browser
-- coverage panel is visible only inside the authenticated member's entity.
set local role authenticated;
select is(
  (select count(*)::int
   from (
     select source_type, source_id
     from public.ledger_journal_entries
     where entity_id = (select entity_id from test_ledger_ids)
   ) visible_source_identities),
  3,
  'authenticated entity member can read source identities for own journal headers'
);
select is(
  (select count(*)::int
   from public.ledger_journal_entries
   where entity_id = 'dddddddd-dddd-4ddd-8ddd-dddddddddddd'),
  0,
  'authenticated entity member cannot read journal headers from another entity'
);
reset role;

set local role authenticated;
select ok(
  not has_table_privilege('anon', 'public.ledger_journal_entries', 'SELECT'),
  'anonymous clients cannot read journal source identities'
);
reset role;

select set_config('request.jwt.claim.sub', 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb', true);
set local role authenticated;
select is(
  (select count(*)::int
   from public.ledger_journal_entries
   where entity_id = (select entity_id from test_ledger_ids)),
  3,
  'operator member can read source identities but has no posting permission'
);
reset role;



select throws_ok($$
  select public.ledger_post_journal(
    t.entity_id, 'TEST-OPERATOR-001', current_date, 'TEST', 'operator-source', 'sale',
    'test:operator:post', 'fingerprint-operator', 'operator must not post',
    '[]'::jsonb
  ) from test_ledger_ids t
$$, '42501', 'Not authorized to post to this ledger entity',
  'operator role cannot post journals');

select set_config('request.jwt.claim.sub', 'cccccccc-cccc-4ccc-8ccc-cccccccccccc', true);
set local role authenticated;
do $$
declare
  v_own_count bigint;
  v_foreign_count bigint;
begin
  select count(*) into v_own_count
  from public.ledger_entities
  where id = 'dddddddd-dddd-4ddd-8ddd-dddddddddddd';
  select count(*) into v_foreign_count
  from public.ledger_entities
  where name = 'Ledger integration test';
  if v_own_count <> 1 or v_foreign_count <> 0 then
    raise exception 'Cross-entity RLS isolation failed';
  end if;
end;
$$;
reset role;
select pass('RLS restricts members to their own ledger entities');

select ok(
  not has_table_privilege('authenticated', 'public.ledger_journal_entries', 'INSERT')
  and not has_table_privilege('authenticated', 'public.ledger_journal_entries', 'UPDATE')
  and not has_table_privilege('authenticated', 'public.ledger_journal_entries', 'DELETE'),
  'authenticated clients cannot directly mutate posted journal headers'
);

select * from finish();
rollback;
