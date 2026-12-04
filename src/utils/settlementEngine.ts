import {
  ALL_POSTS,
  BuyerProfile,
  DrawPostMap,
  DrawResultRecord,
  LedgerPayment,
  SessionId,
  SessionSummaryMetrics,
  Ticket,
  TicketHitDetail,
  TicketSettlement,
} from '../types/lottery';

export function createEmptyDrawPostMap(): DrawPostMap {
  return {
    F: { twoDigit: '', threeDigit: '' },
    A: { twoDigit: '', threeDigit: '' },
    B: { twoDigit: '', threeDigit: '' },
    C: { twoDigit: '', threeDigit: '' },
    D: { twoDigit: '', threeDigit: '' },
  };
}

export function getDrawKey(date: string, session: SessionId): string {
  return `${date}_${session}`;
}

export function settleSession(
  tickets: Ticket[],
  drawResult: DrawResultRecord | undefined
): {
  settlements: TicketSettlement[];
  winners: TicketSettlement[];
  totalHits: number;
  totalPaybackKHR: number;
} {
  const activeTickets = tickets.filter((t) => t.status === 'ACTIVE');
  if (!drawResult || drawResult.status === 'UNENTERED') {
    return {
      settlements: activeTickets.map((t) => ({
        ticket: t,
        hits: [],
        hitCount: 0,
        totalWinningsKHR: 0,
        unpaidCostKHR: t.paymentMode === 'CREDIT' ? Math.max(0, t.netTotalKHR - t.paidAmountKHR) : 0,
        netPayoutDueKHR: 0,
      })),
      winners: [],
      totalHits: 0,
      totalPaybackKHR: 0,
    };
  }

  const settlements: TicketSettlement[] = [];
  let totalHits = 0;
  let totalPaybackKHR = 0;

  for (const ticket of activeTickets) {
    const hits: TicketHitDetail[] = [];

    for (const line of ticket.lines) {
      const mult = line.betType === '2D' ? ticket.multiplier2D : ticket.multiplier3D;
      for (const post of line.posts) {
        const postDraw = drawResult.posts[post];
        if (!postDraw) continue;

        const targetWinNum =
          line.betType === '2D' ? postDraw.twoDigit.trim() : postDraw.threeDigit.trim();
        if (!targetWinNum) continue;

        for (const num of line.expandedNumbers) {
          if (num === targetWinNum) {
            const payoutKHR = line.unitBetKHR * mult;
            hits.push({
              lineId: line.id,
              rawInput: line.rawInput,
              post,
              betType: line.betType,
              matchedNumber: num,
              unitBetKHR: line.unitBetKHR,
              multiplier: mult,
              payoutKHR,
            });
          }
        }
      }
    }

    const totalWinningsKHR = hits.reduce((s, h) => s + h.payoutKHR, 0);
    const unpaidCostKHR =
      ticket.paymentMode === 'CREDIT' ? Math.max(0, ticket.netTotalKHR - ticket.paidAmountKHR) : 0;
    const netPayoutDueKHR = totalWinningsKHR - unpaidCostKHR;

    totalHits += hits.length;
    totalPaybackKHR += totalWinningsKHR;

    settlements.push({
      ticket,
      hits,
      hitCount: hits.length,
      totalWinningsKHR,
      unpaidCostKHR,
      netPayoutDueKHR,
    });
  }

  const winners = settlements
    .filter((s) => s.hitCount > 0)
    .sort((a, b) => b.totalWinningsKHR - a.totalWinningsKHR);

  return {
    settlements,
    winners,
    totalHits,
    totalPaybackKHR,
  };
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

/**
 * Deterministic simulated feed keyed strictly by (date, session).
 * Clicking "Fetch Sample Results" multiple times for the same date & session
 * always yields the exact same draw numbers so results do not jump randomly.
 */
export function generateSimulatedLiveDraw(
  date: string,
  session: SessionId
): DrawResultRecord {
  const posts = createEmptyDrawPostMap();
  const rng = createSeededRng(`CHNAOT_DEMO_DRAW_${date}_${session}`);

  for (const post of ALL_POSTS) {
    const r2 = String(Math.floor(rng() * 100)).padStart(2, '0');
    const r3 = String(Math.floor(rng() * 1000)).padStart(3, '0');

    posts[post] = {
      twoDigit: r2,
      threeDigit: r3,
    };
  }

  return {
    key: getDrawKey(date, session),
    date,
    session,
    posts,
    status: 'DRAFT',
    sourceLabel:
      session === 'PM_1630'
        ? 'Demo Sample Feed · XSMN (Verify Official)'
        : 'Demo Sample Feed · XSMB (Verify Official)',
    fetchedAt: new Date().toISOString(),
  };
}

export function computeSessionMetrics(
  date: string,
  session: SessionId,
  allTickets: Ticket[],
  drawResult?: DrawResultRecord
): SessionSummaryMetrics {
  const sessionTickets = allTickets.filter((t) => t.date === date && t.session === session);
  const active = sessionTickets.filter((t) => t.status === 'ACTIVE');
  const voided = sessionTickets.filter((t) => t.status === 'VOIDED');

  const grossSalesKHR = active.reduce((s, t) => s + t.grossTotalKHR, 0);
  const discountTotalKHR = active.reduce((s, t) => s + t.discountAmountKHR, 0);
  const netCollectedKHR = active.reduce((s, t) => s + t.netTotalKHR, 0);
  const cashCollectedKHR = active.reduce(
    (s, t) => s + (t.paymentMode === 'CASH' ? t.netTotalKHR : t.paidAmountKHR),
    0
  );
  const creditIssuedKHR = active.reduce(
    (s, t) => s + (t.paymentMode === 'CREDIT' ? Math.max(0, t.netTotalKHR - t.paidAmountKHR) : 0),
    0
  );

  const isSettled = Boolean(drawResult && drawResult.status === 'CONFIRMED');
  const settlement = isSettled ? settleSession(active, drawResult) : null;
  const totalPaybackKHR = settlement ? settlement.totalPaybackKHR : 0;
  const netProfitKHR = netCollectedKHR - totalPaybackKHR;

  return {
    date,
    session,
    activeTicketCount: active.length,
    voidedTicketCount: voided.length,
    grossSalesKHR,
    discountTotalKHR,
    netCollectedKHR,
    cashCollectedKHR,
    creditIssuedKHR,
    totalPaybackKHR,
    netProfitKHR,
    isSettled,
  };
}

export interface BuyerLedgerSummary {
  buyer: BuyerProfile;
  totalTickets: number;
  totalNetVolumeKHR: number;
  unpaidCreditKHR: number;
  totalWinningsKHR: number;
  unsettledWinningsKHR: number;
  paymentsCollectedKHR: number;
  payoutsPaidKHR: number;
  /** Positive = Buyer owes Host; Negative = Host owes Buyer */
  netBalanceDueFromBuyerKHR: number;
}

export function computeBuyerLedgerSummaries(
  buyers: BuyerProfile[],
  tickets: Ticket[],
  drawResults: Record<string, DrawResultRecord>,
  payments: LedgerPayment[]
): BuyerLedgerSummary[] {
  const activeTickets = tickets.filter((t) => t.status === 'ACTIVE');

  // Pre-compute winnings per ticket across confirmed draws
  const ticketWinningsMap = new Map<string, number>();
  const confirmedDraws = Object.values(drawResults).filter((d) => d.status === 'CONFIRMED');
  for (const draw of confirmedDraws) {
    const sessionTickets = activeTickets.filter(
      (t) => t.date === draw.date && t.session === draw.session
    );
    const { settlements } = settleSession(sessionTickets, draw);
    for (const st of settlements) {
      ticketWinningsMap.set(st.ticket.id, st.totalWinningsKHR);
    }
  }

  return buyers.map((buyer) => {
    const bTickets = activeTickets.filter((t) => t.buyerId === buyer.id);
    const totalNetVolumeKHR = bTickets.reduce((s, t) => s + t.netTotalKHR, 0);
    const unpaidCreditKHR = bTickets.reduce(
      (s, t) => s + (t.paymentMode === 'CREDIT' ? Math.max(0, t.netTotalKHR - t.paidAmountKHR) : 0),
      0
    );

    let totalWinningsKHR = 0;
    let unsettledWinningsKHR = 0;
    for (const t of bTickets) {
      const win = ticketWinningsMap.get(t.id) ?? 0;
      totalWinningsKHR += win;
      if (win > 0 && !t.payoutSettled) {
        unsettledWinningsKHR += win;
      }
    }

    const bPayments = payments.filter((p) => p.buyerId === buyer.id);
    const paymentsCollectedKHR = bPayments
      .filter((p) => p.direction === 'COLLECT_CREDIT')
      .reduce((s, p) => s + p.amountKHR, 0);
    const payoutsPaidKHR = bPayments
      .filter((p) => p.direction === 'PAY_WINNINGS')
      .reduce((s, p) => s + Math.abs(p.amountKHR), 0);

    // Positive means buyer owes host credit; negative means host owes buyer payout
    const netBalanceDueFromBuyerKHR =
      unpaidCreditKHR - paymentsCollectedKHR - unsettledWinningsKHR;

    return {
      buyer,
      totalTickets: bTickets.length,
      totalNetVolumeKHR,
      unpaidCreditKHR: Math.max(0, unpaidCreditKHR - paymentsCollectedKHR),
      totalWinningsKHR,
      unsettledWinningsKHR,
      paymentsCollectedKHR,
      payoutsPaidKHR,
      netBalanceDueFromBuyerKHR,
    };
  });
}
