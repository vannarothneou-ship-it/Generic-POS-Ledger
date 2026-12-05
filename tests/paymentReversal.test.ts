import test from 'node:test';
import assert from 'node:assert/strict';

import { BatchOrder, BuyerProfile, LedgerPayment } from '../src/types/pos.ts';
import { PaymentReversalError, reverseCreditCollection } from '../src/utils/paymentReversal.ts';
import { computeCustomerLedgerSummaries } from '../src/utils/settlementEngine.ts';

const buyer: BuyerProfile = {
  id: 'buyer-1',
  name: 'Reversal Test',
  role: 'WALK_IN',
  discountPercent: 0,
  rateFactorT2: 80,
  rateFactorT3: 700,
  defaultPaymentMode: 'CREDIT',
  allowCreditOverflow: false,
  sessionBudgetLimitKHR: null,
  createdAt: '2026-12-05T00:00:00.000Z',
};

const sampleOrder: BatchOrder = {
  id: 'PM-0001',
  date: '2026-12-04',
  session: 'PM_1630',
  buyerId: buyer.id,
  buyerName: buyer.name,
  discountPercent: 0,
  rateFactorT2: 80,
  rateFactorT3: 700,
  paymentMode: 'CREDIT',
  lines: [],
  totalExpandedEntries: 1,
  grossTotalKHR: 5000,
  discountAmountKHR: 0,
  netTotalKHR: 5000,
  paidAmountKHR: 2000,
  status: 'ACTIVE',
  version: 1,
  revisions: [],
  createdAt: '2026-12-04T08:00:00.000Z',
  updatedAt: '2026-12-05T10:00:00.000Z',
};

const collection: LedgerPayment = {
  id: 'pay-1',
  date: '2026-12-05',
  buyerId: buyer.id,
  buyerName: buyer.name,
  amountKHR: 2000,
  direction: 'COLLECT_CREDIT',
  allocations: [{ orderId: sampleOrder.id, amountKHR: 2000 }],
  note: 'Partial collection',
  createdAt: '2026-12-05T10:00:00.000Z',
};

test('payment reversal: appends an auditable event and restores the allocated order balance', () => {
  const result = reverseCreditCollection(
    [collection],
    [sampleOrder],
    collection.id,
    'Entered against the wrong customer',
    '2026-12-05T11:00:00.000Z'
  );

  assert.equal(result.payments.length, 2);
  assert.equal(result.payments[1].id, collection.id);
  assert.equal(result.payments[0].direction, 'REVERSAL');
  assert.equal(result.payments[0].reversalOfPaymentId, collection.id);
  assert.equal(result.payments[0].reversalReason, 'Entered against the wrong customer');
  assert.equal(result.orders[0].paidAmountKHR, 0);
});

test('payment reversal: duplicate reversals are rejected', () => {
  const first = reverseCreditCollection(
    [collection],
    [sampleOrder],
    collection.id,
    'Correction',
    '2026-12-05T11:00:00.000Z'
  );
  assert.throws(
    () => reverseCreditCollection(first.payments, first.orders, collection.id, 'Again'),
    PaymentReversalError
  );
});

test('payment reversal: requires a reason and a valid allocated customer collection', () => {
  assert.throws(
    () => reverseCreditCollection([collection], [sampleOrder], collection.id, '  '),
    PaymentReversalError
  );
  assert.throws(
    () =>
      reverseCreditCollection(
        [{ ...collection, allocations: undefined }],
        [sampleOrder],
        collection.id,
        'Legacy correction'
      ),
    PaymentReversalError
  );
  assert.throws(
    () =>
      reverseCreditCollection(
        [{ ...collection, direction: 'PAY_SETTLEMENT', allocations: undefined }],
        [sampleOrder],
        collection.id,
        'Settlement correction'
      ),
    PaymentReversalError
  );
});

