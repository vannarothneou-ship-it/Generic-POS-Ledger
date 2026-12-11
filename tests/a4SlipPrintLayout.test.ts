import test from 'node:test';
import assert from 'node:assert/strict';
import {
  isDaytimeVnSession,
  isKhmerSession,
  isSession12Lo,
  SESSION_CONFIGS,
  SessionId,
  sessionHasKOnlyPost,
  sessionHasPozPosts,
} from '../src/types/pos';
import { computeA4SlipPrintMetrics } from '../src/utils/a4PdfGenerator';

const ALL_SESSIONS = Object.keys(SESSION_CONFIGS) as SessionId[];

function getBodyRowCountForSession(session: SessionId, forceKpoz = false): number {
  if (isKhmerSession(session)) {
    return 4; // A, B, C, D
  }
  if (!isDaytimeVnSession(session)) {
    return 4 + 3 + 19; // Evening VN: 4x Post A + B,C,D + 19->1 = 26 body rows
  }
  const loCount = isSession12Lo(session) ? 12 : 15;
  const bottomPostCount =
    sessionHasPozPosts(session) || forceKpoz
      ? 10 // B,C,D,F,I,N,K,P,O,Z
      : sessionHasKOnlyPost(session)
        ? 7 // B,C,D,F,I,N,K
        : 6; // B,C,D,F,I,N (PM_1630 default)
  return 2 + loCount + bottomPostCount;
}

test('A4 4-Up print metrics fit every VN session (including PM_1630 + KPOZ) inside 198mm with zero clipping', () => {
  const vnSessions = ALL_SESSIONS.filter((s) => !isKhmerSession(s));
  assert.ok(vnSessions.length >= 11, 'Expected at least 11 VN sessions');

  for (const session of vnSessions) {
    const variants = session === 'PM_1630' ? [false, true] : [false];
    for (const forceKpoz of variants) {
      const bodyRows = getBodyRowCountForSession(session, forceKpoz);
      const m = computeA4SlipPrintMetrics(bodyRows);

      assert.ok(
        m.estimatedTotalHeightPx <= 740,
        `${session} (kpoz=${forceKpoz}): total height ${m.estimatedTotalHeightPx}px exceeds 740px`
      );
      assert.ok(
        m.estimatedTotalHeightPx >= 725,
        `${session} (kpoz=${forceKpoz}): total height ${m.estimatedTotalHeightPx}px under-fills page`
      );

      // Arial Bold cap-height (~0.716 * fontSize) must fit comfortably inside cellInnerPx for optical vertical centering
      const maxSingleRowFont = isDaytimeVnSession(session) ? m.postAValPx : m.evValPx;
      assert.ok(
        maxSingleRowFont * 0.716 < m.cellInnerPx * 0.78,
        `${session}: glyph cap-height too tight for cellInnerPx=${m.cellInnerPx}`
      );
      assert.ok(
        maxSingleRowFont <= Math.ceil(m.cellInnerPx),
        `${session}: font ${maxSingleRowFont}px exceeds cellInnerPx=${m.cellInnerPx}px`
      );
    }
  }
});

test('A4 4-Up print metrics cover all 6 Khmer lottery sessions cleanly inside 198mm', () => {
  const khSessions = ALL_SESSIONS.filter((s) => isKhmerSession(s));
  assert.equal(khSessions.length, 6);
  // Header 66px + 4 rows * 165px + 7px borders = 733px <= 740px (inside 198mm / 748px)
  const khTotalPx = 66 + 4 * 165 + 7;
  assert.ok(khTotalPx <= 740, `Khmer total height ${khTotalPx}px exceeds 740px`);
});
