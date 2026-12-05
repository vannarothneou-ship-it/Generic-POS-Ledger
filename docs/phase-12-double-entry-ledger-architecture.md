# Phase 12 — Double-Entry Ledger Architecture

## Status

**Architecture decision record / implementation gate.** This document is intentionally non-invasive: it does not change current transaction behavior, financial formulas, persistence, or reports. The next implementation must follow this design and must not be represented as active accounting until journal posting is wired into the operational transaction path.

## 1. Current-state audit

The current application has useful operational controls, but it does not yet implement a general-ledger posting engine.

Observed on `main` at `1083fdca47cd6306977d4d784f5fa84c5ab4cd45`:

- The active repository is `LocalStorageRepository`; the Supabase schema in `src/types/supabase.ts` is a reference, not a live transactional repository.
- `LedgerPayment` is an operational customer-payment event. It stores one signed KHR amount and a direction, with optional order allocations. It is not a journal entry.
- The reference SQL contains `buyers`, `batch_orders`, `window_results`, and `ledger_payments`, but no chart of accounts, journal headers, journal lines, posting idempotency records, or database posting functions.
- Existing settlement and customer-balance summaries are derived from orders, confirmed windows, and payment events. They are operational subledger calculations, not a balanced general ledger.
- Payment allocations are currently application data; the reference SQL `ledger_payments` table does not persist the allocation array or reversal linkage/reason fields.

Therefore, do not describe the current product as having a production double-entry ledger yet.

## 2. Design decisions

### 2.1 Immutable journal model

Use three core records:

1. **Posting batch** — one business event and its idempotency identity.
2. **Journal entry** — a dated, immutable accounting entry in one currency.
3. **Journal line** — one debit or credit to one account.

A posted journal entry must have:
- a unique ID;
- a source event type and source event ID;
- an idempotency key unique across the posting boundary;
- a currency code;
- a posting timestamp and effective accounting date;
- a status that is only `POSTED` once validation succeeds;
- at least two journal lines;
- positive, safe integer minor-unit amounts;
- debits equal to credits within that currency.

Posted lines must never be edited or deleted. Corrections are new reversing entries linked to the original entry, followed by a corrected posting where appropriate.

### 2.2 Currency isolation

KHR and USD are separate balancing currencies. Never balance a KHR debit against a USD credit, and never use floating-point arithmetic for journal amounts.

- KHR amounts are whole riel.
- USD amounts must use an explicitly selected precision policy (recommended: integer cents).
- FX conversion is a separate, explicit event with a stored rate, rate source/policy, and both currency legs. Do not silently apply the UI's default display rate to journal entries.
- Every journal entry balances independently per currency. Cross-currency entries require an explicit FX/clearing design, not a mixed-currency sum.

### 2.3 Idempotent posting

The database posting boundary must atomically:
1. claim the idempotency key;
2. validate source state and account mappings;
3. insert the journal header and lines;
4. verify per-currency balance;
5. mark the source event as posted (or persist its posting reference);
6. commit all changes together.

A repeated request with the same key and same source payload returns the original posting result. Reuse of the key with a different payload is a hard conflict. A failed transaction must leave no partial journal.

### 2.4 Account and source separation

Operational records remain the source for POS workflow and customer-facing history. Journal records become the accounting record. Do not make journal lines the UI's mutable source of order state.

Keep customer/order allocations as subledger detail and reconcile their totals to the appropriate control accounts. A journal line may reference a buyer, order, session, and source payment for traceability, but these references do not replace the account.

## 3. Candidate account model

Create a chart of accounts with stable account IDs and explicit account type / normal balance. Initial candidates (final numbering and policy require owner/accountant approval):

| Account | Type | Purpose |
|---|---|---|
| Cash on hand — KHR | Asset | Physical KHR cash |
| Cash on hand — USD | Asset | Physical USD cash |
| Customer receivables — KHR | Asset | Uncollected credit sales |
| Customer receivables — USD | Asset | Only if USD credit is supported |
| Customer settlement payable — KHR | Liability | Confirmed net amount payable to customers |
| Customer settlement payable — USD | Liability | Only if USD settlements are supported |
| Sales revenue — KHR/USD | Revenue | Recognized sales |
| Sales discounts — KHR/USD | Contra-revenue | Approved discounts |
| Settlement / prize expense — KHR/USD | Expense | Confirmed settlement cost, subject to accounting policy |
| FX gain/loss | Other income/expense | Realized FX differences, if supported |

Do not create or post to an account solely because a similarly named UI metric exists. Account purpose, recognition timing, and sign conventions must be approved before production posting.

