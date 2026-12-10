export type LotteryGameMode = 'VN' | 'KH';

export type PostId = 'A' | 'B' | 'C' | 'D' | 'F' | 'I' | 'N' | 'K' | 'P' | 'O' | 'Z';

export const ALL_POSTS: PostId[] = ['A', 'B', 'C', 'D', 'F', 'I', 'N', 'K', 'P', 'O', 'Z'];
export const PM_POSTS: PostId[] = ['A', 'B', 'C', 'D', 'F', 'I', 'N'];
export const VN_EXTENDED_POSTS: PostId[] = ['A', 'B', 'C', 'D', 'F', 'I', 'N', 'K', 'P', 'O', 'Z'];
export const PM_CORE_POSTS: PostId[] = ['A', 'B', 'C', 'D', 'F', 'I', 'N'];
export const KPOZ_POSTS: PostId[] = ['K', 'P', 'O', 'Z'];
export const EV_POSTS: PostId[] = ['A', 'B', 'C', 'D'];
export const ABCD_POSTS: PostId[] = ['A', 'B', 'C', 'D'];
export const FIN_POSTS: PostId[] = ['F', 'I', 'N'];

export type VnSessionId =
  | 'PM_1630'
  | 'EV_1830'
  | 'VN_0830'
  | 'VN_0930'
  | 'VN_1030'
  | 'VN_1130'
  | 'VN_1314'
  | 'VN_1430'
  | 'VN_1915'
  | 'VN_2030';

export type KhSessionId =
  | 'KH_OLD_0835'
  | 'KH_NEW_0845'
  | 'KH_OLD_1035'
  | 'KH_NEW_1035'
  | 'KH_OLD_1300'
  | 'KH_NEW_1300'
  | 'KH_OLD_1545'
  | 'KH_NEW_1545'
  | 'KH_OLD_1800'
  | 'KH_NEW_1800'
  | 'KH_OLD_1945'
  | 'KH_NEW_1945';

export type SessionId = VnSessionId | KhSessionId;

export const VN_PRIMARY_SESSIONS: VnSessionId[] = ['PM_1630', 'EV_1830'];
export const VN_EXTRA_SESSIONS: VnSessionId[] = [
  'VN_0830',
  'VN_0930',
  'VN_1030',
  'VN_1130',
  'VN_1314',
  'VN_1430',
  'VN_1915',
  'VN_2030',
];
export const VN_ALL_SESSIONS: VnSessionId[] = [
  'VN_0830',
  'VN_0930',
  'VN_1030',
  'VN_1130',
  'VN_1314',
  'VN_1430',
  'PM_1630',
  'EV_1830',
  'VN_1915',
  'VN_2030',
];

export const KH_OLD_SESSIONS: KhSessionId[] = [
  'KH_OLD_0835',
  'KH_OLD_1035',
  'KH_OLD_1300',
  'KH_OLD_1545',
  'KH_OLD_1800',
  'KH_OLD_1945',
];

export const KH_NEW_SESSIONS: KhSessionId[] = [
  'KH_NEW_0845',
  'KH_NEW_1035',
  'KH_NEW_1300',
  'KH_NEW_1545',
  'KH_NEW_1800',
  'KH_NEW_1945',
];

export const KH_ALL_SESSIONS: KhSessionId[] = [
  'KH_OLD_0835',
  'KH_NEW_0845',
  'KH_OLD_1035',
  'KH_NEW_1035',
  'KH_OLD_1300',
  'KH_NEW_1300',
  'KH_OLD_1545',
  'KH_NEW_1545',
  'KH_OLD_1800',
  'KH_NEW_1800',
  'KH_OLD_1945',
  'KH_NEW_1945',
];

export const ALL_SESSIONS: SessionId[] = [...VN_ALL_SESSIONS, ...KH_ALL_SESSIONS];

export function isKhmerSession(session: SessionId): boolean {
  return session.startsWith('KH_');
}

export function getSessionGameMode(session: SessionId): LotteryGameMode {
  return isKhmerSession(session) ? 'KH' : 'VN';
}

export function isEveningTemplateSession(session: SessionId): boolean {
  return session === 'EV_1830' || session === 'VN_1915' || session === 'VN_2030';
}

