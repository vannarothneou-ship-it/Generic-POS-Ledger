-- Disposable local Supabase concurrency fixture. Never run against production.
insert into auth.users (
  id, aud, role, email, encrypted_password, email_confirmed_at,
  raw_app_meta_data, raw_user_meta_data, created_at, updated_at
) values (
  'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
  'authenticated', 'authenticated', 'ledger-concurrency@example.invalid', '',
  now(), '{}'::jsonb, '{}'::jsonb, now(), now()
) on conflict (id) do nothing;

insert into public.ledger_entities (id, name)
values ('bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb', 'Concurrency test entity')
on conflict (id) do nothing;

insert into public.ledger_entity_members (entity_id, user_id, member_role)
values (
  'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',
  'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
  'OWNER'
) on conflict (entity_id, user_id) do nothing;

insert into public.ledger_accounts (
  id, entity_id, code, name, account_type, normal_balance, currency_policy
) values
  ('cccccccc-cccc-4ccc-8ccc-cccccccccccc',
   'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',
   '1000', 'Concurrency cash', 'ASSET', 'DEBIT', 'MULTI_CURRENCY'),
  ('dddddddd-dddd-4ddd-8ddd-dddddddddddd',
   'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',
   '4000', 'Concurrency revenue', 'REVENUE', 'CREDIT', 'MULTI_CURRENCY')
on conflict (id) do nothing;

create or replace function public.test_pause_ledger_insert()
returns trigger
language plpgsql
as $$
begin
  perform pg_sleep(1);
  return new;
end;
$$;

create trigger test_pause_ledger_insert
before insert on public.ledger_journal_entries
for each row execute function public.test_pause_ledger_insert();
