import test from 'node:test';
import assert from 'node:assert/strict';

import { ABCD_POSTS } from '../src/types/pos.ts';
import { parseSingleOrderLine } from '../src/utils/parser.ts';
import {
  stepLineRate,
  toggleLineCurrency,
  toggleLinePost,
  toggleLineStandardMode,
  toggleLineStandardRegion,
} from '../src/utils/posLineEdits.ts';

function line(input = '21-500', id = 'LINE-01') {
  const parsed = parseSingleOrderLine(input, ABCD_POSTS, 'KHR', 4000, id);
  assert.ok(parsed.line, parsed.error);
  return parsed.line;
}

test('POS line post toggles preserve order, allocation mode, and unrelated line identity', () => {
  const first = line('21-500', 'LINE-01');
  const second = line('34-200', 'LINE-02');
  const removed = toggleLinePost([first, second], first.id, 'A', 4000);

  assert.deepEqual(removed[0].posts, ['B', 'C', 'D']);
  assert.equal(removed[0].allocationMode, 'CHANNEL');
  assert.equal(removed[1], second);

  const restored = toggleLinePost(removed, first.id, 'A', 4000);
  assert.deepEqual(restored[0].posts, ABCD_POSTS);
  assert.equal(restored[0].lineGrossKHR, first.lineGrossKHR);
});

test('POS line allocation mode switches retain previous channels and default standard region', () => {
  const original = line('21-500', 'LINE-01');
  const standard = toggleLineStandardMode([original], original.id, ['B', 'D'], 4000)[0];

  assert.equal(standard.allocationMode, 'STANDARD');
  assert.deepEqual(standard.posts, []);
  assert.deepEqual(standard.standardRegions, ['S1']);

  const channel = toggleLineStandardMode([standard], original.id, ['B', 'D'], 4000)[0];
  assert.equal(channel.allocationMode, 'CHANNEL');
  assert.deepEqual(channel.posts, ['B', 'D']);
  assert.equal(channel.standardRegions, undefined);
});

test('POS standard region toggle adds/removes regions but never removes the final region', () => {
  const original = line('68-500S', 'LINE-STD');
  const withSecond = toggleLineStandardRegion([original], original.id, 'S2', 4000)[0];
  assert.deepEqual(withSecond.standardRegions, ['S1', 'S2']);

  const backToOne = toggleLineStandardRegion([withSecond], original.id, 'S2', 4000)[0];
  assert.deepEqual(backToOne.standardRegions, ['S1']);

  const finalRegionGuard = toggleLineStandardRegion([backToOne], original.id, 'S1', 4000)[0];
  assert.equal(finalRegionGuard, backToOne);
  assert.deepEqual(finalRegionGuard.standardRegions, ['S1']);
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
