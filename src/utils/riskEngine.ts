import {
  ALL_POSTS,
  BetMode,
  BetType,
  HedgeRecommendation,
  MonteCarloBucket,
  MonteCarloResult,
  NumberExposureEntry,
  PostId,
  StationId,
  Ticket,
} from '../types/lottery';
import { addKHR, multiplyKHR, sumKHR } from './money';

const POST_INDEX: Record<PostId, number> = {
  HO: 0,
  A: 1,
  B: 2,
  C: 3,
  D: 4,
  F: 5,
};

export interface ExtendedNumberExposureEntry extends NumberExposureEntry {
  betMode?: BetMode;
  stationId?: StationId;
}

export function computeSessionExposure(
  tickets: Ticket[],
  riskThresholdKHR: number
): ExtendedNumberExposureEntry[] {
  const activeTickets = tickets.filter((t) => t.status === 'ACTIVE');
  const map = new Map<
    string,
    {
      post: PostId;
      betMode: BetMode;
      stationId?: StationId;
      betType: BetType;
      number: string;
      totalUnitStakeKHR: number;
      potentialPayoutKHR: number;
      ticketIds: Set<string>;
    }
  >();

  for (const ticket of activeTickets) {
    for (const line of ticket.lines) {
      const mult = line.betType === '2D' ? ticket.multiplier2D : ticket.multiplier3D;

      if (line.betMode === 'LO') {
        const stations: StationId[] =
          line.loStations && line.loStations.length > 0 ? line.loStations : ['S1'];
        for (const sid of stations) {
          for (const num of line.expandedNumbers) {
            const key = `LO_${sid}_${line.betType}_${num}`;
            let entry = map.get(key);
            if (!entry) {
              entry = {
                post: 'HO',
                betMode: 'LO',
                stationId: sid,
                betType: line.betType,
                number: num,
                totalUnitStakeKHR: 0,
                potentialPayoutKHR: 0,
                ticketIds: new Set<string>(),
              };
              map.set(key, entry);
            }
            entry.totalUnitStakeKHR = addKHR(entry.totalUnitStakeKHR, line.unitBetKHR);
            // Conservative 1-hit liability display for Lo
            entry.potentialPayoutKHR = addKHR(entry.potentialPayoutKHR, multiplyKHR(line.unitBetKHR, mult));
            entry.ticketIds.add(ticket.id);
          }
        }
        continue;
      }

      for (const post of line.posts) {
        for (const num of line.expandedNumbers) {
          const key = `${post}_${line.betType}_${num}`;
          let entry = map.get(key);
          if (!entry) {
            entry = {
              post,
              betMode: 'POST',
              betType: line.betType,
              number: num,
              totalUnitStakeKHR: 0,
              potentialPayoutKHR: 0,
              ticketIds: new Set<string>(),
            };
            map.set(key, entry);
          }
          entry.totalUnitStakeKHR += line.unitBetKHR;
          entry.potentialPayoutKHR += line.unitBetKHR * mult;
          entry.ticketIds.add(ticket.id);
        }
      }
    }
  }

  const list: ExtendedNumberExposureEntry[] = [];
  for (const [key, val] of map.entries()) {
    list.push({
      key,
      post: val.post,
      betMode: val.betMode,
      stationId: val.stationId,
      betType: val.betType,
      number: val.number,
      totalUnitStakeKHR: val.totalUnitStakeKHR,
      potentialPayoutKHR: val.potentialPayoutKHR,
      ticketCount: val.ticketIds.size,
      exceedsThreshold: val.potentialPayoutKHR >= riskThresholdKHR,
    });
  }

  list.sort((a, b) => b.potentialPayoutKHR - a.potentialPayoutKHR);
  return list;
}

