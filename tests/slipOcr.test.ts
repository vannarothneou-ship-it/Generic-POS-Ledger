import test from 'node:test';
import assert from 'node:assert/strict';

import { normalizeOcrTextToShorthand } from '../src/utils/slipOcr.ts';

test('Slip OCR normalizer converts handwritten lottery formats into valid POS shorthand', () => {
  const messyOcr = [
    'Customer: Sokha',
    '213 × 100 B',
    '11 = 500 A',
    '888 - 5,000 BCD',
    'O7 - 2k A',
    '68 1000 ឡូ',
    '10~19 - 500 ABCD',
    'Random text without numbers',
  ].join('\n');

  const normalized = normalizeOcrTextToShorthand(messyOcr);
  const lines = normalized.split('\n');

  assert.deepEqual(lines, [
    '213x-100B',
    '11-500A',
    '888-5000BCD',
    '07-2000A',
    '68-1000 lo',
    '10~19-500ABCD',
  ]);
});
