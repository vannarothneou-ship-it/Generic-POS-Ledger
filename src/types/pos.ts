export type PostId = 'HO' | 'A' | 'B' | 'C' | 'D' | 'F';

export const ALL_POSTS: PostId[] = ['HO', 'A', 'B', 'C', 'D', 'F'];
export const ABCD_POSTS: PostId[] = ['A', 'B', 'C', 'D'];

export const POST_LABELS: Record<PostId, { en: string; km: string; short: string }> = {
  HO: { en: 'Channel HO', km: 'ប៉ុស្តិ៍ ហូ', short: 'ហូ' },
  A: { en: 'Channel A', km: 'ប៉ុស្តិ៍ A', short: 'A' },
  B: { en: 'Channel B', km: 'ប៉ុស្តិ៍ B', short: 'B' },
  C: { en: 'Channel C', km: 'ប៉ុស្តិ៍ C', short: 'C' },
  D: { en: 'Channel D', km: 'ប៉ុស្តិ៍ D', short: 'D' },
  F: { en: 'Channel F', km: 'ប៉ុស្តិ៍ F', short: 'F' },
};

export type SessionId = 'PM_1630' | 'EV_1830';

export interface SessionConfig {
  id: SessionId;
  codePrefix: 'PM' | 'EV';
  windowTimeLabel: string;
  cutoffTimeLabel: string;
  cutoffHour: number;
  cutoffMinute: number;
  sourceName: string;
  enName: string;
  kmName: string;
}

export const SESSION_CONFIGS: Record<SessionId, SessionConfig> = {
  PM_1630: {
    id: 'PM_1630',
    codePrefix: 'PM',
    windowTimeLabel: '4:30 PM',
    cutoffTimeLabel: '4:15 PM',
    cutoffHour: 16,
    cutoffMinute: 15,
    sourceName: 'Cycle-A Standard (Region 01-03)',
    enName: 'Afternoon 4:30 PM',
    kmName: 'វគ្គរសៀល ៤:៣០',
  },
  EV_1830: {
    id: 'EV_1830',
    codePrefix: 'EV',
    windowTimeLabel: '6:30 PM',
    cutoffTimeLabel: '6:15 PM',
    cutoffHour: 18,
    cutoffMinute: 15,
    sourceName: 'Cycle-B Standard (Zone 01)',
    enName: 'Evening 6:30 PM',
    kmName: 'វគ្គល្ងាច ៦:៣០',
  },
};

export type SkuTier = 'TIER_2' | 'TIER_3';
export type AllocationMode = 'CHANNEL' | 'STANDARD';
export type OrderCurrency = 'KHR' | 'USD';
export type PaymentMode = 'CASH' | 'CREDIT';
export type OrderStatus = 'ACTIVE' | 'VOIDED';
export type ThemeMode = 'light' | 'dark';

export type RegionId = 'S1' | 'S2' | 'S3';
export const ALL_REGIONS: RegionId[] = ['S1', 'S2', 'S3'];

export type BatchTierKey =
  | 'tier8'
  | 'tier7'
  | 'tier6'
  | 'tier5'
  | 'tier4'
  | 'tier3'
  | 'tier2'
  | 'tier1'
  | 'primary';

export interface RegionCycleColumn {
  id: RegionId;
  name: string;
  tiers: Partial<Record<BatchTierKey, string[]>>;
}

export interface StandardPoolEntry {
  number: string;
  skuTier: SkuTier;
  regionId: RegionId;
  matchCount: number;
  sources: Array<{ tier: BatchTierKey; index: number; fullCode: string }>;
}

export type DisplayScale = '100' | '125' | '150' | '175';
export type CurrencyDisplay = 'KHR' | 'USD' | 'BOTH';
export type LanguageMode = 'BILINGUAL' | 'EN' | 'KM';

export interface BuyerProfile {
  id: string;
  name: string;
  phone?: string;
  role: 'AGENT' | 'WALK_IN' | 'VIP';
  discountPercent: number;
  rateFactorT2: number; // default 80
  rateFactorT3: number; // default 700
  defaultPaymentMode: PaymentMode;
  allowCreditOverflow: boolean;
  sessionBudgetLimitKHR: number | null; // null = unlimited
  notes?: string;
  createdAt: string;
}

export interface OrderLine {
  id: string;
  rawInput: string;
  normalizedCode: string; // e.g., "123x", "333", "20~29"
  skuTier: SkuTier;
  allocationMode?: AllocationMode; // default 'CHANNEL'
  isVariantSet: boolean;
  isSequence: boolean;
  expandedNumbers: string[];
  currency: OrderCurrency;
  originalAmount: number; // e.g. 2 for 2$, 500 for 500 KHR
  /** Exchange rate used when a USD amount was converted; absent on legacy lines and KHR lines. */
  exchangeRateKHRPerUSD?: number;
  unitRateKHR: number;
  hasExplicitAmount?: boolean;
  rateOrigin?: 'EXPLICIT' | 'INHERITED' | 'QUICK_PRICE';
  channelOrigin?: 'EXPLICIT' | 'PINNED' | 'GLOBAL';
  posts: PostId[];
  standardRegions?: RegionId[];
  lineGrossKHR: number;
}

export interface OrderRevision {
  version: number;
  editedAt: string;
  reason: string;
  previousNetKHR: number;
  newNetKHR: number;
  previousGrossKHR: number;
  newGrossKHR: number;
  note?: string;
}