export function runMonteCarloSimulation(
  tickets: Ticket[],
  runs: number = 10000
): MonteCarloResult {
  const t0 = performance.now();
  const activeTickets = tickets.filter((t) => t.status === 'ACTIVE');
  const totalNetCollectedKHR = sumKHR(activeTickets.map((ticket) => ticket.netTotalKHR));

  const postCount = ALL_POSTS.length; // 6 posts: HO, A, B, C, D, F
  const payout2D = Array.from({ length: postCount }, () => new Float64Array(100));
  const payout3D = Array.from({ length: postCount }, () => new Float64Array(1000));

  // Lo lookup per station (S1=0, S2=1, S3=2)
  const stationIdxMap: Record<StationId, number> = { S1: 0, S2: 1, S3: 2 };
  const loPayout2D = Array.from({ length: 3 }, () => new Float64Array(100));
  const loPayout3D = Array.from({ length: 3 }, () => new Float64Array(1000));
  let hasLo2D = false;
  let hasLo3D = false;

  for (const ticket of activeTickets) {
    for (const line of ticket.lines) {
      const mult = line.betType === '2D' ? ticket.multiplier2D : ticket.multiplier3D;
      const linePayout = multiplyKHR(line.unitBetKHR, mult);

      if (line.betMode === 'LO') {
        const stations: StationId[] =
          line.loStations && line.loStations.length > 0 ? line.loStations : ['S1'];
        for (const sid of stations) {
          const sIdx = stationIdxMap[sid];
          if (line.betType === '2D') {
            hasLo2D = true;
            for (const num of line.expandedNumbers) {
              const nIdx = Number.parseInt(num, 10);
              if (nIdx >= 0 && nIdx < 100) loPayout2D[sIdx][nIdx] += linePayout;
            }
          } else {
            hasLo3D = true;
            for (const num of line.expandedNumbers) {
              const nIdx = Number.parseInt(num, 10);
              if (nIdx >= 0 && nIdx < 1000) loPayout3D[sIdx][nIdx] += linePayout;
            }
          }
        }
        continue;
      }

      for (const post of line.posts) {
        const pIdx = POST_INDEX[post];
        if (pIdx === undefined) continue;
        if (line.betType === '2D') {
          for (const num of line.expandedNumbers) {
            const nIdx = Number.parseInt(num, 10);
            if (nIdx >= 0 && nIdx < 100) {
              payout2D[pIdx][nIdx] += linePayout;
            }
          }
        } else {
          for (const num of line.expandedNumbers) {
            const nIdx = Number.parseInt(num, 10);
            if (nIdx >= 0 && nIdx < 1000) {
              payout3D[pIdx][nIdx] += linePayout;
            }
          }
        }
      }
    }
  }

  const profits = new Float64Array(runs);
  let profitWins = 0;
  let sumProfit = 0;

  for (let i = 0; i < runs; i++) {
    let drawPayout = 0;
    for (let p = 0; p < postCount; p++) {
      const d2 = Math.floor(Math.random() * 100);
      const d3 = Math.floor(Math.random() * 1000);
      drawPayout += payout2D[p][d2] + payout3D[p][d3];
    }

    if (hasLo2D || hasLo3D) {
      for (let s = 0; s < 3; s++) {
        if (hasLo2D) {
          for (let k = 0; k < 18; k++) {
            drawPayout += loPayout2D[s][Math.floor(Math.random() * 100)];
          }
        }
        if (hasLo3D) {
          for (let k = 0; k < 17; k++) {
            drawPayout += loPayout3D[s][Math.floor(Math.random() * 1000)];
          }
        }
      }
    }

    const netProfit = totalNetCollectedKHR - drawPayout;
    profits[i] = netProfit;
    sumProfit += netProfit;
    if (netProfit > 0) profitWins++;
  }

  const sorted = Array.from(profits).sort((a, b) => a - b);
  const p10ProfitKHR = sorted[Math.floor(runs * 0.1)] ?? 0;
  const p50ProfitKHR = sorted[Math.floor(runs * 0.5)] ?? 0;
  const p90ProfitKHR = sorted[Math.floor(runs * 0.9)] ?? 0;
  const worstSimulatedProfitKHR = sorted[0] ?? 0;
  const bestSimulatedProfitKHR = sorted[runs - 1] ?? 0;
  const meanProfitKHR = sumProfit / runs;
  const probabilityOfProfitPct = (profitWins / runs) * 100;

  const buckets = buildProfitBuckets(sorted, totalNetCollectedKHR);
  const executedMs = Math.max(1, Math.round(performance.now() - t0));

  return {
    runs,
    totalNetCollectedKHR,
    probabilityOfProfitPct,
    meanProfitKHR,
    p10ProfitKHR,
    p50ProfitKHR,
    p90ProfitKHR,
    worstSimulatedProfitKHR,
    bestSimulatedProfitKHR,
    buckets,
    executedMs,
  };
}

