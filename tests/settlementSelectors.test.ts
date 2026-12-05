import test from 'node:test';
import assert from 'node:assert/strict';

import type { ChannelMatrixMap, RegionCycleColumn } from '../src/types/pos.ts';
import {
  createEmptyChannelMatrixMap,
  createEmptyRegions,
  derivePostsFromRegions,
} from '../src/utils/settlementEngine.ts';
import {
  hasRegionReferenceData,
  resolveEffectivePosts,
} from '../src/utils/settlementSelectors.ts';

test('region reference data requires at least two digits in a region tier', () => {
  const regions = createEmptyRegions('PM_1630');
  const s1 = regions.S1 as RegionCycleColumn;
  s1.tiers.tier1![0] = 'x1';
  assert.equal(hasRegionReferenceData(['S1', 'S2', 'S3'], regions), false);

  s1.tiers.tier1![0] = 'x12';
  assert.equal(hasRegionReferenceData(['S1', 'S2', 'S3'], regions), true);
});

test('effective posts preserve legacy values and apply only explicit overrides', () => {
  const legacy: ChannelMatrixMap = createEmptyChannelMatrixMap();
  legacy.HO = { twoDigit: '12', threeDigit: '312' };
  legacy.A = { twoDigit: '34', threeDigit: '934' };
  const overrides = { A: { twoDigit: '56', threeDigit: '' } };

  const result = resolveEffectivePosts(
    false,
    {},
    'PM_1630',
    overrides,
    legacy
  );

  assert.deepEqual(result.HO, legacy.HO);
  assert.deepEqual(result.A, overrides.A);
  assert.deepEqual(legacy.A, { twoDigit: '34', threeDigit: '934' });
  assert.equal(result.B.twoDigit, '');
});

test('region-derived references take precedence over the legacy fallback', () => {
  const regions = createEmptyRegions('PM_1630');
  const s1 = regions.S1 as RegionCycleColumn;
  s1.tiers.tier1![0] = '123';
  const legacy = createEmptyChannelMatrixMap();
  legacy.HO = { twoDigit: '99', threeDigit: '999' };

  const result = resolveEffectivePosts(
    true,
    regions,
    'PM_1630',
    {},
    legacy
  );

  assert.deepEqual(result, derivePostsFromRegions(regions, 'PM_1630'));
  assert.deepEqual(result.HO, { twoDigit: '23', threeDigit: '123' });
});

test('without region data or legacy values, references derive from current overrides', () => {
  const overrides = { HO: { twoDigit: '07', threeDigit: '007' } };
  const result = resolveEffectivePosts(false, {}, 'PM_1630', overrides, null);
  assert.deepEqual(result.HO, overrides.HO);
  assert.equal(result.A.twoDigit, '');
});
