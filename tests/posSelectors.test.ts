import test from 'node:test';
import assert from 'node:assert/strict';

import type { BatchOrder, BuyerProfile } from '../src/types/pos.ts';
import { filterBuyers, getBuyerSessionStats } from '../src/utils/posSelectors.ts';

const buyer: BuyerProfile = {
  id: 'BUY-01',
  name: 'Sokha Trading',
  phone: '012345678',
  role: 'AGENT',
  discountPercent: 0,
  rateFactorT2: 80,
  rateFactorT3: 700,
  defaultPaymentMode: 'CREDIT',
  allowCreditOverflow: false,
  sessionBudgetLimitKHR: 100_000,
  createdAt: '2026-01-01T00:00:00.000Z',
};

function order(
  id: string,
  buyerId: string,
  status: BatchOrder['status'],
  netTotalKHR: number
): Pick<BatchOrder, 'id' | 'buyerId' | 'status' | 'netTotalKHR'> {
  return { id, buyerId, status, netTotalKHR };
}

test('POS buyer search matches name, phone, ID, and role without changing empty-query order', () => {
  const buyers = [
    buyer,
    { ...buyer, id: 'BUY-02', name: 'Walk-in Customer', phone: undefined, role: 'WALK_IN' as const },
  ];

  assert.deepEqual(filterBuyers(buyers, ''), buyers);
  assert.deepEqual(filterBuyers(buyers, '  SOKHA '), [buyer]);
  assert.deepEqual(filterBuyers(buyers, '012345'), [buyer]);
  assert.deepEqual(filterBuyers(buyers, 'buy-01'), [buyer]);
  assert.deepEqual(filterBuyers(buyers, 'walk_in'), [buyers[1]]);
});

test('POS buyer budget excludes voided orders and the order being edited', () => {
  const stats = getBuyerSessionStats(
    buyer,
    [
      order('PM-0001', buyer.id, 'ACTIVE', 30_000),
      order('PM-0002', buyer.id, 'ACTIVE', 20_000),
      order('PM-0003', buyer.id, 'VOIDED', 90_000),
      order('PM-0004', 'OTHER', 'ACTIVE', 80_000),
    ],
    'PM-0002',
    60_000
  );

  assert.deepEqual(stats, {
    alreadySpentKHR: 30_000,
    limitKHR: 100_000,
    remainingBeforeDraftKHR: 70_000,
    projectedTotalKHR: 90_000,
    overByKHR: 0,
  });
});

test('POS buyer budget reports the projected overage and preserves unlimited-budget behavior', () => {
  const overLimit = getBuyerSessionStats(buyer, [order('PM-1', buyer.id, 'ACTIVE', 70_000)], null, 50_000);
  assert.equal(overLimit.overByKHR, 20_000);
  assert.equal(overLimit.remainingBeforeDraftKHR, 30_000);

  const unlimitedBuyer = { ...buyer, sessionBudgetLimitKHR: null };
  const unlimited = getBuyerSessionStats(unlimitedBuyer, [order('PM-2', buyer.id, 'ACTIVE', 10_000)], null, 5_000);
  assert.equal(unlimited.limitKHR, null);
  assert.equal(unlimited.remainingBeforeDraftKHR, Infinity);
  assert.equal(unlimited.projectedTotalKHR, 15_000);
  assert.equal(unlimited.overByKHR, 0);
});

test('POS buyer budget without a selected buyer retains the no-limit sentinel', () => {
  assert.deepEqual(getBuyerSessionStats(undefined, [], null, 25_000), {
    alreadySpentKHR: 0,
    limitKHR: null,
    remainingBeforeDraftKHR: Infinity,
    projectedTotalKHR: 0,
    overByKHR: 0,
  });
});
