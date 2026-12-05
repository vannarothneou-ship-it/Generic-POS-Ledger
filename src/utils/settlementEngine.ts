import {
  ALL_POSTS,
  ALL_REGIONS,
  BatchOrder,
  BatchTierKey,
  BuyerProfile,
  ChannelMatrixMap,
  ChannelReferenceCodes,
  CustomerSettlementPreview,
  LedgerPayment,
  OrderMatchDetail,
  OrderSettlement,
  PostId,
  RegionCycleColumn,
  RegionId,
  SessionId,
  SessionSummaryMetrics,
  SkuTier,
  StandardPoolEntry,
  WindowReferenceRecord,
} from '../types/pos';
import { addKHR, multiplyKHR, subtractKHR, sumKHR } from './money';

function assertNonNegativeSafeKHR(value: number, label: string): void {
  if (!Number.isSafeInteger(value) || value < 0) {
    throw new RangeError(`${label} must be a non-negative safe whole-riel amount.`);
  }
}

function assertValidSettlementOrder(order: BatchOrder): void {
  if (!order.id?.trim() || !order.buyerId?.trim()) {
    throw new Error('Settlement order must have a valid order and customer ID.');
  }
  if (!Array.isArray(order.lines)) {
    throw new Error(`Order ${order.id} has invalid line data.`);
  }

  assertNonNegativeSafeKHR(order.grossTotalKHR, `Order ${order.id} gross total`);
  assertNonNegativeSafeKHR(order.discountAmountKHR, `Order ${order.id} discount`);
  assertNonNegativeSafeKHR(order.netTotalKHR, `Order ${order.id} net total`);
  assertNonNegativeSafeKHR(order.paidAmountKHR, `Order ${order.id} paid amount`);

  if (order.discountAmountKHR > order.grossTotalKHR ||
      subtractKHR(order.grossTotalKHR, order.discountAmountKHR) !== order.netTotalKHR) {
    throw new Error(`Order ${order.id} has inconsistent gross, discount, and net totals.`);
  }
  if (order.paidAmountKHR > order.netTotalKHR) {
    throw new Error(`Order ${order.id} is overpaid; settlement was stopped.`);
  }
  if (order.paymentMode === 'CASH' && order.paidAmountKHR !== order.netTotalKHR) {
    throw new Error(`Cash order ${order.id} must be fully paid before settlement.`);
  }
  for (const [factor, label] of [
    [order.rateFactorT2, 'Tier-2 rate factor'],
    [order.rateFactorT3, 'Tier-3 rate factor'],
  ] as const) {
    if (!Number.isFinite(factor) || factor < 0) {
      throw new RangeError(`Order ${order.id} ${label} must be finite and non-negative.`);
    }
  }

  const lineIds = new Set<string>();
  for (const line of order.lines) {
    if (!line.id?.trim() || lineIds.has(line.id)) {
      throw new Error(`Order ${order.id} contains a missing or duplicate line ID.`);
    }
    lineIds.add(line.id);
    assertNonNegativeSafeKHR(line.unitRateKHR, `Order ${order.id} line rate`);
    assertNonNegativeSafeKHR(line.lineGrossKHR, `Order ${order.id} line gross`);
    if (!Array.isArray(line.expandedNumbers) ||
        line.expandedNumbers.some((number) => typeof number !== 'string' || !number.trim())) {
      throw new Error(`Order ${order.id} contains invalid expanded line numbers.`);
    }
  }
}

function assertValidPaymentHistory(payments: LedgerPayment[]): void {
  const paymentById = new Map<string, LedgerPayment>();
  for (const payment of payments) {
    if (!payment || typeof payment.id !== 'string' || !payment.id.trim()) {
      throw new Error('Payment history contains a missing payment ID.');
    }
    if (paymentById.has(payment.id)) {
      throw new Error(`Duplicate payment ID ${payment.id}; customer ledger calculation was stopped.`);
    }
    if (typeof payment.buyerId !== 'string' || !payment.buyerId.trim()) {
      throw new Error(`Payment ${payment.id} has an invalid customer ID.`);
    }
    if (!Number.isSafeInteger(payment.amountKHR)) {
      throw new RangeError(`Payment ${payment.id} amount must be a safe whole-riel amount.`);
    }
    assertNonNegativeSafeKHR(Math.abs(payment.amountKHR), `Payment ${payment.id} amount`);
    if (payment.direction === 'COLLECT_CREDIT' && payment.amountKHR <= 0) {
      throw new Error(`Credit collection ${payment.id} must have a positive amount.`);
    }
    if (payment.direction === 'PAY_SETTLEMENT' && payment.amountKHR >= 0) {
      throw new Error(`Settlement payout ${payment.id} must have a negative amount.`);
    }
    if (!['COLLECT_CREDIT', 'PAY_SETTLEMENT', 'ROLLOVER_APPLIED', 'REVERSAL'].includes(payment.direction)) {
      throw new Error(`Payment ${payment.id} has an unsupported direction.`);
    }
    paymentById.set(payment.id, payment);
  }

  const reversedIds = new Set<string>();
  for (const payment of payments) {
    if (payment.direction !== 'REVERSAL') {
      if (payment.reversalOfPaymentId !== undefined) {
        throw new Error(`Non-reversal payment ${payment.id} cannot reference a reversed payment.`);
      }
      continue;
    }
    const originalId = payment.reversalOfPaymentId;
    if (typeof originalId !== 'string' || !originalId.trim()) {
      throw new Error(`Reversal ${payment.id} is missing its original payment reference.`);
    }
    if (payment.amountKHR !== 0) {
      throw new Error(`Reversal ${payment.id} must have a zero ledger amount.`);
    }
    if (typeof payment.reversalReason !== 'string' || !payment.reversalReason.trim() || payment.reversalReason.length > 240) {
      throw new Error(`Reversal ${payment.id} must have a valid reason of 240 characters or fewer.`);
    }
    if (reversedIds.has(originalId)) {
      throw new Error(`Payment ${originalId} has multiple reversal events.`);
    }
    reversedIds.add(originalId);
    const original = paymentById.get(originalId);
    if (!original || original.direction !== 'COLLECT_CREDIT' || original.buyerId !== payment.buyerId) {
      throw new Error(`Reversal ${payment.id} does not reference a valid collection for the same customer.`);
    }
  }
}

