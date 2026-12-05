import test from 'node:test';
import assert from 'node:assert/strict';

import { BatchOrder, BuyerProfile, LedgerPayment } from '../src/types/pos.ts';
import { allocateCreditPayment } from '../src/utils/paymentAllocation.ts';
import { reverseCreditCollection } from '../src/utils/paymentReversal.ts';
import {
  assertOrderCanBeEdited,
  hasOrderFinancialActivity,
} from '../src/utils/orderFinancialGuards.ts';
import { computeCustomerLedgerSummaries } from '../src/utils/settlementEngine.ts';

const buyer: BuyerProfile = {
  id: 'buyer-workflow',
  name: 'Workflow Test Customer',
  role: 'WALK_IN',
  discountPercent: 0,
  rateFactorT2: 80,
  rateFactorT3: 700,
  defaultPaymentMode: 'CREDIT',
  allowCreditOverflow: false,
  sessionBudgetLimitKHR: null,
  createdAt: '2026-12-05T08:00:00.000Z',
};

function creditOrder(id: string, totalKHR: number, createdAt: string): BatchOrder {
  return {
    id,
    date: '2026-12-05',
    session: 'PM_1630',
    buyerId: buyer.id,
    buyerName: buyer.name,
    discountPercent: 0,
    rateFactorT2: 80,
    rateFactorT3: 700,
    paymentMode: 'CREDIT',
    lines: [],
    totalExpandedEntries: 1,
    grossTotalKHR: totalKHR,
    discountAmountKHR: 0,
    netTotalKHR: totalKHR,
    paidAmountKHR: 0,
    status: 'ACTIVE',
    version: 1,
    revisions: [],
    createdAt,
    updatedAt: createdAt,
  };
}

function collection(
  id: string,
  amountKHR: number,
  allocations: LedgerPayment['allocations'],
  createdAt: string
): LedgerPayment {
  return {
    id,
    date: createdAt.slice(0, 10),
    buyerId: buyer.id,
    buyerName: buyer.name,
    amountKHR,
    direction: 'COLLECT_CREDIT',
    allocations,
    note: 'Workflow integration test collection',
    createdAt,
  };
}

function customerBalance(orders: BatchOrder[], payments: LedgerPayment[]) {
  return computeCustomerLedgerSummaries([buyer], orders, {}, payments)[0];
}

test('end-to-end credit workflow: FIFO partial collections, immutable reversals, ledger balance, and edit guards', () => {
  const firstOrder = creditOrder('WF-ORDER-1', 5000, '2026-12-05T08:00:00.000Z');
  const secondOrder = creditOrder('WF-ORDER-2', 7000, '2026-12-05T09:00:00.000Z');
  const initialOrders = [firstOrder, secondOrder];

  // First collection clears the oldest order and partially pays the next one.
  const firstAllocation = allocateCreditPayment(
    initialOrders,
    buyer.id,
    6000,
    0,
    '2026-12-05T10:00:00.000Z'
  );
  assert.deepEqual(firstAllocation.allocations, [
    { orderId: firstOrder.id, amountKHR: 5000 },
    { orderId: secondOrder.id, amountKHR: 1000 },
  ]);
  const firstPayment = collection(
    'wf-payment-1',
    6000,
    firstAllocation.allocations,
    '2026-12-05T10:00:00.000Z'
  );
  const afterFirst = firstAllocation.orders;

  let summary = customerBalance(afterFirst, [firstPayment]);
  assert.equal(summary.unpaidCreditKHR, 6000);
  assert.equal(summary.paymentsCollectedKHR, 6000);
  assert.equal(summary.netBalanceDueFromBuyerKHR, 6000);
  assert.equal(hasOrderFinancialActivity(afterFirst[0], [firstPayment]), true);
  assert.throws(
    () => assertOrderCanBeEdited(afterFirst[0], [firstPayment], buyer.id),
    /financial activity/
  );

  // A later collection continues from the remaining FIFO balance without reallocating the first payment.
  const secondAllocation = allocateCreditPayment(
    afterFirst,
    buyer.id,
    3000,
    0,
    '2026-12-05T11:00:00.000Z'
  );
  assert.deepEqual(secondAllocation.allocations, [
    { orderId: secondOrder.id, amountKHR: 3000 },
  ]);
  const secondPayment = collection(
    'wf-payment-2',
    3000,
    secondAllocation.allocations,
    '2026-12-05T11:00:00.000Z'
  );
  const allPayments = [secondPayment, firstPayment];

  summary = customerBalance(secondAllocation.orders, allPayments);
  assert.equal(summary.unpaidCreditKHR, 3000);
  assert.equal(summary.paymentsCollectedKHR, 9000);
  assert.equal(summary.netBalanceDueFromBuyerKHR, 3000);
  assert.equal(secondAllocation.orders[0].paidAmountKHR, 5000);
  assert.equal(secondAllocation.orders[1].paidAmountKHR, 4000);

  // Reverse the newer collection first. The original event remains in history,
  // but it no longer contributes to the live customer balance.
  const reverseSecond = reverseCreditCollection(
    allPayments,
    secondAllocation.orders,
    secondPayment.id,
    'Duplicate collection entered by operator',
    '2026-12-05T12:00:00.000Z'
  );
  assert.equal(reverseSecond.orders[0].paidAmountKHR, 5000);
  assert.equal(reverseSecond.orders[1].paidAmountKHR, 1000);
  summary = customerBalance(reverseSecond.orders, reverseSecond.payments);
  assert.equal(summary.unpaidCreditKHR, 6000);
  assert.equal(summary.paymentsCollectedKHR, 6000);
  assert.equal(summary.netBalanceDueFromBuyerKHR, 6000);
  assert.throws(
    () => reverseCreditCollection(
      reverseSecond.payments,
      reverseSecond.orders,
      secondPayment.id,
      'Attempt duplicate reversal'
    ),
    /already been reversed/
  );

  // Reverse the remaining collection. Both orders return to their original
  // unpaid balances, and the guard permits edits only after all activity clears.
  const reverseFirst = reverseCreditCollection(
    reverseSecond.payments,
    reverseSecond.orders,
    firstPayment.id,
    'Correct the original customer collection',
    '2026-12-05T13:00:00.000Z'
  );
  assert.deepEqual(
    reverseFirst.orders.map((order) => order.paidAmountKHR),
    [0, 0]
  );
  summary = customerBalance(reverseFirst.orders, reverseFirst.payments);
  assert.equal(summary.unpaidCreditKHR, 12000);
  assert.equal(summary.paymentsCollectedKHR, 0);
  assert.equal(summary.netBalanceDueFromBuyerKHR, 12000);

  for (const order of reverseFirst.orders) {
    assert.equal(hasOrderFinancialActivity(order, reverseFirst.payments), false);
    assert.doesNotThrow(() => assertOrderCanBeEdited(order, reverseFirst.payments, buyer.id));
  }
});
