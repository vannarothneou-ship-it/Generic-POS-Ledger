import test from 'node:test';
import assert from 'node:assert/strict';

import { LedgerPayment } from '../src/types/pos.ts';
import { computeCustomerLedgerSummaries } from '../src/utils/settlementEngine.ts';

const collection: LedgerPayment = {
  id: 'collection-1',
  date: '2026-12-05',
  buyerId: 'buyer-1',
  buyerName: 'Test Buyer',
  amountKHR: 1000,
  direction: 'COLLECT_CREDIT',
  allocations: [{ orderId: 'order-1', amountKHR: 1000 }],
  note: 'Collection',
  createdAt: '2026-12-05T10:00:00.000Z',
};

function summarize(payments: LedgerPayment[]) {
  return computeCustomerLedgerSummaries([], [], {}, payments);
}

test('customer ledger rejects duplicate payment IDs instead of double-counting history', () => {
  assert.throws(() => summarize([collection, { ...collection }]), /Duplicate payment ID/);
});

test('customer ledger rejects multiple reversal events for one collection', () => {
  const first: LedgerPayment = {
    id: 'reversal-1',
    date: '2026-12-05',
    buyerId: collection.buyerId,
    buyerName: collection.buyerName,
    amountKHR: 0,
    direction: 'REVERSAL',
    reversalOfPaymentId: collection.id,
    reversalReason: 'Correction one',
    note: 'Reversal',
    createdAt: '2026-12-05T11:00:00.000Z',
  };
  const second: LedgerPayment = { ...first, id: 'reversal-2', reversalReason: 'Correction two' };
  assert.throws(() => summarize([collection, first, second]), /multiple reversal events/);
});

test('customer ledger rejects orphaned and cross-customer reversal references', () => {
  const orphan: LedgerPayment = {
    id: 'reversal-orphan',
    date: '2026-12-05',
    buyerId: collection.buyerId,
    buyerName: collection.buyerName,
    amountKHR: 0,
    direction: 'REVERSAL',
    reversalOfPaymentId: 'missing-payment',
    reversalReason: 'Correction',
    note: 'Reversal',
    createdAt: '2026-12-05T11:00:00.000Z',
  };
  assert.throws(() => summarize([orphan]), /does not reference a valid collection/);
  assert.throws(
    () => summarize([collection, { ...orphan, reversalOfPaymentId: collection.id, buyerId: 'other-buyer' }]),
    /does not reference a valid collection/
  );
});

test('customer ledger accepts one valid immutable reversal and excludes the original collection', () => {
  const reversal: LedgerPayment = {
    id: 'reversal-1',
    date: '2026-12-05',
    buyerId: collection.buyerId,
    buyerName: collection.buyerName,
    amountKHR: 0,
    direction: 'REVERSAL',
    reversalOfPaymentId: collection.id,
    reversalReason: 'Entered incorrectly',
    note: 'Reversal',
    createdAt: '2026-12-05T11:00:00.000Z',
  };
  assert.deepEqual(summarize([collection, reversal]), []);
});

test('customer ledger rejects numeric strings and non-finite payment amounts', () => {
  assert.throws(
    () => summarize([{ ...collection, amountKHR: '1000' as unknown as number }]),
    /safe whole-riel amount/
  );
  assert.throws(
    () => summarize([{ ...collection, amountKHR: Number.POSITIVE_INFINITY }]),
    /safe whole-riel amount/
  );
});

test('customer ledger rejects reversals without a valid operator reason', () => {
  const reversal: LedgerPayment = {
    id: 'reversal-invalid-reason',
    date: '2026-12-05',
    buyerId: collection.buyerId,
    buyerName: collection.buyerName,
    amountKHR: 0,
    direction: 'REVERSAL',
    reversalOfPaymentId: collection.id,
    reversalReason: '   ',
    note: 'Reversal',
    createdAt: '2026-12-05T11:00:00.000Z',
  };
  assert.throws(() => summarize([collection, reversal]), /valid reason/);
});