function assertUniqueActiveOrderIds(orders: BatchOrder[]): void {
  const ids = new Set<string>();
  for (const order of orders) {
    if (ids.has(order.id)) {
      throw new Error(`Duplicate active order ID ${order.id}; settlement was stopped.`);
    }
    ids.add(order.id);
  }
}


export interface BatchTierSpec {
  key: BatchTierKey;
  label: string;
  kmLabel: string;
  digits: number;
  count: number;
}

export const PM_CYCLE_TIERS: BatchTierSpec[] = [
  { key: 'tier8', label: 'Tier 8', kmLabel: 'កម្រិត ៨', digits: 2, count: 1 },
  { key: 'tier7', label: 'Tier 7', kmLabel: 'កម្រិត ៧', digits: 3, count: 1 },
  { key: 'tier6', label: 'Tier 6', kmLabel: 'កម្រិត ៦', digits: 4, count: 3 },
  { key: 'tier5', label: 'Tier 5', kmLabel: 'កម្រិត ៥', digits: 4, count: 1 },
  { key: 'tier4', label: 'Tier 4', kmLabel: 'កម្រិត ៤', digits: 5, count: 7 },
  { key: 'tier3', label: 'Tier 3', kmLabel: 'កម្រិត ៣', digits: 5, count: 2 },
  { key: 'tier2', label: 'Tier 2', kmLabel: 'កម្រិត ២', digits: 5, count: 1 },
  { key: 'tier1', label: 'Tier 1', kmLabel: 'កម្រិត ១', digits: 5, count: 1 },
  { key: 'primary', label: 'Primary', kmLabel: 'គោល', digits: 6, count: 1 },
];

export const EV_CYCLE_TIERS: BatchTierSpec[] = [
  { key: 'primary', label: 'Primary', kmLabel: 'គោល', digits: 5, count: 1 },
  { key: 'tier1', label: 'Tier 1', kmLabel: 'កម្រិត ១', digits: 5, count: 1 },
  { key: 'tier2', label: 'Tier 2', kmLabel: 'កម្រិត ២', digits: 5, count: 2 },
  { key: 'tier3', label: 'Tier 3', kmLabel: 'កម្រិត ៣', digits: 5, count: 6 },
  { key: 'tier4', label: 'Tier 4', kmLabel: 'កម្រិត ៤', digits: 4, count: 4 },
  { key: 'tier5', label: 'Tier 5', kmLabel: 'កម្រិត ៥', digits: 4, count: 6 },
  { key: 'tier6', label: 'Tier 6', kmLabel: 'កម្រិត ៦', digits: 3, count: 3 },
  { key: 'tier7', label: 'Tier 7', kmLabel: 'កម្រិត ៧', digits: 2, count: 4 },
];

export function getCycleTierSchema(session: SessionId): BatchTierSpec[] {
  return session === 'PM_1630' ? PM_CYCLE_TIERS : EV_CYCLE_TIERS;
}

export function getDefaultRegionIds(session: SessionId): RegionId[] {
  return session === 'PM_1630' ? ['S1', 'S2', 'S3'] : ['S1'];
}

export function getDefaultRegionNames(session: SessionId): Record<RegionId, string> {
  if (session === 'PM_1630') {
    return {
      S1: 'Region 01 (S1)',
      S2: 'Region 02 (S2)',
      S3: 'Region 03 (S3)',
    };
  }
  return {
    S1: 'Zone 01 (Primary)',
    S2: 'Backup Col 2',
    S3: 'Backup Col 3',
  };
}

export function createEmptyChannelMatrixMap(): ChannelMatrixMap {
  return {
    HO: { twoDigit: '', threeDigit: '' },
    A: { twoDigit: '', threeDigit: '' },
    B: { twoDigit: '', threeDigit: '' },
    C: { twoDigit: '', threeDigit: '' },
    D: { twoDigit: '', threeDigit: '' },
    F: { twoDigit: '', threeDigit: '' },
  };
}

export function createEmptyRegions(
  session: SessionId
): Partial<Record<RegionId, RegionCycleColumn>> {
  const tiers = getCycleTierSchema(session);
  const regionIds = getDefaultRegionIds(session);
  const names = getDefaultRegionNames(session);
  const out: Partial<Record<RegionId, RegionCycleColumn>> = {};

  for (const rid of regionIds) {
    const tierData: Partial<Record<BatchTierKey, string[]>> = {};
    for (const tier of tiers) {
      tierData[tier.key] = Array.from({ length: tier.count }, () => '');
    }
    out[rid] = {
      id: rid,
      name: names[rid],
      tiers: tierData,
    };
  }
  return out;
}

