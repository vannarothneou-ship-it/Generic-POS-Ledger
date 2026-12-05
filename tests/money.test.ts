import test from 'node:test';
import assert from 'node:assert/strict';

import {
  addKHR,
  calculateDiscountKHR,
  calculateLineGrossKHR,
  convertToKHR,
  multiplyKHR,
  roundKHR,
  subtractKHR,
  sumKHR,
} from '../src/utils/money.ts';

test('Money: rounds KHR to whole riel using the established rounding rule', () => {
  assert.equal(roundKHR(10.4), 10);
  assert.equal(roundKHR(10.5), 11);
  assert.equal(roundKHR(-10.5), -10);
});

test('Money: sums and subtracts KHR without floating-point drift', () => {
  assert.equal(addKHR(100, 200), 300);
  assert.equal(sumKHR([100, 200, 300]), 600);
  assert.equal(subtractKHR(1000, 250), 750);
});

test('Money: multiplies KHR and rounds only the final result', () => {
  assert.equal(multiplyKHR(500, 6, 80), 240000);
  assert.equal(multiplyKHR(1, 1.5), 2);
});

test('Money: computes percentage discounts consistently', () => {
  assert.equal(calculateDiscountKHR(9000, 20), 1800);
  assert.equal(calculateDiscountKHR(101, 50), 51);
  assert.throws(() => calculateDiscountKHR(100, 101), RangeError);
});

test('Money: converts USD and KHR to integer riel', () => {
  assert.equal(convertToKHR(2, 'USD', 4000), 8000);
  assert.equal(convertToKHR(500.4, 'KHR', 4000), 500);
  assert.equal(convertToKHR(1.25, 'USD', 4100), 5125);
  assert.throws(() => convertToKHR(1, 'USD', 0), RangeError);
});

test('Money: calculates line gross for numbers and selected slots', () => {
  assert.equal(calculateLineGrossKHR(6, 500, 2), 6000);
  assert.equal(calculateLineGrossKHR(10, 500, 4), 20000);
  assert.throws(() => calculateLineGrossKHR(-1, 500, 2), RangeError);
});

test('Money: rejects non-finite values and unsafe totals', () => {
  assert.throws(() => roundKHR(Number.NaN), RangeError);
  assert.throws(() => multiplyKHR(Number.MAX_SAFE_INTEGER, 2), RangeError);
  assert.throws(() => addKHR(Number.MAX_SAFE_INTEGER, 1), RangeError);
});
