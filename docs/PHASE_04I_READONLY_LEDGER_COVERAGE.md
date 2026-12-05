# Phase 4I — read-only POS ↔ cloud ledger source coverage

## Scope

When the optional ledger panel is enabled, a signed-in user selects an entity from their current RLS-visible membership list. The panel then:
- inventories local POS order and payment identities in the browser;
- reads only `source_type` and `source_id` from journal headers for the selected entity;
- compares the two identity sets and displays missing, orphaned, and duplicate local-ID counts;
- paginates journal-header reads in stable 500-row pages.

## Security and data boundaries

- The read service verifies the authenticated user and confirms the selected entity remains in the user's current membership list before querying.
- The journal query is explicitly filtered by the selected `entity_id`; Supabase RLS remains the authorization boundary.
- No service-role key, token, local order payload, customer data, amount, account, or journal line is read or sent.
- No local POS record is uploaded or modified.
- No posting RPC, mutation, migration, or financial calculation is invoked.
- Local inventory includes record IDs only. Cloud reads include source type and source ID only.

## Interpretation limits

This is **identity coverage only**. A missing identity does not mean a journal should be posted. An orphaned identity may reflect a legitimate adjustment, reversal, historical source, or local-data retention difference. Multiple journal event rows may legitimately reference the same source record (for example, a reversal), so cloud rows are compared as distinct source identities rather than flagged as duplicates. The report does not reconcile amounts, balances, accounting periods, revenue, cash, receivables, settlement liabilities/expenses, tax, or FX.

Account mapping, event definitions, revenue recognition, settlement timing, opening balances, and FX source policy remain **NEEDS ACCOUNTANT APPROVAL**. No automated posting or journal creation is introduced.

## Operational behavior

- The coverage panel appears only when the existing optional ledger UI flag is enabled and a verified entity is selected.
- Coverage is refreshed when local orders/payments, selected entity, or authenticated user changes.
- If authentication, membership, or RLS query fails, coverage is shown as unavailable; the app does not fall back to unscoped reads.
- The default ledger UI flag remains disabled, preserving the existing local POS workflow.

## Verification

Run `npm ci`, `npm test`, `npm run lint`, `npm run build`, and the production-preview Chromium smoke test. Live RLS behavior still requires validation against the configured Supabase project with non-member and member test accounts.
