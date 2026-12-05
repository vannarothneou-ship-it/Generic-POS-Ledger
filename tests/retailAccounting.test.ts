import assert from 'node:assert/strict';
import test from 'node:test';
import type { Invoice } from '../src/types/retail';
import { buildSaleJournal, customerOutstanding, invoiceCost, invoiceSubtotal } from '../src/utils/retailAccounting';
import { calculateDiscountKHR, formatUSDFromKHR, usdToKHR } from '../src/utils/money';

const baseInvoice: Invoice = {
  id: 'INV-0001',
  createdAt: '2026-12-05T08:00:00.000Z',
  customerId: 'cus-001',
  customerName: 'Sokha Trading',
  lines: [
    { productId: 'prd-001', sku: 'DRK-001', name: 'Still Water', quantity: 2, unitPriceKHR: 2000, unitCostKHR: 1100 },
    { productId: 'prd-004', sku: 'FOD-002', name: 'Croissant', quantity: 1, unitPriceKHR: 8000, unitCostKHR: 4100 },
  ],
  subtotalKHR: 12000,
  discountKHR: 1200,
  totalKHR: 10800,
  paymentMethod: 'CASH',
  paidKHR: 10800,
};

test('invoice subtotal and cost use whole-riel arithmetic', () => {
  assert.equal(invoiceSubtotal(baseInvoice.lines), 12000);
  assert.equal(invoiceCost(baseInvoice.lines), 6300);
});

test('discount and currency conversion remain deterministic', () => {
  assert.equal(calculateDiscountKHR(12000, 10), 1200);
  assert.equal(usdToKHR(2.5), 10000);
  assert.equal(formatUSDFromKHR(10000), '$2.50');
});

test('cash sale journal balances and records the discount and inventory cost', () => {
  const entries = buildSaleJournal(baseInvoice);
  assert.equal(entries.reduce((sum, entry) => sum + entry.debitKHR, 0), 18300);
  assert.equal(entries.reduce((sum, entry) => sum + entry.creditKHR, 0), 18300);
  assert.ok(entries.some((entry) => entry.account === 'Cash' && entry.debitKHR === 10800));
  assert.ok(entries.some((entry) => entry.account === 'Sales Discounts' && entry.debitKHR === 1200));
});

test('credit balances are calculated per customer', () => {
  const creditInvoice = { ...baseInvoice, paymentMethod: 'CREDIT' as const, paidKHR: 0 };
  assert.equal(customerOutstanding([creditInvoice], 'cus-001'), 10800);
  assert.equal(customerOutstanding([baseInvoice], 'cus-001'), 0);
});
