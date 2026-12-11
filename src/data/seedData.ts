import {
  ABCD_POSTS,
  ALL_POSTS,
  AppSettings,
  BatchOrder,
  BuyerProfile,
  isEveningTemplateSession,
  KH_NEW_SESSIONS,
  LedgerPayment,
  OrderLine,
  OrderRevision,
  PaymentMode,
  PostId,
  SESSION_CONFIGS,
  sessionHasPozPosts,
  SessionId,
  VN_EXTRA_SESSIONS,
  WindowReferenceRecord,
} from '../types/pos';
import { getTodayISO, offsetDateISO } from '../utils/formatters';
import { parseSingleOrderLine } from '../utils/parser';
import {
  DEFAULT_EV_LO_RULE_CONFIG,
  DEFAULT_LO_RULE_BY_SESSION,
  DEFAULT_PM_LO_RULE_CONFIG,
  getWindowKey,
} from '../utils/settlementEngine';

export {
  DEFAULT_PM_LO_RULE_CONFIG,
  DEFAULT_EV_LO_RULE_CONFIG,
  DEFAULT_LO_RULE_BY_SESSION,
};

export const DEFAULT_LO_RULE_CONFIG = DEFAULT_PM_LO_RULE_CONFIG;

export const DEFAULT_SETTINGS: AppSettings = {
  hostName: 'Generic-POS-Ledger',
  exchangeRateKHRPerUSD: 4000,
  defaultRateFactorT2: 80,
  defaultRateFactorT3: 700,
  riskAlertThresholdKHR: 4_500_000,
  maxAcceptableSessionLossKHR: 3_000_000,
  displayScale: '100',
  highContrast: false,
  themeMode: 'light',
  currencyDisplay: 'BOTH',
  languageMode: 'KM',
  hostOverrideCutoff: true,
  soundFeedbackEnabled: false,
  loRuleConfig: DEFAULT_PM_LO_RULE_CONFIG,
  loRuleBySession: DEFAULT_LO_RULE_BY_SESSION,
};

function buildLine(
  raw: string,
  posts: PostId[],
  session: SessionId,
  allocationMode: 'CHANNEL' | 'LO' = 'CHANNEL'
): OrderLine {
  const res = parseSingleOrderLine(
    raw,
    posts,
    'KHR',
    4000,
    'seed',
    undefined,
    allocationMode,
    session,
    DEFAULT_LO_RULE_BY_SESSION
  );
  if (!res.line) {
    throw new Error(`Invalid seed line: ${raw}`);
  }
  return res.line;
}

function buildOrder(params: {
  id: string;
  date: string;
  session: SessionId;
  buyer: BuyerProfile;
  paymentMode?: PaymentMode;
  entries: Array<{ raw: string; posts: PostId[]; allocationMode?: 'CHANNEL' | 'LO' }>;
  status?: 'ACTIVE' | 'VOIDED';
  version?: number;
  revisions?: OrderRevision[];
  voidReason?: string;
  voidedAt?: string;
  createdAtOffsetMin?: number;
}): BatchOrder {
  const lines = params.entries.map((e, idx) => ({
    ...buildLine(e.raw, e.posts, params.session, e.allocationMode ?? 'CHANNEL'),
    id: `${params.id}_L${idx}`,
  }));
  const totalExpandedEntries = lines.reduce(
    (s, l) =>
      s +
      l.expandedNumbers.length *
        (l.allocationMode === 'LO'
          ? (l.loSlotCount ?? Math.max(1, l.loRegions?.length ?? 1))
          : l.posts.length),
    0
  );
  const grossTotalKHR = lines.reduce((s, l) => s + l.lineGrossKHR, 0);
  const discountAmountKHR = Math.round((grossTotalKHR * params.buyer.discountPercent) / 100);
  const netTotalKHR = grossTotalKHR - discountAmountKHR;
  const paymentMode = params.paymentMode ?? params.buyer.defaultPaymentMode;
  const paidAmountKHR = paymentMode === 'CASH' ? netTotalKHR : 0;

  const created = new Date();
  created.setMinutes(created.getMinutes() - (params.createdAtOffsetMin ?? 30));
  const iso = created.toISOString();

  return {
    id: params.id,
    date: params.date,
    session: params.session,
    buyerId: params.buyer.id,
    buyerName: params.buyer.name,
    discountPercent: params.buyer.discountPercent,
    rateFactorT2: params.buyer.rateFactorT2,
    rateFactorT3: params.buyer.rateFactorT3,
    paymentMode,
    lines,
    totalExpandedEntries,
    grossTotalKHR,
    discountAmountKHR,
    netTotalKHR,
    paidAmountKHR,
    status: params.status ?? 'ACTIVE',
    version: params.version ?? 1,
    revisions: params.revisions ?? [],
    voidReason: params.voidReason,
    voidedAt: params.voidedAt,
    settlementCleared: false,
    createdAt: iso,
    updatedAt: iso,
  };
}

export function createSeedBuyers(): BuyerProfile[] {
  const now = new Date().toISOString();
  return [
    {
      id: 'b_walkin',
      name: 'Walk-in Cash · អតិថិជនទូទៅ (0%)',
      role: 'WALK_IN',
      discountPercent: 0,
      rateFactorT2: 80,
      rateFactorT3: 700,
      defaultPaymentMode: 'CASH',
      allowCreditOverflow: false,
      sessionBudgetLimitKHR: null,
      notes: 'Default walk-in cash customer (no discount)',
      createdAt: now,
    },
    {
      id: 'b_sokha',
      name: 'Sokha · សុខា (Partner 20%)',
      phone: '012 884 210',
      role: 'AGENT',
      discountPercent: 20,
      rateFactorT2: 80,
      rateFactorT3: 700,
      defaultPaymentMode: 'CREDIT',
      allowCreditOverflow: true,
      sessionBudgetLimitKHR: null,
      notes: 'Main market distribution partner, settles daily at 7 PM',
      createdAt: now,
    },
    {
      id: 'b_dara',
      name: 'Dara · តារា (Partner 18%)',
      phone: '077 512 904',
      role: 'AGENT',
      discountPercent: 18,
      rateFactorT2: 80,
      rateFactorT3: 700,
      defaultPaymentMode: 'CREDIT',
      allowCreditOverflow: true,
      sessionBudgetLimitKHR: null,
      notes: 'Orussey zone account',
      createdAt: now,
    },
    {
      id: 'b_vanna',
      name: 'Vanna · វណ្ណា (Partner 15%)',
      phone: '092 331 445',
      role: 'AGENT',
      discountPercent: 15,
      rateFactorT2: 80,
      rateFactorT3: 700,
      defaultPaymentMode: 'CASH',
      allowCreditOverflow: true,
      sessionBudgetLimitKHR: 250_000,
      notes: 'Prefers cash settlement per session',
      createdAt: now,
    },
    {
      id: 'b_sreyneang',
      name: 'Sreyneang · ស្រីនាង (Cap 20k)',
      phone: '016 742 119',
      role: 'WALK_IN',
      discountPercent: 0,
      rateFactorT2: 80,
      rateFactorT3: 700,
      defaultPaymentMode: 'CASH',
      allowCreditOverflow: false,
      sessionBudgetLimitKHR: 20_000,
      notes: 'Strict 20,000 KHR session budget cap',
      createdAt: now,
    },
    {
      id: 'b_mony',
      name: 'Mony · មុនី (Cap 50k)',
      phone: '093 610 882',
      role: 'WALK_IN',
      discountPercent: 5,
      rateFactorT2: 80,
      rateFactorT3: 700,
      defaultPaymentMode: 'CASH',
      allowCreditOverflow: true,
      sessionBudgetLimitKHR: 50_000,
      createdAt: now,
    },
    {
      id: 'b_pich',
      name: 'Pich · ពេជ្រ (Cap 30k)',
      phone: '089 224 771',
      role: 'WALK_IN',
      discountPercent: 0,
      rateFactorT2: 80,
      rateFactorT3: 700,
      defaultPaymentMode: 'CASH',
      allowCreditOverflow: false,
      sessionBudgetLimitKHR: 30_000,
      createdAt: now,
    },
    {
      id: 'b_chanthy',
      name: 'Chanthy · ចន្ទី (VIP 10%)',
      phone: '011 903 551',
      role: 'VIP',
      discountPercent: 10,
      rateFactorT2: 80,
      rateFactorT3: 720,
      defaultPaymentMode: 'CREDIT',
      allowCreditOverflow: true,
      sessionBudgetLimitKHR: 150_000,
      notes: 'VIP Tier-3 rate factor 720x',
      createdAt: now,
    },
    {
      id: 'b_rithy',
      name: 'Rithy · រិទ្ធី (Walk-in)',
      phone: '096 410 302',
      role: 'WALK_IN',
      discountPercent: 0,
      rateFactorT2: 80,
      rateFactorT3: 700,
      defaultPaymentMode: 'CASH',
      allowCreditOverflow: false,
      sessionBudgetLimitKHR: null,
      createdAt: now,
    },
    {
      id: 'b_bopha',
      name: 'Bopha · បុប្ផា (Partner 17%)',
      phone: '015 308 119',
      role: 'AGENT',
      discountPercent: 17,
      rateFactorT2: 80,
      rateFactorT3: 700,
      defaultPaymentMode: 'CREDIT',
      allowCreditOverflow: true,
      sessionBudgetLimitKHR: null,
      createdAt: now,
    },
    {
      id: 'b_kosal',
      name: 'Kosal · កុសល (VIP 12%)',
      phone: '012 440 918',
      role: 'VIP',
      discountPercent: 12,
      rateFactorT2: 82,
      rateFactorT3: 700,
      defaultPaymentMode: 'CASH',
      allowCreditOverflow: true,
      sessionBudgetLimitKHR: 200_000,
      createdAt: now,
    },
    {
      id: 'b_narin',
      name: 'Narin · ណារិន (Walk-in)',
      phone: '088 773 201',
      role: 'WALK_IN',
      discountPercent: 0,
      rateFactorT2: 80,
      rateFactorT3: 700,
      defaultPaymentMode: 'CASH',
      allowCreditOverflow: false,
      sessionBudgetLimitKHR: 40_000,
      createdAt: now,
    },
    {
      id: 'b_visal',
      name: 'Visal · វិសាល (Partner 20%)',
      phone: '017 650 329',
      role: 'AGENT',
      discountPercent: 20,
      rateFactorT2: 80,
      rateFactorT3: 700,
      defaultPaymentMode: 'CREDIT',
      allowCreditOverflow: true,
      sessionBudgetLimitKHR: null,
      createdAt: now,
    },
  ];
}

