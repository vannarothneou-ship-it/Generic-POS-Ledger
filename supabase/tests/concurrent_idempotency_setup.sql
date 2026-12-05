-- Test-only delay ensures two posting sessions overlap while contending on the
-- same advisory idempotency lock. This file runs only in the disposable CI DB.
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
