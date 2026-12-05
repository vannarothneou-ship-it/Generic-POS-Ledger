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

test('allows editing an active order with no financial activity', () => {
  assert.doesNotThrow(() => assertOrderCanBeEdited(baseOrder, [], baseOrder.buyerId));
});

test('blocks editing when paid amount exists, even if payment allocation is missing', () => {
  const paid = { ...baseOrder, paidAmountKHR: 1000 };
  assert.equal(hasOrderFinancialActivity(paid, []), true);
  assert.throws(
    () => assertOrderCanBeEdited(paid, [], paid.buyerId),
    OrderFinancialGuardError
  );
});

test('blocks editing when a payment allocation references the order', () => {
  assert.throws(
    () => assertOrderCanBeEdited(baseOrder, [payment], baseOrder.buyerId),
    /financial activity/
  );
});

test('blocks editing and voiding an already voided order', () => {
  const voided = { ...baseOrder, status: 'VOIDED' as const };
  assert.throws(
    () => assertOrderCanBeEdited(voided, [], voided.buyerId),
    /Voided orders/
  );
  assert.throws(
    () => assertOrderCanBeVoided(voided, [], 'Correction'),
    /Only active orders/
  );
});

test('blocks voiding an order with a recorded payment', () => {
  const paid = { ...baseOrder, paidAmountKHR: 1000 };
  assert.throws(
    () => assertOrderCanBeVoided(paid, [], 'Duplicate order'),
    /financial activity/
  );
});

test('blocks voiding an order with an allocated payment record', () => {
  assert.throws(
    () => assertOrderCanBeVoided(baseOrder, [payment], 'Wrong order'),
    /financial activity/
  );
});

test('requires a reason before voiding', () => {
  assert.throws(
    () => assertOrderCanBeVoided(baseOrder, [], '  '),
    /reason is required/
  );
});

test('blocks voiding a settlement-cleared order', () => {
  const settled = { ...baseOrder, settlementCleared: true };
  assert.equal(hasOrderFinancialActivity(settled, []), true);
  assert.throws(
    () => assertOrderCanBeVoided(settled, [], 'Correction'),
    /financial activity/
  );
});
