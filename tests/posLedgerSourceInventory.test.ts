import test from 'node:test';
import assert from 'node:assert/strict';

import type { AppStateSnapshot } from '../src/services/repository.ts';
import type { JournalEntry } from '../src/types/accounting.ts';
import {
  collectPosSourceInventory,
  reconcilePosLedgerSnapshot,
} from '../src/utils/posLedgerSourceInventory.ts';

function snapshot(
  orders: Array<{ id: string }>,
  payments: Array<{ id: string }>
): Pick<AppStateSnapshot, 'orders' | 'payments'> {
  return {
    orders: orders as AppStateSnapshot['orders'],
    payments: payments as AppStateSnapshot['payments'],
  };
}

function journal(sourceType: string, sourceId: string): JournalEntry {
  return {
    id: `journal-${sourceType}-${sourceId}`,
    effectiveDate: '2026-12-05',
    postedAt: '2026-12-05T10:00:00.000Z',
    currency: 'KHR',
    sourceType,
    sourceId,
    idempotencyKey: `idem:${sourceType}:${sourceId}`,
    payloadHash: `hash:${sourceType}:${sourceId}`,
    lines: [
      { id: 'debit', accountId: 'cash', side: 'DEBIT', amountMinor: 100, currency: 'KHR' },
      { id: 'credit', accountId: 'clearing', side: 'CREDIT', amountMinor: 100, currency: 'KHR' },
    ],
  };
}

test('source inventory includes stable order and payment identities without reading financial amounts', () => {
  const state = snapshot(
    [{ id: 'PM-0002' }, { id: 'EV-0001' }],
    [
      { id: 'pay-collection-1' },
      { id: 'pay-settlement-2' },
      { id: 'reversal_pay-collection-1' },
    ]
  );

  const result = collectPosSourceInventory(state);

  assert.deepEqual(result.references, [
    { sourceType: 'POS_ORDER', sourceId: 'EV-0001' },
    { sourceType: 'POS_ORDER', sourceId: 'PM-0002' },
    { sourceType: 'POS_PAYMENT', sourceId: 'pay-collection-1' },
    { sourceType: 'POS_PAYMENT', sourceId: 'pay-settlement-2' },
    { sourceType: 'POS_PAYMENT', sourceId: 'reversal_pay-collection-1' },
  ]);
  assert.equal(result.orderCount, 2);
  assert.equal(result.paymentCount, 3);
  assert.deepEqual(result.invalidRecords, []);
});

test('source inventory preserves duplicate IDs and reports malformed record identities', () => {
  const state = snapshot(
    [{ id: 'same-order' }, { id: 'same-order' }, { id: '' }],
    [{ id: 'payment-1' }, { id: '' }]
  );

  const result = collectPosSourceInventory(state);

  assert.equal(result.references.filter((item) => item.sourceId === 'same-order').length, 2);
  assert.deepEqual(result.invalidRecords, [
    { recordType: 'POS_ORDER', index: 2, reason: 'Record ID is missing or blank.' },
    { recordType: 'POS_PAYMENT', index: 1, reason: 'Record ID is missing or blank.' },
  ]);
});

test('coverage report compares only matching POS record identities and leaves unmatched records visible', () => {
  const state = snapshot(
    [{ id: 'order-1' }, { id: 'order-2' }],
    [{ id: 'payment-1' }]
  );

  const report = reconcilePosLedgerSnapshot(state, [
    journal('POS_ORDER', 'order-1'),
    journal('POS_PAYMENT', 'orphan-payment'),
  ]);

  assert.deepEqual(report.coverage.missingSources, [
    { sourceType: 'POS_ORDER', sourceId: 'order-2' },
    { sourceType: 'POS_PAYMENT', sourceId: 'payment-1' },
  ]);
  assert.deepEqual(report.coverage.orphanedEntries.map((entry) => entry.sourceId), [
    'orphan-payment',
  ]);
  assert.deepEqual(report.coverage.duplicateSourceEvents, []);
  assert.deepEqual(report.coverage.duplicateJournalSources, []);
  assert.deepEqual(report.inventory.invalidRecords, []);
});

test('source inventory ordering is deterministic regardless of local record ordering', () => {
  const first = collectPosSourceInventory(snapshot(
    [{ id: 'order-b' }, { id: 'order-a' }],
    [{ id: 'payment-b' }, { id: 'payment-a' }]
  ));
  const second = collectPosSourceInventory(snapshot(
    [{ id: 'order-a' }, { id: 'order-b' }],
    [{ id: 'payment-a' }, { id: 'payment-b' }]
  ));

  assert.deepEqual(second.references, first.references);
});