function buildProfitBuckets(sortedProfits: number[], netCollected: number): MonteCarloBucket[] {
  const n = sortedProfits.length;
  if (n === 0) return [];

  const minP = sortedProfits[0];
  const maxP = sortedProfits[n - 1];

  if (minP === maxP) {
    return [
      {
        label: `${Math.round(minP / 1000)}k`,
        minProfitKHR: minP,
        maxProfitKHR: maxP,
        count: n,
        percentage: 100,
        isProfitZone: minP >= 0,
      },
    ];
  }

  const maxLoss = Math.min(0, minP);
  const maxGain = Math.max(0, maxP, netCollected);

  const edges: number[] = [];
  if (maxLoss < -1000) {
    const stepLoss = Math.abs(maxLoss) / 3;
    edges.push(minP - 1);
    edges.push(-stepLoss * 2);
    edges.push(-stepLoss);
    edges.push(0);
  } else {
    edges.push(Math.min(minP - 1, -1));
    edges.push(0);
  }

  if (maxGain > 1000) {
    const stepGain = maxGain / 4;
    edges.push(stepGain);
    edges.push(stepGain * 2);
    edges.push(stepGain * 3);
    edges.push(maxP + 1);
  } else {
    edges.push(Math.max(maxP + 1, 1));
  }

  const buckets: MonteCarloBucket[] = [];
  for (let i = 0; i < edges.length - 1; i++) {
    const lo = edges[i];
    const hi = edges[i + 1];
    buckets.push({
      label: formatBucketRange(lo, hi),
      minProfitKHR: lo,
      maxProfitKHR: hi,
      count: 0,
      percentage: 0,
      isProfitZone: lo >= 0,
    });
  }

  for (const val of sortedProfits) {
    for (let b = 0; b < buckets.length; b++) {
      const isLast = b === buckets.length - 1;
      if (val >= buckets[b].minProfitKHR && (val < buckets[b].maxProfitKHR || isLast)) {
        buckets[b].count++;
        break;
      }
    }
  }

  for (const b of buckets) {
    b.percentage = (b.count / n) * 100;
  }

  return buckets;
}

function formatBucketRange(lo: number, hi: number): string {
  const fmt = (v: number) => {
    const k = Math.round(v / 1000);
    if (k === 0) return '0';
    return `${k}k`;
  };
  if (hi === 0) return `< 0`;
  if (lo <= 0 && hi > 0) return `0 to +${fmt(hi)}`;
  return `${fmt(lo)} to ${fmt(hi)}`;
}

export interface StressTestOutput {
  projectedPaybackKHR: number;
  netProfitKHR: number;
  avg2DPayoutKHR: number;
  avg3DPayoutKHR: number;
  top2DMatched: NumberExposureEntry[];
  top3DMatched: NumberExposureEntry[];
}

