# Phase 4B — KHR-functional journal and FX evidence

## Purpose

Align the TypeScript journal model and Supabase RPC adapter with the existing
Phase 13A/13B database contract. No SQL migration is needed or permitted in this
batch because the relevant migrations are already applied and immutable.

## Journal line representation

- `amountMinor` is the source amount: whole riel for KHR, integer cents for USD.
- `functionalAmountKHR` is the positive whole-riel carrying amount used for
  debit/credit balancing. It is optional for KHR (must equal `amountMinor`)
  and mandatory for USD.
- USD lines require `fxRateKhrPerUSD` as a decimal string with up to eight
  fractional digits, `fxRateSource`, and `fxRateAt`.
- FX conversion uses integer arithmetic only:
  `round(USD cents × KHR/USD rate ÷ 100)`.
  The nearest-whole-riel, half-up rule mirrors the existing PostgreSQL
  `round(numeric, 0)` implementation for positive amounts.
- Both source-currency totals and functional KHR totals must balance. The
  Supabase RPC independently checks the KHR carrying amount against the
  immutable FX snapshot before posting.

The implementation does not fetch, select, or invent FX rates. Callers must
supply the rate, source, timestamp, and KHR carrying amount together. The
database remains the final authority.

## Supabase boundary validation

The adapter now:
- Requires UUIDs for the entity, account references, and reversal target.
- Sends source currency and source minor units for each line.
- Sends KHR debit/credit using the explicit functional carrying amount.
- Sends FX fields only for USD lines. KHR payloads omit those keys because the
  existing SQL function rejects even present-but-null FX keys on KHR lines.
- Keeps the existing entry-number, identity length, idempotency, and RPC error
  behavior.

## Compatibility and non-goals

- KHR entries created before this change remain valid; their functional amount
  defaults to their existing whole-riel amount.
- USD entries without FX evidence now fail validation rather than being
  silently converted.
- Entry-level homogeneous currency is retained; mixed-currency journal entries
  are not introduced.
- No POS checkout, payment, payout, settlement, invoice, or backup path is
  connected to the gateway.
- No account mapping, journal recognition policy, or FX-rate source policy is
  selected here. Those remain **NEEDS ACCOUNTANT APPROVAL** before production.
- No migration, dependency, or existing POS financial calculation changes.

## Required verification

Run the complete TypeScript test/typecheck/build workflow and the existing
Supabase migration reset + pgTAP workflow. Browser smoke testing is required
because the app's production bundle and lazy modules must remain healthy.
