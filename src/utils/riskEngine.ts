import {
  ALL_POSTS,
  AllocationMode,
  BatchOrder,
  MonteCarloBucket,
  MonteCarloResult,
  NumberExposureEntry,
  PostId,
  RebalanceRecommendation,
  RegionId,
  SkuTier,
} from '../types/pos';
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
  allocationMode?: AllocationMode;
  regionId?: RegionId;
}

export function computeSessionExposure(
  orders: BatchOrder[],
  riskThresholdKHR: number
): ExtendedNumberExposureEntry[] {
  const activeOrders = orders.filter((o) => o.status === 'ACTIVE');
  const map = new Map<
    string,
    {
      post: PostId;
      allocationMode: AllocationMode;
      regionId?: RegionId;
      skuTier: SkuTier;
      number: string;
      totalUnitVolumeKHR: number;
      projectedSettlementKHR: number;
      orderIds: Set<string>;
    }
  >();

  for (const order of activeOrders) {
    for (const line of order.lines) {
      const factor = line.skuTier === 'TIER_2' ? order.rateFactorT2 : order.rateFactorT3;

      if (line.allocationMode === 'STANDARD') {
        const regions: RegionId[] =
          line.standardRegions && line.standardRegions.length > 0 ? line.standardRegions : ['S1'];
        for (const rid of regions) {
          for (const num of line.expandedNumbers) {
            const key = `STD_${rid}_${line.skuTier}_${num}`;
            let entry = map.get(key);
            if (!entry) {
              entry = {
                post: 'HO',
                allocationMode: 'STANDARD',
                regionId: rid,
                skuTier: line.skuTier,
                number: num,
                totalUnitVolumeKHR: 0,
                projectedSettlementKHR: 0,
                orderIds: new Set<string>(),
              };
              map.set(key, entry);
            }
            entry.totalUnitVolumeKHR = addKHR(entry.totalUnitVolumeKHR, line.unitRateKHR);
            entry.projectedSettlementKHR = addKHR(
              entry.projectedSettlementKHR,
              multiplyKHR(line.unitRateKHR, factor)
            );
            entry.orderIds.add(order.id);
          }
        }
        continue;
      }

      for (const post of line.posts) {
        for (const num of line.expandedNumbers) {
          const key = `${post}_${line.skuTier}_${num}`;
          let entry = map.get(key);
          if (!entry) {
            entry = {
              post,
              allocationMode: 'CHANNEL',
              skuTier: line.skuTier,
              number: num,
              totalUnitVolumeKHR: 0,
              projectedSettlementKHR: 0,
              orderIds: new Set<string>(),
            };
            map.set(key, entry);
          }
          entry.totalUnitVolumeKHR += line.unitRateKHR;
          entry.projectedSettlementKHR += line.unitRateKHR * factor;
          entry.orderIds.add(order.id);
        }
      }
    }
  }

  const list: ExtendedNumberExposureEntry[] = [];
  for (const [key, val] of map.entries()) {
    list.push({
      key,
      post: val.post,
      allocationMode: val.allocationMode,
      regionId: val.regionId,
      skuTier: val.skuTier,
      number: val.number,
      totalUnitVolumeKHR: val.totalUnitVolumeKHR,
      projectedSettlementKHR: val.projectedSettlementKHR,
      orderCount: val.orderIds.size,
      exceedsThreshold: val.projectedSettlementKHR >= riskThresholdKHR,
    });
  }

  list.sort((a, b) => b.projectedSettlementKHR - a.projectedSettlementKHR);
  return list;
}

export function createSeededRandom(seed: number): () => number {
  if (!Number.isSafeInteger(seed)) {
    throw new RangeError('Simulation seed must be a safe integer.');
  }
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6D2B79F5) >>> 0;
    let value = state;
    value = Math.imul(value ^ (value >>> 15), value | 1);
    value ^= value + Math.imul(value ^ (value >>> 7), value | 61);
    return ((value ^ (value >>> 14)) >>> 0) / 4_294_967_296;
  };
}

