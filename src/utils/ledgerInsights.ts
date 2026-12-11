import type {
  BatchOrder,
  BuyerProfile,
  LanguageMode,
  LedgerPayment,
  WindowReferenceRecord,
} from '../types/pos';
import { bi, formatKHR, offsetDateISO } from './formatters';
import { addKHR, subtractKHR } from './money';
import {
  computeCustomerLedgerSummaries,
  computeSessionMetrics,
  getWindowKey,
  type LoRuleInput,
} from './settlementEngine';

export interface ChannelVolumeShare {
  channel: 'ABCD' | 'FIN' | 'LO';
  grossKHR: number;
  sharePct: number;
}

export interface AgentPerformanceRow {
  buyerId: string;
  buyerName: string;
  orderCount: number;
  netSalesKHR: number;
  rebatesKHR: number;
  operatorMarginKHR: number;
  unpaidCreditKHR: number;
}

export interface RollingLedgerInsights {
  windowDays: number;
  fromDate: string;
  toDate: string;
  totalNetSalesKHR: number;
  totalSettlementKHR: number;
  totalMarginKHR: number;
  payoutRatioPct: number;
  cashCollectedKHR: number;
  unsettledPayablesKHR: number;
  reserveHealthKHR: number;
  channelShares: ChannelVolumeShare[];
  topAgents: AgentPerformanceRow[];
}

/**
 * Computes rolling N-day operator profitability, channel mix, agent rankings,
 * and cash reserve health using the verified settlement & money helpers.
 */
export function computeRollingLedgerInsights(
  orders: BatchOrder[],
  windowResults: Record<string, WindowReferenceRecord>,
  payments: LedgerPayment[],
  buyers: BuyerProfile[],
  referenceDateISO: string,
  windowDays: number = 7,
  loRuleInput?: LoRuleInput
): RollingLedgerInsights {
  const fromDate = offsetDateISO(referenceDateISO, -(Math.max(1, windowDays) - 1));
  const toDate = referenceDateISO;

  const inRangeOrders = orders.filter(
    (o) => o.status === 'ACTIVE' && o.date >= fromDate && o.date <= toDate
  );

  const uniqueDates = Array.from(new Set(inRangeOrders.map((o) => o.date))).sort();
  let totalNetSalesKHR = 0;
  let totalSettlementKHR = 0;
  let cashCollectedKHR = 0;

  for (const dISO of uniqueDates) {
    for (const sess of ['PM_1630', 'EV_1830'] as const) {
      const m = computeSessionMetrics(
        dISO,
        sess,
        inRangeOrders,
        windowResults[getWindowKey(dISO, sess)],
        loRuleInput
      );
      totalNetSalesKHR = addKHR(totalNetSalesKHR, m.netCollectedKHR);
      totalSettlementKHR = addKHR(totalSettlementKHR, m.totalSettlementKHR);
      cashCollectedKHR = addKHR(cashCollectedKHR, m.cashCollectedKHR);
    }
  }

  let abcdGross = 0;
  let finGross = 0;
  let loGross = 0;
  for (const order of inRangeOrders) {
    for (const line of order.lines) {
      if (line.allocationMode === 'LO') {
        loGross = addKHR(loGross, line.lineGrossKHR);
      } else {
        const perPost = line.expandedNumbers.length * line.unitRateKHR;
        for (const p of line.posts) {
          if (p === 'F' || p === 'I' || p === 'N') finGross = addKHR(finGross, perPost);
          else abcdGross = addKHR(abcdGross, perPost);
        }
      }
    }
  }
  const grossSum = abcdGross + finGross + loGross;
  const channelShares: ChannelVolumeShare[] = [
    {
      channel: 'ABCD',
      grossKHR: abcdGross,
      sharePct: grossSum > 0 ? Math.round((abcdGross / grossSum) * 1000) / 10 : 0,
    },
    {
      channel: 'FIN',
      grossKHR: finGross,
      sharePct: grossSum > 0 ? Math.round((finGross / grossSum) * 1000) / 10 : 0,
    },
    {
      channel: 'LO',
      grossKHR: loGross,
      sharePct: grossSum > 0 ? Math.round((loGross / grossSum) * 1000) / 10 : 0,
    },
  ];

  let customerSummaries: ReturnType<typeof computeCustomerLedgerSummaries> = [];
  try {
    customerSummaries = computeCustomerLedgerSummaries(
      buyers,
      orders,
      windowResults,
      payments,
      loRuleInput
    );
  } catch {
    // Isolate any malformed/legacy order so AI Intelligence never crashes
    const sanitized = orders
      .filter((o) => o && typeof o.id === 'string' && Array.isArray(o.lines))
      .map((o) => {
        const gross = Math.max(0, Math.round(Number(o.grossTotalKHR) || 0));
        const disc = Math.min(gross, Math.max(0, Math.round(Number(o.discountAmountKHR) || 0)));
        const net = Math.max(0, gross - disc);
        const paid =
          o.paymentMode === 'CASH'
            ? net
            : Math.min(net, Math.max(0, Math.round(Number(o.paidAmountKHR) || 0)));
        return { ...o, grossTotalKHR: gross, discountAmountKHR: disc, netTotalKHR: net, paidAmountKHR: paid };
      });
    try {
      customerSummaries = computeCustomerLedgerSummaries(
        buyers,
        sanitized,
        windowResults,
        payments,
        loRuleInput
      );
    } catch {
      customerSummaries = [];
    }
  }

  const unsettledPayablesKHR = customerSummaries.reduce(
    (sum, s) => addKHR(sum, s.unsettledCreditKHR),
    0
  );
  const topAgents: AgentPerformanceRow[] = customerSummaries
    .filter((s) => s.totalOrders > 0)
    .map((s) => ({
      buyerId: s.buyer.id,
      buyerName: s.buyer.name,
      orderCount: s.totalOrders,
      netSalesKHR: s.totalNetVolumeKHR,
      rebatesKHR: s.totalRebateKHR,
      operatorMarginKHR: subtractKHR(s.totalNetVolumeKHR, s.totalRebateKHR),
      unpaidCreditKHR: s.unpaidCreditKHR,
    }))
    .sort((a, b) => b.netSalesKHR - a.netSalesKHR)
    .slice(0, 6);

  const totalMarginKHR = subtractKHR(totalNetSalesKHR, totalSettlementKHR);
  const payoutRatioPct =
    totalNetSalesKHR > 0 ? Math.round((totalSettlementKHR / totalNetSalesKHR) * 1000) / 10 : 0;

  return {
    windowDays,
    fromDate,
    toDate,
    totalNetSalesKHR,
    totalSettlementKHR,
    totalMarginKHR,
    payoutRatioPct,
    cashCollectedKHR,
    unsettledPayablesKHR,
    reserveHealthKHR: subtractKHR(cashCollectedKHR, unsettledPayablesKHR),
    channelShares,
    topAgents,
  };
}