export function computeWhatIfStressTest(
  tickets: Ticket[],
  exposures: NumberExposureEntry[],
  hits2D: number,
  hits3D: number,
  mode: 'AVERAGE' | 'WORST_CASE'
): StressTestOutput {
  const activeTickets = tickets.filter((t) => t.status === 'ACTIVE');
  const totalNetCollectedKHR = activeTickets.reduce((acc, t) => acc + t.netTotalKHR, 0);

  const exp2D = exposures.filter((e) => e.betType === '2D');
  const exp3D = exposures.filter((e) => e.betType === '3D');

  const avg2DPayoutKHR =
    exp2D.length > 0
      ? exp2D.reduce((s, e) => s + e.potentialPayoutKHR, 0) / exp2D.length
      : 0;
  const avg3DPayoutKHR =
    exp3D.length > 0
      ? exp3D.reduce((s, e) => s + e.potentialPayoutKHR, 0) / exp3D.length
      : 0;

  if (mode === 'WORST_CASE') {
    const top2DMatched = exp2D.slice(0, hits2D);
    const top3DMatched = exp3D.slice(0, hits3D);
    const payback2D = top2DMatched.reduce((s, e) => s + e.potentialPayoutKHR, 0);
    const payback3D = top3DMatched.reduce((s, e) => s + e.potentialPayoutKHR, 0);
    const projectedPaybackKHR = payback2D + payback3D;
    return {
      projectedPaybackKHR,
      netProfitKHR: totalNetCollectedKHR - projectedPaybackKHR,
      avg2DPayoutKHR,
      avg3DPayoutKHR,
      top2DMatched,
      top3DMatched,
    };
  }

  const projectedPaybackKHR = Math.round(hits2D * avg2DPayoutKHR + hits3D * avg3DPayoutKHR);
  return {
    projectedPaybackKHR,
    netProfitKHR: totalNetCollectedKHR - projectedPaybackKHR,
    avg2DPayoutKHR,
    avg3DPayoutKHR,
    top2DMatched: [],
    top3DMatched: [],
  };
}

export function computeAutoHedgeRecommendations(
  exposures: NumberExposureEntry[],
  totalNetCollectedKHR: number,
  maxAcceptableLossKHR: number,
  simultaneousHitBuffer: number = 2
): HedgeRecommendation[] {
  const totalPayoutBudget = totalNetCollectedKHR + Math.max(0, maxAcceptableLossKHR);
  const safeMaxPayoutPerHit = Math.max(
    10_000,
    Math.floor(totalPayoutBudget / Math.max(1, simultaneousHitBuffer))
  );

  const recs: HedgeRecommendation[] = [];

  for (const exp of exposures) {
    if (exp.potentialPayoutKHR > safeMaxPayoutPerHit) {
      const excessPayout = exp.potentialPayoutKHR - safeMaxPayoutPerHit;
      const effectiveMultiplier =
        exp.totalUnitStakeKHR > 0
          ? exp.potentialPayoutKHR / exp.totalUnitStakeKHR
          : exp.betType === '2D'
          ? 80
          : 700;

      const rawExcessStake = excessPayout / effectiveMultiplier;
      const excessStakeToForwardKHR = Math.max(
        100,
        Math.ceil(rawExcessStake / 100) * 100
      );
      const cappedForward = Math.min(exp.totalUnitStakeKHR, excessStakeToForwardKHR);

      recs.push({
        post: exp.post,
        betType: exp.betType,
        number: exp.number,
        currentUnitStakeKHR: exp.totalUnitStakeKHR,
        currentPayoutKHR: exp.potentialPayoutKHR,
        safeMaxPayoutKHR: safeMaxPayoutPerHit,
        excessStakeToForwardKHR: cappedForward,
        payoutReducedKHR: Math.round(cappedForward * effectiveMultiplier),
      });
    }
  }

  return recs;
}

export function getPostExposureTotals(
  exposures: ExtendedNumberExposureEntry[]
): Record<PostId, { stakeKHR: number; maxPayoutKHR: number }> & {
  LO: { stakeKHR: number; maxPayoutKHR: number };
} {
  const result = {
    LO: { stakeKHR: 0, maxPayoutKHR: 0 },
  } as Record<PostId, { stakeKHR: number; maxPayoutKHR: number }> & {
    LO: { stakeKHR: number; maxPayoutKHR: number };
  };
  for (const p of ALL_POSTS) {
    result[p] = { stakeKHR: 0, maxPayoutKHR: 0 };
  }
  for (const e of exposures) {
    if (e.betMode === 'LO') {
      result.LO.stakeKHR += e.totalUnitStakeKHR;
      if (e.potentialPayoutKHR > result.LO.maxPayoutKHR) {
        result.LO.maxPayoutKHR = e.potentialPayoutKHR;
      }
      continue;
    }
    result[e.post].stakeKHR += e.totalUnitStakeKHR;
    if (e.potentialPayoutKHR > result[e.post].maxPayoutKHR) {
      result[e.post].maxPayoutKHR = e.potentialPayoutKHR;
    }
  }
  return result;
}
