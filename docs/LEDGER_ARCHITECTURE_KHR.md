# Phase 12 — KHR Functional-Currency Ledger Architecture

**Status:** Architecture decision record; design only. No production ledger posting or migration is enabled by this document.

## Decision

The ledger's functional and reporting currency is **KHR (Cambodian riel)**. USD remains a supported transaction and settlement currency. Every posted journal is balanced in KHR, while original USD amounts and the exact exchange-rate snapshot are retained for audit and reconciliation.

The current application remains operational on its existing local-storage repository until a transactional server backend is implemented and verified. This design does not silently migrate or reinterpret existing records.

## 1. Monetary representation

- KHR amounts are whole riel integers.
- USD amounts are integer cents.
- Never use JavaScript floating-point values as authoritative posted amounts.
- Persist the original transaction amount, currency, rate snapshot, converted KHR amount, rounding result, and rate source/time.
- Store the rate as a decimal string or scaled integer, not a binary float. Define one canonical precision and rounding rule in the posting service before implementation.
- The current configured exchange rate (currently defaulted to 4,000 KHR/USD) is a default for new transactions only. It must never be applied retroactively to historical records.

For conversion, calculate from integer minor units and a fixed-precision rate, then round once at the journal-line boundary using the documented policy. Preserve both pre-rounding calculation metadata and final posted KHR integer.

## 2. Journal invariants

A posted journal entry is immutable and must satisfy:

1. At least two journal lines.
2. Every line references an active account and has exactly one positive side: debit or credit.
3. Sum of debit KHR equals sum of credit KHR for that journal.
4. All lines in a journal share one legal entity, posting date, and functional currency (KHR).
5. A posted entry cannot be edited or deleted. Corrections use a linked reversal and a new replacement entry.
6. Draft entries are not included in balances or reports.
7. Posting is atomic: either the journal, lines, source-event link, and idempotency record all commit, or none do.

A journal may retain source-currency metadata per line. Source-currency values do not replace the KHR balancing invariant.

## 3. Proposed relational model

### accounts
- `id`, `code`, `name`, `account_type` (ASSET, LIABILITY, EQUITY, REVENUE, EXPENSE)
- `normal_balance` (DEBIT/CREDIT), `currency_policy` (KHR_ONLY / MULTI_CURRENCY)
- `is_active`, timestamps

Account codes must be unique within the entity. Accounts used by posted entries cannot be hard-deleted.

### journal_entries
- `id`, `entry_number`, `entity_id`, `posting_date`, `status` (DRAFT/POSTED/REVERSED)
- `source_type`, `source_id`, `idempotency_key`
- `description`, `created_by`, `created_at`, `posted_at`
- `reversal_of_entry_id` (nullable self-reference)

Unique constraints: entity + entry number; entity + idempotency key; and source type + source id + posting event key where applicable.

### journal_lines
- `id`, `journal_entry_id`, `line_number`, `account_id`
- `debit_khr`, `credit_khr` (BIGINT, non-negative; exactly one side positive)
- `source_currency` (KHR/USD), `source_amount_minor` (BIGINT)
- `fx_rate_khr_per_usd` (fixed-precision decimal/string for USD lines; null for KHR)
- `fx_rate_source`, `fx_rate_at`, `memo`

Use database constraints for non-negative amounts, one-sided debit/credit, and unique line number per journal. A database posting function must enforce total debits = total credits; a normal row CHECK cannot enforce a sum across rows.

### source_event_links
- Links domain events (order created, credit collected, payout, reversal, rollover) to their posted journal.
- Enforce uniqueness so retries cannot post the same financial event twice.

### payment_allocations
- Relational allocation rows linking a collection/payment to one or more orders.
- Store allocated amount and currency context; allocations must not exceed the unapplied payment balance.
- Preserve FIFO order and allocation audit history. Do not rewrite old allocations silently.

### idempotency_records
- Unique entity + operation + idempotency key, request fingerprint, result reference, and created timestamp.
- A repeated key with the same fingerprint returns the original result; same key with a different fingerprint is rejected.

## 4. Initial chart-of-accounts proposal

Final account codes and opening balances require owner/accountant approval. Suggested account families:

