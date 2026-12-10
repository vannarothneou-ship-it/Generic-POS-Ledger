import test from 'node:test';
import assert from 'node:assert/strict';
import {
  ABCD_POSTS,
  getSessionGameMode,
  getSessionPosts,
  isLoAllowedInSession,
  isPostAllowedInSession,
  KPOZ_POSTS,
  PM_POSTS,
  VN_EXTENDED_POSTS,
} from '../src/types/pos';
import { parseSingleOrderLine } from '../src/utils/parser';
import { derivePostsFromRegions } from '../src/utils/settlementEngine';

test('VN K/P/O/Z extraction: O derives from A.3D, Z derives from Lo 1 (G.6 #1), K derives from G.1', () => {
  const derived = derivePostsFromRegions(
    {
      S1: {
        id: 'S1',
        name: 'Thinhnam',
        tiers: {
          tier8: ['91'],
          tier7: ['473'],
          tier6: ['1687', '5008', '8768'],
          tier1: ['66054'],
          primary: ['439050'],
        },
      },
      S2: {
        id: 'S2',
        name: 'S2',
        tiers: {
          tier8: ['49'],
          tier7: ['844'],
          tier1: ['12357'],
        },
      },
    },
    'VN_1430'
  );

  // Verified against user screenshot (05:30 PM / 12:30 PM / 09:30 AM):
  // A = 91 - 473 => O = 73 - 473
  assert.deepEqual(derived.A, { twoDigit: '91', threeDigit: '473' });
  assert.deepEqual(derived.O, { twoDigit: '73', threeDigit: '473' });

  // Lo 1 = 1687 => Z = 87 - 687
  assert.deepEqual(derived.Z, { twoDigit: '87', threeDigit: '687' });

  // K from S2 G.1 = 12357 => K = 57 - 357 (2D = last 2 of 3D)
  assert.deepEqual(derived.K, { twoDigit: '57', threeDigit: '357' });
});

test('VN K/P/O/Z shorthand parsing: KPOZ and ALL11 work on daytime VN, excluded on 6:30 PM & Khmer', () => {
  const kpoz = parseSingleOrderLine('11-500 KPOZ', PM_POSTS, 'KHR', 4000, 'PM_1630');
  assert.equal(kpoz.error, undefined);
  assert.deepEqual(kpoz.line?.posts, KPOZ_POSTS);

  const all11 = parseSingleOrderLine('11-500 ALL11', PM_POSTS, 'KHR', 4000, 'VN_1230');
  assert.equal(all11.error, undefined);
  assert.deepEqual(all11.line?.posts, VN_EXTENDED_POSTS);

  // 10:30, 11:30, 1:15, 2:30 have K only (NO P, O, Z)
  assert.equal(isPostAllowedInSession('K', 'VN_1030'), true);
  assert.equal(isPostAllowedInSession('P', 'VN_1030'), false);
  assert.equal(isPostAllowedInSession('O', 'VN_1314'), false);
  assert.equal(isPostAllowedInSession('Z', 'VN_1430'), false);

  // Excluded on EV_1830 & Phía Đông 7:15 PM / 8:30 PM
  assert.equal(isPostAllowedInSession('K', 'EV_1830'), false);
  assert.equal(isPostAllowedInSession('F', 'VN_1915'), false);
  assert.equal(isPostAllowedInSession('O', 'VN_1915'), false);
  assert.equal(isPostAllowedInSession('Z', 'VN_2030'), false);
});

test('Khmer Lottery sessions: separated under KH mode, A-D only, Lo disabled', () => {
  assert.equal(getSessionGameMode('KH_NEW_0845'), 'KH');
  assert.equal(getSessionGameMode('KH_NEW_1945'), 'KH');
  assert.equal(getSessionGameMode('PM_1630'), 'VN');

  assert.deepEqual(getSessionPosts('KH_NEW_0845'), ABCD_POSTS);
  assert.deepEqual(getSessionPosts('KH_NEW_1545'), ABCD_POSTS);
  assert.equal(isLoAllowedInSession('KH_NEW_0845'), false);
  assert.equal(isPostAllowedInSession('F', 'KH_NEW_0845'), false);
  assert.equal(isPostAllowedInSession('K', 'KH_NEW_1300'), false);

  const validKh = parseSingleOrderLine('35-1000 ABCD', ABCD_POSTS, 'KHR', 4000, 'KH_NEW_0845');
  assert.equal(validKh.error, undefined);
  assert.deepEqual(validKh.line?.posts, ABCD_POSTS);
});
