import test from 'node:test';
import assert from 'node:assert/strict';

import { BatchOrder, LedgerPayment } from '../src/types/pos.ts';
import {
  assertOrderCanBeEdited,
  assertOrderCanBeVoided,
  hasOrderFinancialActivity,
  OrderFinancialGuardError,
} from '../src/utils/orderFinancialGuards.ts';

const baseOrder: BatchOrder = {
  id: 'PM-0001',
  date: '2026-12-05',
  session: 'PM_1630',
  buyerId: 'buyer-1',
  buyerName: 'Test Buyer',
  discountPercent: 0,
  rateFactorT2: 80,
  rateFactorT3: 700,
  paymentMode: 'CREDIT',
  lines: [],
  totalExpandedEntries: 0,
  grossTotalKHR: 5000,
  discountAmountKHR: 0,
  netTotalKHR: 5000,
  paidAmountKHR: 0,
  status: 'ACTIVE',
  version: 1,
  revisions: [],
  createdAt: '2026-12-05T08:00:00.000Z',
  updatedAt: '2026-12-05T08:00:00.000Z',
};

const payment: LedgerPayment = {
  id: 'pay-1',
  date: '2026-12-05',
  buyerId: 'buyer-1',
  buyerName: 'Test Buyer',
  amountKHR: 1000,
  direction: 'COLLECT_CREDIT',
  allocations: [{ orderId: baseOrder.id, amountKHR: 1000 }],
  note: 'Partial collection',
  createdAt: '2026-12-05T09:00:00.000Z',
};

test('allows editing an active order without financial activity', () => {
  assert.doesNotThrow(() => assertOrderCanBeEdited(baseOrder, [], baseOrder.buyerId));
});

test('blocks edits when paid balance or a payment allocation exists', () => {
  assert.equal(hasOrderFinancialActivity({ ...baseOrder, paidAmountKHR: 1000 }, []), true);
  assert.throws(() => assertOrderCanBeEdited({ ...baseOrder, paidAmountKHR: 1000 }, [], baseOrder.buyerId), OrderFinancialGuardError);
  assert.throws(() => assertOrderCanBeEdited(baseOrder, [payment], baseOrder.buyerId), /financial activity/);
});

test('blocks edits to voided orders and rejects missing customer IDs', () => {
  assert.throws(() => assertOrderCanBeEdited({ ...baseOrder, status: 'VOIDED' }, [], baseOrder.buyerId), /Voided orders/);
  assert.throws(() => assertOrderCanBeEdited(baseOrder, [], '  '), /valid customer/);
});

test('blocks voiding when financial activity exists, and requires a reason', () => {
  assert.throws(() => assertOrderCanBeVoided({ ...baseOrder, paidAmountKHR: 1000 }, [], 'Correction'), /financial activity/);
  assert.throws(() => assertOrderCanBeVoided(baseOrder, [payment], 'Correction'), /financial activity/);
  assert.throws(() => assertOrderCanBeVoided(baseOrder, [], '  '), /reason is required/);
});

test('blocks voiding settlement-cleared and already-voided orders', () => {
  assert.equal(hasOrderFinancialActivity({ ...baseOrder, settlementCleared: true }, []), true);
  assert.throws(() => assertOrderCanBeVoided({ ...baseOrder, settlementCleared: true }, [], 'Correction'), /financial activity/);
  assert.throws(() => assertOrderCanBeVoided({ ...baseOrder, status: 'VOIDED' }, [], 'Correction'), /Only active orders/);
});


test('allows edit after a valid full payment reversal restores the order balance', () => {
  const reversal: LedgerPayment = {
    id: 'reversal_pay-1',
    date: '2026-12-05',
    buyerId: 'buyer-1',
    buyerName: 'Test Buyer',
    amountKHR: 0,
    direction: 'REVERSAL',
    reversalOfPaymentId: payment.id,
    reversalReason: 'Recorded against the wrong order',
    note: 'Reversal of pay-1',
    createdAt: '2026-12-05T10:00:00.000Z',
  };
  assert.equal(hasOrderFinancialActivity(baseOrder, [payment, reversal]), false);
  assert.doesNotThrow(() => assertOrderCanBeEdited(baseOrder, [payment, reversal], baseOrder.buyerId));
});

test('fails closed when order financial balances are invalid', () => {
  const corrupt = { ...baseOrder, paidAmountKHR: Number.NaN };
  assert.equal(hasOrderFinancialActivity(corrupt, []), true);
  assert.throws(() => assertOrderCanBeEdited(corrupt, [], corrupt.buyerId), /financial activity/);
});

test('allows editing an active CASH order before settlement is cleared while still protecting voids', () => {
  const cashOrder: BatchOrder = {
    ...baseOrder,
    paymentMode: 'CASH',
    paidAmountKHR: baseOrder.netTotalKHR,
  };
  assert.doesNotThrow(() => assertOrderCanBeEdited(cashOrder, [], cashOrder.buyerId));
  assert.throws(
    () => assertOrderCanBeVoided(cashOrder, [], 'Customer changed number'),
    /financial activity/
  );
  assert.throws(
    () => assertOrderCanBeEdited({ ...cashOrder, settlementCleared: true }, [], cashOrder.buyerId),
    /financial activity/
  );
});

test('void guard: rejects overlong reasons and accepts a trimmed reason within the limit', () => {
  assert.throws(
    () => assertOrderCanBeVoided(baseOrder, [], 'x'.repeat(241)),
    /240 characters or fewer/
  );
  assert.doesNotThrow(() => assertOrderCanBeVoided(baseOrder, [], `  ${'x'.repeat(240)}  `));
});
