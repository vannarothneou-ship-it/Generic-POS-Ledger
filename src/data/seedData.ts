import {
  ABCD_POSTS,
  ALL_POSTS,
  AppSettings,
  BuyerProfile,
  DrawResultRecord,
  LedgerPayment,
  PaymentMode,
  PostId,
  SessionId,
  Ticket,
  TicketLine,
  TicketRevision,
} from '../types/lottery';
import { getTodayISO, offsetDateISO } from '../utils/formatters';
import { parseSingleBetLine } from '../utils/parser';
import { getDrawKey } from '../utils/settlementEngine';

export const DEFAULT_SETTINGS: AppSettings = {
  hostName: 'Generic-POS-Pro Ledger',
  exchangeRateKHRPerUSD: 4000,
  defaultMultiplier2D: 80,
  defaultMultiplier3D: 700,
  riskAlertThresholdKHR: 250_000,
  maxAcceptableSessionLossKHR: 400_000,
  displayScale: '100',
  highContrast: false,
  themeMode: 'dark',
  currencyDisplay: 'BOTH',
  languageMode: 'BILINGUAL',
  hostOverrideCutoff: true,
};

function buildLine(raw: string, posts: PostId[]): TicketLine {
  const res = parseSingleBetLine(raw, posts, 'KHR', 4000, 'seed');
  if (!res.line) {
    throw new Error(`Invalid seed line: ${raw}`);
  }
  return res.line;
}

function buildTicket(params: {
  id: string;
  date: string;
  session: SessionId;
  buyer: BuyerProfile;
  paymentMode?: PaymentMode;
  entries: Array<{ raw: string; posts: PostId[] }>;
  status?: 'ACTIVE' | 'VOIDED';
  version?: number;
  revisions?: TicketRevision[];
  voidReason?: string;
  voidedAt?: string;
  createdAtOffsetMin?: number;
}): Ticket {
  const lines = params.entries.map((e) => buildLine(e.raw, e.posts));
  const totalExpandedEntries = lines.reduce(
    (s, l) =>
      s +
      l.expandedNumbers.length *
        (l.betMode === 'LO' ? Math.max(1, l.loStations?.length ?? 1) : l.posts.length),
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
    multiplier2D: params.buyer.multiplier2D,
    multiplier3D: params.buyer.multiplier3D,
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
    payoutSettled: false,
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
      multiplier2D: 80,
      multiplier3D: 700,
      defaultPaymentMode: 'CASH',
      allowCreditOverflow: false,
      sessionBudgetLimitKHR: null,
      notes: 'Default walk-in cash customer (no discount)',
      createdAt: now,
    },
    {
      id: 'b_sokha',
      name: 'Sokha · សុខា (Agent 20%)',
      phone: '012 884 210',
      role: 'AGENT',
      discountPercent: 20,
      multiplier2D: 80,
      multiplier3D: 700,
      defaultPaymentMode: 'CREDIT',
      allowCreditOverflow: true,
      sessionBudgetLimitKHR: null,
      notes: 'Main market sub-agent, settles daily at 7 PM',
      createdAt: now,
    },
    {
      id: 'b_dara',
      name: 'Dara · តារា (Agent 18%)',
      phone: '077 512 904',
      role: 'AGENT',
      discountPercent: 18,
      multiplier2D: 80,
      multiplier3D: 700,
      defaultPaymentMode: 'CREDIT',
      allowCreditOverflow: true,
      sessionBudgetLimitKHR: null,
      notes: 'Orussey zone collector',
      createdAt: now,
    },
    {
      id: 'b_vanna',
      name: 'Vanna · វណ្ណា (Agent 15%)',
      phone: '092 331 445',
      role: 'AGENT',
      discountPercent: 15,
      multiplier2D: 80,
      multiplier3D: 700,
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
      multiplier2D: 80,
      multiplier3D: 700,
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
      multiplier2D: 80,
      multiplier3D: 700,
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
      multiplier2D: 80,
      multiplier3D: 700,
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
      multiplier2D: 80,
      multiplier3D: 720,
      defaultPaymentMode: 'CREDIT',
      allowCreditOverflow: true,
      sessionBudgetLimitKHR: 150_000,
      notes: 'VIP 3D multiplier 720x',
      createdAt: now,
    },
    {
      id: 'b_rithy',
      name: 'Rithy · រិទ្ធី (Walk-in)',
      phone: '096 410 302',
      role: 'WALK_IN',
      discountPercent: 0,
      multiplier2D: 80,
      multiplier3D: 700,
      defaultPaymentMode: 'CASH',
      allowCreditOverflow: false,
      sessionBudgetLimitKHR: null,
      createdAt: now,
    },
    {
      id: 'b_bopha',
      name: 'Bopha · បុប្ផា (Agent 17%)',
      phone: '015 308 119',
      role: 'AGENT',
      discountPercent: 17,
      multiplier2D: 80,
      multiplier3D: 700,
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
      multiplier2D: 82,
      multiplier3D: 700,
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
      multiplier2D: 80,
      multiplier3D: 700,
      defaultPaymentMode: 'CASH',
      allowCreditOverflow: false,
      sessionBudgetLimitKHR: 40_000,
      createdAt: now,
    },
    {
      id: 'b_visal',
      name: 'Visal · វិសាល (Agent 20%)',
      phone: '017 650 329',
      role: 'AGENT',
      discountPercent: 20,
      multiplier2D: 80,
      multiplier3D: 700,
      defaultPaymentMode: 'CREDIT',
      allowCreditOverflow: true,
      sessionBudgetLimitKHR: null,
      createdAt: now,
    },
  ];
}

