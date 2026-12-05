# Phase 4A — ledger gateway foundation

## Scope

This batch introduces a narrow posting boundary without connecting checkout,
collections, payouts, or settlement calculations to it.

- `LedgerGateway` is the application-facing posting contract.
- `LocalLedgerGateway` is a browser-local shadow/test implementation. It is
  isolated by ledger entity and uses one versioned storage envelope.
- `SupabaseLedgerGateway` calls the existing `ledger_post_journal` RPC through
  an injected, already-authenticated Supabase RPC client.
- `resolveLedgerGatewayMode` is the feature-flag parser. Unknown and missing
  values resolve to `disabled`.
- `reconcilePostingCoverage` compares source-event identities with journal
  identities. It does not claim to reconcile accounting balances.

## Existing database boundary

The ordered Phase 13A/13B migrations already provide the isolated KHR ledger
schema, RLS, immutable journal records, idempotent posting RPC, FX checks, and
one-time exact reversal checks. Do not create a duplicate ledger schema or edit
those applied migrations. The disposable Supabase integration workflow has
previously passed migration reset, pgTAP tests, and concurrent idempotency
verification.

The POS still uses `LocalStorageRepository`; it does not currently use an
authenticated Supabase client. This batch therefore injects the RPC client
rather than adding a second authentication implementation or embedding secrets.

## Explicit safety limits

1. The canonical SQL ledger is KHR-functional: each posted line carries a KHR
   debit/credit and source-currency evidence.
2. The existing TypeScript `JournalEntry` model still represents a whole
   entry in either KHR or USD and has no FX rate source/timestamp or KHR carrying
   amount. The Supabase adapter rejects USD entries instead of inventing FX data.
3. The local gateway is only for shadow/testing. It is not a multi-user,
   cross-device, or production financial authority.
4. The RPC adapter returns `replayed: null` because the current SQL RPC returns
   only the journal UUID and does not report whether it returned an existing
   idempotent result.
5. No source-event-to-account mapping is added. Sales recognition, settlement
   expense/liability timing, opening balances, and account codes remain subject
   to owner/accountant approval.
6. No live operational event is posted and no existing POS financial formula,
   payment allocation, settlement, invoice, or backup behavior is changed.

## Feature flag

The caller must pass the configured mode to `createLedgerGateway`:

- `disabled` (default): no gateway is created.
- `local`: requires an injected `StorageLike`.
- `supabase`: requires an injected authenticated RPC client.

Do not enable the Supabase mode in the operational app until authentication,
entity membership provisioning, account mapping, KHR/FX model alignment, and
shadow reconciliation are complete.

## Next gates

- Add an authenticated Supabase client/session and entity selection without\n  exposing service-role credentials in the browser.
- Add an authenticated Supabase client/session and entity selection without
  exposing service-role credentials in the browser.
- Obtain approval for chart-of-account and source-event recognition mappings.
- Implement shadow posting for one explicitly approved event type, with
  source-to-journal coverage and amount reconciliation.
- Keep live posting disabled until retries, reversals, concurrency, backup/
  restore, and reconciliation checks pass.
