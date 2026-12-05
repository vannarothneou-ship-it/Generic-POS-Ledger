import test from 'node:test';
import assert from 'node:assert/strict';

import {
  createEmptyRetailState,
  parseRetailBackup,
  RetailLocalStorageRepository,
  RetailPersistenceError,
  RETAIL_BACKUP_FORMAT,
  RETAIL_STORAGE_KEY,
  serializeRetailBackup,
  validateRetailState,
  type RetailStorage,
} from '../src/retail/persistence.ts';
import type { RetailProduct, RetailSale } from '../src/retail/types.ts';

function createMemoryStorage(initial: Record<string, string> = {}) {
  const values = new Map(Object.entries(initial));
  const calls: string[] = [];
  const storage: RetailStorage = {
    getItem(key) {
      calls.push(`get:${key}`);
      return values.get(key) ?? null;
    },
    setItem(key, value) {
      calls.push(`set:${key}`);
      values.set(key, value);
    },
  };
  return { storage, values, calls };
}

const product: RetailProduct = {
  id: 'product-1',
  sku: 'SKU-001',
  name: 'Demo notebook',
  unit: 'pcs',
  currency: 'KHR',
  unitPriceMinor: 5000,
  status: 'ACTIVE',
  createdAt: '2026-12-05T08:00:00.000Z',
  updatedAt: '2026-12-05T08:00:00.000Z',
};

const sale: RetailSale = {
  id: 'sale-1',
  saleNumber: 'S-0001',
  currency: 'KHR',
  lines: [{
    id: 'line-1',
    productId: product.id,
    sku: product.sku,
    description: product.name,
    quantity: 2,
    unitPriceMinor: 5000,
    lineTotalMinor: 10000,
  }],
  subtotalMinor: 10000,
  discountMinor: 0,
  taxMinor: 0,
  totalMinor: 10000,
  status: 'COMPLETED',
  createdAt: '2026-12-05T08:01:00.000Z',
  updatedAt: '2026-12-05T08:01:00.000Z',
};

test('Retail persistence starts empty without touching the legacy storage key', () => {
  const legacyRaw = JSON.stringify({ legacy: 'preserve exactly' });
  const { storage, values, calls } = createMemoryStorage({ generic_pos_pro_v2: legacyRaw });
  const repository = new RetailLocalStorageRepository(storage);

  const state = repository.loadState();

  assert.deepEqual(state, createEmptyRetailState());
  assert.equal(values.get('generic_pos_pro_v2'), legacyRaw);
  assert.deepEqual(calls, [`get:${RETAIL_STORAGE_KEY}`]);
  assert.equal(values.has(RETAIL_STORAGE_KEY), false);
});

test('Retail persistence saves and reloads versioned retail state', () => {
  const { storage, values } = createMemoryStorage();
  const repository = new RetailLocalStorageRepository(storage);
  repository.loadState();
  const state = { ...createEmptyRetailState(), products: [product], sales: [sale] };

  repository.saveState(state);
  const persisted = JSON.parse(values.get(RETAIL_STORAGE_KEY)!);
  assert.equal(persisted.schemaVersion, 1);
  assert.equal(persisted.revision, 1);
  assert.deepEqual(new RetailLocalStorageRepository(storage).loadState(), state);
});

test('Retail persistence rejects unsupported versions and preserves the raw value', () => {
  const raw = JSON.stringify({ schemaVersion: 99, revision: 1, state: createEmptyRetailState() });
  const { storage, values } = createMemoryStorage({ [RETAIL_STORAGE_KEY]: raw });
  assert.throws(
    () => new RetailLocalStorageRepository(storage).loadState(),
    (error: unknown) => error instanceof RetailPersistenceError && error.operation === 'validate'
  );
  assert.equal(values.get(RETAIL_STORAGE_KEY), raw);
});

