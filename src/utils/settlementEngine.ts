import {
  ALL_POSTS,
  getSessionPosts,
  isDaytimeVnSession,
  isEveningTemplateSession,
  isKhmerSession,
  isSession12Lo,
  PM_STATION_REGIONS,
  SESSION_CONFIGS,
} from '../types/pos.ts';
import type {
  BatchOrder,
  BatchTierKey,
  BuyerProfile,
  ChannelMatrixMap,
  ChannelReferenceCodes,
  CustomerSettlementPreview,
  LedgerPayment,
  LoPoolEntry,
  LoRuleConfig,
  OrderMatchDetail,
  OrderSettlement,
  PostId,
  RegionCycleColumn,
  RegionId,
  SessionId,
  SessionSummaryMetrics,
  SkuTier,
  WindowReferenceRecord,
} from '../types/pos.ts';
import { addKHR, multiplyKHR, subtractKHR, sumKHR } from './money.ts';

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
    [order.rateFactorT2, '2D payout rate'],
    [order.rateFactorT3, '3D payout rate'],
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
  prizeTag?: string;
  digits: number;
  count: number;
}

export const PM_CYCLE_TIERS: BatchTierSpec[] = [
  { key: 'tier8', label: 'G.8', kmLabel: 'រង្វាន់ទី ៨', prizeTag: '200N', digits: 2, count: 1 },
  { key: 'tier7', label: 'G.7', kmLabel: 'រង្វាន់ទី ៧', prizeTag: '500N', digits: 3, count: 1 },
  { key: 'tier6', label: 'G.6', kmLabel: 'រង្វាន់ទី ៦', prizeTag: '1.5Tr', digits: 4, count: 3 },
  { key: 'tier5', label: 'G.5', kmLabel: 'រង្វាន់ទី ៥', prizeTag: '5Tr', digits: 4, count: 1 },
  { key: 'tier4', label: 'G.4', kmLabel: 'រង្វាន់ទី ៤', prizeTag: '8Tr', digits: 5, count: 7 },
  { key: 'tier3', label: 'G.3', kmLabel: 'រង្វាន់ទី ៣', prizeTag: '12Tr', digits: 5, count: 2 },
  { key: 'tier2', label: 'G.2', kmLabel: 'រង្វាន់ទី ២', prizeTag: '15Tr', digits: 5, count: 1 },
  { key: 'tier1', label: 'G.1', kmLabel: 'រង្វាន់ទី ១', prizeTag: '30Tr', digits: 5, count: 1 },
  { key: 'primary', label: 'Special', kmLabel: 'រង្វាន់ពិសេស', prizeTag: '2Tỷ', digits: 6, count: 1 },
];

export const EV_CYCLE_TIERS: BatchTierSpec[] = [
  { key: 'tier7', label: 'G.7', kmLabel: 'រង្វាន់ទី ៧', digits: 2, count: 4 },
  { key: 'tier6', label: 'G.6', kmLabel: 'រង្វាន់ទី ៦', digits: 3, count: 3 },
  { key: 'tier5', label: 'G.5', kmLabel: 'រង្វាន់ទី ៥', digits: 4, count: 6 },
  { key: 'tier4', label: 'G.4', kmLabel: 'រង្វាន់ទី ៤', digits: 4, count: 4 },
  { key: 'tier3', label: 'G.3', kmLabel: 'រង្វាន់ទី ៣', digits: 5, count: 6 },
  { key: 'tier2', label: 'G.2', kmLabel: 'រង្វាន់ទី ២', digits: 5, count: 2 },
  { key: 'tier1', label: 'G.1', kmLabel: 'រង្វាន់ទី ១', digits: 5, count: 1 },
  { key: 'primary', label: 'G.ĐB', kmLabel: 'រង្វាន់ពិសេស', digits: 5, count: 1 },
];

export interface EveningSequenceSlot {
  sequenceNumber: number; // 19 down to 1
  tierKey: BatchTierKey;
  tierLabel: string;
  slotIndex: number;
  digits: number;
}

/**
 * Maps the 19 multi-digit regular draw slots in 6:30 PM (EV_1830) from 19 down to 1:
 * G.1 (5D x 1 => 19), G.2 (5D x 2 => 18..17), G.3 (5D x 6 => 16..11),
 * G.4 (4D x 4 => 10..7), G.5 (4D x 6 => 6..1).
 */
export const EV_SEQUENCE_SLOTS: EveningSequenceSlot[] = (() => {
  const tiers: Array<{ key: BatchTierKey; label: string; digits: number; count: number }> = [
    { key: 'tier1', label: 'G.1', digits: 5, count: 1 },
    { key: 'tier2', label: 'G.2', digits: 5, count: 2 },
    { key: 'tier3', label: 'G.3', digits: 5, count: 6 },
    { key: 'tier4', label: 'G.4', digits: 4, count: 4 },
    { key: 'tier5', label: 'G.5', digits: 4, count: 6 },
  ];
  const slots: EveningSequenceSlot[] = [];
  let seq = 19;
  for (const t of tiers) {
    for (let i = 0; i < t.count; i++) {
      slots.push({
        sequenceNumber: seq--,
        tierKey: t.key,
        tierLabel: t.label,
        slotIndex: i,
        digits: t.digits,
      });
    }
  }
  return slots;
})();

