import test from 'node:test';
import assert from 'node:assert/strict';
import { createEmptyRetailState } from '../src/retail/persistence.ts';
import {
  adjustRetailStock,
  assertUniqueProductIdentifiers,
  createRetailProduct,
  normalizeSku,
  setRetailProductStatus,
  updateRetailProduct,
} from '../src/retail/catalogue.ts';
import type { RetailProduct } from '../src/retail/types.ts';

const draft = {
  sku: ' sku-001 ',
  name: 'Notebook',
  barcode: '123456789',
  categoryId: 'Stationery',
  unit: 'pcs',
  currency: 'KHR' as const,
  unitPriceMinor: 5000,
};
const product: RetailProduct = {
  id: 'product-1', sku: 'SKU-001', name: 'Notebook', barcode: '123456789',
  categoryId: 'Stationery', unit: 'pcs', currency: 'KHR', unitPriceMinor: 5000,
  status: 'ACTIVE', createdAt: '2026-12-05T00:00:00.000Z', updatedAt: '2026-12-05T00:00:00.000Z',
};

test('SKU normalization is case-insensitive and trims whitespace', () => {
  assert.equal(normalizeSku(' sku-001 '), 'SKU-001');
});

test('product creation normalizes identifiers and rejects duplicate SKU or barcode', () => {
  const created = createRetailProduct(createEmptyRetailState(), draft, 'product-1', '2026-12-05T00:00:00.000Z');
  assert.equal(created.products[0].sku, 'SKU-001');
  assert.throws(() => createRetailProduct(created, { ...draft, name: 'Another' }, 'product-2'), /SKU/);
  assert.throws(() => createRetailProduct(created, { ...draft, sku: 'SKU-002' }, 'product-2'), /barcode/);
});

test('product update preserves creation time and rejects duplicate identifiers', () => {
  const state = { ...createEmptyRetailState(), products: [product, { ...product, id: 'product-2', sku: 'SKU-002', barcode: '987654321' }] };
  const updated = updateRetailProduct(state, 'product-1', { ...draft, sku: 'NEW-001', barcode: '111111111' }, '2026-12-06T00:00:00.000Z');
  assert.equal(updated.products[0].createdAt, product.createdAt);
  assert.equal(updated.products[0].sku, 'NEW-001');
  assert.throws(() => updateRetailProduct(state, 'product-1', { ...draft, sku: 'SKU-002' }), /SKU/);
});

test('archiving preserves product and inventory references', () => {
  const state = { ...createEmptyRetailState(), products: [product], inventory: [{ productId: product.id, locationId: 'main', quantityOnHand: 7, reorderLevel: 2, updatedAt: product.createdAt }] };
  const archived = setRetailProductStatus(state, product.id, 'ARCHIVED');
  assert.equal(archived.products[0].status, 'ARCHIVED');
  assert.equal(archived.inventory[0].quantityOnHand, 7);
});

test('stock adjustments append movement and update the location balance', () => {
  const state = { ...createEmptyRetailState(), products: [product] };
  const received = adjustRetailStock(state, { productId: product.id, locationId: 'main', quantityDelta: 10, note: 'Opening count' }, 'move-1', '2026-12-05T00:00:00.000Z');
  assert.equal(received.inventory[0].quantityOnHand, 10);
  assert.equal(received.stockMovements.length, 1);
  const removed = adjustRetailStock(received, { productId: product.id, locationId: 'main', quantityDelta: -3 }, 'move-2');
  assert.equal(removed.inventory[0].quantityOnHand, 7);
  assert.equal(removed.stockMovements.length, 2);
});

test('stock adjustments reject negative balances, zero changes and archived products', () => {
  const state = { ...createEmptyRetailState(), products: [product] };
  assert.throws(() => adjustRetailStock(state, { productId: product.id, locationId: 'main', quantityDelta: -1 }, 'move-1'), /negative/);
  assert.throws(() => adjustRetailStock(state, { productId: product.id, locationId: 'main', quantityDelta: 0 }, 'move-1'), /non-zero/);
  const archived = setRetailProductStatus(state, product.id, 'ARCHIVED');
  assert.throws(() => adjustRetailStock(archived, { productId: product.id, locationId: 'main', quantityDelta: 1 }, 'move-2'), /Archived/);
});

test('unique identifier helper ignores the record being edited', () => {
  assertUniqueProductIdentifiers([product], { sku: product.sku, barcode: product.barcode }, product.id);
});
