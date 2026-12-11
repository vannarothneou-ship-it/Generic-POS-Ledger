import React, { useEffect, useMemo, useState } from 'react';
import {
  BadgeCheck,
  Calendar,
  CheckCircle2,
  ClipboardList,
  Eye,
  Layers,
  Printer,
  Receipt,
  Search,
  TrendingUp,
  Trophy,
  Wallet,
  X,
} from 'lucide-react';
import {
  AppSettings,
  BatchOrder,
  getSessionGameMode,
  OrderSettlement,
  SESSION_CONFIGS,
  SessionId,
  WindowReferenceRecord,
} from '../types/pos';
import {
  bi,
  formatCompactKHR,
  formatKHR,
  formatUSD,
  offsetDateISO,
} from '../utils/formatters';
import { triggerPrint } from '../utils/printEngine';
import { getWindowKey, settleSession } from '../utils/settlementEngine';
import { PrintPortal } from './PrintPortal';
import { AllTicketsA4PrintModal } from './pos/AllTicketsA4PrintModal';

type RangePreset = 'TODAY' | 'YESTERDAY' | '1W' | '1M' | 'PREV_M' | '3M' | 'ALL';
type ArchiveViewTab = 'SESSIONS' | 'WINNERS' | 'TICKETS';

interface ArchiveReportModuleProps {
  selectedDate: string;
  selectedSession?: SessionId;
  orders: BatchOrder[];
  windowResults: Record<string, WindowReferenceRecord>;
  settings: AppSettings;
  onViewInvoice: (order: BatchOrder) => void;
  onMarkInvoiceClaimed?: (orderId: string) => void;
}

interface SessionAggregateRow {
  key: string;
  date: string;
  session: SessionId;
  gameMode: 'VN' | 'KH';
  sessionLabel: string;
  ticketCount: number;
  grossKHR: number;
  discountKHR: number;
  netSalesKHR: number;
  cashKHR: number;
  creditKHR: number;
  payoutKHR: number;
  netProfitKHR: number;
  winnerCount: number;
  hasResults: boolean;
}

interface WinnerRecordRow {
  order: BatchOrder;
  settlement: OrderSettlement;
  gameMode: 'VN' | 'KH';
  sessionLabel: string;
  matchedSummary: string;
}

function getPrevMonthRange(refISO: string): { from: string; to: string } {
  const m = refISO.match(/^(\d{4})-(\d{2})-\d{2}$/);
  if (!m) return { from: offsetDateISO(refISO, -60), to: offsetDateISO(refISO, -30) };
  let year = Number(m[1]);
  let month = Number(m[2]) - 1;
  if (month < 1) {
    month = 12;
    year -= 1;
  }
  const lastDay = new Date(Date.UTC(year, month, 0)).getUTCDate();
  const mm = String(month).padStart(2, '0');
  return {
    from: `${year}-${mm}-01`,
    to: `${year}-${mm}-${String(lastDay).padStart(2, '0')}`,
  };
}

