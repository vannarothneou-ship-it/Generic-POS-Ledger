import test from 'node:test';
import assert from 'node:assert/strict';

import { calculateLineGrossKHR } from '../src/utils/money.ts';
import { parseInlineAmount, parseSingleOrderLine } from '../src/utils/parser.ts';
import { LocalStorageRepository, RepositoryStorageError } from '../src/services/repository.ts';
import { BatchOrder } from '../src/types/pos.ts';
import { allocateCreditPayment, PaymentAllocationError } from '../src/utils/paymentAllocation.ts';

test('Adversarial money: negative and non-finite unit rates are rejected even for zero-quantity lines', () => {
  assert.throws(() => calculateLineGrossKHR(0, -1, 1), RangeError);
  assert.throws(() => calculateLineGrossKHR(1, Number.NaN, 0), RangeError);
  assert.throws(() => calculateLineGrossKHR(1, Number.POSITIVE_INFINITY, 1), RangeError);
  assert.equal(calculateLineGrossKHR(0, 0, 1), 0);
});

test('Adversarial parser: rejects malformed thousands separators without changing the amount', () => {
  assert.equal(parseInlineAmount('1,2', 'KHR', 4000), null);
  assert.equal(parseInlineAmount('12,34,567', 'KHR', 4000), null);
  assert.equal(parseInlineAmount('1,000', 'KHR', 4000)?.originalAmount, 1000);
  assert.equal(parseInlineAmount('1,000.50 USD', 'KHR', 4000)?.originalAmount, 1000.5);

  const parsed = parseSingleOrderLine('12 1,2', ['A']);
  assert.equal(parsed.line, undefined);
  assert.ok(parsed.error);
});

test('Adversarial parser: unsafe converted totals and invalid exchange rates fail as parse errors', () => {
  assert.equal(parseInlineAmount('9007199254740992', 'KHR', 4000), null);
  assert.equal(parseInlineAmount('2$', 'KHR', Number.POSITIVE_INFINITY), null);

  const parsed = parseSingleOrderLine('12 2$', ['A'], 'KHR', Number.POSITIVE_INFINITY);
  assert.equal(parsed.line, undefined);
  assert.ok(parsed.error);
});

test('Adversarial persistence: malformed nested order structures are preserved and rejected', () => {
  const seed = {
    buyers: [],
    orders: [{ id: 'BROKEN', lines: null }],
    windowResults: {},
    payments: [],
    settings: {},
  };
  const raw = JSON.stringify(seed);
  const original = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
  const storage = {
    getItem: () => raw,
    setItem: () => assert.fail('invalid persisted state must not be overwritten'),
  } as unknown as Storage;

  Object.defineProperty(globalThis, 'localStorage', {
    configurable: true,
    value: storage,
  });

  try {
    assert.throws(
      () => new LocalStorageRepository().loadState(),
      (error: unknown) =>
        error instanceof RepositoryStorageError && error.operation === 'validate'
    );
  } finally {
    if (original) Object.defineProperty(globalThis, 'localStorage', original);
    else Reflect.deleteProperty(globalThis, 'localStorage');
  }
});

function creditOrder(patch: Partial<BatchOrder> = {}): BatchOrder {
  return {
    id: 'PM-9001',
    date: '2026-12-05',
    session: 'PM_1630',
    buyerId: 'buyer-1',
    buyerName: 'Test buyer',
    discountPercent: 0,
    rateFactorT2: 80,
    rateFactorT3: 700,
    paymentMode: 'CREDIT',
    lines: [],
    totalExpandedEntries: 1,
    grossTotalKHR: 1000,
    discountAmountKHR: 0,
    netTotalKHR: 1000,
    paidAmountKHR: 0,
    status: 'ACTIVE',
    version: 1,
    revisions: [],
    createdAt: '2026-12-05T01:00:00.000Z',
    updatedAt: '2026-12-05T01:00:00.000Z',
    ...patch,
  };
}

test('Adversarial allocation: refuses corrupt balances instead of silently treating them as settled', () => {
  const overpaid = creditOrder({ paidAmountKHR: 1200 });
  assert.throws(
    () => allocateCreditPayment([overpaid], 'buyer-1', 100),
    PaymentAllocationError
  );

  const negativeBalance = creditOrder({ netTotalKHR: -1 });
  assert.throws(
    () => allocateCreditPayment([negativeBalance], 'buyer-1', 100),
    PaymentAllocationError
  );
});

test('Adversarial allocation: refuses duplicate eligible order identifiers', () => {
  const first = creditOrder();
  const duplicate = creditOrder({ netTotalKHR: 2000 });
  assert.throws(
    () => allocateCreditPayment([first, duplicate], 'buyer-1', 100),
    PaymentAllocationError
  );
});
