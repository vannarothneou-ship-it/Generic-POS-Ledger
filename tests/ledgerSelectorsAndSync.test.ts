import test from 'node:test';
import assert from 'node:assert/strict';

import { ledgerDataApi } from '../src/services/ledgerDataApi.ts';
import { RepositoryStorageError, type AppStateSnapshot } from '../src/services/repository.ts';
import { SyncQueueController } from '../src/services/syncQueue.ts';
import { ABCD_POSTS, type BuyerProfile, type ChannelMatrixMap, type WindowReferenceRecord } from '../src/types/pos.ts';
import { parseSingleOrderLine } from '../src/utils/parser.ts';
import {
  selectCashflowSummary,
  selectCreditAllocationPreview,
  selectDailyClosingReport,
  selectSettlementSessionTotals,
} from '../src/utils/ledgerSelectors.ts';
import { settleSession, getWindowKey } from '../src/utils/settlementEngine.ts';
import { DEFAULT_LO_RULE_BY_SESSION, DEFAULT_SETTINGS } from '../src/data/seedData.ts';

function makeBuyer(overrides: Partial<BuyerProfile> = {}): BuyerProfile {
  return {
    id: 'buyer_1',
    name: 'Agent Sokha',
    role: 'AGENT',
    discountPercent: 10,
    rateFactorT2: 80,
    rateFactorT3: 700,
    defaultPaymentMode: 'CREDIT',
    allowCreditOverflow: true,
    sessionBudgetLimitKHR: null,
    createdAt: '2026-12-06T08:00:00.000Z',
    ...overrides,
  };
}

function emptyMatrix(aTwo = '21', aThree = '213'): ChannelMatrixMap {
  return {
    A: { twoDigit: aTwo, threeDigit: aThree },
    B: { twoDigit: '45', threeDigit: '456' },
    C: { twoDigit: '67', threeDigit: '678' },
    D: { twoDigit: '89', threeDigit: '890' },
    F: { twoDigit: '', threeDigit: '' },
    I: { twoDigit: '', threeDigit: '' },
    N: { twoDigit: '', threeDigit: '' },
    K: { twoDigit: '', threeDigit: '' },
    P: { twoDigit: '', threeDigit: '' },
    O: { twoDigit: '', threeDigit: '' },
    Z: { twoDigit: '', threeDigit: '' },
  };
}

function makeSnapshot(): AppStateSnapshot {
  return {
    buyers: [makeBuyer()],
    orders: [],
    windowResults: {},
    payments: [],
    settings: { ...DEFAULT_SETTINGS },
  };
}

test('ledgerDataApi isolates sessions, versions edits, and protects voids', () => {
  const buyer = makeBuyer();
  let state = makeSnapshot();

  const linePm = parseSingleOrderLine('21-1000A', ABCD_POSTS, 'KHR', 4000, 'l1', undefined, 'CHANNEL', 'PM_1630');
  assert.ok(linePm.line);

  const pmSave = ledgerDataApi.saveOrder(state, '2026-12-06', 'PM_1630', {
    editingOrderId: null,
    buyer,
    paymentMode: 'CASH',
    lines: [linePm.line],
  });
  state = pmSave.nextState;
  assert.match(pmSave.savedOrder.id, /^PM-[23456789ABCDEFGHJKLMNPQRSTUVWXYZ]{6}$/);
  assert.equal(pmSave.savedOrder.netTotalKHR, 900);

  const lineEv = parseSingleOrderLine('45-2000B', ABCD_POSTS, 'KHR', 4000, 'l2', undefined, 'CHANNEL', 'EV_1830');
  assert.ok(lineEv.line);

  const evSave = ledgerDataApi.saveOrder(state, '2026-12-06', 'EV_1830', {
    editingOrderId: null,
    buyer,
    paymentMode: 'CREDIT',
    lines: [lineEv.line],
  });
  state = evSave.nextState;
  assert.match(evSave.savedOrder.id, /^EV-[23456789ABCDEFGHJKLMNPQRSTUVWXYZ]{6}$/);
  assert.equal(evSave.savedOrder.netTotalKHR, 1800);

  const updatedLineEv = parseSingleOrderLine('45-3000B', ABCD_POSTS, 'KHR', 4000, 'l2', undefined, 'CHANNEL', 'EV_1830');
  assert.ok(updatedLineEv.line);

  const evEdit = ledgerDataApi.saveOrder(state, '2026-12-06', 'EV_1830', {
    editingOrderId: evSave.savedOrder.id,
    buyer,
    paymentMode: 'CREDIT',
    lines: [updatedLineEv.line],
    editReason: 'Increased stake before cutoff',
  });
  state = evEdit.nextState;
  assert.equal(evEdit.savedOrder.version, 2);
  assert.equal(evEdit.savedOrder.revisions.length, 1);
  assert.equal(evEdit.savedOrder.netTotalKHR, 2700);

  // Paid CASH orders are protected by financial guards; unpaid CREDIT orders void cleanly
  assert.throws(() => ledgerDataApi.voidOrder(state, pmSave.savedOrder.id, 'Customer cancelled'));

  const pmUnpaid = ledgerDataApi.saveOrder(state, '2026-12-06', 'PM_1630', {
    editingOrderId: null,
    buyer,
    paymentMode: 'CREDIT',
    lines: [linePm.line],
  });
  state = pmUnpaid.nextState;
  const voided = ledgerDataApi.voidOrder(state, pmUnpaid.savedOrder.id, 'Customer cancelled');
  assert.equal(voided.orders.find((o) => o.id === pmUnpaid.savedOrder.id)?.status, 'VOIDED');
  assert.throws(() => ledgerDataApi.voidOrder(voided, pmUnpaid.savedOrder.id, 'Duplicate void'));
});