export function isDaytimeVnSession(session: SessionId): boolean {
  return !isKhmerSession(session) && !isEveningTemplateSession(session);
}

export function isLoAllowedInSession(session: SessionId): boolean {
  return !isKhmerSession(session);
}

export function getSessionPosts(session: SessionId): PostId[] {
  if (session === 'PM_1630') return PM_POSTS;
  return isDaytimeVnSession(session) ? VN_EXTENDED_POSTS : EV_POSTS;
}

export function isPostAllowedInSession(post: PostId, session: SessionId): boolean {
  if (isDaytimeVnSession(session)) return VN_EXTENDED_POSTS.includes(post);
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
  K: { en: 'Post K', km: 'ប៉ុស្តិ៍ K', short: 'K' },
  P: { en: 'Post P', km: 'ប៉ុស្តិ៍ P', short: 'P' },
  O: { en: 'Post O', km: 'ប៉ុស្តិ៍ O', short: 'O' },
  Z: { en: 'Post Z', km: 'ប៉ុស្តិ៍ Z', short: 'Z' },
};

export interface SessionConfig {
  id: SessionId;
  gameMode: LotteryGameMode;
  khVariant?: 'OLD' | 'NEW';
  codePrefix: string;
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
    gameMode: 'VN',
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
    gameMode: 'VN',
    codePrefix: 'EV',
    windowTimeLabel: '6:30 PM',
    cutoffTimeLabel: '6:15 PM',
    cutoffHour: 18,
    cutoffMinute: 15,
    sourceName: 'XSMB · S1 (6:30 PM)',
    enName: 'Evening 6:30 PM (XSMB)',
    kmName: 'វគ្គ ៦:៣០ ល្ងាច (XSMB)',
  },
  VN_0830: {
    id: 'VN_0830',
    gameMode: 'VN',
    codePrefix: 'T08',
    windowTimeLabel: '8:30 AM',
    cutoffTimeLabel: '8:20 AM',
    cutoffHour: 8,
    cutoffMinute: 20,
    sourceName: 'Thinhnam · 8:30 AM',
    enName: 'Thinhnam 8:30 AM',
    kmName: 'Thinhnam ៨:៣០ ព្រឹក',
  },
  VN_0930: {
    id: 'VN_0930',
    gameMode: 'VN',
    codePrefix: 'T09',
    windowTimeLabel: '9:30 AM',
    cutoffTimeLabel: '9:20 AM',
    cutoffHour: 9,
    cutoffMinute: 20,
    sourceName: 'Thinhnam · 9:30 AM',
    enName: 'Thinhnam 9:30 AM',
    kmName: 'Thinhnam ៩:៣០ ព្រឹក',
  },
  VN_1030: {
    id: 'VN_1030',
    gameMode: 'VN',
    codePrefix: 'T10',
    windowTimeLabel: '10:30 AM',
    cutoffTimeLabel: '10:20 AM',
    cutoffHour: 10,
    cutoffMinute: 20,
    sourceName: 'Thinhnam · 10:30 AM',
    enName: 'Thinhnam 10:30 AM',
    kmName: 'Thinhnam ១០:៣០ ព្រឹក',
  },
  VN_1130: {
    id: 'VN_1130',
    gameMode: 'VN',
    codePrefix: 'V11',
    windowTimeLabel: '11:30 AM',
    cutoffTimeLabel: '11:20 AM',
    cutoffHour: 11,
    cutoffMinute: 20,
    sourceName: 'VN · 11:30 AM',
    enName: 'VN 11:30 AM',
    kmName: 'VN ១១:៣០ ថ្ងៃត្រង់',
  },
  VN_1314: {
    id: 'VN_1314',
    gameMode: 'VN',
    codePrefix: 'V13',
    windowTimeLabel: '1:14 PM',
    cutoffTimeLabel: '1:05 PM',
    cutoffHour: 13,
    cutoffMinute: 5,
    sourceName: 'VN · 1:14 PM',
    enName: 'VN 1:14 PM',
    kmName: 'VN ១:១៤ រសៀល',
  },
  VN_1430: {
    id: 'VN_1430',
    gameMode: 'VN',
    codePrefix: 'T14',
    windowTimeLabel: '2:30 PM',
    cutoffTimeLabel: '2:20 PM',
    cutoffHour: 14,
    cutoffMinute: 20,
    sourceName: 'Thinhnam · 2:30 PM',
    enName: 'Thinhnam 2:30 PM',
    kmName: 'Thinhnam ២:៣០ រសៀល',
  },
  VN_1915: {
    id: 'VN_1915',
    gameMode: 'VN',
    codePrefix: 'PD7',
    windowTimeLabel: '7:15 PM',
    cutoffTimeLabel: '7:05 PM',
    cutoffHour: 19,
    cutoffMinute: 5,
    sourceName: 'Phía Đông · 7:15 PM',
    enName: 'Phía Đông 7:15 PM',
    kmName: 'ឆ្នោតម៉ោង ៧:១៥ យប់',
  },
  VN_2030: {
    id: 'VN_2030',
    gameMode: 'VN',
    codePrefix: 'PD8',
    windowTimeLabel: '8:30 PM',
    cutoffTimeLabel: '8:20 PM',
    cutoffHour: 20,
    cutoffMinute: 20,
    sourceName: 'Phía Đông · 8:30 PM',
    enName: 'Phía Đông 8:30 PM',
    kmName: 'ឆ្នោតម៉ោង ៨:៣០ យប់',
  },
  KH_OLD_0835: {
    id: 'KH_OLD_0835',
    gameMode: 'KH',
    khVariant: 'OLD',
    codePrefix: 'KHO1',
    windowTimeLabel: '8:35 AM',
    cutoffTimeLabel: '8:30 AM',
    cutoffHour: 8,
    cutoffMinute: 30,
    sourceName: 'Khmer Old · 8:35 AM',
    enName: 'Khmer Old 8:35 AM',
    kmName: 'ឆ្នោតខ្មែរចាស់ ៨:៣៥',
  },
  KH_NEW_0845: {
    id: 'KH_NEW_0845',
    gameMode: 'KH',
    khVariant: 'NEW',
    codePrefix: 'KHN1',
    windowTimeLabel: '8:45 AM',
    cutoffTimeLabel: '8:40 AM',
    cutoffHour: 8,
    cutoffMinute: 40,
    sourceName: 'Khmer New · 8:45 AM',
    enName: 'Khmer New 8:45 AM',
    kmName: 'ឆ្នោតខ្មែរថ្មី ៨:៤៥',
  },
  KH_OLD_1035: {
    id: 'KH_OLD_1035',
    gameMode: 'KH',
    khVariant: 'OLD',
    codePrefix: 'KHO2',
    windowTimeLabel: '10:35 AM',
    cutoffTimeLabel: '10:30 AM',
    cutoffHour: 10,
    cutoffMinute: 30,
    sourceName: 'Khmer Old · 10:35 AM',
    enName: 'Khmer Old 10:35 AM',
    kmName: 'ឆ្នោតខ្មែរចាស់ ១០:៣៥',
  },
  KH_NEW_1035: {
    id: 'KH_NEW_1035',
    gameMode: 'KH',
    khVariant: 'NEW',
    codePrefix: 'KHN2',
    windowTimeLabel: '10:35 AM',
    cutoffTimeLabel: '10:30 AM',
    cutoffHour: 10,
    cutoffMinute: 30,
    sourceName: 'Khmer New · 10:35 AM',
    enName: 'Khmer New 10:35 AM',
    kmName: 'ឆ្នោតខ្មែរថ្មី ១០:៣៥',
  },
  KH_OLD_1300: {
    id: 'KH_OLD_1300',
    gameMode: 'KH',
    khVariant: 'OLD',
    codePrefix: 'KHO3',
    windowTimeLabel: '1:00 PM',
    cutoffTimeLabel: '12:55 PM',
    cutoffHour: 12,
    cutoffMinute: 55,
    sourceName: 'Khmer Old · 1:00 PM',
    enName: 'Khmer Old 1:00 PM',
    kmName: 'ឆ្នោតខ្មែរចាស់ ១:០០',
  },
  KH_NEW_1300: {
    id: 'KH_NEW_1300',
    gameMode: 'KH',
    khVariant: 'NEW',
    codePrefix: 'KHN3',
    windowTimeLabel: '1:00 PM',
    cutoffTimeLabel: '12:55 PM',
    cutoffHour: 12,
    cutoffMinute: 55,
    sourceName: 'Khmer New · 1:00 PM',
    enName: 'Khmer New 1:00 PM',
    kmName: 'ឆ្នោតខ្មែរថ្មី ១:០០',
  },
  KH_OLD_1545: {
    id: 'KH_OLD_1545',
    gameMode: 'KH',
    khVariant: 'OLD',
    codePrefix: 'KHO4',
    windowTimeLabel: '3:45 PM',
    cutoffTimeLabel: '3:40 PM',
    cutoffHour: 15,
    cutoffMinute: 40,
    sourceName: 'Khmer Old · 3:45 PM',
    enName: 'Khmer Old 3:45 PM',
    kmName: 'ឆ្នោតខ្មែរចាស់ ៣:៤៥',
  },
  KH_NEW_1545: {
    id: 'KH_NEW_1545',
    gameMode: 'KH',
    khVariant: 'NEW',
    codePrefix: 'KHN4',
    windowTimeLabel: '3:45 PM',
    cutoffTimeLabel: '3:40 PM',
    cutoffHour: 15,
    cutoffMinute: 40,
    sourceName: 'Khmer New · 3:45 PM',
    enName: 'Khmer New 3:45 PM',
    kmName: 'ឆ្នោតខ្មែរថ្មី ៣:៤៥',
  },
  KH_OLD_1800: {
    id: 'KH_OLD_1800',
    gameMode: 'KH',
    khVariant: 'OLD',
    codePrefix: 'KHO5',
    windowTimeLabel: '6:00 PM',
    cutoffTimeLabel: '5:55 PM',
    cutoffHour: 17,
    cutoffMinute: 55,
    sourceName: 'Khmer Old · 6:00 PM',
    enName: 'Khmer Old 6:00 PM',
    kmName: 'ឆ្នោតខ្មែរចាស់ ៦:០០',
  },
  KH_NEW_1800: {
    id: 'KH_NEW_1800',
    gameMode: 'KH',
    khVariant: 'NEW',
    codePrefix: 'KHN5',
    windowTimeLabel: '6:00 PM',
    cutoffTimeLabel: '5:55 PM',
    cutoffHour: 17,
    cutoffMinute: 55,
    sourceName: 'Khmer New · 6:00 PM',
    enName: 'Khmer New 6:00 PM',
    kmName: 'ឆ្នោតខ្មែរថ្មី ៦:០០',
  },
  KH_OLD_1945: {
    id: 'KH_OLD_1945',
    gameMode: 'KH',
    khVariant: 'OLD',
    codePrefix: 'KHO6',
    windowTimeLabel: '7:45 PM',
    cutoffTimeLabel: '7:40 PM',
    cutoffHour: 19,
    cutoffMinute: 40,
    sourceName: 'Khmer Old · 7:45 PM',
    enName: 'Khmer Old 7:45 PM',
    kmName: 'ឆ្នោតខ្មែរចាស់ ៧:៤៥',
  },
  KH_NEW_1945: {
    id: 'KH_NEW_1945',
    gameMode: 'KH',
    khVariant: 'NEW',
    codePrefix: 'KHN6',
    windowTimeLabel: '7:45 PM',
    cutoffTimeLabel: '7:40 PM',
    cutoffHour: 19,
    cutoffMinute: 40,
    sourceName: 'Khmer New · 7:45 PM',
    enName: 'Khmer New 7:45 PM',
    kmName: 'ឆ្នោតខ្មែរថ្មី ៧:៤៥',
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

export type DisplayScale = '75' | '100' | '150' | '200';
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
  lotteryDigitWeight?: 500 | 600 | 700;
  claimWindowHours?: 48 | 72;
  liveReelSpeed?: 'slow' | 'normal' | 'off';
  defaultStartModule?: 'settlement' | 'pos';
  loRuleConfig?: LoRuleConfig;
  loRuleBySession?: Partial<Record<SessionId, LoRuleConfig>>;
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