export function getWindowKey(date: string, session: SessionId): string {
  return `${date}_${session}`;
}

function getTierDigits(
  col: RegionCycleColumn | undefined,
  tier: BatchTierKey,
  idx: number = 0
): string {
  const raw = col?.tiers?.[tier]?.[idx] ?? '';
  return raw.replace(/\D/g, '');
}

export function getPostDerivationHint(session: SessionId, post: PostId): string {
  if (session === 'PM_1630') {
    switch (post) {
      case 'HO':
        return 'S1 · Tier 1 tail (T2/T3)';
      case 'A':
        return 'S1 · Tier 8 (T2) & Tier 7 (T3)';
      case 'B':
        return 'S2 · Tier 8 (T2) & Tier 7 (T3)';
      case 'C':
        return 'S3 · Tier 8 (T2) & Tier 7 (T3)';
      case 'D':
        return 'S1 · Primary tail (T2/T3)';
      case 'F':
        return 'S2 · Primary tail (T2/T3)';
    }
  }
  switch (post) {
    case 'HO':
      return 'Tier 1 tail (T2/T3)';
    case 'A':
      return 'Tier 7[1] (T2) & Tier 6[1] (T3)';
    case 'B':
      return 'Tier 7[2] (T2) & Tier 6[2] (T3)';
    case 'C':
      return 'Tier 7[3] (T2) & Tier 6[3] (T3)';
    case 'D':
      return 'Tier 7[4] (T2) & Tier 5[1] tail (T3)';
    case 'F':
      return 'Primary tail (T2/T3)';
  }
}

/**
 * Deterministically derives reference Tier-2 & Tier-3 codes for Channels HO, A, B, C, D, F from
 * the multi-region Reference Grid, while honoring any manual postOverrides.
 */
export function derivePostsFromRegions(
  regions: Partial<Record<RegionId, RegionCycleColumn>> | undefined,
  session: SessionId,
  postOverrides?: Partial<Record<PostId, ChannelReferenceCodes>>
): ChannelMatrixMap {
  const derived = createEmptyChannelMatrixMap();

  if (regions) {
    const s1 = regions.S1;
    const s2 = regions.S2;
    const s3 = regions.S3;

    if (session === 'PM_1630') {
      const s1First = getTierDigits(s1, 'tier1', 0);
      const s1Eighth = getTierDigits(s1, 'tier8', 0);
      const s1Seventh = getTierDigits(s1, 'tier7', 0);
      const s2Eighth = getTierDigits(s2, 'tier8', 0);
      const s2Seventh = getTierDigits(s2, 'tier7', 0);
      const s3Eighth = getTierDigits(s3, 'tier8', 0);
      const s3Seventh = getTierDigits(s3, 'tier7', 0);
      const s1Primary = getTierDigits(s1, 'primary', 0);
      const s2Primary = getTierDigits(s2, 'primary', 0);

      derived.HO = {
        twoDigit: s1First.length >= 2 ? s1First.slice(-2) : '',
        threeDigit: s1First.length >= 3 ? s1First.slice(-3) : '',
      };
      derived.A = {
        twoDigit: s1Eighth.length >= 2 ? s1Eighth.slice(-2) : '',
        threeDigit: s1Seventh.length >= 3 ? s1Seventh.slice(-3) : '',
      };
      derived.B = {
        twoDigit: s2Eighth.length >= 2 ? s2Eighth.slice(-2) : '',
        threeDigit: s2Seventh.length >= 3 ? s2Seventh.slice(-3) : '',
      };
      derived.C = {
        twoDigit: s3Eighth.length >= 2 ? s3Eighth.slice(-2) : '',
        threeDigit: s3Seventh.length >= 3 ? s3Seventh.slice(-3) : '',
      };
      derived.D = {
        twoDigit: s1Primary.length >= 2 ? s1Primary.slice(-2) : '',
        threeDigit: s1Primary.length >= 3 ? s1Primary.slice(-3) : '',
      };
      derived.F = {
        twoDigit: s2Primary.length >= 2 ? s2Primary.slice(-2) : '',
        threeDigit: s2Primary.length >= 3 ? s2Primary.slice(-3) : '',
      };
    } else {
      const primary0 = getTierDigits(s1, 'primary', 0);
      const tier1_0 = getTierDigits(s1, 'tier1', 0);
      const tier7_0 = getTierDigits(s1, 'tier7', 0);
      const tier7_1 = getTierDigits(s1, 'tier7', 1);
      const tier7_2 = getTierDigits(s1, 'tier7', 2);
      const tier7_3 = getTierDigits(s1, 'tier7', 3);
      const tier6_0 = getTierDigits(s1, 'tier6', 0);
      const tier6_1 = getTierDigits(s1, 'tier6', 1);
      const tier6_2 = getTierDigits(s1, 'tier6', 2);
      const tier5_0 = getTierDigits(s1, 'tier5', 0);

      derived.HO = {
        twoDigit: tier1_0.length >= 2 ? tier1_0.slice(-2) : '',
        threeDigit: tier1_0.length >= 3 ? tier1_0.slice(-3) : '',
      };
      derived.F = {
        twoDigit: primary0.length >= 2 ? primary0.slice(-2) : '',
        threeDigit: primary0.length >= 3 ? primary0.slice(-3) : '',
      };
      derived.A = {
        twoDigit: tier7_0.length >= 2 ? tier7_0.slice(-2) : '',
        threeDigit: tier6_0.length >= 3 ? tier6_0.slice(-3) : '',
      };
      derived.B = {
        twoDigit: tier7_1.length >= 2 ? tier7_1.slice(-2) : '',
        threeDigit: tier6_1.length >= 3 ? tier6_1.slice(-3) : '',
      };
      derived.C = {
        twoDigit: tier7_2.length >= 2 ? tier7_2.slice(-2) : '',
        threeDigit: tier6_2.length >= 3 ? tier6_2.slice(-3) : '',
      };
      derived.D = {
        twoDigit: tier7_3.length >= 2 ? tier7_3.slice(-2) : '',
        threeDigit: tier5_0.length >= 3 ? tier5_0.slice(-3) : '',
      };
    }
  }

  if (postOverrides) {
    for (const p of ALL_POSTS) {
      const ov = postOverrides[p];
      if (!ov) continue;
      derived[p] = {
        twoDigit: ov.twoDigit !== undefined ? ov.twoDigit : derived[p].twoDigit,
        threeDigit: ov.threeDigit !== undefined ? ov.threeDigit : derived[p].threeDigit,
      };
    }
  }

  return derived;
}

