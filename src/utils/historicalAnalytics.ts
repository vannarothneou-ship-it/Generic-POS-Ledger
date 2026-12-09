import type { PostId, SessionId, WindowReferenceRecord } from '../types/pos';
import { getSessionPosts } from '../types/pos';
import { getEffectiveChannelPosts } from './settlementEngine';

export interface NumberFrequencyStat {
  number: string;
  count: number;
  lastSeenDate: string | null;
  drawsSinceLastSeen: number;
}

export interface ChannelDistributionStat {
  post: PostId;
  hitCount: number;
  sharePct: number;
}

export interface HistoricalDrawAnalytics {
  session: SessionId;
  drawCount: number;
  dateRange: { from: string | null; to: string | null };
  hot2D: NumberFrequencyStat[];
  cold2D: NumberFrequencyStat[];
  overdue2D: NumberFrequencyStat[];
  repeatRatePct: number;
  hot3D: NumberFrequencyStat[];
  cold3D: NumberFrequencyStat[];
  overdue3D: NumberFrequencyStat[];
  repeatRate3DPct: number;
  channelDistribution: ChannelDistributionStat[];
  disclaimerEn: string;
  disclaimerKm: string;
}

/**
 * Pure deterministic historical draw statistics derived directly from
 * confirmed `WindowReferenceRecord` entries. Updates automatically whenever
 * new draw results are confirmed.
 *
 * Clearly labeled as historical descriptive statistics only (never predictive).
 */
