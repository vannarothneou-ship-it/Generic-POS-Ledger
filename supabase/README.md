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
supabase db reset
supabase db lint
```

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
A conflicting request is rejected. Concurrent duplicate requests may receive a
unique-constraint conflict; callers must retry with the same key to retrieve the
committed result. The source-event unique constraint remains the final duplicate
posting guard.

## Not yet production-ready

Before connecting the POS, add and execute database integration tests for:
concurrent posting and retries, rollback on every insert failure, cross-entity
access, account deactivation, USD/KHR conversion and rounding, reversal equality,
allocation over-application, and backup/restore. Confirm the business's chart of
accounts, revenue/settlement recognition, tax treatment, FX policy, and opening
balances with an accountant. Add controlled entity/account provisioning and
reversal/allocation RPCs. Do not grant service-role credentials to a browser client.