/**
 * Extracts all 2-digit and 3-digit ending codes across all tiers in region columns,
 * accumulating exact match counts and source tier coordinates.
 */
export function extractStandardPool(
  regions: Partial<Record<RegionId, RegionCycleColumn>> | undefined,
  filterRegions?: RegionId[]
): StandardPoolEntry[] {
  if (!regions) return [];

  const map = new Map<string, StandardPoolEntry>();
  const regionOrder = filterRegions ?? ALL_REGIONS;

  for (const rid of regionOrder) {
    const col = regions[rid];
    if (!col) continue;

    for (const [tierKey, values] of Object.entries(col.tiers)) {
      if (!values) continue;
      const tier = tierKey as BatchTierKey;

      values.forEach((rawVal, idx) => {
        const digits = (rawVal ?? '').replace(/\D/g, '');
        if (digits.length >= 2) {
          const end2 = digits.slice(-2);
          const key2 = `${rid}_T2_${end2}`;
          let entry2 = map.get(key2);
          if (!entry2) {
            entry2 = {
              number: end2,
              skuTier: 'TIER_2',
              regionId: rid,
              matchCount: 0,
              sources: [],
            };
            map.set(key2, entry2);
          }
          entry2.matchCount += 1;
          entry2.sources.push({ tier, index: idx, fullCode: digits });
        }

        if (digits.length >= 3) {
          const end3 = digits.slice(-3);
          const key3 = `${rid}_T3_${end3}`;
          let entry3 = map.get(key3);
          if (!entry3) {
            entry3 = {
              number: end3,
              skuTier: 'TIER_3',
              regionId: rid,
              matchCount: 0,
              sources: [],
            };
            map.set(key3, entry3);
          }
          entry3.matchCount += 1;
          entry3.sources.push({ tier, index: idx, fullCode: digits });
        }
      });
    }
  }

  return Array.from(map.values()).sort((a, b) => {
    if (b.matchCount !== a.matchCount) return b.matchCount - a.matchCount;
    if (a.regionId !== b.regionId) return a.regionId.localeCompare(b.regionId);
    return a.number.localeCompare(b.number);
  });
}

export function countStandardMatchesForRegion(
  regionCol: RegionCycleColumn | undefined,
  skuTier: SkuTier,
  targetNumber: string
): number {
  if (!regionCol) return 0;
  const suffixLen = skuTier === 'TIER_2' ? 2 : 3;
  let matches = 0;

  for (const values of Object.values(regionCol.tiers)) {
    if (!values) continue;
    for (const rawVal of values) {
      const digits = (rawVal ?? '').replace(/\D/g, '');
      if (digits.length >= suffixLen && digits.slice(-suffixLen) === targetNumber) {
        matches += 1;
      }
    }
  }
  return matches;
}

export function getEffectiveChannelPosts(windowResult: WindowReferenceRecord): ChannelMatrixMap {
  if (windowResult.regions) {
    const hasRegionData = Object.values(windowResult.regions).some((col) =>
      col
        ? Object.values(col.tiers).some((arr) =>
            arr?.some((v) => v.replace(/\D/g, '').length >= 2)
          )
        : false
    );
    if (hasRegionData) {
      return derivePostsFromRegions(
        windowResult.regions,
        windowResult.session,
        windowResult.postOverrides
      );
    }
  }
  return windowResult.posts;
}