test('payment reversal: rejects missing, cross-customer, or already-consumed order allocations', () => {
  assert.throws(
    () => reverseCreditCollection([collection], [], collection.id, 'Missing order'),
    PaymentReversalError
  );
  assert.throws(
    () =>
      reverseCreditCollection(
        [collection],
        [{ ...sampleOrder, buyerId: 'other' }],
        collection.id,
        'Wrong customer'
      ),
    PaymentReversalError
  );
  assert.throws(
    () =>
      reverseCreditCollection(
        [collection],
        [{ ...sampleOrder, paidAmountKHR: 1000 }],
        collection.id,
        'Insufficient paid balance'
      ),
    PaymentReversalError
  );
});

test('ledger summary: reversal restores customer outstanding credit and excludes reversed collection totals', () => {
  const result = reverseCreditCollection(
    [collection],
    [sampleOrder],
    collection.id,
    'Incorrect entry',
    '2026-12-05T11:00:00.000Z'
  );
  const summary = computeCustomerLedgerSummaries(
    [buyer],
    result.orders,
    {},
    result.payments
  )[0];

  assert.equal(summary.unpaidCreditKHR, 5000);
  assert.equal(summary.paymentsCollectedKHR, 0);
  assert.equal(summary.netBalanceDueFromBuyerKHR, 5000);
});


test('payment reversal: rejects allocation totals that do not equal the recorded collection', () => {
  assert.throws(
    () =>
      reverseCreditCollection(
        [{ ...collection, amountKHR: 2500 }],
        [sampleOrder],
        collection.id,
        'Mismatch'
      ),
    /does not match its allocations/
  );
});

test('payment reversal: rejects unsafe allocation sums and duplicate order IDs', () => {
  assert.throws(
    () =>
      reverseCreditCollection(
        [{
          ...collection,
          amountKHR: Number.MAX_SAFE_INTEGER,
          allocations: [
            { orderId: sampleOrder.id, amountKHR: Number.MAX_SAFE_INTEGER },
            { orderId: sampleOrder.id, amountKHR: 1 },
          ],
        }],
        [sampleOrder],
        collection.id,
        'Unsafe allocation'
      ),
    /exceed the supported amount/
  );
  assert.throws(
    () =>
      reverseCreditCollection(
        [collection],
        [sampleOrder, { ...sampleOrder }],
        collection.id,
        'Duplicate order'
      ),
    /duplicated/
  );
});

test('payment reversal: rejects reversal event ID collisions and corrupt order balances', () => {
  assert.throws(
    () =>
      reverseCreditCollection(
        [collection, { ...collection, id: 'reversal_pay-1', direction: 'PAY_SETTLEMENT' }],
        [sampleOrder],
        collection.id,
        'ID collision'
      ),
    /reversal event ID/
  );
  assert.throws(
    () =>
      reverseCreditCollection(
        [collection],
        [{ ...sampleOrder, paidAmountKHR: 6000 }],
        collection.id,
        'Overpaid order'
      ),
    /invalid/
  );
});


test('payment reversal: rejects invalid billed totals before restoring a payment', () => {
  assert.throws(
    () => reverseCreditCollection(
      [collection],
      [{ ...sampleOrder, netTotalKHR: Number.NaN }],
      collection.id,
      'Invalid order total'
    ),
    /payment balance has changed or is invalid/
  );
});

test('payment reversal: rejects non-string and overlong reasons', () => {
  assert.throws(
    () => reverseCreditCollection([collection], [sampleOrder], collection.id, 42 as unknown as string),
    PaymentReversalError
  );
  assert.throws(
    () => reverseCreditCollection([collection], [sampleOrder], collection.id, 'x'.repeat(241)),
    /240 characters or fewer/
  );
  const accepted = reverseCreditCollection(
    [collection],
    [sampleOrder],
    collection.id,
    `  ${'x'.repeat(240)}  `
  );
  assert.equal(accepted.reversal.reversalReason?.length, 240);
});
