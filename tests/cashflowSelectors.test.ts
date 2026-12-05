import test from 'node:test';
import assert from 'node:assert/strict';

import type { BatchOrder, OrderLine } from '../src/types/pos.ts';
import { ABCD_POSTS } from '../src/types/pos.ts';
import { parseSingleOrderLine } from '../src/utils/parser.ts';
import { getCashflowBreakdown } from '../src/utils/cashflowSelectors.ts';

const selectedDate = '2026-12-05';

function parsedLine(input: string, id: string): OrderLine {
  const result = parseSingleOrderLine(input, ABCD_POSTS, 'KHR', 4000, id);
  assert.ok(result.line, result.error);
  return result.line;
}

function order(
  id: string,
  session: BatchOrder['session'],
  lines: OrderLine[],
  status: BatchOrder['status'] = 'ACTIVE',
  date = selectedDate
): Pick<BatchOrder, 'date' | 'session' | 'status' | 'lines'> {
  return { date, session, status, lines };
}

test('cashflow breakdown scopes active orders by selected date and session', () => {
  const pm = order('PM-1', 'PM_1630', [parsedLine('21-500', 'PM-L1')]);
  const ev = order('EV-1', 'EV_1830', [parsedLine('34-700', 'EV-L1')]);
  const otherDate = order('OLD-1', 'PM_1630', [parsedLine('56-900', 'OLD-L1')], 'ACTIVE', '2026-12-04');
  const voided = order('VOID-1', 'PM_1630', [parsedLine('78-1000', 'VOID-L1')], 'VOIDED');

  const pmResult = getCashflowBreakdown([pm, ev, otherDate, voided], selectedDate, 'PM_1630');
  const evResult = getCashflowBreakdown([pm, ev, otherDate, voided], selectedDate, 'EV_1830');
  const combined = getCashflowBreakdown([pm, ev, otherDate, voided], selectedDate, 'COMBINED');

  assert.equal(pmResult.total, pmResult.grossT2 + pmResult.grossT3);
  assert.equal(evResult.total, evResult.grossT2 + evResult.grossT3);
  assert.equal(combined.total, pmResult.total + evResult.total);
});

test('cashflow breakdown counts channel gross per selected post and standard gross separately', () => {
  const channelLine = parsedLine('21-500', 'CHANNEL-L1');
  const standardLine = {
    ...parsedLine('68-600S', 'STANDARD-L1'),
    allocationMode: 'STANDARD' as const,
    posts: [],
  };
  const result = getCashflowBreakdown(
    [order('PM-1', 'PM_1630', [channelLine, standardLine])],
    selectedDate,
    'COMBINED'
  );

  const expectedChannelGross = channelLine.expandedNumbers.length * channelLine.unitRateKHR;
  for (const post of channelLine.posts) assert.equal(result.byPost[post], expectedChannelGross);
  assert.equal(result.standardVolumeKHR, standardLine.lineGrossKHR);
  assert.equal(result.total, channelLine.lineGrossKHR + standardLine.lineGrossKHR);
});

test('cashflow breakdown initializes every channel and preserves tier totals', () => {
  const line = parsedLine('21-500', 'T2-L1');
  const result = getCashflowBreakdown(
    [order('PM-1', 'PM_1630', [line])],
    selectedDate,
    'COMBINED'
  );

  assert.equal(result.grossT2, line.lineGrossKHR);
  assert.equal(result.grossT3, 0);
  assert.equal(result.total, line.lineGrossKHR);
  assert.equal(result.byPost.HO, 0);
  assert.equal(result.byPost.F, 0);
});