export function settleSession(
  orders: BatchOrder[],
  windowResult: WindowReferenceRecord | undefined
): {
  settlements: OrderSettlement[];
  matchedOrders: OrderSettlement[];
  totalMatches: number;
  totalSettlementKHR: number;
} {
  const activeOrders = orders.filter((o) => o.status === 'ACTIVE');
  assertUniqueActiveOrderIds(activeOrders);
  activeOrders.forEach(assertValidSettlementOrder);
  if (windowResult) {
    for (const order of activeOrders) {
      if (order.date !== windowResult.date || order.session !== windowResult.session) {
        throw new Error(`Order ${order.id} does not belong to the selected settlement window.`);
      }
    }
  }
  if (!windowResult || windowResult.status === 'UNENTERED') {
    return {
      settlements: activeOrders.map((o) => ({
        order: o,
        matches: [],
        matchCount: 0,
        totalRebateKHR: 0,
        unpaidCostKHR:
          o.paymentMode === 'CREDIT' ? subtractKHR(o.netTotalKHR, o.paidAmountKHR) : 0,
        netSettlementDueKHR: 0,
      })),
      matchedOrders: [],
      totalMatches: 0,
      totalSettlementKHR: 0,
    };
  }

  const effectivePosts = getEffectiveChannelPosts(windowResult);
  const settlements: OrderSettlement[] = [];
  let totalMatches = 0;
  let totalSettlementKHR = 0;

  for (const order of activeOrders) {
    const matches: OrderMatchDetail[] = [];

    for (const line of order.lines) {
      const factor = line.skuTier === 'TIER_2' ? order.rateFactorT2 : order.rateFactorT3;

      if (line.allocationMode === 'STANDARD') {
        const regionsToCheck: RegionId[] =
          line.standardRegions && line.standardRegions.length > 0 ? line.standardRegions : ['S1'];

        for (const rid of regionsToCheck) {
          const regionCol = windowResult.regions?.[rid];
          if (!regionCol) continue;

          for (const num of line.expandedNumbers) {
            const matchCount = countStandardMatchesForRegion(regionCol, line.skuTier, num);
            if (matchCount > 0) {
              const settlementKHR = multiplyKHR(line.unitRateKHR, matchCount, factor);
              matches.push({
                lineId: line.id,
                rawInput: line.rawInput,
                allocationMode: 'STANDARD',
                post: 'F',
                regionId: rid,
                matchMultiplierCount: matchCount,
                skuTier: line.skuTier,
                matchedNumber: num,
                unitRateKHR: line.unitRateKHR,
                rateFactor: factor,
                settlementKHR,
              });
            }
          }
        }
        continue;
      }

      for (const post of line.posts) {
        const channelRef = effectivePosts[post];
        if (!channelRef) continue;

        const targetRefNum =
          line.skuTier === 'TIER_2' ? channelRef.twoDigit.trim() : channelRef.threeDigit.trim();
        if (!targetRefNum) continue;

        for (const num of line.expandedNumbers) {
          if (num === targetRefNum) {
            const settlementKHR = multiplyKHR(line.unitRateKHR, factor);
            matches.push({
              lineId: line.id,
              rawInput: line.rawInput,
              allocationMode: 'CHANNEL',
              post,
              skuTier: line.skuTier,
              matchedNumber: num,
              unitRateKHR: line.unitRateKHR,
              rateFactor: factor,
              settlementKHR,
            });
          }
        }
      }
    }

    const totalRebateKHR = sumKHR(matches.map((m) => m.settlementKHR));
    const unpaidCostKHR =
      order.paymentMode === 'CREDIT'
        ? subtractKHR(order.netTotalKHR, order.paidAmountKHR)
        : 0;
    const netSettlementDueKHR = subtractKHR(totalRebateKHR, unpaidCostKHR);

    const orderMatchCount = matches.reduce((total, match) => {
      const next = total + (match.matchMultiplierCount ?? 1);
      if (!Number.isSafeInteger(next)) {
        throw new RangeError('Settlement match count exceeds the safe integer range.');
      }
      return next;
    }, 0);
    totalMatches += orderMatchCount;
    if (!Number.isSafeInteger(totalMatches)) {
      throw new RangeError('Total settlement match count exceeds the safe integer range.');
    }
    totalSettlementKHR = addKHR(totalSettlementKHR, totalRebateKHR);

    settlements.push({
      order,
      matches,
      matchCount: matches.length,
      totalRebateKHR,
      unpaidCostKHR,
      netSettlementDueKHR,
    });
  }

  const matchedOrders = settlements
    .filter((s) => s.matchCount > 0)
    .sort((a, b) => b.totalRebateKHR - a.totalRebateKHR);

  return {
    settlements,
    matchedOrders,
    totalMatches,
    totalSettlementKHR,
  };
}

export function computeCustomerSettlementPreviews(
  settlements: OrderSettlement[]
): CustomerSettlementPreview[] {
  const map = new Map<string, CustomerSettlementPreview>();

  for (const st of settlements) {
    const o = st.order;
    let entry = map.get(o.buyerId);
    if (!entry) {
      entry = {
        buyerId: o.buyerId,
        buyerName: o.buyerName,
        orderCount: 0,
        grossCollectedKHR: 0,
        discountKHR: 0,
        netBilledKHR: 0,
        unpaidCreditKHR: 0,
        channelRebateKHR: 0,
        standardRebateKHR: 0,
        totalRebateKHR: 0,
        netSettlementToBuyerKHR: 0,
      };
      map.set(o.buyerId, entry);
    }

    entry.orderCount += 1;
    entry.grossCollectedKHR = addKHR(entry.grossCollectedKHR, o.grossTotalKHR);
    entry.discountKHR = addKHR(entry.discountKHR, o.discountAmountKHR);
    entry.netBilledKHR = addKHR(entry.netBilledKHR, o.netTotalKHR);
    entry.unpaidCreditKHR = addKHR(entry.unpaidCreditKHR, st.unpaidCostKHR);

    for (const m of st.matches) {
      if (m.allocationMode === 'STANDARD') {
        entry.standardRebateKHR = addKHR(entry.standardRebateKHR, m.settlementKHR);
      } else {
        entry.channelRebateKHR = addKHR(entry.channelRebateKHR, m.settlementKHR);
      }
    }
    entry.totalRebateKHR = addKHR(entry.totalRebateKHR, st.totalRebateKHR);
    entry.netSettlementToBuyerKHR = subtractKHR(entry.totalRebateKHR, entry.unpaidCreditKHR);
  }

  return Array.from(map.values()).sort(
    (a, b) => Math.abs(b.netSettlementToBuyerKHR) - Math.abs(a.netSettlementToBuyerKHR)
  );
}

