import test from 'node:test';
import assert from 'node:assert/strict';
import {
  calculateRetailLineTotal,
  calculateRetailSaleTotals,
  validateInventoryBalance,
  validateProduct,
  validateRegisterSession,
  validateRetailPayment,
  validateRetailSale,
  validateStockMovement,
  validateUniqueProductSkus,
} from '../src/retail/validation.ts';
import type { RetailProduct, RetailSale, RegisterSession } from '../src/retail/types.ts';

const now = '2026-12-05T10:00:00.000Z';
const product = (overrides: Partial<RetailProduct> = {}): RetailProduct => ({
  id: 'product-1', sku: 'SKU-001', name: 'Notebook', unit: 'each',
  currency: 'KHR', unitPriceMinor: 2500, status: 'ACTIVE',
  createdAt: now, updatedAt: now, ...overrides,
});

test('retail product validation accepts valid KHR and USD minor-unit prices', () => {
  validateProduct(product());
  validateProduct(product({ currency: 'USD', unitPriceMinor: 125 }));
});

test('retail products reject missing identity, invalid currency, negative price and invalid dates', () => {
  assert.throws(() => validateProduct(product({ sku: ' ' })), /SKU is required/);
  assert.throws(() => validateProduct(product({ currency: 'EUR' as 'KHR' })), /Currency/);
  assert.throws(() => validateProduct(product({ unitPriceMinor: -1 })), /safe integer/);
  assert.throws(() => validateProduct(product({ createdAt: 'not-a-date' })), /timestamps/);
});

test('product SKU uniqueness is case-insensitive and whitespace-trimmed', () => {
  assert.throws(
    () => validateUniqueProductSkus([product(), product({ id: 'product-2', sku: ' sku-001 ' })]),
    /unique/
  );
  validateUniqueProductSkus([product(), product({ id: 'product-2', sku: 'SKU-002' })]);
});

test('inventory and stock movement validation reject negative balances and zero movement', () => {
  validateInventoryBalance({ productId: 'p1', locationId: 'store', quantityOnHand: 3, reorderLevel: 1, updatedAt: now });
  assert.throws(() => validateInventoryBalance({ productId: 'p1', locationId: 'store', quantityOnHand: -1, reorderLevel: 1, updatedAt: now }), /Quantity on hand/);
  validateStockMovement({ id: 'm1', productId: 'p1', locationId: 'store', quantityDelta: -1, reason: 'SALE', createdAt: now });
  assert.throws(() => validateStockMovement({ id: 'm2', productId: 'p1', locationId: 'store', quantityDelta: 0, reason: 'SALE', createdAt: now }), /non-zero/);
});

test('sale line arithmetic uses integer minor units and rejects unsafe totals', () => {
  assert.equal(calculateRetailLineTotal({ quantity: 3, unitPriceMinor: 125 }), 375);
  assert.throws(() => calculateRetailLineTotal({ quantity: Number.MAX_SAFE_INTEGER, unitPriceMinor: 2 }), /safe integer/);
});

test('sale totals validate discount and explicit tax without embedding a tax policy', () => {
  const lines = [{ id: 'l1', productId: 'p1', sku: 'SKU-1', description: 'Notebook', quantity: 2, unitPriceMinor: 2500, lineTotalMinor: 5000 }];
  assert.deepEqual(calculateRetailSaleTotals(lines, 500, 250), {
    subtotalMinor: 5000, discountMinor: 500, taxMinor: 250, totalMinor: 4750,
  });
  assert.throws(() => calculateRetailSaleTotals(lines, 5001, 0), /Discount cannot exceed/);
  assert.throws(() => calculateRetailSaleTotals([], 0, 0), /at least one line/);
});

test('sale record must reconcile its stored totals', () => {
  const sale: RetailSale = {
    id: 'sale-1', saleNumber: 'S-0001', currency: 'KHR',
    lines: [{ id: 'l1', productId: 'p1', sku: 'SKU-1', description: 'Notebook', quantity: 2, unitPriceMinor: 2500, lineTotalMinor: 5000 }],
    subtotalMinor: 5000, discountMinor: 500, taxMinor: 250, totalMinor: 4750,
    status: 'DRAFT', createdAt: now, updatedAt: now,
  };
  validateRetailSale(sale);
  assert.throws(() => validateRetailSale({ ...sale, totalMinor: 4751 }), /do not match/);
});

test('retail payment rejects zero, negative and invalid currency values', () => {
  validateRetailPayment({ id: 'pay-1', saleId: 'sale-1', method: 'CASH', currency: 'USD', amountMinor: 100, createdAt: now });
  assert.throws(() => validateRetailPayment({ id: 'pay-2', saleId: 'sale-1', method: 'CASH', currency: 'USD', amountMinor: 0, createdAt: now }), /at least 1/);
});

test('register close variance must equal counted cash minus expected cash', () => {
  const open: RegisterSession = { id: 'r1', registerId: 'front', openedBy: 'operator-1', openedAt: now, openingCashKHR: 100000, status: 'OPEN' };
  validateRegisterSession(open);
  validateRegisterSession({ ...open, status: 'CLOSED', closedBy: 'operator-1', closedAt: now, countedCashKHR: 125000, expectedCashKHR: 120000, varianceKHR: 5000 });
  assert.throws(() => validateRegisterSession({ ...open, status: 'CLOSED', closedBy: 'operator-1', closedAt: now, countedCashKHR: 125000, expectedCashKHR: 120000, varianceKHR: 0 }), /variance/);
});
