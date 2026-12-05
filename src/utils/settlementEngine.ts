import {
  ALL_POSTS,
  ALL_STATIONS,
  BetType,
  BuyerProfile,
  BuyerSettlementPreview,
  DrawPostMap,
  DrawResultRecord,
  LedgerPayment,
  LoPoolEntry,
  PostDrawNumbers,
  PostId,
  PrizeTierKey,
  SessionId,
  SessionSummaryMetrics,
  StationDrawColumn,
  StationId,
  Ticket,
  TicketHitDetail,
  TicketSettlement,
} from '../types/lottery';
import { addKHR, multiplyKHR, subtractKHR, sumKHR } from './money';

export interface PrizeTierSpec {
  key: PrizeTierKey;
  label: string;
  kmLabel: string;
  digits: number;
  count: number;
}

export const PM_PRIZE_TIERS: PrizeTierSpec[] = [
  { key: 'eighth', label: '8th', kmLabel: 'ទី៨', digits: 2, count: 1 },
  { key: 'seventh', label: '7th', kmLabel: 'ទី៧', digits: 3, count: 1 },
  { key: 'sixth', label: '6th', kmLabel: 'ទី៦', digits: 4, count: 3 },
  { key: 'fifth', label: '5th', kmLabel: 'ទី៥', digits: 4, count: 1 },
  { key: 'fourth', label: '4th', kmLabel: 'ទី៤', digits: 5, count: 7 },
  { key: 'third', label: '3rd', kmLabel: 'ទី៣', digits: 5, count: 2 },
  { key: 'second', label: '2nd', kmLabel: 'ទី២', digits: 5, count: 1 },
  { key: 'first', label: '1st', kmLabel: 'ទី១', digits: 5, count: 1 },
  { key: 'special', label: 'Special', kmLabel: 'ពិសេស', digits: 6, count: 1 },
];

export const EV_PRIZE_TIERS: PrizeTierSpec[] = [
  { key: 'special', label: 'Special', kmLabel: 'ពិសេស', digits: 5, count: 1 },
  { key: 'first', label: '1st', kmLabel: 'ទី១', digits: 5, count: 1 },
  { key: 'second', label: '2nd', kmLabel: 'ទី២', digits: 5, count: 2 },
  { key: 'third', label: '3rd', kmLabel: 'ទី៣', digits: 5, count: 6 },
  { key: 'fourth', label: '4th', kmLabel: 'ទី៤', digits: 4, count: 4 },
  { key: 'fifth', label: '5th', kmLabel: 'ទី៥', digits: 4, count: 6 },
  { key: 'sixth', label: '6th', kmLabel: 'ទី៦', digits: 3, count: 3 },
  { key: 'seventh', label: '7th', kmLabel: 'ទី៧', digits: 2, count: 4 },
];

export function getPrizeTierSchema(session: SessionId): PrizeTierSpec[] {
  return session === 'PM_1630' ? PM_PRIZE_TIERS : EV_PRIZE_TIERS;
}

export function getDefaultStationIds(session: SessionId): StationId[] {
  return session === 'PM_1630' ? ['S1', 'S2', 'S3'] : ['S1'];
}

export function getDefaultStationNames(session: SessionId): Record<StationId, string> {
  if (session === 'PM_1630') {
    return {
      S1: 'Station 1 (Đài 1)',
      S2: 'Station 2 (Đài 2)',
      S3: 'Station 3 (Đài 3)',
    };
  }
  return {
    S1: 'XSMB Main (Hà Nội)',
    S2: 'Backup Col 2',
    S3: 'Backup Col 3',
  };
}

export function createEmptyDrawPostMap(): DrawPostMap {
  return {
    HO: { twoDigit: '', threeDigit: '' },
    A: { twoDigit: '', threeDigit: '' },
    B: { twoDigit: '', threeDigit: '' },
    C: { twoDigit: '', threeDigit: '' },
    D: { twoDigit: '', threeDigit: '' },
    F: { twoDigit: '', threeDigit: '' },
  };
}

