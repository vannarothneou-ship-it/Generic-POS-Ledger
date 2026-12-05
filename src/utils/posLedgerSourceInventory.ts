import type { AppStateSnapshot } from '../services/repository.ts';
import type { JournalEntry } from '../types/accounting.ts';
import {
  reconcilePostingCoverage,
  type PostingCoverageResult,
  type SourceEventReference,
} from './ledgerReconciliation.ts';

export type PosSourceRecordType = 'POS_ORDER' | 'POS_PAYMENT';

export interface InvalidPosSourceRecord {
  recordType: PosSourceRecordType;
  index: number;
  reason: string;
}

export interface PosSourceInventory {
  references: SourceEventReference[];
  invalidRecords: InvalidPosSourceRecord[];
  orderCount: number;
  paymentCount: number;
}

export interface PosLedgerCoverageReport {
  inventory: PosSourceInventory;
  coverage: PostingCoverageResult;
}

function readRecordId(
  value: unknown,
  recordType: PosSourceRecordType,
  index: number,
  invalidRecords: InvalidPosSourceRecord[]
): string | null {
  if (typeof value !== 'string' || value.trim().length === 0) {
    invalidRecords.push({
      recordType,
      index,
      reason: 'Record ID is missing or blank.',
    });
    return null;
  }
  return value.trim();
}

/**
 * Builds a read-only inventory of local POS order/payment record identities.
 *
 * This deliberately inventories records, not accounting events: it does not
 * infer revenue, cash, receivables, settlement liabilities, FX, or journal lines.
 * Reversed payments remain separate source records so their history is visible.
 */
export function collectPosSourceInventory(
  snapshot: Pick<AppStateSnapshot, 'orders' | 'payments'>
): PosSourceInventory {
  const references: SourceEventReference[] = [];
  const invalidRecords: InvalidPosSourceRecord[] = [];
  let orderCount = 0;
  let paymentCount = 0;

  const orders: unknown[] = Array.isArray(snapshot.orders) ? snapshot.orders : [];
  const payments: unknown[] = Array.isArray(snapshot.payments) ? snapshot.payments : [];

  orders.forEach((value, index) => {
    orderCount += 1;
    const record = value as { id?: unknown } | null;
    const id = readRecordId(record?.id, 'POS_ORDER', index, invalidRecords);
    if (id !== null) references.push({ sourceType: 'POS_ORDER', sourceId: id });
  });

  payments.forEach((value, index) => {
    paymentCount += 1;
    const record = value as { id?: unknown } | null;
    const id = readRecordId(record?.id, 'POS_PAYMENT', index, invalidRecords);
    if (id !== null) references.push({ sourceType: 'POS_PAYMENT', sourceId: id });
  });

  references.sort((a, b) =>
    a.sourceType.localeCompare(b.sourceType) || a.sourceId.localeCompare(b.sourceId)
  );

  return { references, invalidRecords, orderCount, paymentCount };
}

/**
 * Compares record-identity coverage only. It must not be interpreted as
 * financial reconciliation or as a recommendation to post missing records.
 */
export function reconcilePosLedgerSnapshot(
  snapshot: Pick<AppStateSnapshot, 'orders' | 'payments'>,
  entries: readonly JournalEntry[]
): PosLedgerCoverageReport {
  const inventory = collectPosSourceInventory(snapshot);
  return {
    inventory,
    coverage: reconcilePostingCoverage(inventory.references, entries),
  };
}