export function buildDeterministicDailyBrief(
  insights: RollingLedgerInsights,
  lang: LanguageMode
): string {
  const leadChannel = [...insights.channelShares].sort((a, b) => b.grossKHR - a.grossKHR)[0];
  const reserveStatus =
    insights.reserveHealthKHR >= 0
      ? bi('Healthy reserve buffer', 'សមតុល្យបម្រុងមានសុវត្ថិភាព', lang)
      : bi('Reserve deficit — review open payouts', 'សមតុល្យបម្រុងខ្វះ — សូមពិនិត្យការទូទាត់', lang);

  return bi(
    `${insights.windowDays}-day net sales: ${formatKHR(insights.totalNetSalesKHR)} | Payout ratio: ${insights.payoutRatioPct}% | Net margin: ${formatKHR(insights.totalMarginKHR)}. Leading channel: ${leadChannel?.channel ?? 'ABCD'} (${leadChannel?.sharePct ?? 0}%). ${reserveStatus} (${formatKHR(insights.reserveHealthKHR)}).`,
    `ការលក់សុទ្ធ ${insights.windowDays} ថ្ងៃ៖ ${formatKHR(insights.totalNetSalesKHR)} | អត្រាសងរង្វាន់៖ ${insights.payoutRatioPct}% | ចំណេញសុទ្ធ៖ ${formatKHR(insights.totalMarginKHR)}។ ប៉ុស្តិ៍នាំមុខ៖ ${leadChannel?.channel ?? 'ABCD'} (${leadChannel?.sharePct ?? 0}%)។ ${reserveStatus} (${formatKHR(insights.reserveHealthKHR)})។`,
    lang
  );
}
