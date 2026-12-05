# Phase 15 — Reversals, payment allocations, and reconciliation

## Scope and safety boundary

This phase adds additive PostgreSQL objects and database RPCs. It does not connect checkout, change localStorage behavior, migrate historical payments, or assert that generic source identifiers are invoice/accounting policy.

## Immutable reversals

- A reversal is a new POSTED journal linked to the original by `reversal_of_entry_id`.
- Every original line is copied with debit/credit sides swapped; original source-currency quantity and FX evidence are retained.
- The original journal remains unchanged and POSTED. The unique reversal link prevents a second reversal.
- Reversal retries use an idempotency key and fingerprint. A different fingerprint is rejected.

## Payment receipt allocation ledger

- Receipt evidence is append-only and records currency, source amount, KHR carrying value, and captured USD rate evidence.
- Allocation and unallocation are immutable events. Unallocation is a compensating event, not an edit/delete.
- The RPC locks the receipt row, validates the event under concurrency, and rejects allocation beyond unapplied amount or unallocation beyond the target's allocated amount.
- Idempotency keys are unique per entity and bind to a request fingerprint.
- These generic allocations are not yet connected to POS orders/invoices and do not post journals. Domain-specific invoice state, customer identity, and settlement accounting rules remain future work.

## Reconciliation

`ledger_account_currency_reconciliation` compares stored account/currency quantity and KHR totals with sums from posted journal lines. Any non-zero delta is an exception. This view is an integrity check, not a bank/cash reconciliation or trial balance report.

## Validation

The Phase 15 SQL suite exercises reversal inversion/idempotency/single-reversal enforcement, allocation and unallocation bounds, immutable receipt evidence, and account/currency total reconciliation. CI uses the isolated PostgreSQL 16 Auth shim from Phase 14; real Supabase Auth/RLS staging validation is still required.

## Explicit non-goals

- No live POS integration or data migration.
- No automatic receipt-to-invoice matching.
- No opening balances, chart-of-accounts seed, tax/revenue recognition, FX revaluation, bank statement matching, or period close.
- No production rollout until a disposable real Supabase project, backups, and owner/accountant-approved accounting rules are validated.