test('Retail persistence rejects orphaned sale lines and payments', () => {
  const state = { ...createEmptyRetailState(), sales: [sale] };
  assert.throws(() => validateRetailState(state), /missing product/);

  const withProduct = { ...state, products: [product], payments: [{
    id: 'payment-1',
    saleId: 'missing-sale',
    method: 'CASH' as const,
    currency: 'KHR' as const,
    amountMinor: 100,
    createdAt: '2026-12-05T08:02:00.000Z',
  }] };
  assert.throws(() => validateRetailState(withProduct), /missing sale/);
});

test('Retail persistence rejects overpayment and duplicate open register sessions', () => {
  const payment = {
    id: 'payment-1',
    saleId: sale.id,
    method: 'CASH' as const,
    currency: 'KHR' as const,
    amountMinor: 10001,
    createdAt: '2026-12-05T08:02:00.000Z',
  };
  const state = { ...createEmptyRetailState(), products: [product], sales: [sale], payments: [payment] };
  assert.throws(() => validateRetailState(state), /Payments exceed/);

  const openSession = {
    id: 'register-session-1',
    registerId: 'front-counter',
    openedBy: 'operator-1',
    openedAt: '2026-12-05T08:00:00.000Z',
    openingCashKHR: 50000,
    status: 'OPEN' as const,
  };
  assert.throws(
    () => validateRetailState({
      ...createEmptyRetailState(),
      registerSessions: [openSession, { ...openSession, id: 'register-session-2' }],
    }),
    /already has an open session/
  );
});

test('Retail backup round-trips the current retail schema', () => {
  const state = { ...createEmptyRetailState(), products: [product], sales: [sale] };
  const raw = serializeRetailBackup(state, '2026-12-05T08:05:00.000Z');
  const parsed = parseRetailBackup(raw);

  assert.equal(parsed.format, RETAIL_BACKUP_FORMAT);
  assert.equal(parsed.version, 1);
  assert.deepEqual(parsed.state, state);
});

test('Retail backup rejects invalid JSON, wrong format, and malformed state', () => {
  assert.throws(() => parseRetailBackup('{broken'), /not valid JSON/);
  assert.throws(() => parseRetailBackup(JSON.stringify({
    format: 'generic-pos-ledger-backup',
    version: 2,
    exportedAt: '2026-12-05T08:00:00.000Z',
    state: createEmptyRetailState(),
  })), /unsupported/);
  assert.throws(() => serializeRetailBackup({ ...createEmptyRetailState(), products: [{ ...product, unitPriceMinor: -1 }] }), /Unit price/);
});

test('Retail restore validates before writing and advances the storage revision', () => {
  const { storage, values } = createMemoryStorage();
  const repository = new RetailLocalStorageRepository(storage);
  repository.loadState();
  repository.saveState(createEmptyRetailState());

  const state = { ...createEmptyRetailState(), products: [product], sales: [sale] };
  const backup = serializeRetailBackup(state, '2026-12-05T08:05:00.000Z');
  const restored = repository.restoreBackup(backup);

  assert.deepEqual(restored, state);
  assert.equal(JSON.parse(values.get(RETAIL_STORAGE_KEY)!).revision, 2);

  const before = values.get(RETAIL_STORAGE_KEY);
  assert.throws(() => repository.restoreBackup('{invalid'));
  assert.equal(values.get(RETAIL_STORAGE_KEY), before);
});

test('Retail persistence detects stale writers rather than overwriting newer data', () => {
  const { storage, values } = createMemoryStorage();
  const first = new RetailLocalStorageRepository(storage);
  const second = new RetailLocalStorageRepository(storage);
  const firstState = first.loadState();
  const secondState = second.loadState();

  first.saveState({ ...firstState, products: [product] });
  assert.throws(
    () => second.saveState(secondState),
    (error: unknown) => error instanceof RetailPersistenceError && error.operation === 'conflict'
  );
  assert.equal(JSON.parse(values.get(RETAIL_STORAGE_KEY)!).state.products[0].id, product.id);
});