export function createSeedDataset(): {
  buyers: BuyerProfile[];
  orders: BatchOrder[];
  windowResults: Record<string, WindowReferenceRecord>;
  payments: LedgerPayment[];
} {
  const buyers = createSeedBuyers();
  const byId = Object.fromEntries(buyers.map((b) => [b.id, b])) as Record<string, BuyerProfile>;
  const today = getTodayISO();

  const orders: BatchOrder[] = [
    // ================= TODAY 4:30 PM AFTERNOON SESSION (14 orders) =================
    buildOrder({
      id: 'PM-0001',
      date: today,
      session: 'PM_1630',
      buyer: byId.b_sokha,
      paymentMode: 'CREDIT',
      createdAtOffsetMin: 185,
      entries: [
        { raw: '213x100B', posts: ABCD_POSTS },
        { raw: '11-500A', posts: ABCD_POSTS },
        { raw: '888-500BCD', posts: ABCD_POSTS },
        { raw: '988x200CD', posts: ABCD_POSTS },
        { raw: '542-200CD', posts: ABCD_POSTS },
      ],
    }),
    buildOrder({
      id: 'PM-0002',
      date: today,
      session: 'PM_1630',
      buyer: byId.b_dara,
      paymentMode: 'CREDIT',
      createdAtOffsetMin: 170,
      entries: [
        { raw: '68x1000', posts: ALL_POSTS },
        { raw: '79-2000AB', posts: ['A', 'B'] },
        { raw: '568x300', posts: ABCD_POSTS },
      ],
    }),
    buildOrder({
      id: 'PM-0003',
      date: today,
      session: 'PM_1630',
      buyer: byId.b_sreyneang,
      paymentMode: 'CASH',
      createdAtOffsetMin: 155,
      entries: [
        { raw: '24x500', posts: ABCD_POSTS },
        { raw: '88-1000fin', posts: ['F', 'I', 'N'] },
      ],
    }),
    buildOrder({
      id: 'PM-0004',
      date: today,
      session: 'PM_1630',
      buyer: byId.b_vanna,
      paymentMode: 'CASH',
      version: 2,
      createdAtOffsetMin: 140,
      entries: [
        { raw: '20~29-500', posts: ABCD_POSTS },
        { raw: '456x500AC', posts: ['A', 'C'] },
      ],
      revisions: [
        {
          version: 1,
          editedAt: new Date(Date.now() - 125 * 60000).toISOString(),
          reason: 'Customer increased 456x unit rate from 200 to 500 KHR',
          previousGrossKHR: 22_400,
          newGrossKHR: 26_000,
          previousNetKHR: 19_040,
          newNetKHR: 22_100,
        },
      ],
    }),
    buildOrder({
      id: 'PM-0005',
      date: today,
      session: 'PM_1630',
      buyer: byId.b_chanthy,
      paymentMode: 'CREDIT',
      createdAtOffsetMin: 130,
      entries: [
        { raw: '789x400', posts: ALL_POSTS },
        { raw: '89-3000ABfin', posts: ['A', 'B', 'F', 'I', 'N'] },
      ],
    }),
    buildOrder({
      id: 'PM-0006',
      date: today,
      session: 'PM_1630',
      buyer: byId.b_mony,
      paymentMode: 'CASH',
      createdAtOffsetMin: 118,
      entries: [
        { raw: '15x1000', posts: ABCD_POSTS },
        { raw: '555-500', posts: ABCD_POSTS },
      ],
    }),
    buildOrder({
      id: 'PM-0007',
      date: today,
      session: 'PM_1630',
      buyer: byId.b_rithy,
      paymentMode: 'CASH',
      status: 'VOIDED',
      voidReason: 'Entered wrong channel selection; re-issued on PM-0008',
      voidedAt: new Date(Date.now() - 105 * 60000).toISOString(),
      createdAtOffsetMin: 110,
      entries: [{ raw: '99-5000', posts: ALL_POSTS }],
    }),
    buildOrder({
      id: 'PM-0008',
      date: today,
      session: 'PM_1630',
      buyer: byId.b_rithy,
      paymentMode: 'CASH',
      createdAtOffsetMin: 102,
      entries: [
        { raw: '99-2000AB', posts: ['A', 'B'] },
        { raw: '19x500', posts: ABCD_POSTS },
      ],
    }),
    buildOrder({
      id: 'PM-0009',
      date: today,
      session: 'PM_1630',
      buyer: byId.b_bopha,
      paymentMode: 'CREDIT',
      createdAtOffsetMin: 90,
      entries: [
        { raw: '68-2500', posts: ALL_POSTS },
        { raw: '38x1000', posts: ABCD_POSTS },
        { raw: '112x500ABC', posts: ['A', 'B', 'C'] },
      ],
    }),
    buildOrder({
      id: 'PM-0010',
      date: today,
      session: 'PM_1630',
      buyer: byId.b_kosal,
      paymentMode: 'CASH',
      createdAtOffsetMin: 75,
      entries: [
        { raw: '00~09-1000Af', posts: ['A', 'F'] },
        { raw: '666-1000', posts: ABCD_POSTS },
      ],
    }),
    buildOrder({
      id: 'PM-0011',
      date: today,
      session: 'PM_1630',
      buyer: byId.b_pich,
      paymentMode: 'CASH',
      createdAtOffsetMin: 60,
      entries: [
        { raw: '47x500', posts: ALL_POSTS },
        { raw: '247-500', posts: ABCD_POSTS },
      ],
    }),
    buildOrder({
      id: 'PM-0012',
      date: today,
      session: 'PM_1630',
      buyer: byId.b_visal,
      paymentMode: 'CREDIT',
      createdAtOffsetMin: 48,
      entries: [
        { raw: '68-2000ABC', posts: ['A', 'B', 'C'] },
        { raw: '34-1500', posts: ABCD_POSTS },
        { raw: '234x300', posts: ALL_POSTS },
      ],
    }),
    buildOrder({
      id: 'PM-0013',
      date: today,
      session: 'PM_1630',
      buyer: byId.b_narin,
      paymentMode: 'CASH',
      createdAtOffsetMin: 32,
      entries: [
        { raw: '77-1500', posts: ABCD_POSTS },
        { raw: '777-500Ai', posts: ['A', 'I'] },
        { raw: '55-2$n', posts: ['N'] },
      ],
    }),
    buildOrder({
      id: 'PM-0014',
      date: today,
      session: 'PM_1630',
      buyer: byId.b_sokha,
      paymentMode: 'CREDIT',
      createdAtOffsetMin: 18,
      entries: [
        { raw: '58x1000', posts: ALL_POSTS },
        { raw: '168x500', posts: ABCD_POSTS },
        { raw: '68-500lo', posts: [] },
      ],
    }),

    // ================= TODAY 6:30 PM EVENING SESSION (10 orders, NO Ho) =================
    buildOrder({
      id: 'EV-0001',
      date: today,
      session: 'EV_1830',
      buyer: byId.b_sokha,
      paymentMode: 'CREDIT',
      createdAtOffsetMin: 95,
      entries: [
        { raw: '123x200', posts: ABCD_POSTS },
        { raw: '86x1000', posts: ABCD_POSTS },
        { raw: '777-500', posts: ABCD_POSTS },
      ],
    }),
    buildOrder({
      id: 'EV-0002',
      date: today,
      session: 'EV_1830',
      buyer: byId.b_dara,
      paymentMode: 'CREDIT',
      createdAtOffsetMin: 82,
      entries: [
        { raw: '40~49-500ABC', posts: ['A', 'B', 'C'] },
        { raw: '389x300', posts: ABCD_POSTS },
      ],
    }),
    buildOrder({
      id: 'EV-0003',
      date: today,
      session: 'EV_1830',
      buyer: byId.b_vanna,
      paymentMode: 'CASH',
      createdAtOffsetMin: 70,
      entries: [
        { raw: '28x1500', posts: ABCD_POSTS },
        { raw: '228x500AB', posts: ['A', 'B'] },
      ],
    }),
    buildOrder({
      id: 'EV-0004',
      date: today,
      session: 'EV_1830',
      buyer: byId.b_chanthy,
      paymentMode: 'CREDIT',
      createdAtOffsetMin: 58,
      entries: [
        { raw: '91x1000', posts: ABCD_POSTS },
        { raw: '911x500', posts: ABCD_POSTS },
      ],
    }),
    buildOrder({
      id: 'EV-0005',
      date: today,
      session: 'EV_1830',
      buyer: byId.b_bopha,
      paymentMode: 'CREDIT',
      createdAtOffsetMin: 44,
      entries: [
        { raw: '86-2000', posts: ABCD_POSTS },
        { raw: '64x1000AB', posts: ['A', 'B'] },
      ],
    }),
    buildOrder({
      id: 'EV-0006',
      date: today,
      session: 'EV_1830',
      buyer: byId.b_kosal,
      paymentMode: 'CASH',
      createdAtOffsetMin: 36,
      entries: [
        { raw: '16x1000', posts: ABCD_POSTS },
        { raw: '888-1000ABCD', posts: ['A', 'B', 'C', 'D'] },
      ],
    }),
    buildOrder({
      id: 'EV-0007',
      date: today,
      session: 'EV_1830',
      buyer: byId.b_mony,
      paymentMode: 'CASH',
      createdAtOffsetMin: 28,
      entries: [
        { raw: '35x1000', posts: ABCD_POSTS },
        { raw: '335x400AB', posts: ['A', 'B'] },
      ],
    }),
    buildOrder({
      id: 'EV-0008',
      date: today,
      session: 'EV_1830',
      buyer: byId.b_visal,
      paymentMode: 'CREDIT',
      createdAtOffsetMin: 20,
      entries: [
        { raw: '86-1500AB', posts: ['A', 'B'] },
        { raw: '52x1000', posts: ABCD_POSTS },
      ],
    }),
    buildOrder({
      id: 'EV-0009',
      date: today,
      session: 'EV_1830',
      buyer: byId.b_pich,
      paymentMode: 'CASH',
      createdAtOffsetMin: 12,
      entries: [
        { raw: '18-2000', posts: ABCD_POSTS },
        { raw: '81-1500A', posts: ['A'] },
      ],
    }),
    buildOrder({
      id: 'EV-0010',
      date: today,
      session: 'EV_1830',
      buyer: byId.b_rithy,
      paymentMode: 'CASH',
      createdAtOffsetMin: 5,
      entries: [
        { raw: '70~79-400AB', posts: ['A', 'B'] },
        { raw: '108x200', posts: ABCD_POSTS },
      ],
    }),
    // Additional high-volume wholesale & VIP tickets for today (brings today to ~2.4M KHR combined)
    buildOrder({
      id: 'PM-0015',
      date: today,
      session: 'PM_1630',
      buyer: byId.b_sokha,
      paymentMode: 'CREDIT',
      createdAtOffsetMin: 22,
      entries: [
        { raw: '68x 8000', posts: ALL_POSTS },
        { raw: '88x 6000', posts: ABCD_POSTS },
        { raw: '123x 1500', posts: ABCD_POSTS },
        { raw: '30~39 2000', posts: ['A', 'B', 'C', 'D'] },
      ],
    }),
    buildOrder({
      id: 'PM-0016',
      date: today,
      session: 'PM_1630',
      buyer: byId.b_dara,
      paymentMode: 'CASH',
      createdAtOffsetMin: 18,
      entries: [
        { raw: '34 9000', posts: ['A', 'B', 'C', 'D', 'F'] },
        { raw: '58x 5000', posts: ALL_POSTS },
        { raw: '868 2000', posts: ['A', 'B', 'F'] },
      ],
    }),
    buildOrder({
      id: 'PM-0017',
      date: today,
      session: 'PM_1630',
      buyer: byId.b_bopha,
      paymentMode: 'CREDIT',
      createdAtOffsetMin: 14,
      entries: [
        { raw: '68 7500', posts: ['A', 'B', 'F', 'I'] },
        { raw: '00~09 2500', posts: ABCD_POSTS },
        { raw: '79x 4000', posts: ALL_POSTS },
      ],
    }),
    buildOrder({
      id: 'PM-0018',
      date: today,
      session: 'PM_1630',
      buyer: byId.b_kosal,
      paymentMode: 'CASH',
      createdAtOffsetMin: 10,
      entries: [
        { raw: '86 15$', posts: ['A', 'B', 'C', 'D'] },
        { raw: '24x 10$', posts: ['A', 'B', 'N'] },
        { raw: '50~59 3000', posts: ABCD_POSTS },
      ],
    }),
    buildOrder({
      id: 'PM-0019',
      date: today,
      session: 'PM_1630',
      buyer: byId.b_vanna,
      paymentMode: 'CREDIT',
      createdAtOffsetMin: 7,
      entries: [
        { raw: '34 3000 lo', posts: ABCD_POSTS, allocationMode: 'LO' },
        { raw: '77 2500 lo', posts: ABCD_POSTS, allocationMode: 'LO' },
        { raw: '91x 4500', posts: ALL_POSTS },
      ],
    }),
    buildOrder({
      id: 'PM-0020',
      date: today,
      session: 'PM_1630',
      buyer: byId.b_mony,
      paymentMode: 'CASH',
      createdAtOffsetMin: 3,
      entries: [
        { raw: '16x 5500', posts: ALL_POSTS },
        { raw: '616x 1200', posts: ABCD_POSTS },
        { raw: '42 6000', posts: ['A', 'B', 'I', 'N'] },
      ],
    }),
    buildOrder({
      id: 'EV-0011',
      date: today,
      session: 'EV_1830',
      buyer: byId.b_sokha,
      paymentMode: 'CREDIT',
      createdAtOffsetMin: 18,
      entries: [
        { raw: '86x 12000', posts: ABCD_POSTS },
        { raw: '18x 9000', posts: ABCD_POSTS },
        { raw: '389x 2000', posts: ABCD_POSTS },
      ],
    }),
    buildOrder({
      id: 'EV-0012',
      date: today,
      session: 'EV_1830',
      buyer: byId.b_vanna,
      paymentMode: 'CASH',
      createdAtOffsetMin: 14,
      entries: [
        { raw: '40~49 4500', posts: ABCD_POSTS },
        { raw: '68x 8500', posts: ABCD_POSTS },
      ],
    }),
    buildOrder({
      id: 'EV-0013',
      date: today,
      session: 'EV_1830',
      buyer: byId.b_kosal,
      paymentMode: 'CASH',
      createdAtOffsetMin: 9,
      entries: [
        { raw: '52x 18$', posts: ['A', 'B', 'C'] },
        { raw: '888 5$', posts: ABCD_POSTS },
      ],
    }),
    buildOrder({
      id: 'EV-0014',
      date: today,
      session: 'EV_1830',
      buyer: byId.b_bopha,
      paymentMode: 'CREDIT',
      createdAtOffsetMin: 4,
      entries: [
        { raw: '16 3000 lo', posts: ABCD_POSTS, allocationMode: 'LO' },
        { raw: '81x 7500', posts: ABCD_POSTS },
        { raw: '20~29 3500', posts: ['A', 'B'] },
      ],
    }),
  ];

  // Expand TODAY to 44 realistic tickets (24 PM + 20 EV) with high-volume batches up to 45–50 numbers each
  const todayExpandedBuyers = [
    byId.b_sokha,
    byId.b_dara,
    byId.b_vanna,
    byId.b_bopha,
    byId.b_visal,
    byId.b_chanthy,
    byId.b_kosal,
    byId.b_mony,
    byId.b_pich,
    byId.b_walkin,
  ];
  const finPosts: PostId[] = ['F', 'I', 'N'];
  const allPmPosts: PostId[] = ['A', 'B', 'C', 'D', 'F', 'I', 'N'];
  const pmHighVolumeTemplates: Array<
    Array<{ raw: string; posts: PostId[]; allocationMode?: 'CHANNEL' | 'LO' }>
  > = [
    [
      { raw: '00~19 500', posts: ['A', 'B'] },
      { raw: '20~39 500', posts: ['C', 'D'] },
      { raw: '123x 500', posts: ABCD_POSTS },
      { raw: '88 1000', posts: finPosts },
    ],
    [
      { raw: '10~29 1000', posts: ABCD_POSTS },
      { raw: '50~69 500', posts: ['A', 'B'] },
      { raw: '456x 500', posts: ['C', 'D'] },
      { raw: '68 1000 lo', posts: allPmPosts, allocationMode: 'LO' },
    ],
    [
      { raw: '01~24 500', posts: ['A', 'B', 'C'] },
      { raw: '70~89 500', posts: ['B', 'C', 'D'] },
      { raw: '789x 500', posts: ['A'] },
    ],
    [
      { raw: '30~49 500', posts: ABCD_POSTS },
      { raw: '80~99 500', posts: finPosts },
      { raw: '234x 500', posts: ['A', 'B'] },
      { raw: '55 2000', posts: ['A'] },
    ],
    [
      { raw: '05~24 1000', posts: ['A', 'D'] },
      { raw: '60~79 500', posts: ['B', 'C'] },
      { raw: '345x 500', posts: ABCD_POSTS },
      { raw: '79 1000 lo', posts: allPmPosts, allocationMode: 'LO' },
    ],
  ];
  const evHighVolumeTemplates: Array<
    Array<{ raw: string; posts: PostId[]; allocationMode?: 'CHANNEL' | 'LO' }>
  > = [
    [
      { raw: '00~19 500', posts: ['A', 'B'] },
      { raw: '20~39 500', posts: ['C', 'D'] },
      { raw: '123x 500', posts: ABCD_POSTS },
    ],
    [
      { raw: '10~29 1000', posts: ABCD_POSTS },
      { raw: '50~69 500', posts: ['A', 'B'] },
      { raw: '678x 500', posts: ['C', 'D'] },
      { raw: '16 1000 lo', posts: ABCD_POSTS, allocationMode: 'LO' },
    ],
    [
      { raw: '40~59 500', posts: ['A', 'B', 'C'] },
      { raw: '70~89 500', posts: ['B', 'C', 'D'] },
      { raw: '369x 500', posts: ['A'] },
    ],
    [
      { raw: '01~24 500', posts: ABCD_POSTS },
      { raw: '75~94 500', posts: ['A', 'D'] },
      { raw: '258x 500', posts: ['B', 'C'] },
    ],
  ];

  for (let i = 21; i <= 28; i++) {
    const buyer = todayExpandedBuyers[i % todayExpandedBuyers.length];
    orders.push(
      buildOrder({
        id: `PM-${String(i).padStart(4, '0')}`,
        date: today,
        session: 'PM_1630',
        buyer,
        paymentMode: buyer.defaultPaymentMode,
        createdAtOffsetMin: 2 + (28 - i) * 3,
        entries: pmHighVolumeTemplates[i % pmHighVolumeTemplates.length],
      })
    );
  }
  for (let i = 15; i <= 20; i++) {
    const buyer = todayExpandedBuyers[(i + 3) % todayExpandedBuyers.length];
    orders.push(
      buildOrder({
        id: `EV-${String(i).padStart(4, '0')}`,
        date: today,
        session: 'EV_1830',
        buyer,
        paymentMode: buyer.defaultPaymentMode,
        createdAtOffsetMin: 2 + (20 - i) * 3,
        entries: evHighVolumeTemplates[i % evHighVolumeTemplates.length],
      })
    );
  }

  // ================= RICH MULTI-MONTH DATA (NOV/DEC 2026 + FULL JAN 2027, 1M–3M KHR/DAY) =================
  const windowResults: Record<string, WindowReferenceRecord> = {};

  // Build unique date list covering:
  // - 35 days trailing before today (supports 7D, 30D, MTD, and 30d+ aging receivables)
  // - Full December 2026 (2026-12-01 .. 2026-12-31)
  // - Full January 2027 (2027-01-01 .. 2027-01-31)
  const dateSet = new Set<string>();
  for (let d = 1; d <= 35; d++) {
    dateSet.add(offsetDateISO(today, -d));
  }
  for (let day = 1; day <= 31; day++) {
    dateSet.add(`2026-12-${String(day).padStart(2, '0')}`);
  }
  for (let day = 1; day <= 31; day++) {
    dateSet.add(`2027-01-${String(day).padStart(2, '0')}`);
  }
  dateSet.delete(today);

  const sortedDates = Array.from(dateSet).sort();

  const dailyProfiles = [
    { pmBase: 14_500, evBase: 12_500, pmMatch: false, evMatch: false, creditMix: 0 },
    { pmBase: 20_500, evBase: 16_000, pmMatch: true, evMatch: false, creditMix: 1 },
    { pmBase: 17_000, evBase: 19_000, pmMatch: false, evMatch: true, creditMix: 0 },
    { pmBase: 26_000, evBase: 21_000, pmMatch: false, evMatch: false, creditMix: 2 },
    { pmBase: 18_500, evBase: 15_500, pmMatch: true, evMatch: false, creditMix: 0 },
    { pmBase: 28_500, evBase: 23_500, pmMatch: false, evMatch: false, creditMix: 1 },
    { pmBase: 22_500, evBase: 18_000, pmMatch: false, evMatch: true, creditMix: 0 },
    { pmBase: 16_000, evBase: 14_000, pmMatch: false, evMatch: false, creditMix: 0 },
    { pmBase: 24_500, evBase: 21_500, pmMatch: true, evMatch: false, creditMix: 2 },
    { pmBase: 19_500, evBase: 17_000, pmMatch: false, evMatch: false, creditMix: 1 },
    { pmBase: 29_500, evBase: 23_000, pmMatch: false, evMatch: false, creditMix: 0 },
    { pmBase: 31_000, evBase: 25_500, pmMatch: false, evMatch: true, creditMix: 1 },
  ];

  const pmBuyers = [
    byId.b_sokha,
    byId.b_dara,
    byId.b_bopha,
    byId.b_kosal,
    byId.b_mony,
    byId.b_walkin,
  ];
  const evBuyers = [
    byId.b_vanna,
    byId.b_bopha,
    byId.b_pich,
    byId.b_rithy,
    byId.b_visal,
    byId.b_chanthy,
  ];

  sortedDates.forEach((dateISO, idx) => {
    const pat = dailyProfiles[idx % dailyProfiles.length];
    const tag = dateISO.replace(/-/g, '').slice(2); // e.g. 261205 or 270112
    const isPastDate = dateISO < today;
    const isAgingCreditDate =
      dateISO === offsetDateISO(today, -3) ||
      dateISO === offsetDateISO(today, -12) ||
      dateISO === offsetDateISO(today, -33) ||
      dateISO === '2026-12-18' ||
      dateISO === '2027-01-14';

    const b1 = pmBuyers[idx % pmBuyers.length];
    const b2 = pmBuyers[(idx + 1) % pmBuyers.length];
    const b3 = pmBuyers[(idx + 2) % pmBuyers.length];
    const b4 = pmBuyers[(idx + 3) % pmBuyers.length];

    const e1 = evBuyers[idx % evBuyers.length];
    const e2 = evBuyers[(idx + 1) % evBuyers.length];
    const e3 = evBuyers[(idx + 2) % evBuyers.length];
    const e4 = evBuyers[(idx + 3) % evBuyers.length];

    const pmScale = Math.round(pat.pmBase / 100) * 100;
    const evScale = Math.round(pat.evBase / 100) * 100;
    const pmRange = Math.max(1000, Math.round(pmScale / 6 / 100) * 100);
    const evRange = Math.max(1000, Math.round(evScale / 5 / 100) * 100);
    const t3Pm = Math.max(500, Math.round(pmScale / 10 / 100) * 100);
    const t3Ev = Math.max(500, Math.round(evScale / 10 / 100) * 100);

    // 4:30 PM Afternoon batch (~750k - 1.85M KHR)
    orders.push(
      buildOrder({
        id: `PM-${tag}-1`,
        date: dateISO,
        session: 'PM_1630',
        buyer: b1,
        paymentMode: isAgingCreditDate ? 'CREDIT' : 'CASH',
        createdAtOffsetMin: 110,
        entries: [
          { raw: `68x ${pmScale}`, posts: ALL_POSTS },
          { raw: `123x ${t3Pm}`, posts: ABCD_POSTS },
          { raw: `34 ${pmScale}`, posts: ['A', 'B', 'C', 'D', 'F'] },
        ],
      }),
      buildOrder({
        id: `PM-${tag}-2`,
        date: dateISO,
        session: 'PM_1630',
        buyer: b2,
        paymentMode: pat.creditMix === 2 && !isPastDate ? 'CREDIT' : 'CASH',
        createdAtOffsetMin: 82,
        entries: [
          { raw: `20~29 ${pmRange}`, posts: ABCD_POSTS },
          { raw: `58x ${pmScale}`, posts: ['A', 'B', 'F', 'I'] },
          { raw: `79 ${Math.round((pmScale * 0.7) / 100) * 100}`, posts: ALL_POSTS },
        ],
      })
    );

    const daysAgoFromToday = Math.round(
      (Date.parse(`${today}T00:00:00Z`) - Date.parse(`${dateISO}T00:00:00Z`)) / 86_400_000
    );
    const includeDetailedDayBatches = Math.abs(daysAgoFromToday) <= 7 || isAgingCreditDate;

    if (includeDetailedDayBatches) {
      orders.push(
        buildOrder({
          id: `PM-${tag}-3`,
          date: dateISO,
          session: 'PM_1630',
          buyer: b3,
          paymentMode: 'CASH',
          createdAtOffsetMin: 48,
          entries: [
            { raw: `88x ${Math.round((pmScale * 0.65) / 100) * 100}`, posts: ALL_POSTS },
            { raw: `42 ${Math.max(1000, Math.round((pmScale / 7) / 100) * 100)} lo`, posts: ABCD_POSTS, allocationMode: 'LO' },
          ],
        }),
        buildOrder({
          id: `PM-${tag}-4`,
          date: dateISO,
          session: 'PM_1630',
          buyer: b4,
          paymentMode: pat.creditMix >= 1 && isAgingCreditDate ? 'CREDIT' : 'CASH',
          createdAtOffsetMin: 24,
          entries: [
            { raw: `50~59 ${pmRange}`, posts: ['A', 'B', 'C', 'D'] },
            { raw: `24x ${Math.max(5, Math.round(pmScale / 2500))}$`, posts: ['A', 'B', 'N'] },
          ],
        })
      );
    }

    // 6:30 PM Evening batch (~550k - 1.45M KHR — strictly ABCD / Lo, never F/I/N)
    orders.push(
      buildOrder({
        id: `EV-${tag}-1`,
        date: dateISO,
        session: 'EV_1830',
        buyer: e1,
        paymentMode: isAgingCreditDate ? 'CREDIT' : 'CASH',
        createdAtOffsetMin: 95,
        entries: [
          { raw: `86x ${evScale}`, posts: ABCD_POSTS },
          { raw: `389x ${t3Ev}`, posts: ABCD_POSTS },
          { raw: `18x ${Math.round((evScale * 0.8) / 100) * 100}`, posts: ABCD_POSTS },
        ],
      }),
      buildOrder({
        id: `EV-${tag}-2`,
        date: dateISO,
        session: 'EV_1830',
        buyer: e2,
        paymentMode: 'CASH',
        createdAtOffsetMin: 56,
        entries: [
          { raw: `40~49 ${evRange}`, posts: ABCD_POSTS },
          { raw: `16x ${evScale}`, posts: ['A', 'B', 'C'] },
        ],
      })
    );

    if (includeDetailedDayBatches) {
      orders.push(
        buildOrder({
          id: `EV-${tag}-3`,
          date: dateISO,
          session: 'EV_1830',
          buyer: e3,
          paymentMode: pat.creditMix === 1 && !isPastDate ? 'CREDIT' : 'CASH',
          createdAtOffsetMin: 28,
          entries: [
            { raw: `52x ${Math.round((evScale * 0.75) / 100) * 100}`, posts: ABCD_POSTS },
            { raw: `35 ${Math.max(800, Math.round((evScale / 8) / 100) * 100)} lo`, posts: ABCD_POSTS, allocationMode: 'LO' },
          ],
        }),
        buildOrder({
          id: `EV-${tag}-4`,
          date: dateISO,
          session: 'EV_1830',
          buyer: e4,
          paymentMode: 'CASH',
          createdAtOffsetMin: 12,
          entries: [
            { raw: `91x ${Math.round((evScale * 0.55) / 100) * 100}`, posts: ['A', 'B'] },
            { raw: `64x ${Math.round((evScale * 0.45) / 100) * 100}`, posts: ['C', 'D'] },
          ],
        })
      );
    }
    if (daysAgoFromToday === 1) {
      for (let extraIdx = 10; extraIdx <= 14; extraIdx++) {
        const bPm = todayExpandedBuyers[(idx + extraIdx) % todayExpandedBuyers.length];
        orders.push(
          buildOrder({
            id: `PM-${tag}-${extraIdx}`,
            date: dateISO,
            session: 'PM_1630',
            buyer: bPm,
            paymentMode: extraIdx % 5 === 0 ? 'CREDIT' : 'CASH',
            createdAtOffsetMin: 10 + extraIdx * 3,
            entries: pmHighVolumeTemplates[(idx + extraIdx) % pmHighVolumeTemplates.length],
          })
        );
      }
      for (let extraIdx = 10; extraIdx <= 13; extraIdx++) {
        const bEv = todayExpandedBuyers[(idx + extraIdx + 2) % todayExpandedBuyers.length];
        orders.push(
          buildOrder({
            id: `EV-${tag}-${extraIdx}`,
            date: dateISO,
            session: 'EV_1830',
            buyer: bEv,
            paymentMode: extraIdx % 6 === 0 ? 'CREDIT' : 'CASH',
            createdAtOffsetMin: 10 + extraIdx * 3,
            entries: evHighVolumeTemplates[(idx + extraIdx) % evHighVolumeTemplates.length],
          })
        );
      }
    }

    // Confirmed window results for every seeded day (today remains open for live POS & Settlement)
    windowResults[getWindowKey(dateISO, 'PM_1630')] = {
      key: getWindowKey(dateISO, 'PM_1630'),
      date: dateISO,
      session: 'PM_1630',
      status: 'CONFIRMED',
      sourceLabel: isPastDate
        ? 'Settled Archive · XSMN (4:30 PM)'
        : 'Sample Schedule · XSMN (4:30 PM)',
      confirmedAt: `${dateISO}T16:35:00.000Z`,
      posts: {
        A: { twoDigit: '51', threeDigit: '951' },
        B: { twoDigit: '93', threeDigit: '193' },
        C: { twoDigit: pat.pmMatch ? '34' : '42', threeDigit: '642' },
        D: { twoDigit: '71', threeDigit: '871' },
        F: { twoDigit: pat.pmMatch ? '68' : '07', threeDigit: '407' },
        I: { twoDigit: '29', threeDigit: '529' },
        N: { twoDigit: '84', threeDigit: '384' },
        K: { twoDigit: '57', threeDigit: '357' },
        P: { twoDigit: '97', threeDigit: '869' },
        O: { twoDigit: '51', threeDigit: '951' },
        Z: { twoDigit: '87', threeDigit: '687' },
      },
    };

    windowResults[getWindowKey(dateISO, 'EV_1830')] = {
      key: getWindowKey(dateISO, 'EV_1830'),
      date: dateISO,
      session: 'EV_1830',
      status: 'CONFIRMED',
      sourceLabel: isPastDate
        ? 'Settled Archive · XSMB (6:30 PM)'
        : 'Sample Schedule · XSMB (6:30 PM)',
      confirmedAt: `${dateISO}T18:35:00.000Z`,
      posts: {
        A: { twoDigit: pat.evMatch ? '86' : '61', threeDigit: '761' },
        B: { twoDigit: '73', threeDigit: '273' },
        C: { twoDigit: '90', threeDigit: '490' },
        D: { twoDigit: '11', threeDigit: '511' },
        F: { twoDigit: '', threeDigit: '' },
        I: { twoDigit: '', threeDigit: '' },
        N: { twoDigit: '', threeDigit: '' },
        K: { twoDigit: '', threeDigit: '' },
        P: { twoDigit: '', threeDigit: '' },
        O: { twoDigit: '', threeDigit: '' },
        Z: { twoDigit: '', threeDigit: '' },
      },
    };
  });

  // ================= EXPANDED MULTI-SESSION DATA (DEC 2026 & JAN 2027) =================
  // Deterministic PRNG helper so every (date, session, post) has distinct, reproducible numbers
  // and Khmer Old vs Khmer New NEVER share identical numbers.
  const hashSeed = (input: string): number => {
    let h = 2166136261;
    for (let i = 0; i < input.length; i++) {
      h ^= input.charCodeAt(i);
      h = Math.imul(h, 16777619);
    }
    return h >>> 0;
  };
  const pickDigits = (seedKey: string, len: number): string => {
    const mod = len === 2 ? 100 : 1000;
    return String(hashSeed(seedKey) % mod).padStart(len, '0');
  };

  // All 62 dates across Dec 2026 and Jan 2027 (including today)
  // Cover Previous Month (Nov 2026), Current Month (Dec 2026), and Next Month (Jan 2027)
  const decJanAllDates: string[] = [];
  for (let d = 1; d <= 30; d++) {
    decJanAllDates.push(`2026-11-${String(d).padStart(2, '0')}`);
  }
  for (let d = 1; d <= 31; d++) {
    decJanAllDates.push(`2026-12-${String(d).padStart(2, '0')}`);
  }
  for (let d = 1; d <= 31; d++) {
    decJanAllDates.push(`2027-01-${String(d).padStart(2, '0')}`);
  }
  if (!decJanAllDates.includes(today)) {
    decJanAllDates.push(today);
  }

  const extraBuyers = [
    byId.b_walkin,
    byId.b_walkin,
    byId.b_walkin,
    byId.b_sokha,
    byId.b_walkin,
    byId.b_dara,
    byId.b_walkin,
    byId.b_vanna,
    byId.b_bopha,
    byId.b_walkin,
    byId.b_chanthy,
    byId.b_kosal,
    byId.b_visal,
    byId.b_mony,
  ];

  // Real verified reference overrides from official draws
  const REAL_KH_NEW_1035_DEC10 = {
    A: { twoDigit: '85', threeDigit: '097' },
    B: { twoDigit: '67', threeDigit: '252' },
    C: { twoDigit: '51', threeDigit: '752' },
    D: { twoDigit: '31', threeDigit: '840' },
  };

  decJanAllDates.forEach((dateISO, dateIdx) => {
    const tag = dateISO.replace(/-/g, '').slice(2);
    const isPastDate = dateISO < today;
    const isTodayDate = dateISO === today;
    const isYesterdayDate = dateISO === offsetDateISO(today, -1);
    const daysDelta = Math.abs(
      Math.round((Date.parse(`${today}T00:00:00Z`) - Date.parse(`${dateISO}T00:00:00Z`)) / 86_400_000)
    );
    // Keep total localStorage safely under iOS Safari's 5MB UTF-16 limit (~2.0MB JSON)
    const shouldSeedExtraResults = !isTodayDate && (daysDelta <= 3 || dateIdx % 5 === 0);
    const shouldSeedExtraOrders = isTodayDate || isYesterdayDate || dateIdx % 9 === 0;
    if (!shouldSeedExtraResults && !shouldSeedExtraOrders) return;
    const ordersPerSession = isTodayDate ? 3 : isYesterdayDate ? 2 : 1;

    // 1. Extra VN Sessions (9:30, 10:30, 11:30, 12:30, 1:15, 2:30, 5:30, 7:15, 8:30)
    VN_EXTRA_SESSIONS.forEach((sess, sIdx) => {
      const cfg = SESSION_CONFIGS[sess];
      const baseKey = `${dateISO}|${sess}`;
      const isEvStyle = isEveningTemplateSession(sess);
      const hasPoz = sessionHasPozPosts(sess);
      const emptySlot = { twoDigit: '', threeDigit: '' };

      const pA2 = pickDigits(`${baseKey}|A2`, 2);
      const pA3 = pickDigits(`${baseKey}|A3`, 3);
      const pB2 = pickDigits(`${baseKey}|B2`, 2);
      const pB3 = pickDigits(`${baseKey}|B3`, 3);
      const pC2 = pickDigits(`${baseKey}|C2`, 2);
      const pC3 = pickDigits(`${baseKey}|C3`, 3);
      const pD2 = pickDigits(`${baseKey}|D2`, 2);
      const pD3 = pickDigits(`${baseKey}|D3`, 3);
      const pF2 = pickDigits(`${baseKey}|F2`, 2);
      const pF3 = pickDigits(`${baseKey}|F3`, 3);
      const pI2 = pickDigits(`${baseKey}|I2`, 2);
      const pI3 = pickDigits(`${baseKey}|I3`, 3);
      const pN2 = pickDigits(`${baseKey}|N2`, 2);
      const pN3 = pickDigits(`${baseKey}|N3`, 3);
      const pK2 = pickDigits(`${baseKey}|K2`, 2);
      const pK3 = pickDigits(`${baseKey}|K3`, 3);
      const pP2 = pickDigits(`${baseKey}|P2`, 2);
      const pP3 = pickDigits(`${baseKey}|P3`, 3);
      const pO2 = pA3.slice(-2);
      const pO3 = pA3;
      const pZ2 = pickDigits(`${baseKey}|Z2`, 2);
      const pZ3 = pickDigits(`${baseKey}|Z3`, 3);

      // Leave today's VN extra windowResult open so live bkhlottery.cc auto-fetch runs cleanly
      if (shouldSeedExtraResults) {
        const postsMap = isEvStyle
          ? {
              A: {
                twoDigit: pA2,
                threeDigit: pA3,
                twoDigits: [pA2, pickDigits(`${baseKey}|A2b`, 2), pickDigits(`${baseKey}|A2c`, 2), pickDigits(`${baseKey}|A2d`, 2)],
                threeDigits: [pA3, pickDigits(`${baseKey}|A3b`, 3), pickDigits(`${baseKey}|A3c`, 3)],
              },
              B: { twoDigit: pB2, threeDigit: pB3 },
              C: { twoDigit: pC2, threeDigit: pC3 },
              D: { twoDigit: pD2, threeDigit: pD3 },
              F: emptySlot,
              I: emptySlot,
              N: emptySlot,
              K: emptySlot,
              P: emptySlot,
              O: emptySlot,
              Z: emptySlot,
            }
          : {
              A: { twoDigit: pA2, threeDigit: pA3 },
              B: { twoDigit: pB2, threeDigit: pB3 },
              C: { twoDigit: pC2, threeDigit: pC3 },
              D: { twoDigit: pD2, threeDigit: pD3 },
              F: { twoDigit: pF2, threeDigit: pF3 },
              I: { twoDigit: pI2, threeDigit: pI3 },
              N: { twoDigit: pN2, threeDigit: pN3 },
              K: { twoDigit: pK2, threeDigit: pK3 },
              P: hasPoz ? { twoDigit: pP2, threeDigit: pP3 } : emptySlot,
              O: hasPoz ? { twoDigit: pO2, threeDigit: pO3 } : emptySlot,
              Z: hasPoz ? { twoDigit: pZ2, threeDigit: pZ3 } : emptySlot,
            };
        windowResults[getWindowKey(dateISO, sess)] = {
          key: getWindowKey(dateISO, sess),
          date: dateISO,
          session: sess,
          status: 'CONFIRMED',
          sourceLabel: isPastDate
            ? `Settled Archive · ${cfg.sourceName}`
            : `Sample Schedule · ${cfg.sourceName}`,
          confirmedAt: `${dateISO}T12:00:00.000Z`,
          posts: postsMap,
        };
      }

      if (shouldSeedExtraOrders) {
        for (let oi = 0; oi < ordersPerSession; oi++) {
          const buyer = extraBuyers[(dateIdx + sIdx * 2 + oi) % extraBuyers.length];
          const stake2d = (1 + ((dateIdx + sIdx + oi) % 4)) * 1000;
          const stake3d = (1 + ((dateIdx + oi) % 2)) * 500;
          const n1 = oi === 0 && (dateIdx + sIdx) % 3 === 0 ? pA2 : pickDigits(`${baseKey}|O${oi}|N1`, 2);
          const seqStart = ((dateIdx + sIdx * 3 + oi * 2) % 9) * 10;
          const seqEnd = seqStart + 9;
          const seqRange = `${String(seqStart).padStart(2, '0')}~${String(seqEnd).padStart(2, '0')}`;
          const n2 = pickDigits(`${baseKey}|O${oi}|N2`, 2);
          const n3 = pickDigits(`${baseKey}|O${oi}|N3`, 3);
          const n4 = pickDigits(`${baseKey}|O${oi}|N4`, 3);
          const n5 = pickDigits(`${baseKey}|O${oi}|N5`, 2);
          const secondPosts: PostId[] = isEvStyle
            ? ABCD_POSTS
            : ['A', 'B', 'C', 'D', 'F', 'I', 'N'];
          const thirdPosts: PostId[] = isEvStyle
            ? ['A', 'B']
            : hasPoz
              ? ['A', 'B', 'K', 'P']
              : ['A', 'B', 'K'];
          orders.push(
            buildOrder({
              id: `${sess.replace('VN_', 'VN')}-${tag}-${oi + 1}`,
              date: dateISO,
              session: sess,
              buyer,
              paymentMode: buyer.id === 'b_walkin' ? 'CASH' : (dateIdx + oi) % 3 === 0 ? 'CREDIT' : 'CASH',
              createdAtOffsetMin: 25 + sIdx * 10 + oi * 7,
              entries: isTodayDate
                ? [
                    { raw: `${seqRange}-${stake2d}`, posts: ABCD_POSTS },
                    { raw: `${n1}x-${stake2d}`, posts: secondPosts },
                    { raw: `${n3}x-${stake3d}`, posts: thirdPosts },
                    { raw: `${n4}x-${stake3d}`, posts: ABCD_POSTS },
                    { raw: `${n2}x-${stake2d}`, posts: ['A', 'B'] },
                    { raw: `${n5}-${stake2d}`, posts: ABCD_POSTS },
                    { raw: `${pickDigits(`${baseKey}|O${oi}|N6`, 2)}x-${stake2d}`, posts: secondPosts },
                    { raw: `${pickDigits(`${baseKey}|O${oi}|N7`, 3)}-${stake3d}`, posts: thirdPosts },
                    { raw: `${pickDigits(`${baseKey}|O${oi}|N8`, 2)}-${stake2d}`, posts: ['A', 'B'] },
                    { raw: `${pickDigits(`${baseKey}|O${oi}|N9`, 2)}x-${stake2d}`, posts: ABCD_POSTS },
                  ]
                : [
                    { raw: `${seqRange}-${stake2d}`, posts: ABCD_POSTS },
                    { raw: `${n1}x-${stake2d}`, posts: secondPosts },
                    { raw: `${n3}x-${stake3d}`, posts: thirdPosts },
                    { raw: `${n4}x-${stake3d}`, posts: ABCD_POSTS },
                    { raw: `${n2}x-${stake2d}`, posts: ['A', 'B'] },
                  ],
            })
          );
        }
      }
    });

    // 2. Khmer Lottery (ឆ្នោតខ្មែរ) — live khmerlottery.cc / bkhlottery.cc source
    KH_NEW_SESSIONS.forEach((sess, kIdx) => {
      const cfg = SESSION_CONFIGS[sess];
      const baseKey = `KHMER_V2|${dateISO}|${sess}`;

      let khA = { twoDigit: pickDigits(`${baseKey}|A2`, 2), threeDigit: pickDigits(`${baseKey}|A3`, 3) };
      let khB = { twoDigit: pickDigits(`${baseKey}|B2`, 2), threeDigit: pickDigits(`${baseKey}|B3`, 3) };
      let khC = { twoDigit: pickDigits(`${baseKey}|C2`, 2), threeDigit: pickDigits(`${baseKey}|C3`, 3) };
      let khD = { twoDigit: pickDigits(`${baseKey}|D2`, 2), threeDigit: pickDigits(`${baseKey}|D3`, 3) };

      if (dateISO === '2026-12-10' && sess === 'KH_NEW_1035') {
        khA = REAL_KH_NEW_1035_DEC10.A;
        khB = REAL_KH_NEW_1035_DEC10.B;
        khC = REAL_KH_NEW_1035_DEC10.C;
        khD = REAL_KH_NEW_1035_DEC10.D;
      }

      if (shouldSeedExtraResults) {
        const emptySlot = { twoDigit: '', threeDigit: '' };
        windowResults[getWindowKey(dateISO, sess)] = {
          key: getWindowKey(dateISO, sess),
          date: dateISO,
          session: sess,
          status: 'CONFIRMED',
          sourceLabel: isPastDate
            ? `Settled Archive · ${cfg.sourceName}`
            : `Sample Schedule · ${cfg.sourceName}`,
          confirmedAt: `${dateISO}T12:00:00.000Z`,
          posts: {
            A: khA,
            B: khB,
            C: khC,
            D: khD,
            F: emptySlot,
            I: emptySlot,
            N: emptySlot,
            K: emptySlot,
            P: emptySlot,
            O: emptySlot,
            Z: emptySlot,
          },
        };
      }

      if (shouldSeedExtraOrders) {
        for (let oi = 0; oi < ordersPerSession; oi++) {
          const buyer = extraBuyers[(dateIdx + kIdx + oi) % extraBuyers.length];
          const stake2d = (1 + ((dateIdx + kIdx + oi) % 4)) * 1000;
          const stake3d = (1 + ((dateIdx + oi) % 2)) * 500;
          const seqStart = ((dateIdx + kIdx * 2 + oi * 3) % 9) * 10;
          const seqEnd = seqStart + 9;
          const seqRange = `${String(seqStart).padStart(2, '0')}~${String(seqEnd).padStart(2, '0')}`;
          const n1 = oi === 0 && (dateIdx + kIdx) % 3 === 0 ? khA.twoDigit : pickDigits(`${baseKey}|T${oi}|N1`, 2);
          const n2 = pickDigits(`${baseKey}|T${oi}|N2`, 2);
          const n3 = pickDigits(`${baseKey}|T${oi}|N3`, 3);
          const n4 = pickDigits(`${baseKey}|T${oi}|N4`, 3);
          const n5 = pickDigits(`${baseKey}|T${oi}|N5`, 2);
          const shortCode = sess.replace('KH_NEW_', 'KH');
          orders.push(
            buildOrder({
              id: `${shortCode}-${tag}-${oi + 1}`,
              date: dateISO,
              session: sess,
              buyer,
              paymentMode: buyer.id === 'b_walkin' ? 'CASH' : (dateIdx + kIdx + oi) % 4 === 0 ? 'CREDIT' : 'CASH',
              createdAtOffsetMin: 18 + kIdx * 6 + oi * 5,
              entries: isTodayDate
                ? [
                    { raw: `${seqRange}-${stake2d}`, posts: ABCD_POSTS },
                    { raw: `${n1}x-${stake2d}`, posts: ABCD_POSTS },
                    { raw: `${n2}x-${stake2d}`, posts: ['A', 'B'] },
                    { raw: `${n3}x-${stake3d}`, posts: ['C', 'D'] },
                    { raw: `${n4}x-${stake3d}`, posts: ABCD_POSTS },
                    { raw: `${n5}-${stake2d}`, posts: ABCD_POSTS },
                    { raw: `${pickDigits(`${baseKey}|T${oi}|N6`, 2)}x-${stake2d}`, posts: ['A', 'B'] },
                    { raw: `${pickDigits(`${baseKey}|T${oi}|N7`, 3)}-${stake3d}`, posts: ['C', 'D'] },
                    { raw: `${pickDigits(`${baseKey}|T${oi}|N8`, 2)}-${stake2d}`, posts: ABCD_POSTS },
                    { raw: `${pickDigits(`${baseKey}|T${oi}|N9`, 2)}x-${stake2d}`, posts: ['A', 'C'] },
                  ]
                : [
                    { raw: `${seqRange}-${stake2d}`, posts: ABCD_POSTS },
                    { raw: `${n1}x-${stake2d}`, posts: ABCD_POSTS },
                    { raw: `${n2}x-${stake2d}`, posts: ['A', 'B'] },
                    { raw: `${n3}x-${stake3d}`, posts: ['C', 'D'] },
                    { raw: `${n4}x-${stake3d}`, posts: ABCD_POSTS },
                  ],
            })
          );
        }
      }
    });
  });

  const payments: LedgerPayment[] = [
    {
      id: 'pay_1',
      date: offsetDateISO(today, -1),
      buyerId: 'b_sokha',
      buyerName: byId.b_sokha.name,
      amountKHR: 45_000,
      direction: 'COLLECT_CREDIT',
      note: 'Cleared prior day evening balance',
      createdAt: new Date(Date.now() - 86400000).toISOString(),
    },
    {
      id: 'pay_2',
      date: offsetDateISO(today, -1),
      buyerId: 'b_dara',
      buyerName: byId.b_dara.name,
      amountKHR: 30_000,
      direction: 'COLLECT_CREDIT',
      note: 'Partial cash collection',
      createdAt: new Date(Date.now() - 82000000).toISOString(),
    },
    {
      id: 'pay_3',
      date: offsetDateISO(today, -2),
      buyerId: 'b_vanna',
      buyerName: byId.b_vanna.name,
      amountKHR: 180_000,
      direction: 'COLLECT_CREDIT',
      note: 'ABA transfer settlement for evening draw',
      createdAt: new Date(Date.now() - 172800000).toISOString(),
    },
    {
      id: 'pay_4',
      date: offsetDateISO(today, -4),
      buyerId: 'b_bopha',
      buyerName: byId.b_bopha.name,
      amountKHR: 220_000,
      direction: 'COLLECT_CREDIT',
      note: 'Weekly partner credit sweep',
      createdAt: new Date(Date.now() - 345600000).toISOString(),
    },
    {
      id: 'pay_5',
      date: offsetDateISO(today, -6),
      buyerId: 'b_kosal',
      buyerName: byId.b_kosal.name,
      amountKHR: 150_000,
      direction: 'COLLECT_CREDIT',
      note: 'Counter cash deposit (USD equivalent)',
      createdAt: new Date(Date.now() - 518400000).toISOString(),
    },
    {
      id: 'pay_dec_1',
      date: '2026-12-04',
      buyerId: 'b_sokha',
      buyerName: byId.b_sokha.name,
      amountKHR: 320_000,
      direction: 'COLLECT_CREDIT',
      note: 'Early December wholesale settlement (ABA)',
      createdAt: '2026-12-04T19:15:00.000Z',
    },
    {
      id: 'pay_dec_2',
      date: '2026-12-14',
      buyerId: 'b_dara',
      buyerName: byId.b_dara.name,
      amountKHR: 280_000,
      direction: 'COLLECT_CREDIT',
      note: 'Mid-December partner credit collection',
      createdAt: '2026-12-14T19:10:00.000Z',
    },
    {
      id: 'pay_dec_3',
      date: '2026-12-22',
      buyerId: 'b_visal',
      buyerName: byId.b_visal.name,
      amountKHR: 410_000,
      direction: 'COLLECT_CREDIT',
      note: 'Pre-holiday ABA bank transfer',
      createdAt: '2026-12-22T18:55:00.000Z',
    },
    {
      id: 'pay_dec_4',
      date: '2026-12-30',
      buyerId: 'b_bopha',
      buyerName: byId.b_bopha.name,
      amountKHR: 360_000,
      direction: 'COLLECT_CREDIT',
      note: 'Year-end account sweep',
      createdAt: '2026-12-30T19:30:00.000Z',
    },
    {
      id: 'pay_jan_1',
      date: '2027-01-05',
      buyerId: 'b_sokha',
      buyerName: byId.b_sokha.name,
      amountKHR: 390_000,
      direction: 'COLLECT_CREDIT',
      note: 'New Year Week 1 partner settlement',
      createdAt: '2027-01-05T19:05:00.000Z',
    },
    {
      id: 'pay_jan_2',
      date: '2027-01-12',
      buyerId: 'b_chanthy',
      buyerName: byId.b_chanthy.name,
      amountKHR: 240_000,
      direction: 'COLLECT_CREDIT',
      note: 'VIP counter cash collection',
      createdAt: '2027-01-12T19:20:00.000Z',
    },
    {
      id: 'pay_jan_3',
      date: '2027-01-20',
      buyerId: 'b_dara',
      buyerName: byId.b_dara.name,
      amountKHR: 450_000,
      direction: 'COLLECT_CREDIT',
      note: 'Mid-January ABA credit sweep',
      createdAt: '2027-01-20T19:15:00.000Z',
    },
    {
      id: 'pay_jan_4',
      date: '2027-01-28',
      buyerId: 'b_vanna',
      buyerName: byId.b_vanna.name,
      amountKHR: 310_000,
      direction: 'COLLECT_CREDIT',
      note: 'Month-end January credit collection',
      createdAt: '2027-01-28T19:40:00.000Z',
    },
  ];

  return {
    buyers,
    orders,
    windowResults,
    payments,
  };
}