export interface BatchOrder {
  id: string; // e.g., PM-0001, EV-0001
  date: string; // YYYY-MM-DD
  session: SessionId;
  buyerId: string;
  buyerName: string;
  discountPercent: number;
  rateFactorT2: number;
  rateFactorT3: number;
  paymentMode: PaymentMode;
  lines: OrderLine[];
  totalExpandedEntries: number;
  grossTotalKHR: number;
  discountAmountKHR: number;
  netTotalKHR: number;
  paidAmountKHR: number; // equals netTotalKHR if CASH, or partial/0 if CREDIT
  status: OrderStatus;
  version: number;
  revisions: OrderRevision[];
  voidReason?: string;
  voidedAt?: string;
  rolloverFromOrderId?: string;
  settlementCleared?: boolean;
  settlementClearedAt?: string;
  createdAt: string;
  updatedAt: string;
}

export interface ChannelReferenceCodes {
  twoDigit: string; // "00"-"99" or ""
  threeDigit: string; // "000"-"999" or ""
}

export type ChannelMatrixMap = Record<PostId, ChannelReferenceCodes>;

export interface WindowReferenceRecord {
  key: string; // `${date}_${session}`
  date: string;
  session: SessionId;
  posts: ChannelMatrixMap;
  regions?: Partial<Record<RegionId, RegionCycleColumn>>;
  postOverrides?: Partial<Record<PostId, ChannelReferenceCodes>>;
  status: 'UNENTERED' | 'DRAFT' | 'CONFIRMED';
  sourceLabel?: string;
  fetchedAt?: string;
  confirmedAt?: string;
}

export interface PaymentAllocation {
  orderId: string;
  amountKHR: number;
}

export interface LedgerPayment {
  id: string;
  date: string;
  buyerId: string;
  buyerName: string;
  amountKHR: number; // positive = customer paid credit, negative = operator issued settlement
  direction: 'COLLECT_CREDIT' | 'PAY_SETTLEMENT' | 'ROLLOVER_APPLIED' | 'REVERSAL';
  /** Original payment referenced by an immutable reversal event. */
  reversalOfPaymentId?: string;
  /** Required operator explanation stored on the reversal event. */
  reversalReason?: string;
  /** Order-level allocation for credit collections and settlement payouts. Legacy payments may omit this. */
  allocations?: PaymentAllocation[];
  note: string;
  createdAt: string;
}

export interface AppSettings {
  hostName: string;
  exchangeRateKHRPerUSD: number; // default 4000
  defaultRateFactorT2: number; // default 80
  defaultRateFactorT3: number; // default 700
  riskAlertThresholdKHR: number; // default 250000
  maxAcceptableSessionLossKHR: number; // default 400000
  displayScale: DisplayScale;
  highContrast: boolean;
  themeMode: ThemeMode;
  currencyDisplay: CurrencyDisplay;
  languageMode: LanguageMode;
  hostOverrideCutoff: boolean;
}

export interface ParsedLineResult {
  lineNumber: number;
  rawLine: string;
  isHeaderOnly: boolean;
  headerPosts?: PostId[];
  line?: OrderLine;
  error?: string;
}

export interface NumberExposureEntry {
  key: string; // `${post}_${skuTier}_${number}`
  post: PostId;
  skuTier: SkuTier;
  number: string;
  totalUnitVolumeKHR: number;
  projectedSettlementKHR: number;
  orderCount: number;
  exceedsThreshold: boolean;
}

export interface MonteCarloBucket {
  label: string;
  minProfitKHR: number;
  maxProfitKHR: number;
  count: number;
  percentage: number;
  isProfitZone: boolean;
}

export interface MonteCarloResult {
  runs: number;
  totalNetCollectedKHR: number;
  probabilityOfProfitPct: number;
  meanProfitKHR: number;
  p10ProfitKHR: number;
  p50ProfitKHR: number;
  p90ProfitKHR: number;
  worstSimulatedProfitKHR: number;
  bestSimulatedProfitKHR: number;
  buckets: MonteCarloBucket[];
  executedMs: number;
}

export interface RebalanceRecommendation {
  post: PostId;
  skuTier: SkuTier;
  number: string;
  currentUnitVolumeKHR: number;
  currentLiabilityKHR: number;
  safeMaxLiabilityKHR: number;
  excessVolumeToTransferKHR: number;
  liabilityReducedKHR: number;
}

export interface OrderMatchDetail {
  lineId: string;
  rawInput: string;
  allocationMode?: AllocationMode;
  post: PostId;
  regionId?: RegionId;
  matchMultiplierCount?: number; // N matches for STANDARD channel orders
  skuTier: SkuTier;
  matchedNumber: string;
  unitRateKHR: number;
  rateFactor: number;
  settlementKHR: number;
}

export interface OrderSettlement {
  order: BatchOrder;
  matches: OrderMatchDetail[];
  matchCount: number;
  totalRebateKHR: number;
  unpaidCostKHR: number;
  netSettlementDueKHR: number;
}

export interface CustomerSettlementPreview {
  buyerId: string;
  buyerName: string;
  orderCount: number;
  grossCollectedKHR: number;
  discountKHR: number;
  netBilledKHR: number;
  unpaidCreditKHR: number;
  channelRebateKHR: number;
  standardRebateKHR: number;
  totalRebateKHR: number;
  /** Positive = Operator owes Customer settlement; Negative = Customer owes Operator */
  netSettlementToBuyerKHR: number;
}

export interface SessionSummaryMetrics {
  date: string;
  session: SessionId;
  activeOrderCount: number;
  voidedOrderCount: number;
  grossSalesKHR: number;
  discountTotalKHR: number;
  netCollectedKHR: number;
  cashCollectedKHR: number;
  creditIssuedKHR: number;
  totalSettlementKHR: number;
  netProfitKHR: number;
  isSettled: boolean;
}