## 4. Candidate event-to-journal mapping

These are policy proposals, not active postings:

| Business event | Candidate debit | Candidate credit | Required guard |
|---|---|---|---|
| Cash sale | Cash | Sales revenue (and discount account if separately represented) | Source order is valid and not already posted |
| Credit sale | Customer receivables | Sales revenue (and discount account if separately represented) | Source order is valid and not already posted |
| Customer credit collection | Cash | Customer receivables | Collection allocation matches amount and customer |
| Customer settlement payout | Customer settlement payable | Cash | Confirmed net payable, linked allocations, no overpayment |
| Confirmed settlement cost | Settlement / prize expense | Settlement payable or cash, according to recognition policy | Confirmed window and approved accounting treatment |
| Void / correction | Reversal of original journal | Reversal of original journal | Original posted event exists; no destructive deletion |
| FX exchange | Explicit FX clearing legs | Explicit FX clearing legs | Approved rate, rate timestamp, source, and rounding policy |

**Important accounting gate:** The application's existing settlement calculations include operational rebate and netting logic. An accountant or business owner must confirm whether and when those amounts are recognized as expense and liability. Do not infer accounting treatment from the current UI's `netProfitKHR`, `totalRebateKHR`, or settlement labels.

## 5. Database implementation requirements

The eventual Supabase migration should introduce:

- `accounts` — chart of accounts, currency restrictions, active flag.
- `posting_batches` — source type/id, idempotency key, payload hash, status, created/posted timestamps.
- `journal_entries` — effective date, currency, source, reversal reference, posting batch.
- `journal_lines` — account, debit minor units, credit minor units, optional buyer/order dimensions.
- Unique constraints for idempotency and source posting.
- Check constraints that prohibit negative line amounts and simultaneous debit + credit on one line.
- Foreign keys for account, entry, batch, and reversal references.
- A transactional SQL function (or equivalent trusted server boundary) that enforces balance and atomicity.
- Row Level Security and least-privilege policies before exposing data to clients.

A normal SQL row-level CHECK cannot validate sums across child journal lines. Balance enforcement must occur in a trusted transactional posting function/trigger strategy, with direct client writes to posted journal tables denied.

## 6. Reconciliation invariants

The implementation must continuously prove:

1. Every posted journal entry balances by currency.
2. Every posted source event has exactly one original posting batch.
3. Reversals reference an existing posted entry and cannot reverse it twice.
4. A reversal's lines exactly invert the original lines by account and currency.
5. Customer receivable control-account balances reconcile to customer credit subledger balances.
6. Settlement payable control-account balances reconcile to remaining order-linked confirmed settlement liabilities.
7. Cash journal movement reconciles to recorded cash movement, with explicit opening balances and adjustments.
8. No allocation points to a missing order, a different customer, or a mismatched currency.
9. Reports distinguish operational billed/collected/settled metrics from accounting revenue, cash flow, assets, liabilities, and profit.

## 7. Delivery sequence

### Phase 12A — Accounting policy sign-off
- Confirm whether sales are recognized at order creation, cutoff, or settlement.
- Confirm whether discounts reduce revenue or are separately tracked.
- Confirm recognition timing for settlement/prize costs and customer payable.
- Confirm USD support and precision (cents vs whole dollars).
- Confirm opening balances and chart-of-account ownership.

### Phase 12B — Pure posting domain
- Add typed account, posting-batch, journal-entry, and journal-line models.
- Add deterministic validation and balancing helpers using safe integer minor units.
- Add tests for imbalance, mixed currency, invalid sign, duplicate lines/IDs, idempotency conflicts, reversal integrity, and overflow.
- No operational flow should claim journaled until the repository persists the result.

### Phase 12C — Transactional persistence
- Add versioned Supabase migrations and transactional posting function.
- Persist operational source event + journal posting atomically.
- Enforce unique idempotency and source posting constraints.
- Add integration tests against a real disposable Postgres/Supabase test database.

### Phase 12D — Controlled cutover
- Reconcile and import opening balances.
- Backfill journal entries only where source history is sufficient and approved.
- Flag ambiguous legacy events for manual reconciliation; never invent missing allocations.
- Run parallel reconciliation against existing customer/order summaries before switching reports.
- Enable production posting only after accountant-approved sign-off and restore-tested backups.

## 8. Explicit non-goals for the first implementation

- No rewriting of current settlement formulas.
- No automatic backfill of historical events with ambiguous accounting meaning.
- No direct client-side inserts into journal tables.
- No mixed-currency balancing.
- No destructive editing of posted entries.
- No claim of production accounting compliance based only on unit tests.
