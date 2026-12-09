export type PostId = 'A' | 'B' | 'C' | 'D' | 'F' | 'I' | 'N';

export const ALL_POSTS: PostId[] = ['A', 'B', 'C', 'D', 'F', 'I', 'N'];
export const PM_POSTS: PostId[] = ['A', 'B', 'C', 'D', 'F', 'I', 'N'];
export const EV_POSTS: PostId[] = ['A', 'B', 'C', 'D'];
export const ABCD_POSTS: PostId[] = ['A', 'B', 'C', 'D'];
export const FIN_POSTS: PostId[] = ['F', 'I', 'N'];

export function getSessionPosts(session: SessionId): PostId[] {
  return session === 'PM_1630' ? PM_POSTS : EV_POSTS;
}

export function isPostAllowedInSession(post: PostId, session: SessionId): boolean {
  if (session === 'PM_1630') return PM_POSTS.includes(post);
  return EV_POSTS.includes(post);
}

export const POST_LABELS: Record<PostId, { en: string; km: string; short: string }> = {
  A: { en: 'Post A', km: 'ប៉ុស្តិ៍ A', short: 'A' },
  B: { en: 'Post B', km: 'ប៉ុស្តិ៍ B', short: 'B' },
  C: { en: 'Post C', km: 'ប៉ុស្តិ៍ C', short: 'C' },
  D: { en: 'Post D', km: 'ប៉ុស្តិ៍ D', short: 'D' },
  F: { en: 'Post F', km: 'ប៉ុស្តិ៍ F', short: 'F' },
  I: { en: 'Post I', km: 'ប៉ុស្តិ៍ I', short: 'I' },
  N: { en: 'Post N', km: 'ប៉ុស្តិ៍ N', short: 'N' },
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
    sourceName: 'XSMN · S1 (4:30 PM)',
    enName: 'Afternoon 4:30 PM (XSMN)',
    kmName: 'វគ្គ ៤:៣០ ល្ងាច (XSMN)',
  },
  EV_1830: {
    id: 'EV_1830',
    codePrefix: 'EV',
    windowTimeLabel: '6:30 PM',
    cutoffTimeLabel: '6:15 PM',
    cutoffHour: 18,
    cutoffMinute: 15,
    sourceName: 'XSMB · S1 (6:30 PM)',
    enName: 'Evening 6:30 PM (XSMB)',
    kmName: 'វគ្គ ៦:៣០ ល្ងាច (XSMB)',
  },
};

export type SkuTier = 'TIER_2' | 'TIER_3';
export type AllocationMode = 'CHANNEL' | 'LO';
export type OrderCurrency = 'KHR' | 'USD';
export type PaymentMode = 'CASH' | 'CREDIT';
export type OrderStatus = 'ACTIVE' | 'VOIDED';
export type ThemeMode = 'light' | 'dark';

export type RegionId = 'S1' | 'S2' | 'S3' | 'S4';
export const ALL_REGIONS: RegionId[] = ['S1'];
export const PM_STATION_REGIONS: RegionId[] = ['S1', 'S2', 'S3', 'S4'];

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

export interface LoPoolEntry {
  number: string;
  skuTier: SkuTier;
  regionId: RegionId;
  matchCount: number;
  sources: Array<{ tier: BatchTierKey; index: number; fullCode: string }>;
}

export type DisplayScale = '75' | '100' | '125' | '150' | '175';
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
  loRegions?: RegionId[];
  /** Number of eligible Lo draws charged per number (e.g. 18/17 at 4:30 PM, 27/23 at 6:30 PM). */
  loSlotCount?: number;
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
  /** Optional multi-target sets (e.g. EV_1830 Post A: 4x G.7 2D & 3x G.6 3D) */
  twoDigits?: string[];
  threeDigits?: string[];
}

export type ChannelMatrixMap = Record<PostId, ChannelReferenceCodes>;

export interface OfficialSourceMeta {
  provider: string;
  feedStatus: 'LIVE' | 'CACHED' | 'MANUAL' | 'UNAVAILABLE';
  cached?: boolean;
  regionLabel?: string;
  warning?: string;
}

export interface WindowReferenceRecord {
  key: string; // `${date}_${session}`
  date: string;
  session: SessionId;
  posts: ChannelMatrixMap;
  regions?: Partial<Record<RegionId, RegionCycleColumn>>;
  postOverrides?: Partial<Record<PostId, ChannelReferenceCodes>>;
  activeMainRegionId?: RegionId;
  status: 'UNENTERED' | 'DRAFT' | 'CONFIRMED';
  sourceLabel?: string;
  fetchedAt?: string;
  confirmedAt?: string;
  officialSourceMeta?: OfficialSourceMeta;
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

export type LoRulePreset = 'ALL_TIERS' | 'TOP_PRIZES_ONLY' | 'CUSTOM_TIERS';
export type LoBillingMode = 'PER_DRAW' | 'FLAT_UNIT';
export type LoStationScope = 'S1' | 'ALL_ACTIVE';

export interface LoRuleConfig {
  preset: LoRulePreset;
  includedTiers: BatchTierKey[];
  channelLabel?: string;
  allow2D: boolean;
  allow3D: boolean;
  billingMode?: LoBillingMode;
  stationScope?: LoStationScope;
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
  lotteryDigitWeight?: 400 | 500 | 600;
  claimWindowHours?: 48 | 72 | 168;
  liveReelSpeed?: 'slow' | 'normal' | 'off';
  defaultStartModule?: 'settlement' | 'pos';
  loRuleConfig?: LoRuleConfig;
  loRuleBySession?: Record<SessionId, LoRuleConfig>;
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
  matchMultiplierCount?: number; // N matches for LO (ឡូ) orders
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
  loRebateKHR: number;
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
