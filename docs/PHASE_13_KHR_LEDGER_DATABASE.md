# Phase 13 — KHR Ledger Database Foundation

**Status:** Additive database foundation; not connected to POS checkout, payment collection, settlement, or existing localStorage records.

## Included migration

`supabase/migrations/20261205070000_phase_13_khr_ledger_foundation.sql`

Creates:
- Ledger entities fixed to KHR functional currency.
- Entity membership and role records.
- Entity-scoped chart-of-account records.
- Journal headers and lines with KHR integer debit/credit values.
- Per-account, per-currency debit/credit quantity totals with corresponding KHR carrying-value totals, updated atomically with each posted journal line.
- Immutable source-event links and idempotency records.
- Read-only, entity-membership RLS policies.
- Append-only guards for posted journal headers and lines.
- `ledger_post_journal(...)`, a SECURITY DEFINER RPC that validates membership, idempotency, source-event uniqueness, account eligibility, line sides, currency evidence, USD conversion, and exact KHR balance before atomically posting.

## Monetary contract

- KHR source amounts are whole riel integers.
- USD source amounts are integer cents.
- Each USD line must include a positive `fx_rate_khr_per_usd`, a non-empty rate source, and a rate timestamp.
- USD line KHR debit/credit must equal PostgreSQL `round(source_amount_minor * rate / 100)`. This is positive half-away-from-zero rounding; amounts are positive by constraint.
- KHR lines must not include FX metadata.
- Journal debit and credit totals are checked inside the database posting transaction; a row-level CHECK cannot enforce a cross-row sum.
- The currency totals retain debit and credit quantities separately (not a misleading net number), alongside KHR carrying values, so multi-currency cash/bank accounts can be reconciled by currency.
- The RPC accepts the converted KHR line amount but independently verifies USD source cents × captured rate before posting.

## Access and provisioning

This migration deliberately creates no client-side insert/update/delete policies. Authenticated members can read only entities they belong to. Posting is available only through the RPC to OWNER and ACCOUNTANT members. OPERATOR and VIEWER roles are read-only in this foundation.

Before use in a Supabase project, an administrator must provision:
1. The ledger entity.
2. Its initial OWNER membership tied to an existing `auth.users.id`.
3. Approved chart-of-account rows.

Provisioning is intentionally an administrator-only step for this phase. Do not put a service-role key in the browser or commit credentials. The repository currently has no Supabase project configuration, environment variables, or client integration.

## Example RPC line payload

Each line object contains `account_id`, `debit_khr`, `credit_khr`, `source_currency`, and `source_amount_minor`. USD lines additionally contain `fx_rate_khr_per_usd`, `fx_rate_source`, and `fx_rate_at`. The payload must contain at least two lines and the KHR sides must balance exactly.

The request fingerprint must be computed by a trusted server caller from a canonical representation of the complete request. Do not trust a client-provided fingerprint as proof of authorization or business validity; it exists to detect accidental idempotency-key reuse.

## Explicitly deferred

- No Supabase project credentials, `supabase/config.toml`, generated types, SDK dependency, or app connection.
- No import or rewrite of existing localStorage data.
- No automatic chart-of-accounts seed, account numbering, opening balances, or accounting recognition policy.
- No reversal RPC, period-close controls, payment-allocation schema, FX revaluation, trial balance, or reconciliation reports.
- No automatic journal numbering.
- No production-readiness claim. Migration execution, PostgreSQL integration tests, RLS tests, backup/restore, and accountant review remain required before operational use.

## Rollout safety

Review the migration against the target Supabase/PostgreSQL version, apply first to a disposable staging project, test authenticated role behavior and concurrent duplicate requests, and verify rollback/backup procedures. Do not enable live posting until the deferred gates in `LEDGER_ARCHITECTURE_KHR.md` are signed off.