export const ArchiveReportModule: React.FC<ArchiveReportModuleProps> = ({
  selectedDate,
  selectedSession,
  orders,
  windowResults,
  settings,
  onViewInvoice,
  onMarkInvoiceClaimed,
}) => {
  const lang = settings.languageMode;
  const rate = settings.exchangeRateKHRPerUSD;
  const loRuleInput = settings.loRuleBySession ?? settings.loRuleConfig;

  const [rangePreset, setRangePreset] = useState<RangePreset>('TODAY');
  const [sessionFilter, setSessionFilter] = useState<SessionId | 'ALL'>('ALL');
  const [viewTab, setViewTab] = useState<ArchiveViewTab>('SESSIONS');
  const [searchInput, setSearchInput] = useState('');
  const [searchQuery, setSearchQuery] = useState('');
  const [winnerStatusFilter, setWinnerStatusFilter] = useState<'ALL' | 'UNPAID' | 'PAID'>('ALL');
  const [hardCopyTarget, setHardCopyTarget] = useState<{
    date: string;
    session: SessionId;
    orders: BatchOrder[];
  } | null>(null);

  // Follow top-navigation market (VN or KH) automatically — no duplicate filter inside card
  const activeMarket: 'VN' | 'KH' = selectedSession ? getSessionGameMode(selectedSession) : 'VN';
  useEffect(() => {
    setSessionFilter('ALL');
  }, [activeMarket]);

  // 180ms debounced search for zero typing jitter on large lists
  useEffect(() => {
    const t = window.setTimeout(() => setSearchQuery(searchInput), 180);
    return () => window.clearTimeout(t);
  }, [searchInput]);

  const dateBounds = useMemo(() => {
    if (rangePreset === 'TODAY') return { from: selectedDate, to: selectedDate };
    if (rangePreset === 'YESTERDAY') {
      const y = offsetDateISO(selectedDate, -1);
      return { from: y, to: y };
    }
    if (rangePreset === '1W') return { from: offsetDateISO(selectedDate, -6), to: selectedDate };
    if (rangePreset === '1M') return { from: offsetDateISO(selectedDate, -29), to: selectedDate };
    if (rangePreset === 'PREV_M') return getPrevMonthRange(selectedDate);
    if (rangePreset === '3M') return { from: offsetDateISO(selectedDate, -89), to: selectedDate };
    return { from: '2000-01-01', to: '2099-12-31' };
  }, [rangePreset, selectedDate]);

  // Filter active orders by date range, top-nav market (VN/KH), and optional clicked session
  const scopedOrders = useMemo(() => {
    return orders.filter((o) => {
      if (!o || o.status !== 'ACTIVE') return false;
      if (!(o.session in SESSION_CONFIGS)) return false;
      if (o.date < dateBounds.from || o.date > dateBounds.to) return false;
      const mode = getSessionGameMode(o.session);
      if (mode !== activeMarket) return false;
      if (sessionFilter !== 'ALL' && o.session !== sessionFilter) return false;
      return true;
    });
  }, [orders, dateBounds, activeMarket, sessionFilter]);

  // Group orders by date_session and compute exact verified settlement & P&L per session
  const archiveStats = useMemo(() => {
    const byWindow = new Map<string, BatchOrder[]>();
    for (const o of scopedOrders) {
      const key = getWindowKey(o.date, o.session);
      const list = byWindow.get(key) ?? [];
      list.push(o);
      byWindow.set(key, list);
    }

    const sessionRows: SessionAggregateRow[] = [];
    const winners: WinnerRecordRow[] = [];
    const orderWinMap = new Map<string, number>();

    let grandGrossKHR = 0;
    let grandDiscountKHR = 0;
    let grandNetSalesKHR = 0;
    let grandCashKHR = 0;
    let grandCreditKHR = 0;
    let grandPayoutKHR = 0;
    let vnNetSalesKHR = 0;
    let vnPayoutKHR = 0;
    let vnTicketCount = 0;
    let khNetSalesKHR = 0;
    let khPayoutKHR = 0;
    let khTicketCount = 0;

    for (const [key, list] of byWindow.entries()) {
      const sample = list[0];
      const cfg = SESSION_CONFIGS[sample.session];
      const mode = getSessionGameMode(sample.session);
      const winRec = windowResults[key];
      const hasResults = Boolean(
        winRec &&
          (Object.values(winRec.posts ?? {}).some(
            (p) => Boolean(p?.twoDigit?.trim()) || Boolean(p?.threeDigit?.trim())
          ) ||
            Object.values(winRec.regions ?? {}).some((col) =>
              Object.values(col?.tiers ?? {}).some((arr) =>
                (arr ?? []).some((v) => v && v.replace(/\D/g, '').length > 0)
              )
            ))
      );

      let grossKHR = 0;
      let discountKHR = 0;
      let netSalesKHR = 0;
      let cashKHR = 0;
      let creditKHR = 0;
      for (const o of list) {
        grossKHR += o.grossTotalKHR;
        discountKHR += o.discountAmountKHR;
        netSalesKHR += o.netTotalKHR;
        if (o.paymentMode === 'CASH') cashKHR += o.netTotalKHR;
        else creditKHR += Math.max(0, o.netTotalKHR - o.paidAmountKHR);
      }

      let payoutKHR = 0;
      let winnerCount = 0;
      if (winRec && hasResults) {
        try {
          const settled = settleSession(list, winRec, loRuleInput);
          payoutKHR = settled.totalSettlementKHR;
          winnerCount = settled.matchedOrders.length;
          for (const os of settled.matchedOrders) {
            orderWinMap.set(os.order.id, os.totalRebateKHR);
            const matchedSummary = os.matches
              .slice(0, 4)
              .map((m) =>
                m.allocationMode === 'LO' ? `${m.matchedNumber}(Lo)` : `${m.matchedNumber}@${m.post}`
              )
              .join(', ');
            winners.push({
              order: os.order,
              settlement: os,
              gameMode: mode,
              sessionLabel: cfg.windowTimeLabel,
              matchedSummary,
            });
          }
        } catch {
          // isolate any malformed window without breaking archive
        }
      }

      const netProfitKHR = netSalesKHR - payoutKHR;
      sessionRows.push({
        key,
        date: sample.date,
        session: sample.session,
        gameMode: mode,
        sessionLabel: cfg.windowTimeLabel,
        ticketCount: list.length,
        grossKHR,
        discountKHR,
        netSalesKHR,
        cashKHR,
        creditKHR,
        payoutKHR,
        netProfitKHR,
        winnerCount,
        hasResults,
      });

      grandGrossKHR += grossKHR;
      grandDiscountKHR += discountKHR;
      grandNetSalesKHR += netSalesKHR;
      grandCashKHR += cashKHR;
      grandCreditKHR += creditKHR;
      grandPayoutKHR += payoutKHR;
      if (mode === 'VN') {
        vnNetSalesKHR += netSalesKHR;
        vnPayoutKHR += payoutKHR;
        vnTicketCount += list.length;
      } else {
        khNetSalesKHR += netSalesKHR;
        khPayoutKHR += payoutKHR;
        khTicketCount += list.length;
      }
    }

    sessionRows.sort((a, b) => {
      if (b.date !== a.date) return b.date.localeCompare(a.date);
      return a.session.localeCompare(b.session);
    });
    winners.sort((a, b) => b.settlement.totalRebateKHR - a.settlement.totalRebateKHR);

    const grandProfitKHR = grandNetSalesKHR - grandPayoutKHR;
    const payoutRatioPct =
      grandNetSalesKHR > 0 ? Math.round((grandPayoutKHR / grandNetSalesKHR) * 1000) / 10 : 0;
    const vnSharePct =
      grandNetSalesKHR > 0 ? Math.round((vnNetSalesKHR / grandNetSalesKHR) * 100) : 0;
    const khSharePct = grandNetSalesKHR > 0 ? Math.max(0, 100 - vnSharePct) : 0;

    return {
      sessionRows,
      winners,
      orderWinMap,
      grandGrossKHR,
      grandDiscountKHR,
      grandNetSalesKHR,
      grandCashKHR,
      grandCreditKHR,
      grandPayoutKHR,
      grandProfitKHR,
      payoutRatioPct,
      vnNetSalesKHR,
      vnPayoutKHR,
      vnTicketCount,
      khNetSalesKHR,
      khPayoutKHR,
      khTicketCount,
      vnSharePct,
      khSharePct,
    };
  }, [scopedOrders, windowResults, loRuleInput]);

  const filteredWinners = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return archiveStats.winners.filter((w) => {
      if (winnerStatusFilter === 'UNPAID' && w.order.settlementCleared) return false;
      if (winnerStatusFilter === 'PAID' && !w.order.settlementCleared) return false;
      if (!q) return true;
      return (
        w.order.id.toLowerCase().includes(q) ||
        w.order.buyerName.toLowerCase().includes(q) ||
        w.matchedSummary.toLowerCase().includes(q)
      );
    });
  }, [archiveStats.winners, searchQuery, winnerStatusFilter]);

  const filteredTickets = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    const list = !q
      ? scopedOrders
      : scopedOrders.filter(
          (o) =>
            o.id.toLowerCase().includes(q) ||
            o.buyerName.toLowerCase().includes(q) ||
            o.lines.some((l) => l.normalizedCode.toLowerCase().includes(q))
        );
    return list.slice(0, 150);
  }, [scopedOrders, searchQuery]);

  const handlePrintArchiveA4 = async () => {
    await triggerPrint('session-ledger', 'a4');
  };

  const openSessionHardCopyA4 = (date: string, session: SessionId) => {
    const sessionList = orders.filter(
      (o) => o && o.status === 'ACTIVE' && o.date === date && o.session === session
    );
    if (sessionList.length === 0) return;
    setHardCopyTarget({ date, session, orders: sessionList });
  };

  const openCurrentScopedHardCopyA4 = () => {
    if (scopedOrders.length === 0) return;
    const targetSession =
      sessionFilter !== 'ALL'
        ? sessionFilter
        : selectedSession ?? scopedOrders[0].session;
    const targetDate =
      dateBounds.from === dateBounds.to ? dateBounds.from : scopedOrders[0].date;
    setHardCopyTarget({
      date: targetDate,
      session: targetSession,
      orders: scopedOrders,
    });
  };

  const rangeLabelMap: Record<RangePreset, { en: string; km: string }> = {
    TODAY: { en: 'Today', km: 'ថ្ងៃនេះ' },
    YESTERDAY: { en: 'Yesterday', km: 'ម្សិលមិញ' },
    '1W': { en: '1W', km: '១ សប្តាហ៍' },
    '1M': { en: '1M', km: '១ ខែ' },
    PREV_M: { en: 'Prev Month', km: 'ខែមុន' },
    '3M': { en: '3M', km: '៣ ខែ' },
    ALL: { en: 'All', km: 'ទាំងអស់' },
  };

  return (
    <div className="space-y-4">
      {/* 1. Master Filter & Control Bar */}
      <section className="ledger-card rounded-2xl border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-4 sm:p-5 space-y-3.5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-[#0265DC]/10 text-[#0265DC]">
              <ClipboardList className="h-5 w-5" aria-hidden="true" />
            </div>
            <div>
              <h2 className="apple-display km-label text-base sm:text-lg font-bold text-[var(--text-primary)]">
                {bi('Master Ticket Archive & P&L', 'បញ្ជីសរុបសំបុត្រ & ប្រវត្តិចំណេញខាត', lang)}
              </h2>
              <p className="km-label text-xs text-[var(--text-muted)]">
                {dateBounds.from === dateBounds.to
                  ? dateBounds.from
                  : `${dateBounds.from} → ${dateBounds.to}`}{' '}
                · {scopedOrders.length} {bi('tickets', 'សំបុត្រ', lang)} ·{' '}
                {archiveStats.winners.length} {bi('winners', 'អ្នកត្រូវរង្វាន់', lang)}
              </p>
            </div>
          </div>

          <button
            type="button"
            disabled={scopedOrders.length === 0}
            onClick={() => void handlePrintArchiveA4()}
            className="apple-btn-primary km-label h-9 inline-flex items-center gap-1.5 rounded-xl px-3.5 text-xs font-semibold disabled:opacity-50"
          >
            <Printer className="h-3.5 w-3.5" aria-hidden="true" />
            <span>{bi('Print A4', 'ព្រីន A4', lang)}</span>
          </button>
        </div>

        {/* Simplified Filter Row: Date Range Presets only (Market VN/KH follows top navigation) */}
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div
            role="group"
            aria-label={bi('Date range', 'ចន្លោះពេល', lang)}
            className="inline-flex flex-wrap items-center gap-0.5 rounded-xl border border-[var(--border-hairline)] bg-[var(--surface-inset)] p-0.5 text-xs font-semibold"
          >
            {(['TODAY', 'YESTERDAY', '1W', '1M', 'PREV_M', '3M', 'ALL'] as RangePreset[]).map(
              (preset) => (
                <button
                  key={preset}
                  type="button"
                  aria-pressed={rangePreset === preset}
                  onClick={() => setRangePreset(preset)}
                  className={`apple-btn-press km-label h-8 rounded-lg px-2.5 transition-colors whitespace-nowrap ${
                    rangePreset === preset
                      ? 'bg-[var(--bg-surface)] text-[#0265DC] dark:text-blue-300 shadow-xs'
                      : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                  }`}
                >
                  {bi(rangeLabelMap[preset].en, rangeLabelMap[preset].km, lang)}
                </button>
              )
            )}
          </div>

          {sessionFilter !== 'ALL' && (
            <button
              type="button"
              onClick={() => setSessionFilter('ALL')}
              className="km-label inline-flex h-8 items-center gap-1.5 rounded-lg border border-blue-200 dark:border-blue-800/60 bg-blue-50 dark:bg-blue-950/40 px-2.5 text-xs font-semibold text-[#0265DC] dark:text-blue-300"
            >
              <span>{SESSION_CONFIGS[sessionFilter]?.windowTimeLabel}</span>
              <X className="h-3.5 w-3.5" aria-hidden="true" />
            </button>
          )}
        </div>

        {/* 2. Simplified Icon-Led 4-Card KPI Strip (Arial Weight 500 Tabular Numerals) */}
        <div className="bento-stagger grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
          <div className="min-h-[104px] flex flex-col justify-between rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-subtle)] p-3.5">
            <div className="flex items-center justify-between">
              <span className="km-label text-[11px] font-semibold text-[var(--text-muted)]">
                {bi('Total Net Sales', 'លក់សុទ្ធសរុប', lang)}
              </span>
              <span className="flex h-7 w-7 items-center justify-center rounded-lg bg-[#0265DC]/10 text-[#0265DC]">
                <TrendingUp className="h-3.5 w-3.5" aria-hidden="true" />
              </span>
            </div>
            <div className="mt-1 numeric-arial-500 text-xl text-[var(--text-primary)]">
              {formatKHR(archiveStats.grandNetSalesKHR)}
            </div>
            <div className="mt-0.5 numeric-arial-500 text-[11px] text-[var(--text-muted)]">
              {formatUSD(archiveStats.grandNetSalesKHR, rate)} · {scopedOrders.length}{' '}
              {bi('tickets', 'សំបុត្រ', lang)}
            </div>
          </div>

          <div className="min-h-[104px] flex flex-col justify-between rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-subtle)] p-3.5">
            <div className="flex items-center justify-between">
              <span className="km-label text-[11px] font-semibold text-[var(--text-muted)]">
                {bi('Total Win Payout', 'សរុបប្រាក់សងរង្វាន់', lang)}
              </span>
              <span className="flex h-7 w-7 items-center justify-center rounded-lg bg-amber-500/10 text-amber-600 dark:text-amber-400">
                <Trophy className="h-3.5 w-3.5" aria-hidden="true" />
              </span>
            </div>
            <div className="mt-1 numeric-arial-500 text-xl text-[var(--text-primary)]">
              {formatKHR(archiveStats.grandPayoutKHR)}
            </div>
            <div className="mt-0.5 numeric-arial-500 text-[11px] text-[var(--text-muted)]">
              {archiveStats.winners.length} {bi('winners', 'សំបុត្រត្រូវ', lang)} ·{' '}
              {archiveStats.payoutRatioPct}%
            </div>
          </div>

          <div className="min-h-[104px] flex flex-col justify-between rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-subtle)] p-3.5">
            <div className="flex items-center justify-between">
              <span className="km-label text-[11px] font-semibold text-[var(--text-muted)]">
                {bi('Net Gain / Loss', 'ចំណេញ / ខាតសុទ្ធ', lang)}
              </span>
              <span
                className={`flex h-7 w-7 items-center justify-center rounded-lg ${
                  archiveStats.grandProfitKHR >= 0
                    ? 'bg-emerald-500/10 text-emerald-600 dark:text-emerald-400'
                    : 'bg-rose-500/10 text-rose-600 dark:text-rose-400'
                }`}
              >
                <Wallet className="h-3.5 w-3.5" aria-hidden="true" />
              </span>
            </div>
            <div
              className={`mt-1 numeric-arial-500 text-xl ${
                archiveStats.grandProfitKHR >= 0
                  ? 'text-[#0265DC] dark:text-blue-300'
                  : 'text-rose-600 dark:text-rose-400'
              }`}
            >
              {archiveStats.grandProfitKHR >= 0 ? '+' : ''}
              {formatKHR(archiveStats.grandProfitKHR)}
            </div>
            <div className="mt-0.5 numeric-arial-500 text-[11px] text-[var(--text-muted)]">
              {formatUSD(archiveStats.grandProfitKHR, rate)} ·{' '}
              {archiveStats.grandProfitKHR >= 0 ? bi('Gain', 'ចំណេញ', lang) : bi('Loss', 'ខាត', lang)}
            </div>
          </div>

          <div className="min-h-[104px] flex flex-col justify-between rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-subtle)] p-3.5">
            <div className="flex items-center justify-between">
              <span className="km-label text-[11px] font-semibold text-[var(--text-muted)]">
                {bi('Active Sessions', 'វគ្គមានសំបុត្រ', lang)}
              </span>
              <span className="flex h-7 w-7 items-center justify-center rounded-lg bg-slate-500/10 text-slate-600 dark:text-slate-300">
                <Layers className="h-3.5 w-3.5" aria-hidden="true" />
              </span>
            </div>
            <div className="mt-1 numeric-arial-500 text-xl text-[var(--text-primary)]">
              {archiveStats.sessionRows.length}{' '}
              <span className="km-label text-xs font-medium text-[var(--text-muted)]">
                {bi('sessions', 'វគ្គ', lang)} ({activeMarket === 'KH' ? bi('KH', 'ខ្មែរ', lang) : 'VN'})
              </span>
            </div>
            <div className="mt-0.5 numeric-arial-500 text-[11px] text-[var(--text-muted)]">
              {bi('Cash', 'សាច់ប្រាក់', lang)}: {formatCompactKHR(archiveStats.grandCashKHR)} ·{' '}
              {bi('Credit', 'ជំពាក់', lang)}: {formatCompactKHR(archiveStats.grandCreditKHR)}
            </div>
          </div>
        </div>
      </section>

      {/* 3. Interactive Data View Switcher (By Session | Winners | All Tickets) */}
      <section className="ledger-card rounded-2xl border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-4 sm:p-5 space-y-3.5">
        <div className="flex flex-wrap items-center justify-between gap-2.5 border-b border-[var(--border-hairline)] pb-3">
          <div className="inline-flex items-center gap-1 rounded-xl border border-[var(--border-hairline)] bg-[var(--surface-inset)] p-1">
            {(
              [
                {
                  id: 'SESSIONS',
                  label: bi(
                    `By Session (${archiveStats.sessionRows.length})`,
                    `តាមម៉ោងវគ្គ (${archiveStats.sessionRows.length})`,
                    lang
                  ),
                  icon: Calendar,
                },
                {
                  id: 'WINNERS',
                  label: bi(
                    `Winners (${archiveStats.winners.length})`,
                    `អ្នកត្រូវរង្វាន់ (${archiveStats.winners.length})`,
                    lang
                  ),
                  icon: Trophy,
                },
                {
                  id: 'TICKETS',
                  label: bi(
                    `All Tickets (${scopedOrders.length})`,
                    `សំបុត្រទាំងអស់ (${scopedOrders.length})`,
                    lang
                  ),
                  icon: Receipt,
                },
              ] as const
            ).map((tab) => {
              const Icon = tab.icon;
              const active = viewTab === tab.id;
              return (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setViewTab(tab.id)}
                  className={`apple-btn-press km-label h-8 inline-flex items-center gap-1.5 rounded-lg px-3 text-xs font-semibold transition-all ${
                    active
                      ? 'bg-[#0265DC] text-white shadow-xs'
                      : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                  }`}
                >
                  <Icon className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                  <span>{tab.label}</span>
                </button>
              );
            })}
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {viewTab !== 'SESSIONS' && (
              <>
                {viewTab === 'WINNERS' && archiveStats.winners.length > 0 && (
                  <div className="inline-flex rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-subtle)] p-0.5">
                    {(
                      [
                        { id: 'ALL' as const, en: 'All', km: 'ទាំងអស់' },
                        { id: 'UNPAID' as const, en: 'Unpaid', km: 'មិនទាន់បើក' },
                        { id: 'PAID' as const, en: 'Paid', km: 'ទូទាត់រួច' },
                      ] as const
                    ).map((chip) => (
                      <button
                        key={chip.id}
                        type="button"
                        onClick={() => setWinnerStatusFilter(chip.id)}
                        className={`km-label h-7 rounded-md px-2.5 text-[11px] font-semibold transition-colors ${
                          winnerStatusFilter === chip.id
                            ? 'bg-[var(--bg-surface)] text-[#0265DC] shadow-xs'
                            : 'text-[var(--text-secondary)]'
                        }`}
                      >
                        {bi(chip.en, chip.km, lang)}
                      </button>
                    ))}
                  </div>
                )}
                <div className="relative">
                  <Search
                    className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-[var(--text-muted)]"
                    aria-hidden="true"
                  />
                  <input
                    type="text"
                    value={searchInput}
                    onChange={(e) => setSearchInput(e.target.value)}
                    placeholder={bi('Search ticket, buyer, #...', 'ស្វែងរកសំបុត្រ អតិថិជន ឬលេខ...', lang)}
                    className="h-9 w-48 sm:w-52 rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-subtle)] pl-8 pr-2.5 text-xs text-[var(--text-primary)] focus:border-[#0265DC] focus:outline-none"
                  />
                </div>
              </>
            )}

            <button
              type="button"
              disabled={scopedOrders.length === 0}
              onClick={openCurrentScopedHardCopyA4}
              title={bi('Print All Tickets A4 (Hard Copy)', 'ព្រីនបញ្ជីសំបុត្រសរុប A4 (Hard Copy)', lang)}
              className="apple-btn-secondary-pill km-label h-9 inline-flex items-center gap-1.5 rounded-xl px-3 text-xs font-semibold disabled:opacity-50"
            >
              <Printer className="h-3.5 w-3.5 text-[#0265DC]" aria-hidden="true" />
              <span>{bi('Print Tickets A4', 'ព្រីនសំបុត្រ A4', lang)}</span>
            </button>
          </div>
        </div>

        {/* TAB A: Per-Session P&L Breakdown */}
        {viewTab === 'SESSIONS' && (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[720px] text-left text-xs">
              <thead>
                <tr className="km-label border-b border-[var(--border-hairline)] text-[11px] font-semibold uppercase tracking-wider text-[var(--text-muted)]">
                  <th className="py-2 pr-3">{bi('Date & Session', 'ថ្ងៃ និងម៉ោងវគ្គ', lang)}</th>
                  <th className="py-2 px-2 text-right">{bi('Tickets', 'សំបុត្រ', lang)}</th>
                  <th className="py-2 px-2 text-right">{bi('Net Sales', 'លក់សុទ្ធ', lang)}</th>
                  <th className="py-2 px-2 text-right">{bi('Win Payout', 'សងរង្វាន់', lang)}</th>
                  <th className="py-2 px-2 text-right">{bi('Gain / Loss', 'ចំណេញ / ខាត', lang)}</th>
                  <th className="py-2 px-2 text-right">{bi('Winners', 'ត្រូវ', lang)}</th>
                  <th className="py-2 pl-2 text-right">{bi('Print A4', 'ព្រីន A4', lang)}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[var(--border-hairline)]">
                {archiveStats.sessionRows.length === 0 ? (
                  <tr>
                    <td colSpan={7} className="km-label py-10 text-center text-[var(--text-muted)]">
                      {bi('No ticket records found for this filter.', 'គ្មានទិន្នន័យសំបុត្រសម្រាប់ចន្លោះនេះទេ។', lang)}
                    </td>
                  </tr>
                ) : (
                  archiveStats.sessionRows.map((row) => (
                    <tr
                      key={row.key}
                      onClick={() => {
                        setSessionFilter(row.session);
                        setViewTab('TICKETS');
                      }}
                      className="cursor-pointer hover:bg-[var(--bg-subtle)] transition-colors"
                    >
                      <td className="py-2.5 pr-3 whitespace-nowrap">
                        <div className="flex items-center gap-2">
                          <span
                            className={`rounded px-1.5 py-0.5 text-[10px] font-bold ${
                              row.gameMode === 'KH'
                                ? 'bg-red-50 text-red-700 dark:bg-red-950/50 dark:text-red-300'
                                : 'bg-blue-50 text-[#0265DC] dark:bg-blue-950/50 dark:text-blue-300'
                            }`}
                          >
                            {row.gameMode}
                          </span>
                          <span className="lottery-digits font-bold text-[var(--text-primary)]">
                            {row.date} · {row.sessionLabel}
                          </span>
                        </div>
                      </td>
                      <td className="py-2.5 px-2 text-right lottery-digits font-semibold text-[var(--text-secondary)]">
                        {row.ticketCount}
                      </td>
                      <td className="py-2.5 px-2 text-right lottery-digits font-bold text-[var(--text-primary)]">
                        {formatKHR(row.netSalesKHR)}
                      </td>
                      <td className="py-2.5 px-2 text-right lottery-digits font-bold text-[var(--text-secondary)]">
                        {row.hasResults ? formatKHR(row.payoutKHR) : '—'}
                      </td>
                      <td
                        className={`py-2.5 px-2 text-right lottery-digits font-extrabold ${
                          !row.hasResults
                            ? 'text-[var(--text-muted)]'
                            : row.netProfitKHR >= 0
                              ? 'text-[#0265DC] dark:text-blue-300'
                              : 'text-rose-600 dark:text-rose-400'
                        }`}
                      >
                        {row.hasResults
                          ? `${row.netProfitKHR >= 0 ? '+' : ''}${formatKHR(row.netProfitKHR)}`
                          : '—'}
                      </td>
                      <td className="py-2.5 px-2 text-right lottery-digits font-bold">
                        {row.winnerCount > 0 ? (
                          <span className="inline-flex items-center gap-1 rounded-full bg-blue-50 dark:bg-blue-950/50 px-2 py-0.5 text-[11px] text-[#0265DC] dark:text-blue-300">
                            <Trophy className="h-3 w-3" aria-hidden="true" />
                            {row.winnerCount}
                          </span>
                        ) : (
                          <span className="text-[var(--text-muted)]">0</span>
                        )}
                      </td>
                      <td
                        className="py-2.5 pl-2 text-right whitespace-nowrap"
                        onClick={(e) => e.stopPropagation()}
                      >
                        <button
                          type="button"
                          onClick={() => openSessionHardCopyA4(row.date, row.session)}
                          title={bi('Print all tickets in this session (A4 Hard Copy)', 'ព្រីនសំបុត្រទាំងអស់ក្នុងវគ្គនេះ (A4 Hard Copy)', lang)}
                          className="apple-btn-press inline-flex h-8 items-center gap-1 rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-subtle)] px-2.5 text-[11px] font-semibold text-[var(--text-primary)] hover:border-[#0265DC] hover:text-[#0265DC]"
                        >
                          <Printer className="h-3.5 w-3.5" aria-hidden="true" />
                          <span className="hidden sm:inline">A4</span>
                        </button>
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        )}

        {/* TAB B: Winning Tickets Tracker with Sticky Header, Net Delta & 1-Tap Settle Action */}
        {viewTab === 'WINNERS' && (
          <div className="max-h-[460px] overflow-auto rounded-xl border border-[var(--border-hairline)]">
            <table className="w-full min-w-[760px] text-left text-xs">
              <thead className="sticky top-0 z-10 bg-[var(--bg-subtle)]">
                <tr className="km-label border-b border-[var(--border-hairline)] text-[11px] font-semibold uppercase tracking-wider text-[var(--text-muted)]">
                  <th className="py-2.5 pl-3 pr-3">{bi('Ticket & Time', 'សំបុត្រ និងម៉ោង', lang)}</th>
                  <th className="py-2.5 px-2">{bi('Customer', 'អតិថិជន', lang)}</th>
                  <th className="py-2.5 px-2">{bi('Winning Numbers', 'លេខត្រូវ', lang)}</th>
                  <th className="py-2.5 px-2 text-right">{bi('Ticket Net', 'តម្លៃសំបុត្រ', lang)}</th>
                  <th className="py-2.5 px-2 text-right">{bi('Win Payout', 'ប្រាក់ត្រូវសង', lang)}</th>
                  <th className="py-2.5 px-2 text-right">{bi('Net Delta', 'ចំណេញ/ខាត', lang)}</th>
                  <th className="py-2.5 pl-2 pr-3 text-right">{bi('Status / Action', 'ស្ថានភាព / សកម្មភាព', lang)}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[var(--border-hairline)]">
                {filteredWinners.length === 0 ? (
                  <tr>
                    <td colSpan={7} className="km-label py-10 text-center text-[var(--text-muted)]">
                      {bi('No winning tickets found in this range.', 'មិនមានសំបុត្រត្រូវរង្វាន់ក្នុងចន្លោះនេះទេ។', lang)}
                    </td>
                  </tr>
                ) : (
                  filteredWinners.map((w) => {
                    const deltaKHR = w.order.netTotalKHR - w.settlement.totalRebateKHR;
                    return (
                      <tr
                        key={w.order.id}
                        onClick={() => onViewInvoice(w.order)}
                        className="cursor-pointer hover:bg-[var(--bg-subtle)]/80 transition-colors"
                      >
                        <td className="py-2.5 pl-3 pr-3 whitespace-nowrap">
                          <div className="numeric-arial-500 text-[13px] text-[var(--text-primary)]">
                            #{w.order.id}
                          </div>
                          <div className="numeric-arial-500 text-[10.5px] text-[var(--text-muted)]">
                            {w.order.date} · {w.gameMode} {w.sessionLabel}
                          </div>
                        </td>
                        <td className="py-2.5 px-2 km-label font-medium text-[var(--text-primary)]">
                          {w.order.buyerName.split('·')[0]?.trim() || w.order.buyerName}
                        </td>
                        <td className="py-2.5 px-2">
                          <span className="numeric-arial-500 inline-flex rounded-md bg-blue-50 dark:bg-blue-950/50 px-2 py-0.5 text-xs text-[#0265DC] dark:text-blue-300">
                            {w.matchedSummary}
                          </span>
                        </td>
                        <td className="py-2.5 px-2 text-right numeric-arial-500 text-[var(--text-secondary)]">
                          {formatKHR(w.order.netTotalKHR)}
                        </td>
                        <td className="py-2.5 px-2 text-right numeric-arial-500 text-[13px] text-[var(--text-primary)]">
                          {formatKHR(w.settlement.totalRebateKHR)}
                        </td>
                        <td
                          className={`py-2.5 px-2 text-right numeric-arial-500 ${
                            deltaKHR >= 0
                              ? 'text-emerald-600 dark:text-emerald-400'
                              : 'text-rose-600 dark:text-rose-400'
                          }`}
                        >
                          {deltaKHR >= 0 ? '+' : ''}
                          {formatKHR(deltaKHR)}
                        </td>
                        <td
                          className="py-2.5 pl-2 pr-3 text-right whitespace-nowrap"
                          onClick={(e) => e.stopPropagation()}
                        >
                          <div className="inline-flex items-center justify-end gap-1.5">
                            {w.order.settlementCleared ? (
                              <span className="km-label inline-flex h-8 items-center gap-1 rounded-lg bg-emerald-50 dark:bg-emerald-950/40 px-2.5 text-[11px] font-semibold text-emerald-700 dark:text-emerald-300">
                                <CheckCircle2 className="h-3.5 w-3.5" aria-hidden="true" />
                                {bi('Paid', 'ទូទាត់រួច', lang)}
                              </span>
                            ) : onMarkInvoiceClaimed ? (
                              <button
                                type="button"
                                onClick={() => onMarkInvoiceClaimed(w.order.id)}
                                className="apple-btn-press km-label h-9 inline-flex items-center gap-1 rounded-lg bg-[#0D9488] hover:bg-[#0F766E] px-2.5 text-[11px] font-semibold text-white"
                              >
                                <BadgeCheck className="h-3.5 w-3.5" aria-hidden="true" />
                                <span>{bi('Settle', 'ទូទាត់', lang)}</span>
                              </button>
                            ) : (
                              <span className="km-label inline-flex rounded-full bg-blue-50 dark:bg-blue-950/50 px-2 py-0.5 text-[10.5px] font-semibold text-[#0265DC] dark:text-blue-300">
                                {bi('Unclaimed', 'មិនទាន់បើក', lang)}
                              </span>
                            )}
                            <button
                              type="button"
                              onClick={() => onViewInvoice(w.order)}
                              aria-label={bi('View ticket', 'មើលសំបុត្រ', lang)}
                              className="apple-btn-press h-9 w-9 inline-flex items-center justify-center rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-surface)] text-[var(--text-secondary)] hover:border-[#0265DC] hover:text-[#0265DC]"
                            >
                              <Eye className="h-3.5 w-3.5" aria-hidden="true" />
                            </button>
                          </div>
                        </td>
                      </tr>
                    );
                  })
                )}
              </tbody>
              {filteredWinners.length > 0 && (
                <tfoot className="sticky bottom-0 z-10 border-t-2 border-[var(--border-strong)] bg-[var(--bg-subtle)]">
                  <tr className="numeric-arial-500 text-xs">
                    <td colSpan={3} className="km-label py-2.5 pl-3 font-semibold text-[var(--text-primary)]">
                      {bi('Winners Subtotal', 'សរុបអ្នកត្រូវរង្វាន់', lang)} ({filteredWinners.length})
                    </td>
                    <td className="py-2.5 px-2 text-right text-[var(--text-secondary)]">
                      {formatKHR(filteredWinners.reduce((s, w) => s + w.order.netTotalKHR, 0))}
                    </td>
                    <td className="py-2.5 px-2 text-right text-[var(--text-primary)]">
                      {formatKHR(filteredWinners.reduce((s, w) => s + w.settlement.totalRebateKHR, 0))}
                    </td>
                    <td colSpan={2} />
                  </tr>
                </tfoot>
              )}
            </table>
          </div>
        )}

        {/* TAB C: Master All Tickets Table with Sticky Header & Sticky Grand Totals Footer */}
        {viewTab === 'TICKETS' && (
          <div className="max-h-[460px] overflow-auto rounded-xl border border-[var(--border-hairline)]">
            <table className="w-full min-w-[700px] text-left text-xs">
              <thead className="sticky top-0 z-10 bg-[var(--bg-subtle)]">
                <tr className="km-label border-b border-[var(--border-hairline)] text-[11px] font-semibold uppercase tracking-wider text-[var(--text-muted)]">
                  <th className="py-2.5 pl-3 pr-3">{bi('Ticket & Session', 'សំបុត្រ និងម៉ោង', lang)}</th>
                  <th className="py-2.5 px-2">{bi('Customer', 'អតិថិជន', lang)}</th>
                  <th className="py-2.5 px-2">{bi('Lines', 'ជួរ', lang)}</th>
                  <th className="py-2.5 px-2 text-right">{bi('Net Total', 'សរុបសុទ្ធ', lang)}</th>
                  <th className="py-2.5 px-2 text-right">{bi('Win Payout', 'ត្រូវរង្វាន់', lang)}</th>
                  <th className="py-2.5 pl-2 pr-3 text-right">{bi('Net Delta', 'ចំណេញ/ខាត', lang)}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[var(--border-hairline)]">
                {filteredTickets.map((o) => {
                  const winKHR = archiveStats.orderWinMap.get(o.id) ?? 0;
                  const deltaKHR = o.netTotalKHR - winKHR;
                  const cfg = SESSION_CONFIGS[o.session];
                  return (
                    <tr
                      key={o.id}
                      onClick={() => onViewInvoice(o)}
                      className="cursor-pointer hover:bg-[var(--bg-subtle)]/80 transition-colors"
                    >
                      <td className="py-2.5 pl-3 pr-3 whitespace-nowrap">
                        <div className="numeric-arial-500 text-[13px] text-[var(--text-primary)]">
                          #{o.id}
                        </div>
                        <div className="numeric-arial-500 text-[10.5px] text-[var(--text-muted)]">
                          {o.date} · {getSessionGameMode(o.session)} {cfg.windowTimeLabel}
                        </div>
                      </td>
                      <td className="py-2.5 px-2 km-label font-medium text-[var(--text-primary)]">
                        {o.buyerName.split('·')[0]?.trim() || o.buyerName}
                      </td>
                      <td className="py-2.5 px-2 numeric-arial-500 text-[var(--text-secondary)]">
                        {o.lines.length} {bi('lines', 'ជួរ', lang)} · {o.totalExpandedEntries}
                      </td>
                      <td className="py-2.5 px-2 text-right numeric-arial-500 text-[var(--text-primary)]">
                        {formatKHR(o.netTotalKHR)}
                      </td>
                      <td className="py-2.5 px-2 text-right numeric-arial-500">
                        {winKHR > 0 ? (
                          <span className="text-[#0265DC] dark:text-blue-300">
                            ✓ {formatKHR(winKHR)}
                          </span>
                        ) : (
                          <span className="text-[var(--text-muted)]">—</span>
                        )}
                      </td>
                      <td
                        className={`py-2.5 pl-2 pr-3 text-right numeric-arial-500 ${
                          deltaKHR >= 0
                            ? 'text-emerald-600 dark:text-emerald-400'
                            : 'text-rose-600 dark:text-rose-400'
                        }`}
                      >
                        {deltaKHR >= 0 ? '+' : ''}
                        {formatKHR(deltaKHR)}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
              <tfoot className="sticky bottom-0 z-10 border-t-2 border-[var(--border-strong)] bg-[var(--bg-subtle)]">
                <tr className="numeric-arial-500 text-xs">
                  <td colSpan={3} className="km-label py-2.5 pl-3 font-semibold text-[var(--text-primary)]">
                    {bi('Grand Total', 'សរុបរួម', lang)} ({scopedOrders.length} {bi('tickets', 'សំបុត្រ', lang)})
                  </td>
                  <td className="py-2.5 px-2 text-right text-[var(--text-primary)]">
                    {formatKHR(archiveStats.grandNetSalesKHR)}
                  </td>
                  <td className="py-2.5 px-2 text-right text-[var(--text-primary)]">
                    {formatKHR(archiveStats.grandPayoutKHR)}
                  </td>
                  <td
                    className={`py-2.5 pl-2 pr-3 text-right ${
                      archiveStats.grandProfitKHR >= 0
                        ? 'text-[#0265DC] dark:text-blue-300'
                        : 'text-rose-600 dark:text-rose-400'
                    }`}
                  >
                    {archiveStats.grandProfitKHR >= 0 ? '+' : ''}
                    {formatKHR(archiveStats.grandProfitKHR)}
                  </td>
                </tr>
              </tfoot>
            </table>
          </div>
        )}
      </section>

      {/* Dedicated A4 Print Hard-Copy Portal — mounted whenever scopedOrders exist so window.print() never races React state */}
      <PrintPortal active={scopedOrders.length > 0} target="session-ledger" preset="a4">
        <div className="text-black bg-white p-2 space-y-4">
          <div className="border-b-2 border-black pb-2 flex items-baseline justify-between">
            <div>
              <h1 className="km-label text-base font-extrabold">
                {bi('Master Archive & P&L Hard Copy', 'របាយការណ៍សរុបសំបុត្រ & ចំណេញខាត (A4)', lang)}
              </h1>
              <div className="lottery-digits text-xs">
                {settings.hostName} · {dateBounds.from} → {dateBounds.to} · {activeMarket}
              </div>
            </div>
            <div className="lottery-digits text-xs font-bold text-right">
              <div>{scopedOrders.length} Tickets · {archiveStats.winners.length} Winners</div>
            </div>
          </div>

          {/* Grand Total Summary Box */}
          <div className="grid grid-cols-4 gap-2 border-2 border-black p-2.5 text-xs lottery-digits">
            <div>
              <div className="km-label text-[10px]">{bi('Net Sales', 'លក់សុទ្ធសរុប', lang)}</div>
              <strong className="text-sm">{formatKHR(archiveStats.grandNetSalesKHR)}</strong>
            </div>
            <div>
              <div className="km-label text-[10px]">{bi('Total Payout', 'សរុបសងរង្វាន់', lang)}</div>
              <strong className="text-sm">{formatKHR(archiveStats.grandPayoutKHR)}</strong>
            </div>
            <div>
              <div className="km-label text-[10px]">{bi('Net Gain / Loss', 'ចំណេញ / ខាតសុទ្ធ', lang)}</div>
              <strong className="text-sm">
                {archiveStats.grandProfitKHR >= 0 ? '+' : ''}
                {formatKHR(archiveStats.grandProfitKHR)}
              </strong>
            </div>
            <div>
              <div className="km-label text-[10px]">VN / KH</div>
              <strong>
                {formatCompactKHR(archiveStats.vnNetSalesKHR)} / {formatCompactKHR(archiveStats.khNetSalesKHR)}
              </strong>
            </div>
          </div>

          {/* Session P&L Table */}
          <div>
            <h2 className="km-label text-xs font-extrabold uppercase mb-1">
              {bi('Session Breakdown', 'សង្ខេបតាមម៉ោងវគ្គ', lang)}
            </h2>
            <table className="w-full border-collapse text-[11px] lottery-digits">
              <thead>
                <tr className="border-b border-black text-left">
                  <th className="py-1">Date · Session</th>
                  <th className="py-1 text-right">Tickets</th>
                  <th className="py-1 text-right">Net Sales</th>
                  <th className="py-1 text-right">Win Payout</th>
                  <th className="py-1 text-right">Gain / Loss</th>
                </tr>
              </thead>
              <tbody>
                {archiveStats.sessionRows.map((r) => (
                  <tr key={r.key} className="border-b border-slate-300">
                    <td className="py-1">
                      {r.date} · {r.gameMode} {r.sessionLabel}
                    </td>
                    <td className="py-1 text-right">{r.ticketCount}</td>
                    <td className="py-1 text-right">{formatKHR(r.netSalesKHR)}</td>
                    <td className="py-1 text-right">{formatKHR(r.payoutKHR)}</td>
                    <td className="py-1 text-right font-bold">
                      {r.netProfitKHR >= 0 ? '+' : ''}
                      {formatKHR(r.netProfitKHR)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          {/* Winners Table */}
          {archiveStats.winners.length > 0 && (
            <div style={{ breakInside: 'avoid' }}>
              <h2 className="km-label text-xs font-extrabold uppercase mb-1">
                {bi('Winning Tickets', 'បញ្ជីសំបុត្រត្រូវរង្វាន់', lang)} ({archiveStats.winners.length})
              </h2>
              <table className="w-full border-collapse text-[11px] lottery-digits">
                <thead>
                  <tr className="border-b border-black text-left">
                    <th className="py-1">Ticket</th>
                    <th className="py-1">Customer</th>
                    <th className="py-1">Matched</th>
                    <th className="py-1 text-right">Payout</th>
                  </tr>
                </thead>
                <tbody>
                  {archiveStats.winners.map((w) => (
                    <tr key={w.order.id} className="border-b border-slate-300">
                      <td className="py-1">
                        #{w.order.id} ({w.order.date} {w.sessionLabel})
                      </td>
                      <td className="py-1 km-label">{w.order.buyerName.split('·')[0]?.trim()}</td>
                      <td className="py-1 font-bold">{w.matchedSummary}</td>
                      <td className="py-1 text-right font-bold">
                        {formatKHR(w.settlement.totalRebateKHR)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      </PrintPortal>

      {/* Per-Session & Scoped Hard Copy A4 Modal (exact 2-col ticket grid with auto win highlighting) */}
      {hardCopyTarget && (
        <AllTicketsA4PrintModal
          isOpen={Boolean(hardCopyTarget)}
          onClose={() => setHardCopyTarget(null)}
          selectedDate={hardCopyTarget.date}
          selectedSession={hardCopyTarget.session}
          orders={hardCopyTarget.orders}
          windowResult={windowResults[getWindowKey(hardCopyTarget.date, hardCopyTarget.session)]}
          settings={settings}
        />
      )}
    </div>
  );
};
