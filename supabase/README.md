# Supabase ledger foundation

This directory contains an **additive, isolated database foundation** for the KHR
functional-currency ledger described in [the architecture decision](../docs/LEDGER_ARCHITECTURE_KHR.md).

## Current boundary

- The existing POS continues to use its current local-storage repository.
- No POS records are copied, transformed, or posted by this migration.
- No Supabase URL, anon key, service-role key, or live project is assumed.
- No chart of accounts or opening balances are seeded.
- Checkout, collections, allocations, payouts, and current UI balances are unchanged.
- The migration creates ledger tables and a database posting boundary, but does not
  make the application a production multi-user accounting system by itself.

## Migration

Apply migrations only to a disposable Supabase development project first, using
the Supabase CLI or SQL editor after reviewing the SQL. The migration expects the
standard Supabase `auth.users`, `auth.uid()`, and `authenticated` / `anon` roles.

```sh
supabase db reset --local
supabase test db --local
```

The repository's GitHub Actions workflow runs these commands for pull requests
and pushes that change `supabase/**` or this workflow file. Run the same commands
locally when changing migrations or database tests. A passing CI run is evidence
for the tested migration suite, not a substitute for production-version, RLS,
backup, restore, and operational review.

Do not apply to production until the SQL has been executed and tested against the
actual Supabase/PostgreSQL version, RLS policies have been reviewed, and backups
and restore have been verified.

## Tables

- `ledger_entities` and `ledger_entity_members`: entity boundary and membership.
- `ledger_accounts`: entity-scoped chart of accounts; codes unique per entity.
- `ledger_journal_entries` and `ledger_journal_lines`: immutable posted journals,
  KHR integer debit/credit, original KHR/USD amount metadata, and USD rate evidence.
- `ledger_source_event_links`: one journal per source event key.
- `ledger_idempotency_records`: request fingerprint and journal result.
- `ledger_payment_allocations`: append-oriented allocation records for future
  allocation workflows; no allocation writer is exposed in this phase.

## Posting contract

Authenticated users may read only records in entities where they are members.
There are no direct authenticated insert/update/delete policies. The
`ledger_post_journal` security-definer function is the only authenticated posting
entry point and verifies that the caller is an OWNER or ACCOUNTANT of the entity.
It validates at least two lines, active same-entity accounts, account currency
policy, positive one-sided KHR lines, source currency evidence, source-event
uniqueness, idempotency fingerprint, and equal KHR debit/credit totals in one
database transaction.

A repeated idempotency key with the same fingerprint returns the original journal.
A conflicting request is rejected. Transaction-scoped advisory locks serialize
requests sharing an idempotency key and reversal target; unique constraints remain
the final duplicate-posting guards.

## Not yet production-ready

Phase 13B adds controlled entity and account provisioning, serialized
idempotency checks, per-line KHR conversion validation from KHR or USD source
minor units, and exact one-time reversal validation. USD cents are converted
using `round(cents * rate / 100, 0)` to whole KHR at the journal-line boundary.
The supplied rate, source, and timestamp are retained with each USD line.

The pgTAP suite in `supabase/tests/ledger_posting_hardening.test.sql` covers
entity-owner provisioning, balanced KHR posting, idempotent retries, valid and
invalid USD conversion, exact reversal, duplicate reversal rejection, and the
absence of direct authenticated journal-header writes. Run it with
`supabase test db --local` against a disposable local Supabase stack. Additional
integration tests remain required for true concurrent sessions, rollback
injection beyond the existing transaction-level cases, account deactivation,
allocation over-application, and backup/restore. The suite also verifies that
an authenticated member can read source identities from their own journal
headers, cannot read another entity's journal headers, an OPERATOR member has
read-only header access, and the anon role has no journal-header SELECT grant. Confirm the business's chart of accounts, revenue/settlement
recognition, tax treatment, FX policy, and opening balances with an accountant.
Do not grant service-role credentials to a browser client.