export function computeHistoricalDrawAnalytics(
  windowResults: Record<string, WindowReferenceRecord>,
  session: SessionId,
  maxDraws: number = 30
): HistoricalDrawAnalytics {
  const confirmed = Object.values(windowResults)
    .filter((w) => w.session === session && w.status === 'CONFIRMED')
    .sort((a, b) => a.date.localeCompare(b.date));

  const scoped = maxDraws > 0 ? confirmed.slice(-maxDraws) : confirmed;
  const drawCount = scoped.length;
  const sessionPosts = getSessionPosts(session);

  const freqMap = new Map<string, { count: number; lastIdx: number; lastDate: string | null }>();
  for (let n = 0; n < 100; n++) {
    const code = String(n).padStart(2, '0');
    freqMap.set(code, { count: 0, lastIdx: -1, lastDate: null });
  }

  const freqMap3D = new Map<string, { count: number; lastIdx: number; lastDate: string | null }>();
  for (let n = 0; n < 1000; n++) {
    const code = String(n).padStart(3, '0');
    freqMap3D.set(code, { count: 0, lastIdx: -1, lastDate: null });
  }

  const channelHits = new Map<PostId, number>(sessionPosts.map((p) => [p, 0]));
  let totalChannelHits = 0;
  let prevDrawNumbers = new Set<string>();
  let consecutivePairs = 0;
  let repeatedPairs = 0;
  let prevDraw3DNumbers = new Set<string>();
  let consecutivePairs3D = 0;
  let repeatedPairs3D = 0;

  scoped.forEach((rec, drawIdx) => {
    const effectivePosts = getEffectiveChannelPosts(rec);
    const currentDrawNumbers = new Set<string>();
    const currentDraw3DNumbers = new Set<string>();

    for (const post of sessionPosts) {
      const ref = effectivePosts[post];
      if (!ref) continue;
      const targets =
        ref.twoDigits && ref.twoDigits.length > 0
          ? ref.twoDigits
          : ref.twoDigit
            ? [ref.twoDigit]
            : [];
      for (const rawNum of targets) {
        const clean = rawNum.replace(/\D/g, '').slice(-2);
        if (clean.length !== 2) continue;
        const stat = freqMap.get(clean);
        if (stat) {
          stat.count += 1;
          stat.lastIdx = drawIdx;
          stat.lastDate = rec.date;
        }
        currentDrawNumbers.add(clean);
        channelHits.set(post, (channelHits.get(post) ?? 0) + 1);
        totalChannelHits += 1;
      }

      const targets3D =
        ref.threeDigits && ref.threeDigits.length > 0
          ? ref.threeDigits
          : ref.threeDigit
            ? [ref.threeDigit]
            : [];
      for (const rawNum3 of targets3D) {
        const clean3 = rawNum3.replace(/\D/g, '').slice(-3);
        if (clean3.length !== 3) continue;
        const stat3 = freqMap3D.get(clean3);
        if (stat3) {
          stat3.count += 1;
          stat3.lastIdx = drawIdx;
          stat3.lastDate = rec.date;
        }
        currentDraw3DNumbers.add(clean3);
      }
    }

    if (drawIdx > 0 && prevDrawNumbers.size > 0 && currentDrawNumbers.size > 0) {
      consecutivePairs += 1;
      for (const num of currentDrawNumbers) {
        if (prevDrawNumbers.has(num)) {
          repeatedPairs += 1;
          break;
        }
      }
    }
    prevDrawNumbers = currentDrawNumbers;

    if (drawIdx > 0 && prevDraw3DNumbers.size > 0 && currentDraw3DNumbers.size > 0) {
      consecutivePairs3D += 1;
      for (const num3 of currentDraw3DNumbers) {
        if (prevDraw3DNumbers.has(num3)) {
          repeatedPairs3D += 1;
          break;
        }
      }
    }
    prevDraw3DNumbers = currentDraw3DNumbers;
  });

  const allStats: NumberFrequencyStat[] = Array.from(freqMap.entries()).map(([number, info]) => ({
    number,
    count: info.count,
    lastSeenDate: info.lastDate,
    drawsSinceLastSeen: info.lastIdx >= 0 ? drawCount - 1 - info.lastIdx : drawCount,
  }));

  const hot2D = [...allStats]
    .filter((s) => s.count > 0)
    .sort((a, b) => b.count - a.count || a.drawsSinceLastSeen - b.drawsSinceLastSeen || a.number.localeCompare(b.number))
    .slice(0, 10);

  const cold2D = [...allStats]
    .sort((a, b) => a.count - b.count || b.drawsSinceLastSeen - a.drawsSinceLastSeen || a.number.localeCompare(b.number))
    .slice(0, 10);

  const overdue2D = [...allStats]
    .sort((a, b) => b.drawsSinceLastSeen - a.drawsSinceLastSeen || a.count - b.count || a.number.localeCompare(b.number))
    .slice(0, 10);

  const repeatRatePct =
    consecutivePairs > 0 ? Math.round((repeatedPairs / consecutivePairs) * 1000) / 10 : 0;

  const allStats3D: NumberFrequencyStat[] = Array.from(freqMap3D.entries()).map(([number, info]) => ({
    number,
    count: info.count,
    lastSeenDate: info.lastDate,
    drawsSinceLastSeen: info.lastIdx >= 0 ? drawCount - 1 - info.lastIdx : drawCount,
  }));

  const hot3D = [...allStats3D]
    .filter((s) => s.count > 0)
    .sort((a, b) => b.count - a.count || a.drawsSinceLastSeen - b.drawsSinceLastSeen || a.number.localeCompare(b.number))
    .slice(0, 10);

  const cold3D = [...allStats3D]
    .sort((a, b) => a.count - b.count || b.drawsSinceLastSeen - a.drawsSinceLastSeen || a.number.localeCompare(b.number))
    .slice(0, 10);

  const overdue3D = [...allStats3D]
    .sort((a, b) => b.drawsSinceLastSeen - a.drawsSinceLastSeen || a.count - b.count || a.number.localeCompare(b.number))
    .slice(0, 10);

  const repeatRate3DPct =
    consecutivePairs3D > 0 ? Math.round((repeatedPairs3D / consecutivePairs3D) * 1000) / 10 : 0;

  const channelDistribution: ChannelDistributionStat[] = sessionPosts.map((post) => {
    const hitCount = channelHits.get(post) ?? 0;
    return {
      post,
      hitCount,
      sharePct:
        totalChannelHits > 0 ? Math.round((hitCount / totalChannelHits) * 1000) / 10 : 0,
    };
  });

  return {
    session,
    drawCount,
    dateRange: {
      from: scoped[0]?.date ?? null,
      to: scoped[scoped.length - 1]?.date ?? null,
    },
    hot2D,
    cold2D,
    overdue2D,
    repeatRatePct,
    hot3D,
    cold3D,
    overdue3D,
    repeatRate3DPct,
    channelDistribution,
    disclaimerEn: 'Historical statistical analysis only — past draws do not predict future outcomes.',
    disclaimerKm: 'ការវិភាគស្ថិតិប្រវត្តិសាស្ត្រតែប៉ុណ្ណោះ — លទ្ធផលចាស់មិនអាចទស្សន៍ទាយលទ្ធផលអនាគតបានទេ។',
  };
}