export function runMonteCarloSimulation(
  orders: BatchOrder[],
  runs: number = 10000,
  seed: number = 1
): MonteCarloResult {
  if (!Number.isSafeInteger(runs) || runs <= 0) {
    throw new RangeError('Simulation runs must be a positive safe integer.');
  }
  const random = createSeededRandom(seed);
  const t0 = performance.now();
  const activeOrders = orders.filter((o) => o.status === 'ACTIVE');
  const totalNetCollectedKHR = sumKHR(activeOrders.map((order) => order.netTotalKHR));

  const postCount = ALL_POSTS.length; // 6 channels: HO, A, B, C, D, F
  const liabilityT2 = Array.from({ length: postCount }, () => new Float64Array(100));
  const liabilityT3 = Array.from({ length: postCount }, () => new Float64Array(1000));

  // Standard channel lookup per region (S1=0, S2=1, S3=2)
  const regionIdxMap: Record<RegionId, number> = { S1: 0, S2: 1, S3: 2 };
  const stdLiabilityT2 = Array.from({ length: 3 }, () => new Float64Array(100));
  const stdLiabilityT3 = Array.from({ length: 3 }, () => new Float64Array(1000));
  let hasStdT2 = false;
  let hasStdT3 = false;

  for (const order of activeOrders) {
    for (const line of order.lines) {
      const factor = line.skuTier === 'TIER_2' ? order.rateFactorT2 : order.rateFactorT3;
      const lineLiability = multiplyKHR(line.unitRateKHR, factor);

      if (line.allocationMode === 'STANDARD') {
        const regions: RegionId[] =
          line.standardRegions && line.standardRegions.length > 0 ? line.standardRegions : ['S1'];
        for (const rid of regions) {
          const rIdx = regionIdxMap[rid];
          if (line.skuTier === 'TIER_2') {
            hasStdT2 = true;
            for (const num of line.expandedNumbers) {
              const nIdx = Number.parseInt(num, 10);
              if (nIdx >= 0 && nIdx < 100) stdLiabilityT2[rIdx][nIdx] += lineLiability;
            }
          } else {
            hasStdT3 = true;
            for (const num of line.expandedNumbers) {
              const nIdx = Number.parseInt(num, 10);
              if (nIdx >= 0 && nIdx < 1000) stdLiabilityT3[rIdx][nIdx] += lineLiability;
            }
          }
        }
        continue;
      }

      for (const post of line.posts) {
        const pIdx = POST_INDEX[post];
        if (pIdx === undefined) continue;
        if (line.skuTier === 'TIER_2') {
          for (const num of line.expandedNumbers) {
            const nIdx = Number.parseInt(num, 10);
            if (nIdx >= 0 && nIdx < 100) {
              liabilityT2[pIdx][nIdx] += lineLiability;
            }
          }
        } else {
          for (const num of line.expandedNumbers) {
            const nIdx = Number.parseInt(num, 10);
            if (nIdx >= 0 && nIdx < 1000) {
              liabilityT3[pIdx][nIdx] += lineLiability;
            }
          }
        }
      }
    }
  }

  const profits = new Float64Array(runs);
  let profitCount = 0;
  let sumProfit = 0;

  for (let i = 0; i < runs; i++) {
    let cycleSettlement = 0;
    for (let p = 0; p < postCount; p++) {
      const d2 = Math.floor(random() * 100);
      const d3 = Math.floor(random() * 1000);
      cycleSettlement += liabilityT2[p][d2] + liabilityT3[p][d3];
    }

    if (hasStdT2 || hasStdT3) {
      for (let s = 0; s < 3; s++) {
        if (hasStdT2) {
          for (let k = 0; k < 18; k++) {
            cycleSettlement += stdLiabilityT2[s][Math.floor(random() * 100)];
          }
        }
        if (hasStdT3) {
          for (let k = 0; k < 17; k++) {
            cycleSettlement += stdLiabilityT3[s][Math.floor(random() * 1000)];
          }
        }
      }
    }

    const netProfit = totalNetCollectedKHR - cycleSettlement;
    profits[i] = netProfit;
    sumProfit += netProfit;
    if (netProfit > 0) profitCount++;
  }

  const sorted = Array.from(profits).sort((a, b) => a - b);
  const p10ProfitKHR = sorted[Math.floor(runs * 0.1)] ?? 0;
  const p50ProfitKHR = sorted[Math.floor(runs * 0.5)] ?? 0;
  const p90ProfitKHR = sorted[Math.floor(runs * 0.9)] ?? 0;
  const worstSimulatedProfitKHR = sorted[0] ?? 0;
  const bestSimulatedProfitKHR = sorted[runs - 1] ?? 0;
  const meanProfitKHR = sumProfit / runs;
  const probabilityOfProfitPct = (profitCount / runs) * 100;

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
    const low = edges[i];
    const high = edges[i + 1];
    buckets.push({
      label: formatBucketRange(low, high),
      minProfitKHR: low,
      maxProfitKHR: high,
      count: 0,
      percentage: 0,
      isProfitZone: low >= 0,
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

function formatBucketRange(low: number, high: number): string {
  const fmt = (v: number) => {
    const k = Math.round(v / 1000);
    if (k === 0) return '0';
    return `${k}k`;
  };
  if (high === 0) return `< 0`;
  if (low <= 0 && high > 0) return `0 to +${fmt(high)}`;
  return `${fmt(low)} to ${fmt(high)}`;
}

export interface StressTestOutput {
  projectedLiabilityKHR: number;
  netProfitKHR: number;
  avgT2LiabilityKHR: number;
  avgT3LiabilityKHR: number;
  topT2Matched: NumberExposureEntry[];
  topT3Matched: NumberExposureEntry[];
}

export function computeWhatIfStressTest(
  orders: BatchOrder[],
  exposures: NumberExposureEntry[],
  matchesT2: number,
  matchesT3: number,
  mode: 'AVERAGE' | 'WORST_CASE'
): StressTestOutput {
  const activeOrders = orders.filter((o) => o.status === 'ACTIVE');
  const totalNetCollectedKHR = activeOrders.reduce((acc, o) => acc + o.netTotalKHR, 0);

  const expT2 = exposures.filter((e) => e.skuTier === 'TIER_2');
  const expT3 = exposures.filter((e) => e.skuTier === 'TIER_3');

  const avgT2LiabilityKHR =
    expT2.length > 0
      ? expT2.reduce((s, e) => s + e.projectedSettlementKHR, 0) / expT2.length
      : 0;
  const avgT3LiabilityKHR =
    expT3.length > 0
      ? expT3.reduce((s, e) => s + e.projectedSettlementKHR, 0) / expT3.length
      : 0;

  if (mode === 'WORST_CASE') {
    const topT2Matched = expT2.slice(0, matchesT2);
    const topT3Matched = expT3.slice(0, matchesT3);
    const settleT2 = topT2Matched.reduce((s, e) => s + e.projectedSettlementKHR, 0);
    const settleT3 = topT3Matched.reduce((s, e) => s + e.projectedSettlementKHR, 0);
    const projectedLiabilityKHR = settleT2 + settleT3;
    return {
      projectedLiabilityKHR,
      netProfitKHR: totalNetCollectedKHR - projectedLiabilityKHR,
      avgT2LiabilityKHR,
      avgT3LiabilityKHR,
      topT2Matched,
      topT3Matched,
    };
  }

  const projectedLiabilityKHR = Math.round(
    matchesT2 * avgT2LiabilityKHR + matchesT3 * avgT3LiabilityKHR
  );
  return {
    projectedLiabilityKHR,
    netProfitKHR: totalNetCollectedKHR - projectedLiabilityKHR,
    avgT2LiabilityKHR,
    avgT3LiabilityKHR,
    topT2Matched: [],
    topT3Matched: [],
  };
}

export function computeAutoRebalanceRecommendations(
  exposures: NumberExposureEntry[],
  totalNetCollectedKHR: number,
  maxAcceptableLossKHR: number,
  simultaneousMatchBuffer: number = 2
): RebalanceRecommendation[] {
  const totalSettlementBudget = totalNetCollectedKHR + Math.max(0, maxAcceptableLossKHR);
  const safeMaxLiabilityPerMatch = Math.max(
    10_000,
    Math.floor(totalSettlementBudget / Math.max(1, simultaneousMatchBuffer))
  );

  const recs: RebalanceRecommendation[] = [];

  for (const exp of exposures) {
    if (exp.projectedSettlementKHR > safeMaxLiabilityPerMatch) {
      const excessLiability = exp.projectedSettlementKHR - safeMaxLiabilityPerMatch;
      const effectiveFactor =
        exp.totalUnitVolumeKHR > 0
          ? exp.projectedSettlementKHR / exp.totalUnitVolumeKHR
          : exp.skuTier === 'TIER_2'
          ? 80
          : 700;

      const rawExcessVolume = excessLiability / effectiveFactor;
      const excessVolumeToTransferKHR = Math.max(
        100,
        Math.ceil(rawExcessVolume / 100) * 100
      );
      const cappedTransfer = Math.min(exp.totalUnitVolumeKHR, excessVolumeToTransferKHR);

      recs.push({
        post: exp.post,
        skuTier: exp.skuTier,
        number: exp.number,
        currentUnitVolumeKHR: exp.totalUnitVolumeKHR,
        currentLiabilityKHR: exp.projectedSettlementKHR,
        safeMaxLiabilityKHR: safeMaxLiabilityPerMatch,
        excessVolumeToTransferKHR: cappedTransfer,
        liabilityReducedKHR: Math.round(cappedTransfer * effectiveFactor),
      });
    }
  }

  return recs;
}

export function getPostExposureTotals(
  exposures: ExtendedNumberExposureEntry[]
): Record<PostId, { volumeKHR: number; maxLiabilityKHR: number }> & {
  STANDARD: { volumeKHR: number; maxLiabilityKHR: number };
} {
  const result = {
    STANDARD: { volumeKHR: 0, maxLiabilityKHR: 0 },
  } as Record<PostId, { volumeKHR: number; maxLiabilityKHR: number }> & {
    STANDARD: { volumeKHR: number; maxLiabilityKHR: number };
  };
  for (const p of ALL_POSTS) {
    result[p] = { volumeKHR: 0, maxLiabilityKHR: 0 };
  }
  for (const e of exposures) {
    if (e.allocationMode === 'STANDARD') {
      result.STANDARD.volumeKHR += e.totalUnitVolumeKHR;
      if (e.projectedSettlementKHR > result.STANDARD.maxLiabilityKHR) {
        result.STANDARD.maxLiabilityKHR = e.projectedSettlementKHR;
      }
      continue;
    }
    result[e.post].volumeKHR += e.totalUnitVolumeKHR;
    if (e.projectedSettlementKHR > result[e.post].maxLiabilityKHR) {
      result[e.post].maxLiabilityKHR = e.projectedSettlementKHR;
    }
  }
  return result;
}
