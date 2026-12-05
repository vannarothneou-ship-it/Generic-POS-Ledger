import test from 'node:test';
import assert from 'node:assert/strict';

import { parseSingleOrderLine, recalcLineSubtotal } from '../src/utils/parser.ts';

test('USD order lines retain the exchange rate used to calculate their KHR amount', () => {
  const parsed = parseSingleOrderLine('213 2$', ['A'], 'KHR', 4100, 'fx-test');
  assert.ok(parsed.line);
  assert.equal(parsed.line.currency, 'USD');
  assert.equal(parsed.line.exchangeRateKHRPerUSD, 4100);
  assert.equal(parsed.line.unitRateKHR, 8200);
});

test('recalculating a USD line records the newly applied exchange rate', () => {
  const parsed = parseSingleOrderLine('213 2$', ['A'], 'KHR', 4100, 'fx-test');
  assert.ok(parsed.line);
  const recalculated = recalcLineSubtotal(parsed.line, 4200);

  assert.equal(recalculated.exchangeRateKHRPerUSD, 4200);
  assert.equal(recalculated.unitRateKHR, 8400);
});

test('KHR order lines do not carry an irrelevant USD exchange-rate snapshot', () => {
  const parsed = parseSingleOrderLine('213 500៛', ['A'], 'KHR', 4100, 'fx-test');
  assert.ok(parsed.line);
  assert.equal(parsed.line.currency, 'KHR');
  assert.equal(parsed.line.exchangeRateKHRPerUSD, undefined);
});