test('selectDailyClosingReport matches selectCashflowSummary and selectSettlementSessionTotals exactly', () => {
  const buyer = makeBuyer({ discountPercent: 0 });
  let state = makeSnapshot();
  state = { ...state, buyers: [buyer] };

  const linePm = parseSingleOrderLine('21-1000A', ['A'], 'KHR', 4000, 'l1', undefined, 'CHANNEL', 'PM_1630');
  const lineEv = parseSingleOrderLine('45-500B', ['B'], 'KHR', 4000, 'l2', undefined, 'CHANNEL', 'EV_1830');
  assert.ok(linePm.line && lineEv.line);

  state = ledgerDataApi.saveOrder(state, '2026-12-06', 'PM_1630', {
    editingOrderId: null,
    buyer,
    paymentMode: 'CASH',
    lines: [linePm.line],
  }).nextState;

  state = ledgerDataApi.saveOrder(state, '2026-12-06', 'EV_1830', {
    editingOrderId: null,
    buyer,
    paymentMode: 'CREDIT',
    lines: [lineEv.line],
  }).nextState;

  const pmKey = getWindowKey('2026-12-06', 'PM_1630');
  const evKey = getWindowKey('2026-12-06', 'EV_1830');
  const pmResult: WindowReferenceRecord = {
    key: pmKey,
    date: '2026-12-06',
    session: 'PM_1630',
    posts: emptyMatrix('21', '999'),
    status: 'CONFIRMED',
  };
  const evResult: WindowReferenceRecord = {
    key: evKey,
    date: '2026-12-06',
    session: 'EV_1830',
    posts: emptyMatrix('00', '000'),
    status: 'CONFIRMED',
  };
  state = ledgerDataApi.saveWindowResult(state, pmResult);
  state = ledgerDataApi.saveWindowResult(state, evResult);

  // Record a credit payment so both FIFO preview and closing cash movements match
  state = ledgerDataApi.recordPayment(state, '2026-12-06', buyer, 200, 'COLLECT_CREDIT', 'Partial credit');

  const fifoPreview = selectCreditAllocationPreview(state.orders, state.payments, buyer.id, 300);
  assert.equal(fifoPreview.length, 1);
  assert.equal(fifoPreview[0].outstanding, 300);
  assert.equal(fifoPreview[0].allocated, 300);

  for (const scope of ['PM_1630', 'EV_1830', 'COMBINED'] as const) {
    const cashflow = selectCashflowSummary(
      state.orders,
      state.windowResults,
      '2026-12-06',
      scope,
      DEFAULT_LO_RULE_BY_SESSION
    );
    const closing = selectDailyClosingReport({
      selectedDate: '2026-12-06',
      scope,
      orders: state.orders,
      windowResults: state.windowResults,
      buyers: state.buyers,
      payments: state.payments,
      loRuleInput: DEFAULT_LO_RULE_BY_SESSION,
    });

    assert.deepEqual(closing.activeMetrics, cashflow.activeMetrics);
    assert.deepEqual(closing.pmMetrics, cashflow.pmMetrics);
    assert.deepEqual(closing.evMetrics, cashflow.evMetrics);
    assert.equal(closing.creditCollectedOnDateKHR, 200);
  }

  // Settlement screen total selector must match cashflow PM metrics
  const pmOrders = state.orders.filter((o) => o.date === '2026-12-06' && o.session === 'PM_1630');
  const pmSettlementSummary = settleSession(pmOrders, pmResult, DEFAULT_LO_RULE_BY_SESSION);
  const settlementTotals = selectSettlementSessionTotals(pmOrders, pmSettlementSummary);
  const pmCashflow = selectCashflowSummary(
    state.orders,
    state.windowResults,
    '2026-12-06',
    'PM_1630',
    DEFAULT_LO_RULE_BY_SESSION
  );

  assert.equal(settlementTotals.totalNetCollectedKHR, pmCashflow.activeMetrics.netCollectedKHR);
  assert.equal(settlementTotals.totalSettlementKHR, pmCashflow.activeMetrics.totalSettlementKHR);
  assert.equal(settlementTotals.netMarginKHR, pmCashflow.activeMetrics.netProfitKHR);
});

