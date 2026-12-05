export type PostId = 'HO' | 'A' | 'B' | 'C' | 'D' | 'F';

export const ALL_POSTS: PostId[] = ['HO', 'A', 'B', 'C', 'D', 'F'];
export const ABCD_POSTS: PostId[] = ['A', 'B', 'C', 'D'];

export const POST_LABELS: Record<PostId, { en: string; km: string; short: string }> = {
  HO: { en: 'Post ហូ (Ho)', km: 'ប៉ុស្តិ៍ ហូ', short: 'ហូ' },
  A: { en: 'Post A', km: 'ប៉ុស្តិ៍ A', short: 'A' },
  B: { en: 'Post B', km: 'ប៉ុស្តិ៍ B', short: 'B' },
  C: { en: 'Post C', km: 'ប៉ុស្តិ៍ C', short: 'C' },
  D: { en: 'Post D', km: 'ប៉ុស្តិ៍ D', short: 'D' },
  F: { en: 'Post F', km: 'ប៉ុស្តិ៍ F', short: 'F' },
};

export type SessionId = 'PM_1630' | 'EV_1830';

export interface SessionConfig {
  id: SessionId;
  codePrefix: 'PM' | 'EV';
  drawTimeLabel: string;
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
    drawTimeLabel: '4:30 PM',
    cutoffTimeLabel: '4:15 PM',
    cutoffHour: 16,
    cutoffMinute: 15,
    sourceName: 'XSMN (Southern)',
    enName: 'Afternoon 4:30 PM',
    kmName: 'ពេលរសៀល ៤:៣០',
  },
  EV_1830: {
    id: 'EV_1830',
    codePrefix: 'EV',
    drawTimeLabel: '6:30 PM',
    cutoffTimeLabel: '6:15 PM',
    cutoffHour: 18,
    cutoffMinute: 15,
    sourceName: 'XSMB (Northern)',
    enName: 'Evening 6:30 PM',
    kmName: 'ពេលយប់ ៦:៣០',
  },
};

export type BetType = '2D' | '3D';
export type BetMode = 'POST' | 'LO';
export type BetCurrency = 'KHR' | 'USD';
export type PaymentMode = 'CASH' | 'CREDIT';
export type TicketStatus = 'ACTIVE' | 'VOIDED';
export type ThemeMode = 'light' | 'dark';

export type StationId = 'S1' | 'S2' | 'S3';
export const ALL_STATIONS: StationId[] = ['S1', 'S2', 'S3'];

export type PrizeTierKey =
  | 'eighth'
  | 'seventh'
  | 'sixth'
  | 'fifth'
  | 'fourth'
  | 'third'
  | 'second'
  | 'first'
  | 'special';

export interface StationDrawColumn {
  id: StationId;
  name: string;
  prizes: Partial<Record<PrizeTierKey, string[]>>;
}

export interface LoPoolEntry {
  number: string;
  betType: BetType;
  stationId: StationId;
  hitCount: number;
  sources: Array<{ tier: PrizeTierKey; index: number; fullPrize: string }>;
}

export type DisplayScale = '100' | '125' | '150' | '175';
export type CurrencyDisplay = 'KHR' | 'USD' | 'BOTH';
export type LanguageMode = 'BILINGUAL' | 'EN' | 'KM';

export interface BuyerProfile {
  id: string;
  name: string;
  phone?: string;
  role: 'AGENT' | 'WALK_IN' | 'VIP';
  discountPercent: number; // e.g. 20 for 20% កាត់ទឹក
  multiplier2D: number; // default 80
  multiplier3D: number; // default 700
  defaultPaymentMode: PaymentMode;
  allowCreditOverflow: boolean;
  sessionBudgetLimitKHR: number | null; // null = unlimited
  notes?: string;
  createdAt: string;
}

export interface TicketLine {
  id: string;
  rawInput: string;
  normalizedCode: string; // e.g., "123x", "333", "20~29"
  betType: BetType;
  betMode?: BetMode; // default 'POST'
  isPermutation: boolean;
  isRange: boolean;
  expandedNumbers: string[];
  currency: BetCurrency;
  originalAmount: number; // e.g. 2 for 2$, 500 for 500 KHR
  unitBetKHR: number;
  hasExplicitAmount?: boolean;
  betOrigin?: 'EXPLICIT' | 'INHERITED' | 'QUICK_PRICE';
  channelOrigin?: 'EXPLICIT' | 'STICKY' | 'GLOBAL';
  posts: PostId[];
  loStations?: StationId[];
  lineGrossKHR: number;
}

export interface TicketRevision {
  version: number;
  editedAt: string;
  reason: string;
  previousNetKHR: number;
  newNetKHR: number;
  previousGrossKHR: number;
  newGrossKHR: number;
  note?: string;
}

