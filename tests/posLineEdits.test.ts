import test from 'node:test';
import assert from 'node:assert/strict';

import { ABCD_POSTS } from '../src/types/pos.ts';
import { parseSingleOrderLine } from '../src/utils/parser.ts';
import {
  stepLineRate,
  toggleLineCurrency,
  toggleLineLoMode,
  toggleLinePost,
} from '../src/utils/posLineEdits.ts';

function line(input = '21-500', id = 'LINE-01') {
  const parsed = parseSingleOrderLine(input, ABCD_POSTS, 'KHR', 4000, id);
  assert.ok(parsed.line, parsed.error);
  return parsed.line;
}

test('POS line post toggles preserve canonical order, allocation mode, and unrelated line identity', () => {
  const first = line('21-500', 'LINE-01');
  const second = line('34-200', 'LINE-02');
  const removed = toggleLinePost([first, second], first.id, 'A', 4000);

  assert.deepEqual(removed[0].posts, ['B', 'C', 'D']);
  assert.equal(removed[0].allocationMode, 'CHANNEL');
  assert.equal(removed[1], second);

  const withHo = toggleLinePost(removed, first.id, 'ហូ', 4000);
  assert.deepEqual(withHo[0].posts, ['ហូ', 'B', 'C', 'D']);

  const restored = toggleLinePost(removed, first.id, 'A', 4000);
  assert.deepEqual(restored[0].posts, ABCD_POSTS);
  assert.equal(restored[0].lineGrossKHR, first.lineGrossKHR);
});

test('POS line allocation mode switches retain previous channels and default Lo (ឡូ) to S1', () => {
  const original = line('21-500', 'LINE-01');
  const loLine = toggleLineLoMode([original], original.id, ['B', 'D'], 4000)[0];

  assert.equal(loLine.allocationMode, 'LO');
  assert.deepEqual(loLine.posts, []);
  assert.deepEqual(loLine.loRegions, ['S1']);

  const channel = toggleLineLoMode([loLine], original.id, ['B', 'D'], 4000)[0];
  assert.equal(channel.allocationMode, 'CHANNEL');
  assert.deepEqual(channel.posts, ['B', 'D']);
  assert.equal(channel.loRegions, undefined);

  const parsedLo = line('68-500lo', 'LINE-LO');
  assert.equal(parsedLo.allocationMode, 'LO');
  assert.deepEqual(parsedLo.loRegions, ['S1']);
});

test('POS line rate stepping preserves the established KHR thresholds and USD cent step', () => {
  const khr = line('21-1000', 'LINE-KHR');
  assert.equal(stepLineRate([khr], khr.id, -1, 4000)[0].originalAmount, 900);
  assert.equal(stepLineRate([khr], khr.id, 1, 4000)[0].originalAmount, 1500);

  const high = line('21-10000', 'LINE-HIGH');
  assert.equal(stepLineRate([high], high.id, 1, 4000)[0].originalAmount, 11000);

  const usd = line('21-2$', 'LINE-USD');
  assert.equal(stepLineRate([usd], usd.id, 1, 4000)[0].originalAmount, 3);
  assert.equal(stepLineRate([usd], usd.id, -1, 4000)[0].originalAmount, 1);
});

test('POS line currency toggle preserves the existing rounded KHR/USD conversion', () => {
  const khr = line('21-4000', 'LINE-KHR');
  const usd = toggleLineCurrency([khr], khr.id, 4000)[0];
  assert.equal(usd.currency, 'USD');
  assert.equal(usd.originalAmount, 1);
  assert.equal(usd.exchangeRateKHRPerUSD, 4000);

  const backToKhr = toggleLineCurrency([usd], usd.id, 4000)[0];
  assert.equal(backToKhr.currency, 'KHR');
  assert.equal(backToKhr.originalAmount, 4000);
});