test('SyncQueueController tracks pending offline, failed retry, conflict halt, and synced states', async () => {
  const queue = new SyncQueueController();
  assert.equal(queue.getSnapshot().status, 'synced');

  // Offline queueing stays pending until back online
  queue.setOnline(false);
  let ranCount = 0;
  await queue.enqueue('save-1', 'Save state', async () => {
    ranCount += 1;
  });
  assert.equal(ranCount, 0);
  assert.equal(queue.getSnapshot().status, 'pending');
  assert.equal(queue.getSnapshot().pendingCount, 1);

  queue.setOnline(true);
  await new Promise((resolve) => setTimeout(resolve, 10));
  assert.equal(ranCount, 1);
  assert.equal(queue.getSnapshot().status, 'synced');
  assert.equal(queue.getSnapshot().pendingCount, 0);

  // Retryable write error marks failed and retains queued task for retry
  let shouldFail = true;
  await queue.enqueue('save-2', 'Save state', async () => {
    if (shouldFail) {
      throw new RepositoryStorageError('write', 'Temporary write failure');
    }
  });
  assert.equal(queue.getSnapshot().status, 'failed');
  assert.equal(queue.getSnapshot().pendingCount, 1);

  shouldFail = false;
  await queue.flush();
  assert.equal(queue.getSnapshot().status, 'synced');
  assert.equal(queue.getSnapshot().pendingCount, 0);

  // Conflict error enters fatalBlockingError state
  await queue.enqueue('save-3', 'Conflict check', async () => {
    throw new RepositoryStorageError('conflict', 'Updated in another tab');
  });
  assert.equal(queue.getSnapshot().status, 'failed');
  assert.equal(queue.getSnapshot().fatalBlockingError, true);
});

test('ledgerDataApi.saveOrder generates globally unique order IDs across different dates', () => {
  const buyer = makeBuyer();
  let state = makeSnapshot();
  const line = parseSingleOrderLine('21-1000A', ABCD_POSTS, 'KHR', 4000, 'l_cross', undefined, 'CHANNEL', 'PM_1630').line!;

  const day1 = ledgerDataApi.saveOrder(state, '2026-12-06', 'PM_1630', {
    editingOrderId: null,
    buyer,
    paymentMode: 'CASH',
    lines: [line],
  });
  state = day1.nextState;
  assert.match(day1.savedOrder.id, /^PM-[23456789ABCDEFGHJKLMNPQRSTUVWXYZ]{6}$/);

  const day2 = ledgerDataApi.saveOrder(state, '2026-12-07', 'PM_1630', {
    editingOrderId: null,
    buyer,
    paymentMode: 'CREDIT',
    lines: [line],
  });
  state = day2.nextState;
  assert.match(day2.savedOrder.id, /^PM-[23456789ABCDEFGHJKLMNPQRSTUVWXYZ]{6}$/);
  assert.notEqual(day2.savedOrder.id, day1.savedOrder.id);

  // Customer ledger across all dates must succeed without duplicate order ID errors
  const cashflow = selectCashflowSummary(
    state.orders,
    state.windowResults,
    '2026-12-07',
    'COMBINED',
    DEFAULT_LO_RULE_BY_SESSION
  );
  assert.equal(cashflow.activeMetrics.activeOrderCount, 1);
});

test('selectDailyClosingReport excludes reversed credit collections from daily totals', () => {
  const buyer = makeBuyer({ discountPercent: 0 });
  let state = makeSnapshot();
  state = { ...state, buyers: [buyer] };

  const line = parseSingleOrderLine('21-1000A', ['A'], 'KHR', 4000, 'l_rev', undefined, 'CHANNEL', 'PM_1630').line!;
  state = ledgerDataApi.saveOrder(state, '2026-12-06', 'PM_1630', {
    editingOrderId: null,
    buyer,
    paymentMode: 'CREDIT',
    lines: [line],
  }).nextState;

  state = ledgerDataApi.recordPayment(state, '2026-12-06', buyer, 500, 'COLLECT_CREDIT', 'Mistaken entry');
  const recordedId = state.payments[0].id;
  state = ledgerDataApi.reversePayment(state, recordedId, 'Entered wrong amount');

  const closing = selectDailyClosingReport({
    selectedDate: '2026-12-06',
    scope: 'COMBINED',
    orders: state.orders,
    windowResults: state.windowResults,
    buyers: state.buyers,
    payments: state.payments,
    loRuleInput: DEFAULT_LO_RULE_BY_SESSION,
  });
  assert.equal(closing.creditCollectedOnDateKHR, 0);
});

test('ledgerDataApi.saveOrder rejects empty line batches', () => {
  const buyer = makeBuyer();
  const state = makeSnapshot();
  assert.throws(
    () =>
      ledgerDataApi.saveOrder(state, '2026-12-06', 'PM_1630', {
        editingOrderId: null,
        buyer,
        paymentMode: 'CASH',
        lines: [],
      }),
    /At least one valid bet line/
  );
});