export function createEmptyStations(
  session: SessionId
): Partial<Record<StationId, StationDrawColumn>> {
  const tiers = getPrizeTierSchema(session);
  const stationIds = getDefaultStationIds(session);
  const names = getDefaultStationNames(session);
  const out: Partial<Record<StationId, StationDrawColumn>> = {};

  for (const sid of stationIds) {
    const prizes: Partial<Record<PrizeTierKey, string[]>> = {};
    for (const tier of tiers) {
      prizes[tier.key] = Array.from({ length: tier.count }, () => '');
    }
    out[sid] = {
      id: sid,
      name: names[sid],
      prizes,
    };
  }
  return out;
}

export function getDrawKey(date: string, session: SessionId): string {
  return `${date}_${session}`;
}

function getPrizeDigits(
  col: StationDrawColumn | undefined,
  tier: PrizeTierKey,
  idx: number = 0
): string {
  const raw = col?.prizes?.[tier]?.[idx] ?? '';
  return raw.replace(/\D/g, '');
}

export function getPostDerivationHint(session: SessionId, post: PostId): string {
  if (session === 'PM_1630') {
    switch (post) {
      case 'HO':
        return 'S1 · 1st tail (2D/3D)';
      case 'A':
        return 'S1 · 8th (2D) & 7th (3D)';
      case 'B':
        return 'S2 · 8th (2D) & 7th (3D)';
      case 'C':
        return 'S3 · 8th (2D) & 7th (3D)';
      case 'D':
        return 'S1 · Special tail (2D/3D)';
      case 'F':
        return 'S2 · Special tail (2D/3D)';
    }
  }
  switch (post) {
    case 'HO':
      return '1st tail (2D/3D)';
    case 'A':
      return '7th[1] (2D) & 6th[1] (3D)';
    case 'B':
      return '7th[2] (2D) & 6th[2] (3D)';
    case 'C':
      return '7th[3] (2D) & 6th[3] (3D)';
    case 'D':
      return '7th[4] (2D) & 5th[1] tail (3D)';
    case 'F':
      return 'Special tail (2D/3D)';
  }
}

/**
 * Deterministically derives winning 2D & 3D numbers for Channels HO, A, B, C, D, F from
 * the multi-station Draw Result Table, while honoring any manual postOverrides.
 */