const EV_SEQUENCE_LOOKUP = new Map<string, number>(
  EV_SEQUENCE_SLOTS.map((s) => [`${s.tierKey}_${s.slotIndex}`, s.sequenceNumber])
);

export function getEveningSequenceNumber(
  tierKey: BatchTierKey,
  slotIndex: number
): number | null {
  return EV_SEQUENCE_LOOKUP.get(`${tierKey}_${slotIndex}`) ?? null;
}

export const PM_12LO_CYCLE_TIERS: BatchTierSpec[] = [
  { key: 'tier8', label: 'G.8', kmLabel: 'រង្វាន់ទី ៨', prizeTag: '100N', digits: 2, count: 1 },
  { key: 'tier7', label: 'G.7', kmLabel: 'រង្វាន់ទី ៧', prizeTag: '200N', digits: 3, count: 1 },
  { key: 'tier6', label: 'G.6', kmLabel: 'រង្វាន់ទី ៦', prizeTag: '400N', digits: 4, count: 3 },
  { key: 'tier5', label: 'G.5', kmLabel: 'រង្វាន់ទី ៥', prizeTag: '1Tr', digits: 5, count: 1 },
  { key: 'tier4', label: 'G.4', kmLabel: 'រង្វាន់ទី ៤', prizeTag: '3Tr', digits: 5, count: 7 },
  { key: 'tier3', label: 'G.3', kmLabel: 'រង្វាន់ទី ៣', prizeTag: '10Tr', digits: 5, count: 1 },
  { key: 'primary', label: 'Special', kmLabel: 'រង្វាន់ពិសេស', prizeTag: '2Tỷ', digits: 6, count: 1 },
];

export function getCycleTierSchema(session: SessionId): BatchTierSpec[] {
  if (isSession12Lo(session)) return PM_12LO_CYCLE_TIERS;
  return isDaytimeVnSession(session) ? PM_CYCLE_TIERS : EV_CYCLE_TIERS;
}

export const DEFAULT_PM_LO_RULE_CONFIG: LoRuleConfig = {
  preset: 'ALL_TIERS',
  includedTiers: ['tier8', 'tier7', 'tier6', 'tier5', 'tier4', 'tier3', 'tier2', 'tier1', 'primary'],
  channelLabel: 'S1 · 4:30 PM (18× 2D / 17× 3D)',
  allow2D: true,
  allow3D: true,
  billingMode: 'PER_DRAW',
  stationScope: 'S1',
};

export const DEFAULT_EV_LO_RULE_CONFIG: LoRuleConfig = {
  preset: 'ALL_TIERS',
  includedTiers: ['tier7', 'tier6', 'tier5', 'tier4', 'tier3', 'tier2', 'tier1', 'primary'],
  channelLabel: 'S1 · 6:30 PM (27× 2D / 23× 3D)',
  allow2D: true,
  allow3D: true,
  billingMode: 'PER_DRAW',
  stationScope: 'S1',
};

export const DEFAULT_LO_RULE_BY_SESSION: {
  PM_1630: LoRuleConfig;
  EV_1830: LoRuleConfig;
} & Partial<Record<SessionId, LoRuleConfig>> = {
  PM_1630: DEFAULT_PM_LO_RULE_CONFIG,
  EV_1830: DEFAULT_EV_LO_RULE_CONFIG,
};

export type LoRuleInput = LoRuleConfig | Partial<Record<SessionId, LoRuleConfig>>;

export function getSessionLoRuleConfig(
  loRuleInput: LoRuleInput | undefined,
  session: SessionId
): LoRuleConfig {
  const base = isDaytimeVnSession(session)
    ? DEFAULT_PM_LO_RULE_CONFIG
    : DEFAULT_EV_LO_RULE_CONFIG;
  if (!loRuleInput) return base;
  const validKeys = new Set(getCycleTierSchema(session).map((t) => t.key));

  if ('preset' in loRuleInput) {
    const filtered = loRuleInput.includedTiers.filter((k) => validKeys.has(k));
    return {
      ...base,
      ...loRuleInput,
      includedTiers: filtered.length > 0 ? filtered : base.includedTiers,
      billingMode: loRuleInput.billingMode ?? base.billingMode,
      stationScope: session === 'EV_1830' ? 'S1' : (loRuleInput.stationScope ?? base.stationScope),
    };
  }

  const perSession = loRuleInput[session];
  if (!perSession) return base;
  const filtered = perSession.includedTiers.filter((k) => validKeys.has(k));
  return {
    ...base,
    ...perSession,
    includedTiers: filtered.length > 0 ? filtered : base.includedTiers,
    billingMode: perSession.billingMode ?? base.billingMode,
    stationScope: session === 'EV_1830' ? 'S1' : (perSession.stationScope ?? base.stationScope),
  };
}

export function getLoDrawSlotCount(
  session: SessionId,
  skuTier: SkuTier,
  loRuleInput?: LoRuleInput,
  stationCount: number = 1
): number {
  const cfg = getSessionLoRuleConfig(loRuleInput, session);
  if (cfg.billingMode === 'FLAT_UNIT') return 1;

  const minDigits = skuTier === 'TIER_3' ? 3 : 2;
  const included = new Set(cfg.includedTiers);
  const perStationTotal = getCycleTierSchema(session).reduce((sum, spec) => {
    if (!included.has(spec.key) || spec.digits < minDigits) return sum;
    return sum + spec.count;
  }, 0);

  const safeStations = isDaytimeVnSession(session) ? Math.max(1, stationCount) : 1;
  return Math.max(1, perStationTotal * safeStations);
}

