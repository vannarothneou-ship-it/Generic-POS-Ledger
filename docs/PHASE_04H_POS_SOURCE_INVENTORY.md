# Phase 4H — read-only POS source inventory and coverage preflight

## Scope

- Collect stable source identities for local POS order and payment records.
- Keep malformed/missing IDs visible as inventory validation issues.
- Compare local source identities with existing journal source identities using the existing coverage reconciler.
- Preserve duplicate source IDs so the report can identify corrupted or duplicated source records.
- Keep the inventory deterministic regardless of local record ordering.

## Identity contract

- Orders use source type `POS_ORDER` and the existing order ID.
- Payment records use source type `POS_PAYMENT` and the existing payment ID.
- Reversal payment records remain separate records with their own IDs; the inventory does not infer or reconstruct a reversal journal relationship.
- IDs are trimmed for comparison; blank or missing IDs are reported and excluded from the reference list.

## Safety boundaries

This is a record-identity inventory, **not an accounting event model**. It does not infer or calculate:
- sales/revenue recognition;
- cash, receivables, advances, or settlement liabilities;
- settlement expense or payout timing;
- payment allocation accounting;
- FX conversion, rate source, or rounding;
- journal lines, accounts, debits, or credits.

No local order/payment data is uploaded. No Supabase RPC is called. No journal is created, posted, reversed, or migrated. No existing POS workflow or financial calculation is changed. The inventory can report a missing identity, but it must not be interpreted as a recommendation to post that record.

## Why posting remains gated

The current POS stores operational order and payment records locally, while the ledger requires immutable KHR-balanced journals, entity-scoped UUID account IDs, source-event uniqueness, and approved account mappings. Order IDs and payment IDs are local business identifiers, not journal/account UUIDs.

Account mapping, revenue recognition, settlement liability/expense timing, opening balances, tax treatment, and FX-rate source policy remain **NEEDS ACCOUNTANT APPROVAL**. Before shadow posting, the business owner/accountant must approve event definitions and a chart of accounts. The live posting feature flag remains disabled.

## Verification

Run `npm ci`, `npm test`, `npm run lint`, and `npm run build`. Existing journal and reconciliation behavior must remain unchanged. Database migrations are not modified in this phase.