export function derivePostsFromStations(
  stations: Partial<Record<StationId, StationDrawColumn>> | undefined,
  session: SessionId,
  postOverrides?: Partial<Record<PostId, PostDrawNumbers>>
): DrawPostMap {
  const derived = createEmptyDrawPostMap();

  if (stations) {
    const s1 = stations.S1;
    const s2 = stations.S2;
    const s3 = stations.S3;

    if (session === 'PM_1630') {
      const s1First = getPrizeDigits(s1, 'first', 0);
      const s1Eighth = getPrizeDigits(s1, 'eighth', 0);
      const s1Seventh = getPrizeDigits(s1, 'seventh', 0);
      const s2Eighth = getPrizeDigits(s2, 'eighth', 0);
      const s2Seventh = getPrizeDigits(s2, 'seventh', 0);
      const s3Eighth = getPrizeDigits(s3, 'eighth', 0);
      const s3Seventh = getPrizeDigits(s3, 'seventh', 0);
      const s1Spec = getPrizeDigits(s1, 'special', 0);
      const s2Spec = getPrizeDigits(s2, 'special', 0);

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
        twoDigit: s1Spec.length >= 2 ? s1Spec.slice(-2) : '',
        threeDigit: s1Spec.length >= 3 ? s1Spec.slice(-3) : '',
      };
      derived.F = {
        twoDigit: s2Spec.length >= 2 ? s2Spec.slice(-2) : '',
        threeDigit: s2Spec.length >= 3 ? s2Spec.slice(-3) : '',
      };
    } else {
      const spec = getPrizeDigits(s1, 'special', 0);
      const first0 = getPrizeDigits(s1, 'first', 0);
      const seventh0 = getPrizeDigits(s1, 'seventh', 0);
      const seventh1 = getPrizeDigits(s1, 'seventh', 1);
      const seventh2 = getPrizeDigits(s1, 'seventh', 2);
      const seventh3 = getPrizeDigits(s1, 'seventh', 3);
      const sixth0 = getPrizeDigits(s1, 'sixth', 0);
      const sixth1 = getPrizeDigits(s1, 'sixth', 1);
      const sixth2 = getPrizeDigits(s1, 'sixth', 2);
      const fifth0 = getPrizeDigits(s1, 'fifth', 0);

      derived.HO = {
        twoDigit: first0.length >= 2 ? first0.slice(-2) : '',
        threeDigit: first0.length >= 3 ? first0.slice(-3) : '',
      };
      derived.F = {
        twoDigit: spec.length >= 2 ? spec.slice(-2) : '',
        threeDigit: spec.length >= 3 ? spec.slice(-3) : '',
      };
      derived.A = {
        twoDigit: seventh0.length >= 2 ? seventh0.slice(-2) : '',
        threeDigit: sixth0.length >= 3 ? sixth0.slice(-3) : '',
      };
      derived.B = {
        twoDigit: seventh1.length >= 2 ? seventh1.slice(-2) : '',
        threeDigit: sixth1.length >= 3 ? sixth1.slice(-3) : '',
      };
      derived.C = {
        twoDigit: seventh2.length >= 2 ? seventh2.slice(-2) : '',
        threeDigit: sixth2.length >= 3 ? sixth2.slice(-3) : '',
      };
      derived.D = {
        twoDigit: seventh3.length >= 2 ? seventh3.slice(-2) : '',
        threeDigit: fifth0.length >= 3 ? fifth0.slice(-3) : '',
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
 * Extracts all 2-digit and 3-digit ending numbers across all prizes in station columns,
 * accumulating exact hit counts and source prize coordinates.
 */
export function extractLoPool(
  stations: Partial<Record<StationId, StationDrawColumn>> | undefined,
  filterStations?: StationId[]
): LoPoolEntry[] {
  if (!stations) return [];

  const map = new Map<string, LoPoolEntry>();
  const stationOrder = filterStations ?? ALL_STATIONS;

  for (const sid of stationOrder) {
    const col = stations[sid];
    if (!col) continue;

    for (const [tierKey, values] of Object.entries(col.prizes)) {
      if (!values) continue;
      const tier = tierKey as PrizeTierKey;

      values.forEach((rawVal, idx) => {
        const digits = (rawVal ?? '').replace(/\D/g, '');
        if (digits.length >= 2) {
          const end2 = digits.slice(-2);
          const key2 = `${sid}_2D_${end2}`;
          let entry2 = map.get(key2);
          if (!entry2) {
            entry2 = {
              number: end2,
              betType: '2D',
              stationId: sid,
              hitCount: 0,
              sources: [],
            };
            map.set(key2, entry2);
          }
          entry2.hitCount += 1;
          entry2.sources.push({ tier, index: idx, fullPrize: digits });
        }

        if (digits.length >= 3) {
          const end3 = digits.slice(-3);
          const key3 = `${sid}_3D_${end3}`;
          let entry3 = map.get(key3);
          if (!entry3) {
            entry3 = {
              number: end3,
              betType: '3D',
              stationId: sid,
              hitCount: 0,
              sources: [],
            };
            map.set(key3, entry3);
          }
          entry3.hitCount += 1;
          entry3.sources.push({ tier, index: idx, fullPrize: digits });
        }
      });
    }
  }

  return Array.from(map.values()).sort((a, b) => {
    if (b.hitCount !== a.hitCount) return b.hitCount - a.hitCount;
    if (a.stationId !== b.stationId) return a.stationId.localeCompare(b.stationId);
    return a.number.localeCompare(b.number);
  });
}

export function countLoHitsForStation(
  stationCol: StationDrawColumn | undefined,
  betType: BetType,
  targetNumber: string
): number {
  if (!stationCol) return 0;
  const suffixLen = betType === '2D' ? 2 : 3;
  let hits = 0;

  for (const values of Object.values(stationCol.prizes)) {
    if (!values) continue;
    for (const rawVal of values) {
      const digits = (rawVal ?? '').replace(/\D/g, '');
      if (digits.length >= suffixLen && digits.slice(-suffixLen) === targetNumber) {
        hits += 1;
      }
    }
  }
  return hits;
}

export function getEffectiveDrawPosts(drawResult: DrawResultRecord): DrawPostMap {
  if (drawResult.stations) {
    const hasStationData = Object.values(drawResult.stations).some((col) =>
      col
        ? Object.values(col.prizes).some((arr) =>
            arr?.some((v) => v.replace(/\D/g, '').length >= 2)
          )
        : false
    );
    if (hasStationData) {
      return derivePostsFromStations(
        drawResult.stations,
        drawResult.session,
        drawResult.postOverrides
      );
    }
  }
  return drawResult.posts;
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
        unpaidCostKHR:
          t.paymentMode === 'CREDIT' ? Math.max(0, subtractKHR(t.netTotalKHR, t.paidAmountKHR)) : 0,
        netPayoutDueKHR: 0,
      })),
      winners: [],
      totalHits: 0,
      totalPaybackKHR: 0,
    };
  }

  const effectivePosts = getEffectiveDrawPosts(drawResult);
  const settlements: TicketSettlement[] = [];
  let totalHits = 0;
  let totalPaybackKHR = 0;

  for (const ticket of activeTickets) {
    const hits: TicketHitDetail[] = [];

    for (const line of ticket.lines) {
      const mult = line.betType === '2D' ? ticket.multiplier2D : ticket.multiplier3D;

      if (line.betMode === 'LO') {
        const stationsToCheck: StationId[] =
          line.loStations && line.loStations.length > 0 ? line.loStations : ['S1'];

        for (const sid of stationsToCheck) {
          const stationCol = drawResult.stations?.[sid];
          if (!stationCol) continue;

          for (const num of line.expandedNumbers) {
            const hitCount = countLoHitsForStation(stationCol, line.betType, num);
            if (hitCount > 0) {
              const payoutKHR = multiplyKHR(line.unitBetKHR, hitCount, mult);
              hits.push({
                lineId: line.id,
                rawInput: line.rawInput,
                betMode: 'LO',
                post: 'F',
                stationId: sid,
                hitMultiplierCount: hitCount,
                betType: line.betType,
                matchedNumber: num,
                unitBetKHR: line.unitBetKHR,
                multiplier: mult,
                payoutKHR,
              });
            }
          }
        }
        continue;
      }

      for (const post of line.posts) {
        const postDraw = effectivePosts[post];
        if (!postDraw) continue;

        const targetWinNum =
          line.betType === '2D' ? postDraw.twoDigit.trim() : postDraw.threeDigit.trim();
        if (!targetWinNum) continue;

        for (const num of line.expandedNumbers) {
          if (num === targetWinNum) {
            const payoutKHR = multiplyKHR(line.unitBetKHR, mult);
            hits.push({
              lineId: line.id,
              rawInput: line.rawInput,
              betMode: 'POST',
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

    const totalWinningsKHR = sumKHR(hits.map((hit) => hit.payoutKHR));
    const unpaidCostKHR =
      ticket.paymentMode === 'CREDIT'
        ? Math.max(0, subtractKHR(ticket.netTotalKHR, ticket.paidAmountKHR))
        : 0;
    const netPayoutDueKHR = subtractKHR(totalWinningsKHR, unpaidCostKHR);

    totalHits += hits.reduce((s, h) => s + (h.hitMultiplierCount ?? 1), 0);
    totalPaybackKHR = addKHR(totalPaybackKHR, totalWinningsKHR);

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

export function computeBuyerSettlementPreviews(
  settlements: TicketSettlement[]
): BuyerSettlementPreview[] {
  const map = new Map<string, BuyerSettlementPreview>();

  for (const st of settlements) {
    const t = st.ticket;
    let entry = map.get(t.buyerId);
    if (!entry) {
      entry = {
        buyerId: t.buyerId,
        buyerName: t.buyerName,
        ticketCount: 0,
        grossCollectedKHR: 0,
        discountKHR: 0,
        netBilledKHR: 0,
        unpaidCreditKHR: 0,
        postWinningsKHR: 0,
        loWinningsKHR: 0,
        totalWinningsKHR: 0,
        netPayableToBuyerKHR: 0,
      };
      map.set(t.buyerId, entry);
    }

    entry.ticketCount += 1;
    entry.grossCollectedKHR = addKHR(entry.grossCollectedKHR, t.grossTotalKHR);
    entry.discountKHR = addKHR(entry.discountKHR, t.discountAmountKHR);
    entry.netBilledKHR = addKHR(entry.netBilledKHR, t.netTotalKHR);
    entry.unpaidCreditKHR = addKHR(entry.unpaidCreditKHR, st.unpaidCostKHR);

    for (const h of st.hits) {
      if (h.betMode === 'LO') {
        entry.loWinningsKHR = addKHR(entry.loWinningsKHR, h.payoutKHR);
      } else {
        entry.postWinningsKHR = addKHR(entry.postWinningsKHR, h.payoutKHR);
      }
    }
    entry.totalWinningsKHR = addKHR(entry.totalWinningsKHR, st.totalWinningsKHR);
    entry.netPayableToBuyerKHR = subtractKHR(entry.totalWinningsKHR, entry.unpaidCreditKHR);
  }

  return Array.from(map.values()).sort(
    (a, b) => Math.abs(b.netPayableToBuyerKHR) - Math.abs(a.netPayableToBuyerKHR)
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
 * Deterministic simulated full Draw Result Table keyed strictly by (date, session).
 * Generates all station prize tiers (XSMN 3x18 prizes or XSMB 27 prizes) and
 * automatically derives the 5-post (F, A, B, C, D) map.
 */
export function generateSimulatedLiveDraw(
  date: string,
  session: SessionId
): DrawResultRecord {
  const rng = createSeededRng(`CHNAOT_FULL_DRAW_${date}_${session}`);
  const tiers = getPrizeTierSchema(session);
  const stationIds = getDefaultStationIds(session);
  const names = getDefaultStationNames(session);
  const stations: Partial<Record<StationId, StationDrawColumn>> = {};

  for (const sid of stationIds) {
    const prizes: Partial<Record<PrizeTierKey, string[]>> = {};
    for (const tier of tiers) {
      prizes[tier.key] = Array.from({ length: tier.count }, () =>
        randomDigits(rng, tier.digits)
      );
    }
    stations[sid] = {
      id: sid,
      name: names[sid],
      prizes,
    };
  }

  const posts = derivePostsFromStations(stations, session);

  return {
    key: getDrawKey(date, session),
    date,
    session,
    posts,
    stations,
    postOverrides: {},
    status: 'DRAFT',
    sourceLabel:
      session === 'PM_1630'
        ? 'Demo Sample Sheet · XSMN 3-Station (Verify Official)'
        : 'Demo Sample Sheet · XSMB 27-Prize (Verify Official)',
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

  const reversedPaymentIds = new Set(
    payments.map((payment) => payment.reversalOfPaymentId).filter((id): id is string => Boolean(id))
  );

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

    const bPayments = payments.filter(
      (payment) => payment.buyerId === buyer.id && !reversedPaymentIds.has(payment.id)
    );
    const paymentsCollectedKHR = bPayments
      .filter((p) => p.direction === 'COLLECT_CREDIT')
      .reduce((sum, payment) => sum + payment.amountKHR, 0);
    const legacyUnallocatedCollectionsKHR = bPayments
      .filter(
        (payment) =>
          payment.direction === 'COLLECT_CREDIT' &&
          (!payment.allocations || payment.allocations.length === 0)
      )
      .reduce((sum, payment) => sum + payment.amountKHR, 0);
    const payoutsPaidKHR = bPayments
      .filter((p) => p.direction === 'PAY_WINNINGS')
      .reduce((sum, p) => sum + Math.abs(p.amountKHR), 0);

    // New collections already reduce ticket.paidAmountKHR through allocations.
    // Only legacy unallocated collections are deducted at customer-ledger level.
    const remainingCreditKHR = Math.max(0, unpaidCreditKHR - legacyUnallocatedCollectionsKHR);
    const netBalanceDueFromBuyerKHR =
      remainingCreditKHR - unsettledWinningsKHR;

    return {
      buyer,
      totalTickets: bTickets.length,
      totalNetVolumeKHR,
      unpaidCreditKHR: remainingCreditKHR,
      totalWinningsKHR,
      unsettledWinningsKHR,
      paymentsCollectedKHR,
      payoutsPaidKHR,
      netBalanceDueFromBuyerKHR,
    };
  });
}