export function getDefaultRegionIds(session: SessionId): RegionId[] {
  return session === 'PM_1630' ? [...PM_STATION_REGIONS] : ['S1'];
}

export function getDefaultRegionNames(session: SessionId): Record<RegionId, string> {
  const cfg = SESSION_CONFIGS[session];
  const s1Name =
    session === 'PM_1630'
      ? 'XSMN · S1 (Main)'
      : session === 'EV_1830'
        ? 'XSMB · S1 (6:30 PM)'
        : `${cfg.sourceName} · S1`;
  return {
    S1: s1Name,
    S2: 'XSMN · S2',
    S3: 'XSMN · S3',
    S4: 'XSMN · S4',
  };
}

export function createEmptyChannelMatrixMap(): ChannelMatrixMap {
  return {
    A: { twoDigit: '', threeDigit: '' },
    B: { twoDigit: '', threeDigit: '' },
    C: { twoDigit: '', threeDigit: '' },
    D: { twoDigit: '', threeDigit: '' },
    F: { twoDigit: '', threeDigit: '' },
    I: { twoDigit: '', threeDigit: '' },
    N: { twoDigit: '', threeDigit: '' },
    K: { twoDigit: '', threeDigit: '' },
    P: { twoDigit: '', threeDigit: '' },
    O: { twoDigit: '', threeDigit: '' },
    Z: { twoDigit: '', threeDigit: '' },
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

/**
 * Extracts verified B, C, D 2D & 3D post splits from the 5-digit tail of Special/G.ĐB:
 * - B: 2D = db5[0..1], 3D = db5[2..4]
 * - C: 2D = db5[3..4], 3D = db5[0..2]
 * - D: 2D = db5[0]+db5[4], 3D = db5[1..3]
 */
export function extractDbSplits(specialDigits: string): {
  B: ChannelReferenceCodes;
  C: ChannelReferenceCodes;
  D: ChannelReferenceCodes;
} {
  const clean = specialDigits.replace(/\D/g, '');
  if (clean.length < 5) {
    return {
      B: { twoDigit: '', threeDigit: '' },
      C: { twoDigit: '', threeDigit: '' },
      D: { twoDigit: '', threeDigit: '' },
    };
  }
  const db5 = clean.slice(-5);
  return {
    B: { twoDigit: db5.slice(0, 2), threeDigit: db5.slice(2, 5) },
    C: { twoDigit: db5.slice(3, 5), threeDigit: db5.slice(0, 3) },
    D: { twoDigit: `${db5[0]}${db5[4]}`, threeDigit: db5.slice(1, 4) },
  };
}

export function getPostDerivationHint(session: SessionId, post: PostId): string {
  if (isKhmerSession(session)) {
    return `Khmer Lottery · Post ${post} (2D / 3D)`;
  }
  if (isDaytimeVnSession(session)) {
    switch (post) {
      case 'A':
        return 'Main Station · G.8 (2D) & G.7 (3D)';
      case 'B':
        return 'Main Station · ĐB₅ [0–1] / [2–4]';
      case 'C':
        return 'Main Station · ĐB₅ [3–4] / [0–2]';
      case 'D':
        return 'Main Station · ĐB₅ [0+4] / [1–3]';
      case 'F':
        return 'Station 2 (S2) · G.8 (2D) & G.7 (3D)';
      case 'I':
        return 'Station 3 (S3) · G.8 (2D) & G.7 (3D)';
      case 'N':
        return 'Station 4 (Sat) · or S2 ĐB₅ [0–1] / [2–4] (Sun–Fri)';
      case 'K':
        return 'Post K · 2D = last 2 of 3D (S2/S1 G.1)';
      case 'P':
        return 'Post P · Extra Station (S3 G.1 / Manual)';
      case 'O':
        return 'Post O · Derived from Post A 3D (G.7)';
      case 'Z':
        return 'Post Z · Derived from Lo 1 (G.6 #1)';
    }
  }
  switch (post) {
    case 'A':
      return 'S1 · 4× G.7 (2D) & 3× G.6 (3D)';
    case 'B':
      return 'S1 · G.ĐB [0–1] / [2–4]';
    case 'C':
      return 'S1 · G.ĐB [3–4] / [0–2]';
    case 'D':
      return 'S1 · G.ĐB [0+4] / [1–3]';
    default:
      return 'មិនប្រើនៅវគ្គ ៦:៣០ ល្ងាច (Disabled at 6:30 PM)';
  }
}

export function getSourcePostsForCell(
  session: SessionId,
  tierKey: BatchTierKey,
  idx: number,
  regionId: RegionId = 'S1',
  activeMainRegionId: RegionId = 'S1'
): PostId[] {
  if (session === 'PM_1630') {
    if (regionId === activeMainRegionId) {
      if (tierKey === 'tier8' && idx === 0) return ['A'];
      if (tierKey === 'tier7' && idx === 0) return ['A'];
      if (tierKey === 'primary' && idx === 0) return ['B', 'C', 'D'];
      return [];
    }
    const otherRegions = PM_STATION_REGIONS.filter((r) => r !== activeMainRegionId);
    const finIdx = otherRegions.indexOf(regionId);
    const finPost = (['F', 'I', 'N'] as const)[finIdx];
    if (!finPost) return [];
    if ((tierKey === 'tier8' || tierKey === 'tier7') && idx === 0) return [finPost];
    // Sun–Fri (3-station days): Post N is derived from S2's Giải Đặc Biệt B-split
    if (finIdx === 0 && tierKey === 'primary' && idx === 0) return ['N'];
    return [];
  }
  if (regionId !== 'S1') return [];
  // 6:30 PM (EV_1830): F/I/N excluded; A = 4x G.7 & 3x G.6; B, C, D = splits of G.ĐB
  if (tierKey === 'tier7' && idx >= 0 && idx < 4) return ['A'];
  if (tierKey === 'tier6' && idx >= 0 && idx < 3) return ['A'];
  if (tierKey === 'primary' && idx === 0) return ['B', 'C', 'D'];
  return [];
}

function splitOverrideTargets(raw: string, expectedLen: 2 | 3): string[] {
  const parts = raw
    .split(/[\s,·/]+/)
    .map((tok) => tok.replace(/\D/g, ''))
    .filter((tok) => tok.length === expectedLen);
  return parts;
}

/**
 * Deterministically derives winning 2D & 3D codes from draw sheets:
 * - PM_1630 (4:30 PM): Posts ['A', 'B', 'C', 'D', 'F', 'I', 'N']
 *   - A = main.G.8/G.7, B/C/D = db5 splits of main.ĐB
 *   - F/I/N = G.8/G.7 of non-main stations (S2, S3, S4 when S1 is main)
 * - EV_1830 (6:30 PM): Posts ['A', 'B', 'C', 'D'] (NO F, I, N)
 *   - A = 4x G.7 (2D) & 3x G.6 (3D), B/C/D = db5 splits of G.ĐB
 */
export function derivePostsFromRegions(
  regions: Partial<Record<RegionId, RegionCycleColumn>> | undefined,
  session: SessionId,
  postOverrides?: Partial<Record<PostId, ChannelReferenceCodes>>,
  activeMainRegionId: RegionId = 'S1'
): ChannelMatrixMap {
  const derived = createEmptyChannelMatrixMap();

  if (regions && !isKhmerSession(session)) {
    const mainCol =
      isDaytimeVnSession(session)
        ? (regions[activeMainRegionId] ?? regions.S1)
        : regions.S1;

    if (isDaytimeVnSession(session)) {
      const s1Tier8 = getTierDigits(mainCol, 'tier8', 0);
      const s1Tier7 = getTierDigits(mainCol, 'tier7', 0);
      const s1Primary = getTierDigits(mainCol, 'primary', 0);
      const dbSplits = extractDbSplits(s1Primary);

      derived.A = {
        twoDigit: s1Tier8.length >= 2 ? s1Tier8.slice(-2) : '',
        threeDigit: s1Tier7.length >= 3 ? s1Tier7.slice(-3) : '',
      };
      derived.B = dbSplits.B;
      derived.C = dbSplits.C;
      derived.D = dbSplits.D;

      const otherRegions = PM_STATION_REGIONS.filter((r) => r !== activeMainRegionId);
      const finPosts: Array<'F' | 'I' | 'N'> = ['F', 'I', 'N'];
      finPosts.forEach((fp, idx) => {
        const col = regions[otherRegions[idx]];
        const t8 = getTierDigits(col, 'tier8', 0);
        const t7 = getTierDigits(col, 'tier7', 0);
        const twoDigit = t8.length >= 2 ? t8.slice(-2) : '';
        const threeDigit = t7.length >= 3 ? t7.slice(-3) : '';
        if (fp === 'N' && !twoDigit && !threeDigit) {
          // On 3-station days (Sun–Fri, no S4 draw), Post N derives from S2's Giải Đặc Biệt (B-split: digits[1..2] / digits[3..5]).
          const s2Primary = getTierDigits(regions[otherRegions[0]], 'primary', 0);
          derived.N = extractDbSplits(s2Primary).B;
        } else {
          derived[fp] = { twoDigit, threeDigit };
        }
      });

      // Verified K / P / O / Z extraction rules:
      // - O: last 2 & 3 digits of Post A's 3D (Giải 7)
      // - Z: last 2 & 3 digits of Lo 1 (Giải 6 #1)
      // - K: last 2 & 3 digits of S2 Giải 1 (fallback S1 Giải 1), always overridable
      // - P: last 2 & 3 digits of S3 Giải 1, always overridable
      if (derived.A.threeDigit.length === 3) {
        derived.O = {
          twoDigit: derived.A.threeDigit.slice(-2),
          threeDigit: derived.A.threeDigit,
        };
      }
      const lo1 = getTierDigits(mainCol, 'tier6', 0);
      if (lo1.length >= 3) {
        derived.Z = {
          twoDigit: lo1.slice(-2),
          threeDigit: lo1.slice(-3),
        };
      }
      const kSrc =
        getTierDigits(regions[otherRegions[0]], 'tier1', 0) ||
        getTierDigits(mainCol, 'tier1', 0);
      if (kSrc.length >= 3) {
        derived.K = {
          twoDigit: kSrc.slice(-2),
          threeDigit: kSrc.slice(-3),
        };
      }
      const pSrc = getTierDigits(regions[otherRegions[1]], 'tier1', 0);
      if (pSrc.length >= 3) {
        derived.P = {
          twoDigit: pSrc.slice(-2),
          threeDigit: pSrc.slice(-3),
        };
      }
    } else if (isEveningTemplateSession(session)) {
      const primary0 = getTierDigits(mainCol, 'primary', 0);
      const dbSplits = extractDbSplits(primary0);
      const g7TwoDigits = [0, 1, 2, 3]
        .map((i) => getTierDigits(mainCol, 'tier7', i))
        .map((d) => (d.length >= 2 ? d.slice(-2) : ''))
        .filter(Boolean);
      const g6ThreeDigits = [0, 1, 2]
        .map((i) => getTierDigits(mainCol, 'tier6', i))
        .map((d) => (d.length >= 3 ? d.slice(-3) : ''))
        .filter(Boolean);

      // F, I, N, K, P, O, Z are strictly excluded on evening 6:30 / Phía Đông template
      derived.F = { twoDigit: '', threeDigit: '' };
      derived.I = { twoDigit: '', threeDigit: '' };
      derived.N = { twoDigit: '', threeDigit: '' };
      derived.K = { twoDigit: '', threeDigit: '' };
      derived.P = { twoDigit: '', threeDigit: '' };
      derived.O = { twoDigit: '', threeDigit: '' };
      derived.Z = { twoDigit: '', threeDigit: '' };

      // Post A: 4x 2-digit 7th prizes & 3x 3-digit 6th prizes
      derived.A = {
        twoDigit: g7TwoDigits[0] ?? '',
        threeDigit: g6ThreeDigits[0] ?? '',
        twoDigits: g7TwoDigits,
        threeDigits: g6ThreeDigits,
      };

      derived.B = dbSplits.B;
      derived.C = dbSplits.C;
      derived.D = dbSplits.D;
    }
  }

  if (postOverrides) {
    const allowed = getSessionPosts(session);
    for (const p of ALL_POSTS) {
      if (!allowed.includes(p)) continue;
      const ov = postOverrides[p];
      if (!ov) continue;
      const twoDigit = ov.twoDigit !== undefined ? ov.twoDigit : derived[p].twoDigit;
      const threeDigit = ov.threeDigit !== undefined ? ov.threeDigit : derived[p].threeDigit;
      const parsedTwoDigits =
        ov.twoDigits ??
        (ov.twoDigit !== undefined
          ? splitOverrideTargets(ov.twoDigit, 2)
          : derived[p].twoDigits);
      const parsedThreeDigits =
        ov.threeDigits ??
        (ov.threeDigit !== undefined
          ? splitOverrideTargets(ov.threeDigit, 3)
          : derived[p].threeDigits);
      const includeTwoDigits =
        ov.twoDigits !== undefined ||
        (parsedTwoDigits !== undefined && parsedTwoDigits.length > 1);
      const includeThreeDigits =
        ov.threeDigits !== undefined ||
        (parsedThreeDigits !== undefined && parsedThreeDigits.length > 1);
      derived[p] = {
        twoDigit:
          parsedTwoDigits && parsedTwoDigits.length > 0 ? parsedTwoDigits[0] : twoDigit,
        threeDigit:
          parsedThreeDigits && parsedThreeDigits.length > 0 ? parsedThreeDigits[0] : threeDigit,
        ...(includeTwoDigits && parsedTwoDigits && parsedTwoDigits.length > 0
          ? { twoDigits: parsedTwoDigits }
          : {}),
        ...(includeThreeDigits && parsedThreeDigits && parsedThreeDigits.length > 0
          ? { threeDigits: parsedThreeDigits }
          : {}),
      };
    }
  }

  return derived;
}

export interface ParsedPrizeSheetResult {
  regions: Partial<Record<RegionId, RegionCycleColumn>>;
  posts: ChannelMatrixMap;
  parsedCount: number;
  totalSlots: number;
  warnings: string[];
}

const EV_SEQUENCE_BY_NUM = new Map<number, EveningSequenceSlot>(
  EV_SEQUENCE_SLOTS.map((s) => [s.sequenceNumber, s])
);

function mapPrizeLabelToTierKey(rawLabel: string, session: SessionId): BatchTierKey | null {
  const norm = rawLabel
    .trim()
    .toUpperCase()
    .replace(/\s+/g, '')
    .replace(/\./g, '');
  if (
    norm === 'SPECIAL' ||
    norm === 'PRIMARY' ||
    norm === 'GĐB' ||
    norm === 'GDB' ||
    norm === 'ĐB' ||
    norm === 'DB'
  ) {
    return 'primary';
  }
  const m = norm.match(/^(?:G|TIER)([1-8])$/);
  if (!m) return null;
  const num = Number(m[1]);
  if (num === 8 && session !== 'PM_1630') return null;
  return `tier${num}` as BatchTierKey;
}

function normalizePrizeDigits(rawDigits: string, expectedDigits: number, label: string, warnings: string[]): string {
  const digits = rawDigits.replace(/\D/g, '');
  if (!digits) return '';
  if (digits.length > expectedDigits) {
    return digits.slice(-expectedDigits);
  }
  if (digits.length < expectedDigits) {
    warnings.push(`${label} expects ${expectedDigits} digits (got "${digits}").`);
  }
  return digits;
}

/**
 * Parses pasted S1 draw result text for either 4:30 PM (PM_1630) or 6:30 PM (EV_1830).
 * Supports labeled tiers (G.8..G.1, Special, G.7..G.ĐB), 19->1 numbered evening lines,
 * and unlabeled sequential token lists in either ascending or descending tier order.
 */
export function parseSessionPrizeText(
  rawText: string,
  session: SessionId
): ParsedPrizeSheetResult {
  const regions = createEmptyRegions(session);
  const schema = getCycleTierSchema(session);
  const totalSlots = schema.reduce((s, t) => s + t.count, 0);
  const warnings: string[] = [];

  const trimmed = rawText.trim();
  if (!trimmed) {
    warnings.push('Paste draw digits or tier lines to parse S1 results.');
    return {
      regions,
      posts: derivePostsFromRegions(regions, session),
      parsedCount: 0,
      totalSlots,
      warnings,
    };
  }

  const s1 = regions.S1!;
  const specByKey = new Map<BatchTierKey, BatchTierSpec>(schema.map((t) => [t.key, t]));
  let usedLabeledParse = false;

  const lines = trimmed.split(/\r?\n/);
  for (const line of lines) {
    const cleanLine = line.trim();
    if (!cleanLine) continue;

    // 1) Numbered 19..1 sequence line for 6:30 PM (e.g. "19) 1234", "#19: 1234", "19. 1234")
    if (session === 'EV_1830') {
      const seqMatch = cleanLine.match(/^#?\s*(1?\d)\s*(?:[).:\-])\s*(\d{2,6})(?:\s|$)/);
      if (seqMatch) {
        const seqNum = Number(seqMatch[1]);
        const slotMeta = EV_SEQUENCE_BY_NUM.get(seqNum);
        if (slotMeta) {
          usedLabeledParse = true;
          const arr = s1.tiers[slotMeta.tierKey] ?? [];
          arr[slotMeta.slotIndex] = normalizePrizeDigits(
            seqMatch[2],
            slotMeta.digits,
            `#${seqNum} (${slotMeta.tierLabel})`,
            warnings
          );
          s1.tiers[slotMeta.tierKey] = arr;
          continue;
        }
      }
    }

    // 2) Labeled tier line (e.g. "G.8: 68", "G.6: 1268 9919 3344", "Special: 551234", "G.ĐB 81234")
    const tierMatch = cleanLine.match(
      /^(G\.?\s*(?:ĐB|DB|[1-8])|Tier\s*[1-8]|Special|Primary|ĐB|DB)\b\s*[:=\-\s]*(.*)$/i
    );
    if (tierMatch) {
      const tierKey = mapPrizeLabelToTierKey(tierMatch[1], session);
      if (tierKey) {
        const spec = specByKey.get(tierKey);
        if (spec) {
          usedLabeledParse = true;
          const tokens = tierMatch[2].match(/\d{2,6}/g) ?? [];
          const arr = s1.tiers[tierKey] ?? Array.from({ length: spec.count }, () => '');
          for (let i = 0; i < Math.min(spec.count, tokens.length); i++) {
            arr[i] = normalizePrizeDigits(tokens[i], spec.digits, `${spec.label}[${i + 1}]`, warnings);
          }
          if (tokens.length > spec.count) {
            warnings.push(`${spec.label} accepts ${spec.count} value(s); extra tokens were ignored.`);
          }
          s1.tiers[tierKey] = arr;
          continue;
        }
      }
    }
  }

  // 3) Unlabeled sequential paste fallback (ascending or descending order)
  if (!usedLabeledParse) {
    const tokens = trimmed.match(/\d{2,6}/g) ?? [];
    if (tokens.length === 0) {
      warnings.push('No 2-to-6 digit prize numbers found.');
    } else {
      const firstToken = tokens[0] ?? '';
      const lastToken = tokens[tokens.length - 1] ?? '';
      const looksDescending =
        session === 'PM_1630'
          ? firstToken.length >= 5 && lastToken.length <= 3
          : firstToken.length >= 5 && lastToken.length === 2;

      const orderedSchema = looksDescending ? [...schema].reverse() : schema;
      let cursor = 0;
      for (const spec of orderedSchema) {
        const arr = s1.tiers[spec.key] ?? Array.from({ length: spec.count }, () => '');
        for (let i = 0; i < spec.count && cursor < tokens.length; i++) {
          const tokVal = tokens[cursor++] ?? '';
          arr[i] = normalizePrizeDigits(tokVal, spec.digits, `${spec.label}[${i + 1}]`, warnings);
        }
        s1.tiers[spec.key] = arr;
      }
      if (tokens.length > totalSlots) {
        warnings.push(`Parsed ${totalSlots} slots; ignored ${tokens.length - totalSlots} extra number(s).`);
      }
    }
  }

  let parsedCount = 0;
  for (const spec of schema) {
    const arr = s1.tiers[spec.key] ?? [];
    for (const val of arr) {
      if (val && val.length >= 2) parsedCount += 1;
    }
  }

  return {
    regions,
    posts: derivePostsFromRegions(regions, session),
    parsedCount,
    totalSlots,
    warnings: Array.from(new Set(warnings)),
  };
}

/**
 * Extracts all 2D and 3D ending codes across included S1 tiers,
 * accumulating exact match counts and source tier coordinates for Lo (ឡូ) settlement.
 */
export function extractLoPool(
  regions: Partial<Record<RegionId, RegionCycleColumn>> | undefined,
  filterRegions?: RegionId[],
  loRuleConfig?: LoRuleConfig
): LoPoolEntry[] {
  if (!regions) return [];

  const allowedTiers = loRuleConfig?.includedTiers?.length
    ? new Set<BatchTierKey>(loRuleConfig.includedTiers)
    : null;
  const allow2D = loRuleConfig ? loRuleConfig.allow2D : true;
  const allow3D = loRuleConfig ? loRuleConfig.allow3D : true;

  const map = new Map<string, LoPoolEntry>();
  const regionOrder: RegionId[] =
    filterRegions && filterRegions.length > 0 ? filterRegions : ['S1'];

  for (const rid of regionOrder) {
    const col = regions[rid];
    if (!col) continue;

    for (const [tierKey, values] of Object.entries(col.tiers)) {
      if (!values) continue;
      const tier = tierKey as BatchTierKey;
      if (allowedTiers && !allowedTiers.has(tier)) continue;

      values.forEach((rawVal, idx) => {
        const digits = (rawVal ?? '').replace(/\D/g, '');
        if (allow2D && digits.length >= 2) {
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

        if (allow3D && digits.length >= 3) {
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
    return a.number.localeCompare(b.number);
  });
}

export function countLoMatchesForStation(
  regionCol: RegionCycleColumn | undefined,
  skuTier: SkuTier,
  targetNumber: string,
  loRuleConfig?: LoRuleConfig
): number {
  if (!regionCol) return 0;
  if (loRuleConfig) {
    if (skuTier === 'TIER_2' && !loRuleConfig.allow2D) return 0;
    if (skuTier === 'TIER_3' && !loRuleConfig.allow3D) return 0;
  }
  const allowedTiers = loRuleConfig?.includedTiers?.length
    ? new Set<BatchTierKey>(loRuleConfig.includedTiers)
    : null;
  const suffixLen = skuTier === 'TIER_2' ? 2 : 3;
  let matches = 0;

  for (const [tierKey, values] of Object.entries(regionCol.tiers)) {
    if (!values) continue;
    if (allowedTiers && !allowedTiers.has(tierKey as BatchTierKey)) continue;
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
        windowResult.postOverrides,
        windowResult.activeMainRegionId ?? 'S1'
      );
    }
  }
  if (!isDaytimeVnSession(windowResult.session)) {
    return {
      ...createEmptyChannelMatrixMap(),
      ...windowResult.posts,
      F: { twoDigit: '', threeDigit: '' },
      I: { twoDigit: '', threeDigit: '' },
      N: { twoDigit: '', threeDigit: '' },
      K: { twoDigit: '', threeDigit: '' },
      P: { twoDigit: '', threeDigit: '' },
      O: { twoDigit: '', threeDigit: '' },
      Z: { twoDigit: '', threeDigit: '' },
    };
  }
  return {
    ...createEmptyChannelMatrixMap(),
    ...windowResult.posts,
  };
}

function getChannelTargets(channelRef: ChannelReferenceCodes, skuTier: SkuTier): string[] {
  if (skuTier === 'TIER_2') {
    if (channelRef.twoDigits && channelRef.twoDigits.length > 0) {
      return channelRef.twoDigits.map((d) => d.trim()).filter(Boolean);
    }
    const single = channelRef.twoDigit.trim();
    return single ? [single] : [];
  }
  if (channelRef.threeDigits && channelRef.threeDigits.length > 0) {
    return channelRef.threeDigits.map((d) => d.trim()).filter(Boolean);
  }
  const single = channelRef.threeDigit.trim();
  return single ? [single] : [];
}

export function settleSession(
  orders: BatchOrder[],
  windowResult: WindowReferenceRecord | undefined,
  loRuleInput?: LoRuleInput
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
  const allowedSessionPosts = getSessionPosts(windowResult.session);
  const resolvedLoRule = getSessionLoRuleConfig(loRuleInput, windowResult.session);
  const settlements: OrderSettlement[] = [];
  let totalMatches = 0;
  let totalSettlementKHR = 0;

  for (const order of activeOrders) {
    const matches: OrderMatchDetail[] = [];

    for (const line of order.lines) {
      const factor = line.skuTier === 'TIER_2' ? order.rateFactorT2 : order.rateFactorT3;

      if (line.allocationMode === 'LO') {
        const mainRegionId: RegionId =
          windowResult.session === 'PM_1630'
            ? (windowResult.activeMainRegionId ?? 'S1')
            : 'S1';
        const targetRegions: RegionId[] =
          windowResult.session === 'EV_1830'
            ? ['S1']
            : line.loRegions && line.loRegions.length > 0
            ? line.loRegions
            : resolvedLoRule.stationScope === 'ALL_ACTIVE'
            ? PM_STATION_REGIONS.filter((rid) => Boolean(windowResult.regions?.[rid]))
            : [mainRegionId];

        const activeRegionsToCheck =
          targetRegions.length > 0 ? targetRegions : [mainRegionId];

        for (const rid of activeRegionsToCheck) {
          const stationCol = windowResult.regions?.[rid];
          if (!stationCol) continue;

          for (const num of line.expandedNumbers) {
            const matchCount = countLoMatchesForStation(
              stationCol,
              line.skuTier,
              num,
              resolvedLoRule
            );
            if (matchCount > 0) {
              const settlementKHR = multiplyKHR(line.unitRateKHR, matchCount, factor);
              matches.push({
                lineId: line.id,
                rawInput: line.rawInput,
                allocationMode: 'LO',
                post: 'A',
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
        if (!allowedSessionPosts.includes(post)) continue;
        const channelRef = effectivePosts[post];
        if (!channelRef) continue;

        const targetNums = getChannelTargets(channelRef, line.skuTier);
        if (targetNums.length === 0) continue;

        for (const num of line.expandedNumbers) {
          const hitCount = targetNums.filter((target) => target === num).length;
          if (hitCount > 0) {
            const settlementKHR = multiplyKHR(line.unitRateKHR, hitCount, factor);
            matches.push({
              lineId: line.id,
              rawInput: line.rawInput,
              allocationMode: 'CHANNEL',
              post,
              ...(hitCount > 1 ? { matchMultiplierCount: hitCount } : {}),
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
        loRebateKHR: 0,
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
      if (m.allocationMode === 'LO') {
        entry.loRebateKHR = addKHR(entry.loRebateKHR, m.settlementKHR);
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
 * Deterministic draw sheet generator keyed strictly by (date, session).
 * Generates all S1 tier tables and automatically derives the 5-post (ហូ, A, B, C, D) matrix.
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
        ? 'S1 Draw Sheet · 4:30 PM'
        : 'S1 Draw Sheet · 6:30 PM',
    fetchedAt: new Date().toISOString(),
  };
}

export function computeSessionMetrics(
  date: string,
  session: SessionId,
  allOrders: BatchOrder[],
  windowResult?: WindowReferenceRecord,
  loRuleInput?: LoRuleInput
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
  const settlement = isSettled ? settleSession(active, windowResult, loRuleInput) : null;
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
function computeSettlementBalancesInternal(
  orders: BatchOrder[],
  windowResults: Record<string, WindowReferenceRecord>,
  payments: LedgerPayment[],
  loRuleInput?: LoRuleInput
): { dueByOrder: Map<string, number>; rebateByOrder: Map<string, number> } {
  const activeOrders = orders.filter((order) => order.status === 'ACTIVE');
  assertUniqueActiveOrderIds(activeOrders);
  activeOrders.forEach(assertValidSettlementOrder);

  const rebateByOrder = new Map<string, number>();
  for (const windowResult of Object.values(windowResults)) {
    if (windowResult.status !== 'CONFIRMED') continue;
    const windowOrders = activeOrders.filter(
      (order) => order.date === windowResult.date && order.session === windowResult.session
    );
    const { settlements } = settleSession(windowOrders, windowResult, loRuleInput);
    for (const settlement of settlements) {
      if (settlement.totalRebateKHR > 0) {
        rebateByOrder.set(settlement.order.id, settlement.totalRebateKHR);
      }
    }
  }
  const confirmedRebateByOrder = new Map(rebateByOrder);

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

  return { dueByOrder, rebateByOrder: confirmedRebateByOrder };
}

export function computeOutstandingSettlementByOrder(
  orders: BatchOrder[],
  windowResults: Record<string, WindowReferenceRecord>,
  payments: LedgerPayment[],
  loRuleInput?: LoRuleInput
): Map<string, number> {
  return computeSettlementBalancesInternal(orders, windowResults, payments, loRuleInput).dueByOrder;
}

export function allocateSettlementPayout(
  orders: BatchOrder[],
  windowResults: Record<string, WindowReferenceRecord>,
  payments: LedgerPayment[],
  buyerId: string,
  amountKHR: number,
  loRuleInput?: LoRuleInput
): { allocations: Array<{ orderId: string; amountKHR: number }>; allocatedAmountKHR: number } {
  if (!buyerId?.trim()) throw new Error('A valid customer is required.');
  assertNonNegativeSafeKHR(amountKHR, 'Settlement payout amount');
  if (amountKHR === 0) throw new Error('Settlement payout must be greater than zero.');

  const outstanding = computeOutstandingSettlementByOrder(orders, windowResults, payments, loRuleInput);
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
  payments: LedgerPayment[],
  loRuleInput?: LoRuleInput
): CustomerLedgerSummary[] {
  const activeOrders = orders.filter((o) => o.status === 'ACTIVE');
  assertUniqueActiveOrderIds(activeOrders);
  activeOrders.forEach(assertValidSettlementOrder);

  // Fail closed on duplicate IDs and malformed reversal relationships before totals are derived.
  assertValidPaymentHistory(payments);

  // Validate and calculate remaining order-level payout capacity and confirmed rebates
  // in a single pass over confirmed windows.
  const { rebateByOrder: orderRebateMap } = computeSettlementBalancesInternal(
    activeOrders,
    windowResults,
    payments,
    loRuleInput
  );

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