function hashSeed(input: string): number {
  let h = 2166136261;
  for (let i = 0; i < input.length; i++) {
    h ^= input.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

function createSeededRng(seedStr: string): () => number {
  let state = hashSeed(seedStr) || 1;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function randomDigits(rng: () => number, length: number): string {
  let out = '';
  for (let i = 0; i < length; i++) {
    out += String(Math.floor(rng() * 10));
  }
  return out;
}

/**
 * Deterministic reference code generator keyed strictly by (date, session).
 * Generates all region tier tables and automatically derives the 6-channel (HO, A, B, C, D, F) map.
 */
export function generateDeterministicReferenceSheet(
  date: string,
  session: SessionId
): WindowReferenceRecord {
  const rng = createSeededRng(`POS_CYCLE_REF_${date}_${session}`);
  const tiers = getCycleTierSchema(session);
  const regionIds = getDefaultRegionIds(session);
  const names = getDefaultRegionNames(session);
  const regions: Partial<Record<RegionId, RegionCycleColumn>> = {};

  for (const rid of regionIds) {
    const tierData: Partial<Record<BatchTierKey, string[]>> = {};
    for (const tier of tiers) {
      tierData[tier.key] = Array.from({ length: tier.count }, () =>
        randomDigits(rng, tier.digits)
      );
    }
    regions[rid] = {
      id: rid,
      name: names[rid],
      tiers: tierData,
    };
  }

  const posts = derivePostsFromRegions(regions, session);

  return {
    key: getWindowKey(date, session),
    date,
    session,
    posts,
    regions,
    postOverrides: {},
    status: 'DRAFT',
    sourceLabel:
      session === 'PM_1630'
        ? 'Reference Sheet · Cycle-A Region 01-03'
        : 'Reference Sheet · Cycle-B Zone 01',
    fetchedAt: new Date().toISOString(),
  };
}

export function computeSessionMetrics(
  date: string,
  session: SessionId,
  allOrders: BatchOrder[],
  windowResult?: WindowReferenceRecord
): SessionSummaryMetrics {
  const sessionOrders = allOrders.filter((o) => o.date === date && o.session === session);
  const active = sessionOrders.filter((o) => o.status === 'ACTIVE');
  const voided = sessionOrders.filter((o) => o.status === 'VOIDED');

  assertUniqueActiveOrderIds(active);
  active.forEach(assertValidSettlementOrder);

  const grossSalesKHR = sumKHR(active.map((o) => o.grossTotalKHR));
  const discountTotalKHR = sumKHR(active.map((o) => o.discountAmountKHR));
  const netCollectedKHR = sumKHR(active.map((o) => o.netTotalKHR));
  const cashCollectedKHR = sumKHR(active.map((o) =>
    o.paymentMode === 'CASH' ? o.netTotalKHR : o.paidAmountKHR
  ));
  const creditIssuedKHR = sumKHR(active.map((o) =>
    o.paymentMode === 'CREDIT' ? subtractKHR(o.netTotalKHR, o.paidAmountKHR) : 0
  ));

  const isSettled = Boolean(windowResult && windowResult.status === 'CONFIRMED');
  const settlement = isSettled ? settleSession(active, windowResult) : null;
  const totalSettlementKHR = settlement ? settlement.totalSettlementKHR : 0;
  const netProfitKHR = subtractKHR(netCollectedKHR, totalSettlementKHR);

  return {
    date,
    session,
    activeOrderCount: active.length,
    voidedOrderCount: voided.length,
    grossSalesKHR,
    discountTotalKHR,
    netCollectedKHR,
    cashCollectedKHR,
    creditIssuedKHR,
    totalSettlementKHR,
    netProfitKHR,
    isSettled,
  };
}

/**
 * Returns each active order's remaining confirmed net settlement payable.
 * Legacy cleared flags and legacy unallocated payouts are honored so historical
 * records are not paid a second time.
 */
export function computeOutstandingSettlementByOrder(
  orders: BatchOrder[],
  windowResults: Record<string, WindowReferenceRecord>,
  payments: LedgerPayment[]
): Map<string, number> {
  const activeOrders = orders.filter((order) => order.status === 'ACTIVE');
  assertUniqueActiveOrderIds(activeOrders);
  activeOrders.forEach(assertValidSettlementOrder);

  const rebateByOrder = new Map<string, number>();
  for (const windowResult of Object.values(windowResults)) {
    if (windowResult.status !== 'CONFIRMED') continue;
    const windowOrders = activeOrders.filter(
      (order) => order.date === windowResult.date && order.session === windowResult.session
    );
    const { settlements } = settleSession(windowOrders, windowResult);
    for (const settlement of settlements) {
      if (settlement.totalRebateKHR > 0) {
        rebateByOrder.set(settlement.order.id, settlement.totalRebateKHR);
      }
    }
  }

  const reversedIds = new Set(
    payments.map((payment) => payment.reversalOfPaymentId).filter((id): id is string => Boolean(id))
  );
  const activePayouts = payments.filter(
    (payment) => payment.direction === 'PAY_SETTLEMENT' && !reversedIds.has(payment.id)
  );
  const legacyCollectionsByBuyer = new Map<string, number>();
  for (const payment of payments) {
    if (
      payment.direction === 'COLLECT_CREDIT' &&
      !reversedIds.has(payment.id) &&
      (!payment.allocations || payment.allocations.length === 0)
    ) {
      if (!Number.isSafeInteger(payment.amountKHR) || payment.amountKHR <= 0) {
        throw new Error(`Legacy credit collection ${payment.id} has an invalid amount.`);
      }
      legacyCollectionsByBuyer.set(
        payment.buyerId,
        addKHR(legacyCollectionsByBuyer.get(payment.buyerId) ?? 0, payment.amountKHR)
      );
    }
  }
  const allocatedByOrder = new Map<string, number>();

  for (const payment of activePayouts) {
    if (!Number.isSafeInteger(payment.amountKHR) || payment.amountKHR >= 0) {
      throw new Error(`Settlement payout ${payment.id} must have a negative safe whole-riel amount.`);
    }
    // Legacy unallocated payouts remain informational. Their order cannot be
    // safely inferred, so they are not silently assigned to unrelated orders.
    if (!payment.allocations?.length) continue;

    let allocationTotal = 0;
    const seen = new Set<string>();
    for (const allocation of payment.allocations) {
      if (!allocation.orderId?.trim() || seen.has(allocation.orderId) ||
          !Number.isSafeInteger(allocation.amountKHR) || allocation.amountKHR <= 0) {
        throw new Error(`Settlement payout ${payment.id} contains an invalid allocation.`);
      }
      seen.add(allocation.orderId);
      const order = activeOrders.find((candidate) => candidate.id === allocation.orderId);
      if (!order || order.buyerId !== payment.buyerId) {
        throw new Error(`Settlement payout ${payment.id} references a missing or unrelated order.`);
      }
      allocationTotal = addKHR(allocationTotal, allocation.amountKHR);
      allocatedByOrder.set(
        allocation.orderId,
        addKHR(allocatedByOrder.get(allocation.orderId) ?? 0, allocation.amountKHR)
      );
    }
    if (allocationTotal !== Math.abs(payment.amountKHR)) {
      throw new Error(`Settlement payout ${payment.id} does not match its allocations.`);
    }
  }

  // A cleared flag without a linked payout is a legacy manual clearance.
  // A newly cleared order has an allocation and remains available for validation.
  for (const order of activeOrders) {
    if (order.settlementCleared && !allocatedByOrder.has(order.id)) {
      rebateByOrder.delete(order.id);
    }
  }

  // Preserve the historical customer-level netting rule: all outstanding
  // credit for a buyer offsets that buyer's confirmed rebates before any payout.
  const dueByOrder = new Map(rebateByOrder);
  const buyerIds = new Set(activeOrders.map((order) => order.buyerId));
  for (const buyerId of buyerIds) {
    const outstandingCredit = sumKHR(activeOrders
      .filter((order) => order.buyerId === buyerId && order.paymentMode === 'CREDIT')
      .map((order) => subtractKHR(order.netTotalKHR, order.paidAmountKHR)));
    let creditRemaining = Math.max(
      0,
      subtractKHR(outstandingCredit, legacyCollectionsByBuyer.get(buyerId) ?? 0)
    );
    const eligible = activeOrders
      .filter((order) => order.buyerId === buyerId && (dueByOrder.get(order.id) ?? 0) > 0)
      .sort((a, b) =>
        a.date.localeCompare(b.date) ||
        a.createdAt.localeCompare(b.createdAt) ||
        a.id.localeCompare(b.id)
      );
    for (const order of eligible) {
      if (creditRemaining === 0) break;
      const due = dueByOrder.get(order.id) ?? 0;
      const offset = Math.min(due, creditRemaining);
      dueByOrder.set(order.id, due - offset);
      creditRemaining -= offset;
    }
  }

  for (const [orderId, allocated] of allocatedByOrder) {
    const due = dueByOrder.get(orderId) ?? 0;
    if (allocated > due) {
      throw new Error(`Settlement payouts exceed the customer's net confirmed payable amount for order ${orderId}.`);
    }
    dueByOrder.set(orderId, due - allocated);
  }

  return dueByOrder;
}

export function allocateSettlementPayout(
  orders: BatchOrder[],
  windowResults: Record<string, WindowReferenceRecord>,
  payments: LedgerPayment[],
  buyerId: string,
  amountKHR: number
): { allocations: Array<{ orderId: string; amountKHR: number }>; allocatedAmountKHR: number } {
  if (!buyerId?.trim()) throw new Error('A valid customer is required.');
  assertNonNegativeSafeKHR(amountKHR, 'Settlement payout amount');
  if (amountKHR === 0) throw new Error('Settlement payout must be greater than zero.');

  const outstanding = computeOutstandingSettlementByOrder(orders, windowResults, payments);
  const eligible = orders
    .filter((order) => order.status === 'ACTIVE' && order.buyerId === buyerId)
    .map((order) => ({ order, due: outstanding.get(order.id) ?? 0 }))
    .filter((entry) => entry.due > 0)
    .sort((a, b) =>
      a.order.date.localeCompare(b.order.date) ||
      a.order.createdAt.localeCompare(b.order.createdAt) ||
      a.order.id.localeCompare(b.order.id)
    );

  const totalDue = sumKHR(eligible.map((entry) => entry.due));
  if (amountKHR > totalDue) {
    throw new Error(`Settlement payout exceeds the customer's remaining confirmed payable balance by ${amountKHR - totalDue} KHR.`);
  }

  let remaining = amountKHR;
  const allocations: Array<{ orderId: string; amountKHR: number }> = [];
  for (const entry of eligible) {
    if (remaining === 0) break;
    const allocated = Math.min(entry.due, remaining);
    allocations.push({ orderId: entry.order.id, amountKHR: allocated });
    remaining -= allocated;
  }
  if (remaining !== 0) throw new Error('Settlement payout could not be fully allocated.');
  return { allocations, allocatedAmountKHR: amountKHR };
}

export interface CustomerLedgerSummary {
  buyer: BuyerProfile;
  totalOrders: number;
  totalNetVolumeKHR: number;
  unpaidCreditKHR: number;
  totalRebateKHR: number;
  unsettledCreditKHR: number;
  paymentsCollectedKHR: number;
  settlementsPaidKHR: number;
  /** Positive = Customer owes Operator; Negative = Operator owes Customer */
  netBalanceDueFromBuyerKHR: number;
}

export function computeCustomerLedgerSummaries(
  buyers: BuyerProfile[],
  orders: BatchOrder[],
  windowResults: Record<string, WindowReferenceRecord>,
  payments: LedgerPayment[]
): CustomerLedgerSummary[] {
  const activeOrders = orders.filter((o) => o.status === 'ACTIVE');
  assertUniqueActiveOrderIds(activeOrders);
  activeOrders.forEach(assertValidSettlementOrder);

  // Fail closed on duplicate IDs and malformed reversal relationships before totals are derived.
  assertValidPaymentHistory(payments);

  // Validate and calculate remaining order-level payout capacity without changing
  // the established customer-level net balance formula.
  computeOutstandingSettlementByOrder(activeOrders, windowResults, payments);
  const orderRebateMap = new Map<string, number>();
  const confirmedWindows = Object.values(windowResults).filter((w) => w.status === 'CONFIRMED');
  for (const winRef of confirmedWindows) {
    const sessionOrders = activeOrders.filter(
      (o) => o.date === winRef.date && o.session === winRef.session
    );
    const { settlements } = settleSession(sessionOrders, winRef);
    for (const st of settlements) orderRebateMap.set(st.order.id, st.totalRebateKHR);
  }

  const reversedPaymentIds = new Set(
    payments.map((payment) => payment.reversalOfPaymentId).filter((id): id is string => Boolean(id))
  );

  return buyers.map((buyer) => {
    const bOrders = activeOrders.filter((o) => o.buyerId === buyer.id);
    const totalNetVolumeKHR = sumKHR(bOrders.map((o) => o.netTotalKHR));
    const unpaidCreditKHR = sumKHR(bOrders.map((o) =>
      o.paymentMode === 'CREDIT' ? subtractKHR(o.netTotalKHR, o.paidAmountKHR) : 0
    ));

    const bPayments = payments.filter(
      (payment) => payment.buyerId === buyer.id && !reversedPaymentIds.has(payment.id)
    );
    const allocatedPayoutByOrder = new Map<string, number>();
    for (const payment of bPayments) {
      if (payment.direction !== 'PAY_SETTLEMENT' || !payment.allocations?.length) continue;
      for (const allocation of payment.allocations) {
        allocatedPayoutByOrder.set(
          allocation.orderId,
          addKHR(allocatedPayoutByOrder.get(allocation.orderId) ?? 0, allocation.amountKHR)
        );
      }
    }

    let totalRebateKHR = 0;
    let unsettledCreditKHR = 0;
    for (const order of bOrders) {
      const rebate = orderRebateMap.get(order.id) ?? 0;
      totalRebateKHR = addKHR(totalRebateKHR, rebate);
      // Old cleared flags without allocations already represented a manual
      // clearance. New payouts are deducted from the rebate exactly once.
      if (!order.settlementCleared || allocatedPayoutByOrder.has(order.id)) {
        const allocated = allocatedPayoutByOrder.get(order.id) ?? 0;
        if (allocated > rebate) {
          throw new Error(`Settlement payouts exceed the rebate for order ${order.id}.`);
        }
        unsettledCreditKHR = addKHR(unsettledCreditKHR, rebate - allocated);
      }
    }
    const paymentsCollectedKHR = bPayments
      .filter((p) => p.direction === 'COLLECT_CREDIT')
      .reduce((sum, payment) => addKHR(sum, payment.amountKHR), 0);
    const legacyUnallocatedCollectionsKHR = bPayments
      .filter(
        (payment) =>
          payment.direction === 'COLLECT_CREDIT' &&
          (!payment.allocations || payment.allocations.length === 0)
      )
      .reduce((sum, payment) => addKHR(sum, payment.amountKHR), 0);
    const settlementsPaidKHR = bPayments
      .filter((p) => p.direction === 'PAY_SETTLEMENT')
      .reduce((sum, p) => addKHR(sum, Math.abs(p.amountKHR)), 0);

    // New collections already reduce order.paidAmountKHR through allocations.
    // Only legacy unallocated collections are deducted at customer-ledger level.
    const remainingCreditKHR = Math.max(0, subtractKHR(unpaidCreditKHR, legacyUnallocatedCollectionsKHR));
    const netBalanceDueFromBuyerKHR = subtractKHR(remainingCreditKHR, unsettledCreditKHR);

    return {
      buyer,
      totalOrders: bOrders.length,
      totalNetVolumeKHR,
      unpaidCreditKHR: remainingCreditKHR,
      totalRebateKHR,
      unsettledCreditKHR,
      paymentsCollectedKHR,
      settlementsPaidKHR,
      netBalanceDueFromBuyerKHR,
    };
  });
}
