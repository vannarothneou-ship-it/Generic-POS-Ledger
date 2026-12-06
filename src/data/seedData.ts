import {
  ABCD_POSTS,
  ALL_POSTS,
  AppSettings,
  BatchOrder,
  BuyerProfile,
  LedgerPayment,
  OrderLine,
  OrderRevision,
  PaymentMode,
  PostId,
  SessionId,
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
  riskAlertThresholdKHR: 250_000,
  maxAcceptableSessionLossKHR: 400_000,
  displayScale: '100',
  highContrast: false,
  themeMode: 'light',
  currencyDisplay: 'BOTH',
  languageMode: 'KM',
  hostOverrideCutoff: true,
  loRuleConfig: DEFAULT_PM_LO_RULE_CONFIG,
  loRuleBySession: DEFAULT_LO_RULE_BY_SESSION,
};

function buildLine(raw: string, posts: PostId[], session: SessionId): OrderLine {
  const res = parseSingleOrderLine(
    raw,
    posts,
    'KHR',
    4000,
    'seed',
    undefined,
    'CHANNEL',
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
  entries: Array<{ raw: string; posts: PostId[] }>;
  status?: 'ACTIVE' | 'VOIDED';
  version?: number;
  revisions?: OrderRevision[];
  voidReason?: string;
  voidedAt?: string;
  createdAtOffsetMin?: number;
}): BatchOrder {
  const lines = params.entries.map((e) => buildLine(e.raw, e.posts, params.session));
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
        { raw: '88-1000ho', posts: ['ហូ'] },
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
        { raw: '89-3000hoAB', posts: ['ហូ', 'A', 'B'] },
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
        { raw: '00~09-1000hoA', posts: ['ហូ', 'A'] },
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
        { raw: '777-500hoA', posts: ['ហូ', 'A'] },
        { raw: '55-2$ho', posts: ['ហូ'] },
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
  ];

  // ================= HISTORICAL 30 DAYS SETTLED DATA FOR ANALYTICS CHARTS =================
  const windowResults: Record<string, WindowReferenceRecord> = {};
  const histPatterns = [
    { pmVol: 1800, evVol: 1500, pmMatch: false, evMatch: false },
    { pmVol: 2200, evVol: 1900, pmMatch: true, evMatch: false },
    { pmVol: 1600, evVol: 2100, pmMatch: false, evMatch: true },
    { pmVol: 2500, evVol: 2300, pmMatch: false, evMatch: false },
    { pmVol: 2000, evVol: 1750, pmMatch: true, evMatch: false },
    { pmVol: 2700, evVol: 2400, pmMatch: false, evMatch: false },
    { pmVol: 2400, evVol: 2000, pmMatch: false, evMatch: true },
    { pmVol: 1950, evVol: 1800, pmMatch: false, evMatch: false },
    { pmVol: 2300, evVol: 2150, pmMatch: true, evMatch: false },
    { pmVol: 2100, evVol: 1900, pmMatch: false, evMatch: false },
    { pmVol: 2600, evVol: 2250, pmMatch: false, evMatch: false },
    { pmVol: 2800, evVol: 2500, pmMatch: false, evMatch: true },
    { pmVol: 2350, evVol: 2100, pmMatch: false, evMatch: false },
    { pmVol: 2900, evVol: 2650, pmMatch: true, evMatch: false },
    { pmVol: 2050, evVol: 1850, pmMatch: false, evMatch: false },
    { pmVol: 2450, evVol: 2200, pmMatch: false, evMatch: false },
    { pmVol: 1900, evVol: 1700, pmMatch: true, evMatch: false },
    { pmVol: 3100, evVol: 2700, pmMatch: false, evMatch: false },
    { pmVol: 2250, evVol: 2050, pmMatch: false, evMatch: true },
    { pmVol: 2550, evVol: 2350, pmMatch: false, evMatch: false },
    { pmVol: 2150, evVol: 1950, pmMatch: false, evMatch: false },
    { pmVol: 2750, evVol: 2450, pmMatch: true, evMatch: false },
    { pmVol: 1850, evVol: 1650, pmMatch: false, evMatch: false },
    { pmVol: 2650, evVol: 2300, pmMatch: false, evMatch: true },
    { pmVol: 2950, evVol: 2550, pmMatch: false, evMatch: false },
    { pmVol: 2000, evVol: 1900, pmMatch: false, evMatch: false },
    { pmVol: 2400, evVol: 2150, pmMatch: true, evMatch: false },
    { pmVol: 2850, evVol: 2500, pmMatch: false, evMatch: false },
    { pmVol: 2200, evVol: 2000, pmMatch: false, evMatch: false },
    { pmVol: 3000, evVol: 2600, pmMatch: false, evMatch: true },
  ];

  for (let d = 1; d <= 30; d++) {
    const dateISO = offsetDateISO(today, -d);
    const pat = histPatterns[(d - 1) % histPatterns.length];

    // PM historical orders
    orders.push(
      buildOrder({
        id: `PM-H${d}A`,
        date: dateISO,
        session: 'PM_1630',
        buyer: byId.b_sokha,
        paymentMode: 'CASH',
        entries: [
          { raw: `68x ${pat.pmVol}`, posts: ALL_POSTS },
          { raw: `123x ${Math.round(pat.pmVol / 4)}`, posts: ABCD_POSTS },
          { raw: `34 ${pat.pmVol}`, posts: ABCD_POSTS },
        ],
      }),
      buildOrder({
        id: `PM-H${d}B`,
        date: dateISO,
        session: 'PM_1630',
        buyer: byId.b_dara,
        paymentMode: 'CASH',
        entries: [
          { raw: `20~29 ${Math.round(pat.pmVol / 3)}`, posts: ABCD_POSTS },
          { raw: `58x ${pat.pmVol}`, posts: ['ហូ', 'A', 'B'] },
        ],
      })
    );

    // EV historical orders (no Ho at 6:30 PM)
    orders.push(
      buildOrder({
        id: `EV-H${d}A`,
        date: dateISO,
        session: 'EV_1830',
        buyer: byId.b_vanna,
        paymentMode: 'CASH',
        entries: [
          { raw: `86x ${pat.evVol}`, posts: ABCD_POSTS },
          { raw: `389x ${Math.round(pat.evVol / 4)}`, posts: ABCD_POSTS },
        ],
      }),
      buildOrder({
        id: `EV-H${d}B`,
        date: dateISO,
        session: 'EV_1830',
        buyer: byId.b_bopha,
        paymentMode: 'CASH',
        entries: [
          { raw: `40~49 ${Math.round(pat.evVol / 3)}`, posts: ABCD_POSTS },
          { raw: `16x ${pat.evVol}`, posts: ['A', 'B', 'C'] },
        ],
      })
    );

    // Confirmed historical window results (some matched, most margin-positive)
    windowResults[getWindowKey(dateISO, 'PM_1630')] = {
      key: getWindowKey(dateISO, 'PM_1630'),
      date: dateISO,
      session: 'PM_1630',
      status: 'CONFIRMED',
      sourceLabel: 'Settled Archive · XSMN (4:30 PM)',
      confirmedAt: `${dateISO}T16:35:00.000Z`,
      posts: {
        'ហូ': { twoDigit: pat.pmMatch ? '68' : '07', threeDigit: '407' },
        A: { twoDigit: '51', threeDigit: '951' },
        B: { twoDigit: '93', threeDigit: '193' },
        C: { twoDigit: pat.pmMatch ? '34' : '42', threeDigit: '642' },
        D: { twoDigit: '71', threeDigit: '871' },
        F: { twoDigit: '25', threeDigit: '413' },
        I: { twoDigit: '38', threeDigit: '738' },
        N: { twoDigit: '53', threeDigit: '843' },
      },
    };

    windowResults[getWindowKey(dateISO, 'EV_1830')] = {
      key: getWindowKey(dateISO, 'EV_1830'),
      date: dateISO,
      session: 'EV_1830',
      status: 'CONFIRMED',
      sourceLabel: 'Settled Archive · XSMB (6:30 PM)',
      confirmedAt: `${dateISO}T18:35:00.000Z`,
      posts: {
        'ហូ': { twoDigit: '', threeDigit: '' },
        A: { twoDigit: pat.evMatch ? '86' : '61', threeDigit: '761' },
        B: { twoDigit: '73', threeDigit: '273' },
        C: { twoDigit: '90', threeDigit: '490' },
        D: { twoDigit: '11', threeDigit: '511' },
        F: { twoDigit: '', threeDigit: '' },
        I: { twoDigit: '', threeDigit: '' },
        N: { twoDigit: '', threeDigit: '' },
      },
    };
  }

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
  ];

  return {
    buyers,
    orders,
    windowResults,
    payments,
  };
}