| Account | Type | Purpose |
|---|---|---|
| Cash on hand — KHR | Asset | Physical KHR cash |
| Cash on hand — USD | Asset | USD cash, with USD quantity subledger |
| Bank — KHR | Asset | KHR bank balances |
| Bank — USD | Asset | USD bank balances, with USD quantity subledger |
| Customer receivables | Asset | Amounts due from customers |
| Customer advances / unapplied receipts | Liability | Collections not yet allocated or earned |
| Settlement payable | Liability | Amounts owed to customers/agents pending payout |
| Owner capital | Equity | Owner funding |
| Retained earnings | Equity | Accumulated results |
| Operating revenue | Revenue | Revenue recognized under approved policy |
| Settlement / operating expense | Expense | Approved operating costs |
| FX gain | Other income | Realized/unrealized FX gains |
| FX loss | Expense | Realized/unrealized FX losses |
| Rounding adjustment | Expense/Other income | Only controlled immaterial rounding differences |

Do not map an operational metric to revenue or expense solely because of its UI label. Confirm the business's legal/accounting treatment before enabling live posting.

## 5. Event-to-journal mapping (proposed)

The posting rules below are a starting point for review, not an instruction to change current UI calculations.

- **Credit sale / amount due:** debit Customer receivables; credit the approved revenue or clearing account.
- **Customer collection:** debit Cash/Bank in the received currency; credit Customer receivables for the carrying KHR amount. Any difference caused by a changed settlement rate is posted to FX gain/loss under the approved policy.
- **Unapplied collection:** debit Cash/Bank; credit Customer advances / unapplied receipts until allocation.
- **Allocation of a receipt:** reclassify the unapplied liability to the appropriate receivable/clearing account; allocation itself must not create a second cash movement.
- **Settlement payout:** debit Settlement payable; credit Cash/Bank. Post FX difference where applicable.
- **Reversal:** post an equal and opposite journal linked to the original; never delete or mutate the original.
- **Rollover:** use linked clearing/reclassification entries. Do not create cash movement where no cash changed hands.

The exact revenue, liability, and settlement recognition rules must be approved before production posting.

## 6. USD and KHR policy

- Every transaction records its own currency and immutable rate snapshot.
- Native KHR transactions use 1:1 conversion.
- USD transactions retain exact cents and their applied KHR/USD rate.
- The ledger reports in KHR; operational screens may show original USD and converted KHR side by side.
- Foreign-currency cash/bank accounts require a currency-quantity subledger so the system can reconcile both USD quantity and KHR carrying value.
- Period-end revaluation is a separate controlled process with a documented rate source and reversal policy. It must not rewrite original transaction rates.
- Never assume 4,000 is the correct rate for every historical or future transaction.

## 7. Atomic posting transaction

A server-side database function/RPC should, in one database transaction:

1. Validate authenticated actor, entity access, source record state, and request fingerprint.
2. Claim the idempotency key under a unique constraint.
3. Lock relevant source records and balances/allocations to prevent concurrent over-allocation.
4. Validate currency, integer amounts, rate snapshot, account eligibility, and period status.
5. Insert journal header and lines.
6. Verify KHR debits equal credits and source event has not already been posted.
7. Update source posting status and write the audit event.
8. Commit all records together.

Any failure rolls back the complete operation. The client must never calculate authoritative balances or post journal lines directly.

## 8. Security, audit, and reconciliation

- Enable row-level security on all entity-scoped tables; deny client-side direct writes to posted journals.
- Use least-privilege database functions and validate entity membership inside each function.
- Keep actor, timestamps, request ID, source event, and reversal links.
- Reconcile daily: cash by currency, bank by currency, receivables, unapplied receipts, settlement payable, and journal control totals.
- Provide a trial balance and a subledger-to-control-account reconciliation report.
- Require backup/restore tests before cutover.

## 9. Migration and rollout gates

1. Confirm chart of accounts and recognition policy with the business owner/accountant.
2. Create schema and database constraints without connecting live POS writes.
3. Build deterministic KHR conversion and journal validation functions with unit/property tests.
4. Import historical data into a staging ledger; retain source IDs, original currency, and rate evidence. Flag missing historical rates rather than guessing.
5. Reconcile staging totals against existing POS reports by date, session, currency, and event type.
6. Run shadow posting and compare results without affecting production balances.
7. Test concurrent checkout, collection, allocation, payout, retry, reversal, and network interruption scenarios.
8. Enable production posting only after signed-off reconciliation, backup/restore, access-control, and browser QA.

## 10. Explicit non-goals for this phase

- No live journal posting.
- No changes to current settlement or customer balance calculations.
- No automatic conversion of historical records using today's rate.
- No Supabase migration, credentials, or RLS policy is assumed to exist.
- No declaration that the current localStorage repository is safe for multi-user or multi-device financial operation.

**Decision recorded:** KHR is the functional currency; USD is retained as a foreign transaction currency with immutable per-transaction rate evidence.
