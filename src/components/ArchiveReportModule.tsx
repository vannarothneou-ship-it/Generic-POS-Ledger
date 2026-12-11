import React, { useMemo, useState } from 'react';
import {
  Calendar,
  CheckCircle2,
  ClipboardList,
  Printer,
  Receipt,
  Search,
  Trophy,
} from 'lucide-react';
import {
  AppSettings,
  BatchOrder,
  getSessionGameMode,
  KH_NEW_SESSIONS,
  OrderSettlement,
  SESSION_CONFIGS,
  SessionId,
  VN_ALL_SESSIONS,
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

type GameFilter = 'ALL' | 'VN' | 'KH';
type RangePreset = 'TODAY' | 'YESTERDAY' | '1W' | '1M' | 'PREV_M' | '3M' | 'ALL';
type ArchiveViewTab = 'SESSIONS' | 'WINNERS' | 'TICKETS';

interface ArchiveReportModuleProps {
  selectedDate: string;
  orders: BatchOrder[];
  windowResults: Record<string, WindowReferenceRecord>;
  settings: AppSettings;
  onViewInvoice: (order: BatchOrder) => void;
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
  orders,
  windowResults,
  settings,
  onViewInvoice,
}) => {
  const lang = settings.languageMode;
  const rate = settings.exchangeRateKHRPerUSD;
  const loRuleInput = settings.loRuleBySession ?? settings.loRuleConfig;

  const [gameFilter, setGameFilter] = useState<GameFilter>('ALL');
  const [rangePreset, setRangePreset] = useState<RangePreset>('TODAY');
  const [sessionFilter, setSessionFilter] = useState<SessionId | 'ALL'>('ALL');
  const [viewTab, setViewTab] = useState<ArchiveViewTab>('SESSIONS');
  const [searchQuery, setSearchQuery] = useState('');
  const [printActive, setPrintActive] = useState(false);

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

  const availableSessionsForFilter = useMemo<SessionId[]>(() => {
    if (gameFilter === 'VN') return [...VN_ALL_SESSIONS];
    if (gameFilter === 'KH') return [...KH_NEW_SESSIONS];
    return [...VN_ALL_SESSIONS, ...KH_NEW_SESSIONS];
  }, [gameFilter]);

  // Filter active orders by date range, game mode (VN/KH/ALL), and session
  const scopedOrders = useMemo(() => {
    return orders.filter((o) => {
      if (!o || o.status !== 'ACTIVE') return false;
      if (!(o.session in SESSION_CONFIGS)) return false;
      if (o.date < dateBounds.from || o.date > dateBounds.to) return false;
      const mode = getSessionGameMode(o.session);
      if (gameFilter !== 'ALL' && mode !== gameFilter) return false;
      if (sessionFilter !== 'ALL' && o.session !== sessionFilter) return false;
      return true;
    });
  }, [orders, dateBounds, gameFilter, sessionFilter]);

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
    let khNetSalesKHR = 0;
    let khPayoutKHR = 0;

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
      } else {
        khNetSalesKHR += netSalesKHR;
        khPayoutKHR += payoutKHR;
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
      khNetSalesKHR,
      khPayoutKHR,
      vnSharePct,
      khSharePct,
    };
  }, [scopedOrders, windowResults, loRuleInput]);

  const filteredWinners = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return archiveStats.winners;
    return archiveStats.winners.filter(
      (w) =>
        w.order.id.toLowerCase().includes(q) ||
        w.order.buyerName.toLowerCase().includes(q) ||
        w.matchedSummary.toLowerCase().includes(q)
    );
  }, [archiveStats.winners, searchQuery]);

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
    setPrintActive(true);
    try {
      await triggerPrint('invoice', 'a4');
    } finally {
      setPrintActive(false);
    }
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
            <span>{bi('Print A4 Report', 'ព្រីនរបាយការណ៍ A4', lang)}</span>
          </button>
        </div>

        {/* Filter Row: VN/KH Toggle + Date Range Pills + Session Selector */}
        <div className="flex flex-wrap items-center gap-2">
          {/* Game Mode: ALL | VN | KH */}
          <div
            role="group"
            aria-label={bi('Game mode filter', 'ច្រោះប្រភេទឆ្នោត', lang)}
            className="inline-flex items-center rounded-xl border border-[var(--border-hairline)] bg-[var(--surface-inset)] p-0.5 text-xs font-bold"
          >
            {(
              [
                { id: 'ALL', label: bi('VN + KH', 'VN + ខ្មែរ', lang) },
                { id: 'VN', label: 'VN' },
                { id: 'KH', label: bi('KH', 'ខ្មែរ', lang) },
              ] as const
            ).map((g) => (
              <button
                key={g.id}
                type="button"
                aria-pressed={gameFilter === g.id}
                onClick={() => {
                  setGameFilter(g.id);
                  setSessionFilter('ALL');
                }}
                className={`apple-btn-press km-label h-8 rounded-lg px-3 transition-colors ${
                  gameFilter === g.id
                    ? g.id === 'KH'
                      ? 'bg-[#DC2626] text-white shadow-xs'
                      : 'bg-[#0265DC] text-white shadow-xs'
                    : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                }`}
              >
                {g.label}
              </button>
            ))}
          </div>

          {/* Date Range Presets */}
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

          {/* Specific Time Session Dropdown */}
          <select
            aria-label={bi('Filter by time session', 'ច្រោះតាមម៉ោងវគ្គ', lang)}
            value={sessionFilter}
            onChange={(e) => setSessionFilter(e.target.value as SessionId | 'ALL')}
            className="km-label lottery-digits h-9 rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-subtle)] px-3 text-xs font-semibold text-[var(--text-primary)] focus:border-[#0265DC] focus:outline-none"
          >
            <option value="ALL">{bi('All Time Sessions', 'គ្រប់ម៉ោងវគ្គទាំងអស់', lang)}</option>
            {availableSessionsForFilter.map((sId) => (
              <option key={sId} value={sId}>
                {getSessionGameMode(sId)} · {SESSION_CONFIGS[sId].windowTimeLabel}
              </option>
            ))}
          </select>
        </div>

        {/* 2. Executive KPI Strip + VN vs KH Split Bar */}
        <div className="bento-stagger grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
          <div className="rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-subtle)] p-3.5">
            <div className="km-label text-[11px] font-semibold text-[var(--text-muted)]">
              {bi('Total Net Sales', 'លក់សុទ្ធសរុប', lang)}
            </div>
            <div className="mt-1 lottery-digits text-xl font-extrabold text-[var(--text-primary)]">
              {formatKHR(archiveStats.grandNetSalesKHR)}
            </div>
            <div className="mt-0.5 lottery-digits text-[11px] text-[var(--text-muted)]">
              {formatUSD(archiveStats.grandNetSalesKHR, rate)} · {scopedOrders.length}{' '}
              {bi('tickets', 'សំបុត្រ', lang)}
            </div>
          </div>

          <div className="rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-subtle)] p-3.5">
            <div className="km-label text-[11px] font-semibold text-[var(--text-muted)]">
              {bi('Total Win Payout', 'សរុបប្រាក់សងរង្វាន់', lang)}
            </div>
            <div className="mt-1 lottery-digits text-xl font-extrabold text-[var(--text-primary)]">
              {formatKHR(archiveStats.grandPayoutKHR)}
            </div>
            <div className="mt-0.5 lottery-digits text-[11px] text-[var(--text-muted)]">
              {archiveStats.winners.length} {bi('winning tickets', 'សំបុត្រត្រូវ', lang)} ·{' '}
              {archiveStats.payoutRatioPct}%
            </div>
          </div>

          <div className="rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-subtle)] p-3.5">
            <div className="km-label text-[11px] font-semibold text-[var(--text-muted)]">
              {bi('Net Gain / Loss', 'ចំណេញ / ខាតសុទ្ធ', lang)}
            </div>
            <div
              className={`mt-1 lottery-digits text-xl font-extrabold ${
                archiveStats.grandProfitKHR >= 0
                  ? 'text-[#0265DC] dark:text-blue-300'
                  : 'text-rose-600 dark:text-rose-400'
              }`}
            >
              {archiveStats.grandProfitKHR >= 0 ? '+' : ''}
              {formatKHR(archiveStats.grandProfitKHR)}
            </div>
            <div className="mt-0.5 lottery-digits text-[11px] text-[var(--text-muted)]">
              {formatUSD(archiveStats.grandProfitKHR, rate)} ·{' '}
              {archiveStats.grandProfitKHR >= 0 ? bi('Gain', 'ចំណេញ', lang) : bi('Loss', 'ខាត', lang)}
            </div>
          </div>

          {/* VN vs KH Volume Share Infographic */}
          <div className="rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-subtle)] p-3.5 flex flex-col justify-between">
            <div className="flex items-center justify-between text-[11px] font-semibold text-[var(--text-muted)]">
              <span className="km-label">{bi('VN vs KH Split', 'សមាមាត្រ VN / ខ្មែរ', lang)}</span>
              <span className="lottery-digits">
                VN {archiveStats.vnSharePct}% · KH {archiveStats.khSharePct}%
              </span>
            </div>
            <div className="my-2 flex h-2.5 w-full overflow-hidden rounded-full bg-slate-200 dark:bg-slate-800 gap-0.5">
              {archiveStats.vnSharePct > 0 && (
                <div
                  className="h-full bg-[#0265DC] rounded-l-full transition-all duration-300"
                  style={{ width: `${archiveStats.vnSharePct}%` }}
                />
              )}
              {archiveStats.khSharePct > 0 && (
                <div
                  className="h-full bg-slate-500 rounded-r-full transition-all duration-300"
                  style={{ width: `${archiveStats.khSharePct}%` }}
                />
              )}
            </div>
            <div className="flex items-center justify-between lottery-digits text-[11px] text-[var(--text-secondary)]">
              <span>VN: {formatCompactKHR(archiveStats.vnNetSalesKHR)}</span>
              <span>KH: {formatCompactKHR(archiveStats.khNetSalesKHR)}</span>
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

          {viewTab !== 'SESSIONS' && (
            <div className="relative">
              <Search
                className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-[var(--text-muted)]"
                aria-hidden="true"
              />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder={bi('Search ticket, buyer, #...', 'ស្វែងរកសំបុត្រ អតិថិជន ឬលេខ...', lang)}
                className="h-8 w-52 rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-subtle)] pl-8 pr-2.5 text-xs text-[var(--text-primary)] focus:border-[#0265DC] focus:outline-none"
              />
            </div>
          )}
        </div>

        {/* TAB A: Per-Session P&L Breakdown */}
        {viewTab === 'SESSIONS' && (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[680px] text-left text-xs">
              <thead>
                <tr className="km-label border-b border-[var(--border-hairline)] text-[11px] font-semibold uppercase tracking-wider text-[var(--text-muted)]">
                  <th className="py-2 pr-3">{bi('Date & Session', 'ថ្ងៃ និងម៉ោងវគ្គ', lang)}</th>
                  <th className="py-2 px-2 text-right">{bi('Tickets', 'សំបុត្រ', lang)}</th>
                  <th className="py-2 px-2 text-right">{bi('Net Sales', 'លក់សុទ្ធ', lang)}</th>
                  <th className="py-2 px-2 text-right">{bi('Win Payout', 'សងរង្វាន់', lang)}</th>
                  <th className="py-2 px-2 text-right">{bi('Gain / Loss', 'ចំណេញ / ខាត', lang)}</th>
                  <th className="py-2 pl-2 text-right">{bi('Winners', 'ត្រូវ', lang)}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[var(--border-hairline)]">
                {archiveStats.sessionRows.length === 0 ? (
                  <tr>
                    <td colSpan={6} className="km-label py-10 text-center text-[var(--text-muted)]">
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
                      <td className="py-2.5 pl-2 text-right lottery-digits font-bold">
                        {row.winnerCount > 0 ? (
                          <span className="inline-flex items-center gap-1 rounded-full bg-blue-50 dark:bg-blue-950/50 px-2 py-0.5 text-[11px] text-[#0265DC] dark:text-blue-300">
                            <Trophy className="h-3 w-3" aria-hidden="true" />
                            {row.winnerCount}
                          </span>
                        ) : (
                          <span className="text-[var(--text-muted)]">0</span>
                        )}
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        )}

        {/* TAB B: Winning Tickets Tracker */}
        {viewTab === 'WINNERS' && (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[680px] text-left text-xs">
              <thead>
                <tr className="km-label border-b border-[var(--border-hairline)] text-[11px] font-semibold uppercase tracking-wider text-[var(--text-muted)]">
                  <th className="py-2 pr-3">{bi('Ticket & Time', 'សំបុត្រ និងម៉ោង', lang)}</th>
                  <th className="py-2 px-2">{bi('Customer', 'អតិថិជន', lang)}</th>
                  <th className="py-2 px-2">{bi('Winning Numbers', 'លេខត្រូវ', lang)}</th>
                  <th className="py-2 px-2 text-right">{bi('Ticket Net', 'តម្លៃសំបុត្រ', lang)}</th>
                  <th className="py-2 px-2 text-right">{bi('Win Payout', 'ប្រាក់ត្រូវសង', lang)}</th>
                  <th className="py-2 pl-2 text-right">{bi('Status', 'ស្ថានភាព', lang)}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[var(--border-hairline)]">
                {filteredWinners.length === 0 ? (
                  <tr>
                    <td colSpan={6} className="km-label py-10 text-center text-[var(--text-muted)]">
                      {bi('No winning tickets found in this range.', 'មិនមានសំបុត្រត្រូវរង្វាន់ក្នុងចន្លោះនេះទេ។', lang)}
                    </td>
                  </tr>
                ) : (
                  filteredWinners.map((w) => (
                    <tr
                      key={w.order.id}
                      onClick={() => onViewInvoice(w.order)}
                      className="cursor-pointer hover:bg-[var(--bg-subtle)] transition-colors"
                    >
                      <td className="py-2.5 pr-3 whitespace-nowrap">
                        <div className="lottery-digits font-bold text-[var(--text-primary)]">
                          #{w.order.id}
                        </div>
                        <div className="lottery-digits text-[10.5px] text-[var(--text-muted)]">
                          {w.order.date} · {w.gameMode} {w.sessionLabel}
                        </div>
                      </td>
                      <td className="py-2.5 px-2 km-label font-semibold text-[var(--text-primary)]">
                        {w.order.buyerName.split('·')[0]?.trim() || w.order.buyerName}
                      </td>
                      <td className="py-2.5 px-2 lottery-digits font-bold text-[#0265DC] dark:text-blue-300">
                        {w.matchedSummary}
                      </td>
                      <td className="py-2.5 px-2 text-right lottery-digits text-[var(--text-secondary)]">
                        {formatKHR(w.order.netTotalKHR)}
                      </td>
                      <td className="py-2.5 px-2 text-right lottery-digits font-extrabold text-[var(--text-primary)]">
                        {formatKHR(w.settlement.totalRebateKHR)}
                      </td>
                      <td className="py-2.5 pl-2 text-right whitespace-nowrap">
                        {w.order.settlementCleared ? (
                          <span className="km-label inline-flex items-center gap-1 rounded-full bg-slate-100 dark:bg-slate-800 px-2 py-0.5 text-[10.5px] font-bold text-[var(--text-secondary)]">
                            <CheckCircle2 className="h-3 w-3 text-[#0265DC]" aria-hidden="true" />
                            {bi('Claimed', 'បើករួច', lang)}
                          </span>
                        ) : (
                          <span className="km-label inline-flex rounded-full bg-blue-50 dark:bg-blue-950/50 px-2 py-0.5 text-[10.5px] font-bold text-[#0265DC] dark:text-blue-300">
                            {bi('Unclaimed', 'មិនទាន់បើក', lang)}
                          </span>
                        )}
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        )}

        {/* TAB C: Master All Tickets Table */}
        {viewTab === 'TICKETS' && (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[680px] text-left text-xs">
              <thead>
                <tr className="km-label border-b border-[var(--border-hairline)] text-[11px] font-semibold uppercase tracking-wider text-[var(--text-muted)]">
                  <th className="py-2 pr-3">{bi('Ticket & Session', 'សំបុត្រ និងម៉ោង', lang)}</th>
                  <th className="py-2 px-2">{bi('Customer', 'អតិថិជន', lang)}</th>
                  <th className="py-2 px-2">{bi('Lines', 'ជួរ', lang)}</th>
                  <th className="py-2 px-2 text-right">{bi('Net Total', 'សរុបសុទ្ធ', lang)}</th>
                  <th className="py-2 pl-2 text-right">{bi('Win Payout', 'ត្រូវរង្វាន់', lang)}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[var(--border-hairline)]">
                {filteredTickets.map((o) => {
                  const winKHR = archiveStats.orderWinMap.get(o.id) ?? 0;
                  const cfg = SESSION_CONFIGS[o.session];
                  return (
                    <tr
                      key={o.id}
                      onClick={() => onViewInvoice(o)}
                      className="cursor-pointer hover:bg-[var(--bg-subtle)] transition-colors"
                    >
                      <td className="py-2.5 pr-3 whitespace-nowrap">
                        <div className="lottery-digits font-bold text-[var(--text-primary)]">
                          #{o.id}
                        </div>
                        <div className="lottery-digits text-[10.5px] text-[var(--text-muted)]">
                          {o.date} · {getSessionGameMode(o.session)} {cfg.windowTimeLabel}
                        </div>
                      </td>
                      <td className="py-2.5 px-2 km-label font-semibold text-[var(--text-primary)]">
                        {o.buyerName.split('·')[0]?.trim() || o.buyerName}
                      </td>
                      <td className="py-2.5 px-2 lottery-digits text-[var(--text-secondary)]">
                        {o.lines.length} {bi('lines', 'ជួរ', lang)} · {o.totalExpandedEntries}
                      </td>
                      <td className="py-2.5 px-2 text-right lottery-digits font-bold text-[var(--text-primary)]">
                        {formatKHR(o.netTotalKHR)}
                      </td>
                      <td className="py-2.5 pl-2 text-right lottery-digits font-extrabold">
                        {winKHR > 0 ? (
                          <span className="text-[#0265DC] dark:text-blue-300">
                            ✓ {formatKHR(winKHR)}
                          </span>
                        ) : (
                          <span className="text-[var(--text-muted)]">—</span>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {/* Dedicated A4 Print Hard-Copy Portal */}
      <PrintPortal active={printActive} target="invoice" preset="a4">
        <div className="text-black bg-white p-2 space-y-4">
          <div className="border-b-2 border-black pb-2 flex items-baseline justify-between">
            <div>
              <h1 className="km-label text-base font-extrabold">
                {bi('Master Archive & P&L Hard Copy', 'របាយការណ៍សរុបសំបុត្រ & ចំណេញខាត (A4)', lang)}
              </h1>
              <div className="lottery-digits text-xs">
                {settings.hostName} · {dateBounds.from} → {dateBounds.to} · {gameFilter}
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
    </div>
  );
};