export interface Ticket {
  id: string; // e.g., PM-0001, EV-0001
  date: string; // YYYY-MM-DD
  session: SessionId;
  buyerId: string;
  buyerName: string;
  discountPercent: number;
  multiplier2D: number;
  multiplier3D: number;
  paymentMode: PaymentMode;
  lines: TicketLine[];
  totalExpandedEntries: number;
  grossTotalKHR: number;
  discountAmountKHR: number;
  netTotalKHR: number;
  paidAmountKHR: number; // equals netTotalKHR if CASH, or partial/0 if CREDIT
  status: TicketStatus;
  version: number;
  revisions: TicketRevision[];
  voidReason?: string;
  voidedAt?: string;
  rolloverFromTicketId?: string;
  payoutSettled?: boolean;
  payoutSettledAt?: string;
  createdAt: string;
  updatedAt: string;
}

export interface PostDrawNumbers {
  twoDigit: string; // "00"-"99" or ""
  threeDigit: string; // "000"-"999" or ""
}

export type DrawPostMap = Record<PostId, PostDrawNumbers>;

export interface DrawResultRecord {
  key: string; // `${date}_${session}`
  date: string;
  session: SessionId;
  posts: DrawPostMap;
  stations?: Partial<Record<StationId, StationDrawColumn>>;
  postOverrides?: Partial<Record<PostId, PostDrawNumbers>>;
  status: 'UNENTERED' | 'DRAFT' | 'CONFIRMED';
  sourceLabel?: string;
  fetchedAt?: string;
  confirmedAt?: string;
}

export interface PaymentAllocation {
  ticketId: string;
  amountKHR: number;
}

export interface LedgerPayment {
  id: string;
  date: string;
  buyerId: string;
  buyerName: string;
  amountKHR: number; // positive = buyer paid debt, negative = host paid winnings
  direction: 'COLLECT_CREDIT' | 'PAY_WINNINGS' | 'ROLLOVER_APPLIED' | 'REVERSAL';
  /** Original payment referenced by an immutable reversal event. */
  reversalOfPaymentId?: string;
  /** Required operator explanation stored on the reversal event. */
  reversalReason?: string;
  /** Ticket-level allocation for newly recorded credit collections. Legacy payments may omit this. */
  allocations?: PaymentAllocation[];
  note: string;
  createdAt: string;
}

export interface AppSettings {
  hostName: string;
  exchangeRateKHRPerUSD: number; // default 4000
  defaultMultiplier2D: number; // default 80
  defaultMultiplier3D: number; // default 700
  riskAlertThresholdKHR: number; // default 300000
  maxAcceptableSessionLossKHR: number; // default 500000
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
  line?: TicketLine;
  error?: string;
}

export interface NumberExposureEntry {
  key: string; // `${post}_${betType}_${number}`
  post: PostId;
  betType: BetType;
  number: string;
  totalUnitStakeKHR: number;
  potentialPayoutKHR: number;
  ticketCount: number;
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

export interface HedgeRecommendation {
  post: PostId;
  betType: BetType;
  number: string;
  currentUnitStakeKHR: number;
  currentPayoutKHR: number;
  safeMaxPayoutKHR: number;
  excessStakeToForwardKHR: number;
  payoutReducedKHR: number;
}

export interface TicketHitDetail {
  lineId: string;
  rawInput: string;
  betMode?: BetMode;
  post: PostId;
  stationId?: StationId;
  hitMultiplierCount?: number; // N hits for LO bets
  betType: BetType;
  matchedNumber: string;
  unitBetKHR: number;
  multiplier: number;
  payoutKHR: number;
}

export interface TicketSettlement {
  ticket: Ticket;
  hits: TicketHitDetail[];
  hitCount: number;
  totalWinningsKHR: number;
  unpaidCostKHR: number;
  netPayoutDueKHR: number; // totalWinnings - unpaidCost (can be negative if credit ticket didn't win enough, or positive if owed to buyer)
}

export interface BuyerSettlementPreview {
  buyerId: string;
  buyerName: string;
  ticketCount: number;
  grossCollectedKHR: number;
  discountKHR: number;
  netBilledKHR: number;
  unpaidCreditKHR: number;
  postWinningsKHR: number;
  loWinningsKHR: number;
  totalWinningsKHR: number;
  /** Positive = Host owes Buyer payout; Negative = Buyer owes Host */
  netPayableToBuyerKHR: number;
}

export interface SessionSummaryMetrics {
  date: string;
  session: SessionId;
  activeTicketCount: number;
  voidedTicketCount: number;
  grossSalesKHR: number;
  discountTotalKHR: number;
  netCollectedKHR: number;
  cashCollectedKHR: number;
  creditIssuedKHR: number;
  totalPaybackKHR: number;
  netProfitKHR: number;
  isSettled: boolean;
}