export function createSeedDataset(): {
  buyers: BuyerProfile[];
  tickets: Ticket[];
  drawResults: Record<string, DrawResultRecord>;
  payments: LedgerPayment[];
} {
  const buyers = createSeedBuyers();
  const byId = Object.fromEntries(buyers.map((b) => [b.id, b])) as Record<string, BuyerProfile>;
  const today = getTodayISO();

  const tickets: Ticket[] = [
    // ================= TODAY 4:30 PM AFTERNOON SESSION (14 orders) =================
    buildTicket({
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
    buildTicket({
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
    buildTicket({
      id: 'PM-0003',
      date: today,
      session: 'PM_1630',
      buyer: byId.b_sreyneang,
      paymentMode: 'CASH',
      createdAtOffsetMin: 155,
      entries: [
        { raw: '24x500', posts: ABCD_POSTS },
        { raw: '88-1000HO', posts: ['HO'] },
      ],
    }),
    buildTicket({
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
          reason: 'Customer increased 456x stake from 200 to 500 KHR',
          previousGrossKHR: 22_400,
          newGrossKHR: 26_000,
          previousNetKHR: 19_040,
          newNetKHR: 22_100,
        },
      ],
    }),
    buildTicket({
      id: 'PM-0005',
      date: today,
      session: 'PM_1630',
      buyer: byId.b_chanthy,
      paymentMode: 'CREDIT',
      createdAtOffsetMin: 130,
      entries: [
        { raw: '789x400', posts: ALL_POSTS },
        { raw: '89-3000HOAB', posts: ['HO', 'A', 'B'] },
      ],
    }),
    buildTicket({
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
    buildTicket({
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
    buildTicket({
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
    buildTicket({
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
    buildTicket({
      id: 'PM-0010',
      date: today,
      session: 'PM_1630',
      buyer: byId.b_kosal,
      paymentMode: 'CASH',
      createdAtOffsetMin: 75,
      entries: [
        { raw: '00~09-1000FA', posts: ['F', 'A'] },
        { raw: '666-1000', posts: ABCD_POSTS },
      ],
    }),
    buildTicket({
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
    buildTicket({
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
    buildTicket({
      id: 'PM-0013',
      date: today,
      session: 'PM_1630',
      buyer: byId.b_narin,
      paymentMode: 'CASH',
      createdAtOffsetMin: 32,
      entries: [
        { raw: '77-1500', posts: ABCD_POSTS },
        { raw: '777-500FA', posts: ['F', 'A'] },
        { raw: '55-2$HO', posts: ['HO'] },
      ],
    }),
    buildTicket({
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

    // ================= TODAY 6:30 PM EVENING SESSION (10 orders) =================
    buildTicket({
      id: 'EV-0001',
      date: today,
      session: 'EV_1830',
      buyer: byId.b_sokha,
      paymentMode: 'CREDIT',
      createdAtOffsetMin: 95,
      entries: [
        { raw: '123x200', posts: ABCD_POSTS },
        { raw: '86x1000', posts: ALL_POSTS },
        { raw: '777-500', posts: ABCD_POSTS },
      ],
    }),
    buildTicket({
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
    buildTicket({
      id: 'EV-0003',
      date: today,
      session: 'EV_1830',
      buyer: byId.b_vanna,
      paymentMode: 'CASH',
      createdAtOffsetMin: 70,
      entries: [
        { raw: '28x1500', posts: ABCD_POSTS },
        { raw: '228x500FAB', posts: ['F', 'A', 'B'] },
      ],
    }),
    buildTicket({
      id: 'EV-0004',
      date: today,
      session: 'EV_1830',
      buyer: byId.b_chanthy,
      paymentMode: 'CREDIT',
      createdAtOffsetMin: 58,
      entries: [
        { raw: '91x1000', posts: ALL_POSTS },
        { raw: '911x500', posts: ABCD_POSTS },
      ],
    }),
    buildTicket({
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
    buildTicket({
      id: 'EV-0006',
      date: today,
      session: 'EV_1830',
      buyer: byId.b_kosal,
      paymentMode: 'CASH',
      createdAtOffsetMin: 36,
      entries: [
        { raw: '16x1000', posts: ALL_POSTS },
        { raw: '888-1000ABCD', posts: ['A', 'B', 'C', 'D'] },
      ],
    }),
    buildTicket({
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
    buildTicket({
      id: 'EV-0008',
      date: today,
      session: 'EV_1830',
      buyer: byId.b_visal,
      paymentMode: 'CREDIT',
      createdAtOffsetMin: 20,
      entries: [
        { raw: '86-1500HOAB', posts: ['HO', 'A', 'B'] },
        { raw: '52x1000', posts: ALL_POSTS },
      ],
    }),
    buildTicket({
      id: 'EV-0009',
      date: today,
      session: 'EV_1830',
      buyer: byId.b_pich,
      paymentMode: 'CASH',
      createdAtOffsetMin: 12,
      entries: [
        { raw: '18-2000', posts: ABCD_POSTS },
        { raw: '81-1500FA', posts: ['F', 'A'] },
      ],
    }),
    buildTicket({
      id: 'EV-0010',
      date: today,
      session: 'EV_1830',
      buyer: byId.b_rithy,
      paymentMode: 'CASH',
      createdAtOffsetMin: 5,
      entries: [
        { raw: '70~79-400AB', posts: ['A', 'B'] },
        { raw: '108x200', posts: ABCD_POSTS },
        { raw: '68-500lo', posts: [] },
      ],
    }),
  ];

  // ================= HISTORICAL 30 DAYS SETTLED DATA FOR ANALYTICS CHARTS =================
  const drawResults: Record<string, DrawResultRecord> = {};
  const histPatterns = [
    { pmStake: 1800, evStake: 1500, pmHit: false, evHit: false },
    { pmStake: 2200, evStake: 1900, pmHit: true, evHit: false },
    { pmStake: 1600, evStake: 2100, pmHit: false, evHit: true },
    { pmStake: 2500, evStake: 2300, pmHit: false, evHit: false },
    { pmStake: 2000, evStake: 1750, pmHit: true, evHit: false },
    { pmStake: 2700, evStake: 2400, pmHit: false, evHit: false },
    { pmStake: 2400, evStake: 2000, pmHit: false, evHit: true },
    { pmStake: 1950, evStake: 1800, pmHit: false, evHit: false },
    { pmStake: 2300, evStake: 2150, pmHit: true, evHit: false },
    { pmStake: 2100, evStake: 1900, pmHit: false, evHit: false },
    { pmStake: 2600, evStake: 2250, pmHit: false, evHit: false },
    { pmStake: 2800, evStake: 2500, pmHit: false, evHit: true },
    { pmStake: 2350, evStake: 2100, pmHit: false, evHit: false },
    { pmStake: 2900, evStake: 2650, pmHit: true, evHit: false },
    { pmStake: 2050, evStake: 1850, pmHit: false, evHit: false },
    { pmStake: 2450, evStake: 2200, pmHit: false, evHit: false },
    { pmStake: 1900, evStake: 1700, pmHit: true, evHit: false },
    { pmStake: 3100, evStake: 2700, pmHit: false, evHit: false },
    { pmStake: 2250, evStake: 2050, pmHit: false, evHit: true },
    { pmStake: 2550, evStake: 2350, pmHit: false, evHit: false },
    { pmStake: 2150, evStake: 1950, pmHit: false, evHit: false },
    { pmStake: 2750, evStake: 2450, pmHit: true, evHit: false },
    { pmStake: 1850, evStake: 1650, pmHit: false, evHit: false },
    { pmStake: 2650, evStake: 2300, pmHit: false, evHit: true },
    { pmStake: 2950, evStake: 2550, pmHit: false, evHit: false },
    { pmStake: 2000, evStake: 1900, pmHit: false, evHit: false },
    { pmStake: 2400, evStake: 2150, pmHit: true, evHit: false },
    { pmStake: 2850, evStake: 2500, pmHit: false, evHit: false },
    { pmStake: 2200, evStake: 2000, pmHit: false, evHit: false },
    { pmStake: 3000, evStake: 2600, pmHit: false, evHit: true },
  ];

  for (let d = 1; d <= 30; d++) {
    const dateISO = offsetDateISO(today, -d);
    const pat = histPatterns[(d - 1) % histPatterns.length];

    // PM historical tickets
    tickets.push(
      buildTicket({
        id: `PM-H${d}A`,
        date: dateISO,
        session: 'PM_1630',
        buyer: byId.b_sokha,
        paymentMode: 'CASH',
        entries: [
          { raw: `68x ${pat.pmStake}`, posts: ALL_POSTS },
          { raw: `123x ${Math.round(pat.pmStake / 4)}`, posts: ABCD_POSTS },
          { raw: `34 ${pat.pmStake}`, posts: ABCD_POSTS },
        ],
      }),
      buildTicket({
        id: `PM-H${d}B`,
        date: dateISO,
        session: 'PM_1630',
        buyer: byId.b_dara,
        paymentMode: 'CASH',
        entries: [
          { raw: `20~29 ${Math.round(pat.pmStake / 3)}`, posts: ABCD_POSTS },
          { raw: `58x ${pat.pmStake}`, posts: ['F', 'A', 'B'] },
        ],
      })
    );

    // EV historical tickets
    tickets.push(
      buildTicket({
        id: `EV-H${d}A`,
        date: dateISO,
        session: 'EV_1830',
        buyer: byId.b_vanna,
        paymentMode: 'CASH',
        entries: [
          { raw: `86x ${pat.evStake}`, posts: ALL_POSTS },
          { raw: `389x ${Math.round(pat.evStake / 4)}`, posts: ABCD_POSTS },
        ],
      }),
      buildTicket({
        id: `EV-H${d}B`,
        date: dateISO,
        session: 'EV_1830',
        buyer: byId.b_bopha,
        paymentMode: 'CASH',
        entries: [
          { raw: `40~49 ${Math.round(pat.evStake / 3)}`, posts: ABCD_POSTS },
          { raw: `16x ${pat.evStake}`, posts: ['A', 'B', 'C'] },
        ],
      })
    );

    // Confirmed historical draw results (some hit, most profit)
    drawResults[getDrawKey(dateISO, 'PM_1630')] = {
      key: getDrawKey(dateISO, 'PM_1630'),
      date: dateISO,
      session: 'PM_1630',
      status: 'CONFIRMED',
      sourceLabel: 'Settled Archive · XSMN',
      confirmedAt: `${dateISO}T16:35:00.000Z`,
      posts: {
        HO: { twoDigit: pat.pmHit ? '68' : '07', threeDigit: '407' },
        A: { twoDigit: '51', threeDigit: '951' },
        B: { twoDigit: '93', threeDigit: '193' },
        C: { twoDigit: pat.pmHit ? '34' : '42', threeDigit: '642' },
        D: { twoDigit: '71', threeDigit: '871' },
        F: { twoDigit: '14', threeDigit: '514' },
      },
    };

    drawResults[getDrawKey(dateISO, 'EV_1830')] = {
      key: getDrawKey(dateISO, 'EV_1830'),
      date: dateISO,
      session: 'EV_1830',
      status: 'CONFIRMED',
      sourceLabel: 'Settled Archive · XSMB',
      confirmedAt: `${dateISO}T18:35:00.000Z`,
      posts: {
        HO: { twoDigit: '05', threeDigit: '305' },
        A: { twoDigit: pat.evHit ? '86' : '61', threeDigit: '761' },
        B: { twoDigit: '73', threeDigit: '273' },
        C: { twoDigit: '90', threeDigit: '490' },
        D: { twoDigit: '11', threeDigit: '511' },
        F: { twoDigit: '29', threeDigit: '629' },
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
    tickets,
    drawResults,
    payments,
  };
}
