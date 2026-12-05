import test, { afterEach, beforeEach } from 'node:test';
import assert from 'node:assert/strict';

import { LocalStorageRepository, RepositoryStorageError, STORAGE_KEY } from '../src/services/repository.ts';
import { createSeedDataset, DEFAULT_SETTINGS } from '../src/data/seedData.ts';
import { LedgerPayment } from '../src/types/pos.ts';

type StorageBehavior = {
  value: string | null;
  failWrite?: boolean;
};

function installStorage(behavior: StorageBehavior): void {
  Object.defineProperty(globalThis, 'localStorage', {
    configurable: true,
    value: {
      get length() { return behavior.value === null ? 0 : 1; },
      clear() { behavior.value = null; },
      getItem(key: string) { return key === STORAGE_KEY ? behavior.value : null; },
      key(index: number) { return index === 0 && behavior.value !== null ? STORAGE_KEY : null; },
      removeItem(key: string) { if (key === STORAGE_KEY) behavior.value = null; },
      setItem(key: string, value: string) {
        if (behavior.failWrite) throw new Error('simulated quota failure');
        if (key === STORAGE_KEY) behavior.value = value;
      },
    } as Storage,
  });
}

let storageDescriptor: PropertyDescriptor | undefined;

beforeEach(() => {
  storageDescriptor = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
});

afterEach(() => {
  if (storageDescriptor) Object.defineProperty(globalThis, 'localStorage', storageDescriptor);
  else Reflect.deleteProperty(globalThis, 'localStorage');
});

function addCollectedCredit(snapshot: ReturnType<LocalStorageRepository['loadState']>) {
  const source = snapshot.orders[0];
  assert.ok(source, 'seed dataset must provide an order fixture');
  const order = {
    ...source,
    id: 'PM-PERSIST-ORDER-1',
    paymentMode: 'CREDIT' as const,
    paidAmountKHR: 500,
  };
  const payment: LedgerPayment = {
    id: 'pay-persist-1',
    date: order.date,
    buyerId: order.buyerId,
    buyerName: order.buyerName,
    amountKHR: 500,
    direction: 'COLLECT_CREDIT',
    allocations: [{ orderId: order.id, amountKHR: 500 }],
    note: 'Persistence integration fixture',
    createdAt: '2026-12-05T07:00:00.000Z',
  };
  return {
    ...snapshot,
    orders: [order, ...snapshot.orders],
    payments: [payment, ...snapshot.payments],
    settings: { ...snapshot.settings },
  };
}

test('POS persistence: order and its allocated payment survive one snapshot commit and reload', async () => {
  const behavior: StorageBehavior = { value: null };
  installStorage(behavior);

  const writer = new LocalStorageRepository();
  const initial = writer.loadState();
  const updated = addCollectedCredit(initial);
  await writer.saveState(updated);

  const reloaded = new LocalStorageRepository().loadState();
  const persistedOrder = reloaded.orders.find((order) => order.id === 'PM-PERSIST-ORDER-1');
  const persistedPayment = reloaded.payments.find((payment) => payment.id === 'pay-persist-1');

  assert.ok(persistedOrder, 'the order must be present after reload');
  assert.ok(persistedPayment, 'the payment event must be present after reload');
  assert.equal(persistedOrder.paidAmountKHR, 500);
  assert.deepEqual(persistedPayment.allocations, [{ orderId: persistedOrder.id, amountKHR: 500 }]);
  assert.equal(persistedPayment.buyerId, persistedOrder.buyerId);
});

test('POS persistence: failed commit preserves the previous order/payment snapshot without a partial write', async () => {
  const behavior: StorageBehavior = { value: null };
  installStorage(behavior);

  const writer = new LocalStorageRepository();
  const initial = writer.loadState();
  const previousRaw = behavior.value;
  const updated = addCollectedCredit(initial);

  behavior.failWrite = true;
  await assert.rejects(
    () => writer.saveState(updated),
    (error: unknown) => error instanceof RepositoryStorageError && error.operation === 'write'
  );
  assert.equal(behavior.value, previousRaw, 'failed single-key commit must preserve the prior snapshot');

  behavior.failWrite = false;
  await writer.saveState(updated);
  const reloaded = new LocalStorageRepository().loadState();
  assert.ok(reloaded.orders.some((order) => order.id === 'PM-PERSIST-ORDER-1'));
  assert.ok(reloaded.payments.some((payment) => payment.id === 'pay-persist-1'));
});

test('POS persistence: order and payment cannot be split across separate persisted revisions', async () => {
  const behavior: StorageBehavior = { value: null };
  installStorage(behavior);

  const writer = new LocalStorageRepository();
  const initial = writer.loadState();
  const updated = addCollectedCredit(initial);
  await writer.saveState(updated);

  const persisted = JSON.parse(behavior.value!);
  assert.equal(persisted.orders.some((order: { id: string }) => order.id === 'PM-PERSIST-ORDER-1'), true);
  assert.equal(persisted.payments.some((payment: { id: string }) => payment.id === 'pay-persist-1'), true);
  assert.equal(persisted._revision, 2);
});
