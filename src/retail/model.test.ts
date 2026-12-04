import test from 'node:test';
import assert from 'node:assert/strict';
import { applySale, calculateSale, seedRetailState, type CartLine } from './model';

test('calculates a valid sale and change using integer minor units', () => {
  const sale = calculateSale(seedRetailState, [{ productId: 'p-001', quantity: 2 }], 'KHR', 12000, 1000);
  assert.equal(sale.subtotalMinor, 10000);
  assert.equal(sale.totalMinor, 9000);
  assert.equal(sale.changeMinor, 3000);
});

test('rejects zero, fractional, and excessive quantities', () => {
  for (const quantity of [0, -1, 1.5, 31]) {
    assert.throws(() => calculateSale(seedRetailState, [{ productId: 'p-001', quantity }], 'KHR', 100000));
  }
});

test('rejects mixed currencies and underpayment', () => {
  assert.throws(() => calculateSale(seedRetailState, [{ productId: 'p-001', quantity: 1 }, { productId: 'p-004', quantity: 1 }], 'KHR', 100000));
  assert.throws(() => calculateSale(seedRetailState, [{ productId: 'p-001', quantity: 1 }], 'KHR', 1));
});

test('rejects duplicate product lines and excessive discount', () => {
  const duplicate: CartLine[] = [{ productId: 'p-001', quantity: 1 }, { productId: 'p-001', quantity: 1 }];
  assert.throws(() => calculateSale(seedRetailState, duplicate, 'KHR', 10000));
  assert.throws(() => calculateSale(seedRetailState, [{ productId: 'p-001', quantity: 1 }], 'KHR', 10000, 5001));
});

test('decrements stock and records the sale', () => {
  const sale = calculateSale(seedRetailState, [{ productId: 'p-001', quantity: 3 }], 'KHR', 15000);
  const next = applySale(seedRetailState, sale);
  assert.equal(next.products.find((product) => product.id === 'p-001')?.stock, 27);
  assert.equal(next.sales[0].id, sale.id);
});
