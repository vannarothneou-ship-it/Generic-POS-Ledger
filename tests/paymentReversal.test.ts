import test from 'node:test';
import assert from 'node:assert/strict';

import { BuyerProfile, LedgerPayment, Ticket } from '../src/types/lottery.ts';
import { PaymentReversalError, reverseCreditCollection } from '../src/utils/paymentReversal.ts';
import { computeBuyerLedgerSummaries } from '../src/utils/settlementEngine.ts';

const buyer: BuyerProfile = {
  id: 'buyer-1',
  name: 'Reversal Test',
  role: 'WALK_IN',
  discountPercent: 0,
  multiplier2D: 80,
  multiplier3D: 700,
  defaultPaymentMode: 'CREDIT',
  allowCreditOverflow: false,
  sessionBudgetLimitKHR: null,
  createdAt: '2026-12-05T00:00:00.000Z',
};

const ticket: Ticket = {
  id: 'PM-0001',
  date: '2026-12-04',
  session: 'PM_1630',
  buyerId: buyer.id,
  buyerName: buyer.name,
  discountPercent: 0,
  multiplier2D: 80,
  multiplier3D: 700,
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
  allocations: [{ ticketId: ticket.id, amountKHR: 2000 }],
  note: 'Partial collection',
  createdAt: '2026-12-05T10:00:00.000Z',
};

test('payment reversal: appends an auditable event and restores the allocated ticket balance', () => {
  const result = reverseCreditCollection(
    [collection],
    [ticket],
    collection.id,
    'Entered against the wrong customer',
    '2026-12-05T11:00:00.000Z'
  );

  assert.equal(result.payments.length, 2);
  assert.equal(result.payments[1].id, collection.id);
  assert.equal(result.payments[0].direction, 'REVERSAL');
  assert.equal(result.payments[0].reversalOfPaymentId, collection.id);
  assert.equal(result.payments[0].reversalReason, 'Entered against the wrong customer');
  assert.equal(result.tickets[0].paidAmountKHR, 0);
});

test('payment reversal: duplicate reversals are rejected', () => {
  const first = reverseCreditCollection(
    [collection],
    [ticket],
    collection.id,
    'Correction',
    '2026-12-05T11:00:00.000Z'
  );
  assert.throws(
    () => reverseCreditCollection(first.payments, first.tickets, collection.id, 'Again'),
    PaymentReversalError
  );
});

test('payment reversal: requires a reason and a valid allocated customer collection', () => {
  assert.throws(
    () => reverseCreditCollection([collection], [ticket], collection.id, '  '),
    PaymentReversalError
  );
  assert.throws(
    () => reverseCreditCollection([{ ...collection, allocations: undefined }], [ticket], collection.id, 'Legacy correction'),
    PaymentReversalError
  );
  assert.throws(
    () => reverseCreditCollection([{ ...collection, direction: 'PAY_WINNINGS', allocations: undefined }], [ticket], collection.id, 'Payout correction'),
    PaymentReversalError
  );
});

test('payment reversal: rejects missing, cross-customer, or already-consumed ticket allocations', () => {
  assert.throws(
    () => reverseCreditCollection([collection], [], collection.id, 'Missing ticket'),
    PaymentReversalError
  );
  assert.throws(
    () => reverseCreditCollection([collection], [{ ...ticket, buyerId: 'other' }], collection.id, 'Wrong customer'),
    PaymentReversalError
  );
  assert.throws(
    () => reverseCreditCollection([collection], [{ ...ticket, paidAmountKHR: 1000 }], collection.id, 'Insufficient paid balance'),
    PaymentReversalError
  );
});

test('ledger summary: reversal restores customer outstanding credit and excludes reversed collection totals', () => {
  const result = reverseCreditCollection(
    [collection],
    [ticket],
    collection.id,
    'Incorrect entry',
    '2026-12-05T11:00:00.000Z'
  );
  const summary = computeBuyerLedgerSummaries(
    [buyer],
    result.tickets,
    {},
    result.payments
  )[0];

  assert.equal(summary.unpaidCreditKHR, 5000);
  assert.equal(summary.paymentsCollectedKHR, 0);
  assert.equal(summary.netBalanceDueFromBuyerKHR, 5000);
});
