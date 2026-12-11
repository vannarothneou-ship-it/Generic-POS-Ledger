import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  BadgeCheck,
  Calendar,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  ClipboardList,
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
  ALL_SESSIONS,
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
import { AccessibleModal } from './AccessibleModal';
import { PrintPortal } from './PrintPortal';
import { AllTicketsA4PrintModal } from './pos/AllTicketsA4PrintModal';

type RangePreset = '1D' | '7D' | '1M' | '3M' | '6M' | '1Y' | 'ALL';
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

  const [rangePreset, setRangePreset] = useState<RangePreset>('7D');
  const [sessionFilter, setSessionFilter] = useState<SessionId | 'ALL'>('ALL');
  const [viewTab, setViewTab] = useState<ArchiveViewTab>('SESSIONS');
  const [searchInput, setSearchInput] = useState('');
  const [searchQuery, setSearchQuery] = useState('');
  const [winnerStatusFilter, setWinnerStatusFilter] = useState<'ALL' | 'UNPAID' | 'PAID'>('ALL');
  const [showAllRows, setShowAllRows] = useState(false);
  const [summaryPrintOpen, setSummaryPrintOpen] = useState(false);
  const [hardCopyTarget, setHardCopyTarget] = useState<{
    date: string;
    session: SessionId;
    orders: BatchOrder[];
  } | null>(null);

  const DEFAULT_VISIBLE_CARDS = 6;

  // Follow top-navigation market (VN/KH) AND time session switches automatically
  const activeMarket: 'VN' | 'KH' = selectedSession ? getSessionGameMode(selectedSession) : 'VN';
  const prevMarketRef = useRef<'VN' | 'KH'>(activeMarket);
  const prevSessionRef = useRef<SessionId | undefined>(selectedSession);
  useEffect(() => {
    if (prevMarketRef.current !== activeMarket) {
      prevMarketRef.current = activeMarket;
      prevSessionRef.current = selectedSession;
      setSessionFilter('ALL');
      setShowAllRows(false);
      return;
    }
    if (selectedSession && prevSessionRef.current !== selectedSession) {
      prevSessionRef.current = selectedSession;
      setSessionFilter(selectedSession);
      setShowAllRows(false);
    }
  }, [activeMarket, selectedSession]);

  useEffect(() => {
    setShowAllRows(false);
  }, [viewTab, rangePreset, sessionFilter]);

  // 180ms debounced search for zero typing jitter on large lists
  useEffect(() => {
    const t = window.setTimeout(() => setSearchQuery(searchInput), 180);
    return () => window.clearTimeout(t);
  }, [searchInput]);

  const dateBounds = useMemo(() => {
    if (rangePreset === '1D') return { from: selectedDate, to: selectedDate };
    if (rangePreset === '7D') return { from: offsetDateISO(selectedDate, -6), to: selectedDate };
    if (rangePreset === '1M') return { from: offsetDateISO(selectedDate, -29), to: selectedDate };
    if (rangePreset === '3M') return { from: offsetDateISO(selectedDate, -89), to: selectedDate };
    if (rangePreset === '6M') return { from: offsetDateISO(selectedDate, -179), to: selectedDate };
    if (rangePreset === '1Y') return { from: offsetDateISO(selectedDate, -364), to: selectedDate };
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
      return ALL_SESSIONS.indexOf(a.session) - ALL_SESSIONS.indexOf(b.session);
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

  const rangeLabelMap: Record<RangePreset, { en: string; km: string }> = {
    '1D': { en: '1D', km: 'ថ្ងៃនេះ' },
    '7D': { en: '7D', km: '7D' },
    '1M': { en: '1M', km: '1M' },
    '3M': { en: '3M', km: '3M' },
    '6M': { en: '6M', km: '6M' },
    '1Y': { en: '1Y', km: '1Y' },
    ALL: { en: 'ALL', km: 'ALL' },
  };

  return (
    <div className="space-y-4">
      {/* 1. Master Executive Header + Standard Timeframe Switch + 4-Card KPI Strip */}
      <section className="ledger-card rounded-2xl border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-4 sm:p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-[#0265DC]/10 text-[#0265DC]">
              <ClipboardList className="h-5 w-5" aria-hidden="true" />
            </div>
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-2">
                <h2 className="apple-display km-label text-base sm:text-lg font-bold text-[var(--text-primary)] truncate">
                  {bi('Master Ticket Archive & P&L', 'បញ្ជីសរុបសំបុត្រ & ប្រវត្តិចំណេញខាត', lang)}
                </h2>
                {sessionFilter !== 'ALL' && (
                  <button
                    type="button"
                    onClick={() => setSessionFilter('ALL')}
                    className="km-label inline-flex h-6 items-center gap-1 rounded-full border border-blue-200 dark:border-blue-800/60 bg-blue-50 dark:bg-blue-950/40 px-2 text-[11px] font-semibold text-[#0265DC] dark:text-blue-300"
                  >
                    <span>{SESSION_CONFIGS[sessionFilter]?.windowTimeLabel}</span>
                    <X className="h-3 w-3" aria-hidden="true" />
                  </button>
                )}
              </div>
              <p className="km-label numeric-arial-500 text-xs text-[var(--text-muted)]">
                {dateBounds.from === dateBounds.to
                  ? dateBounds.from
                  : `${dateBounds.from} → ${dateBounds.to}`}{' '}
                · {scopedOrders.length} {bi('tickets', 'សំបុត្រ', lang)} ·{' '}
                {archiveStats.winners.length} {bi('winners', 'អ្នកត្រូវរង្វាន់', lang)}
              </p>
            </div>
          </div>

          {/* Standard Timeframe Toggle (1D · 7D · 1M · 3M · 6M · 1Y · ALL) + Print A4 */}
          <div className="flex flex-wrap items-center gap-2">
            <div
              role="group"
              aria-label={bi('Date range', 'ចន្លោះពេល', lang)}
              className="inline-flex items-center gap-0.5 rounded-xl border border-[var(--border-hairline)] bg-[var(--surface-inset)] p-0.5 text-xs"
            >
              {(['1D', '7D', '1M', '3M', '6M', '1Y', 'ALL'] as RangePreset[]).map((preset) => (
                <button
                  key={preset}
                  type="button"
                  aria-pressed={rangePreset === preset}
                  onClick={() => setRangePreset(preset)}
                  className={`apple-btn-press numeric-arial-500 h-8 rounded-lg px-2.5 text-[12px] transition-colors whitespace-nowrap ${
                    rangePreset === preset
                      ? 'bg-[var(--bg-surface)] text-[#0265DC] dark:text-blue-300 shadow-xs font-semibold'
                      : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                  }`}
                >
                  {bi(rangeLabelMap[preset].en, rangeLabelMap[preset].km, lang)}
                </button>
              ))}
            </div>

            <button
              type="button"
              disabled={scopedOrders.length === 0}
              onClick={() => setSummaryPrintOpen(true)}
              className="apple-btn-primary km-label h-9 inline-flex items-center gap-1.5 rounded-xl px-3.5 text-xs font-semibold disabled:opacity-50"
            >
              <Printer className="h-3.5 w-3.5" aria-hidden="true" />
              <span>{bi('Print A4', 'ព្រីន A4', lang)}</span>
            </button>
          </div>
        </div>

        {/* 2. Elevated Editorial 4-Card KPI Strip (Bold Tabular Numerals, 2x2 Mobile/Tablet, 4-col Desktop) */}
        <div className="bento-stagger grid grid-cols-2 gap-2.5 sm:gap-3 lg:grid-cols-4">
          <div className="min-h-[100px] sm:min-h-[112px] flex flex-col justify-between rounded-2xl border border-[var(--border-hairline)] bg-[var(--bg-subtle)]/75 p-3 sm:p-4 transition-colors hover:border-[var(--border-strong)]">
            <div className="flex items-center justify-between gap-1.5">
              <span className="km-label text-[11px] sm:text-xs font-medium text-[var(--text-muted)] truncate">
                {bi('Total Net Sales', 'លក់សុទ្ធសរុប', lang)}
              </span>
              <span className="flex h-6 w-6 sm:h-7 sm:w-7 shrink-0 items-center justify-center rounded-lg bg-[#0265DC]/10 text-[#0265DC]">
                <TrendingUp className="h-3.5 w-3.5" aria-hidden="true" />
              </span>
            </div>
            <div className="mt-1 font-mono-digits text-lg sm:text-2xl font-bold tracking-tight text-[var(--text-primary)] truncate">
              {formatKHR(archiveStats.grandNetSalesKHR)}
            </div>
            <div className="mt-1 flex items-center justify-between gap-1 font-mono-digits text-[11px] text-[var(--text-muted)]">
              <span className="truncate">{formatUSD(archiveStats.grandNetSalesKHR, rate)}</span>
              <span className="km-label shrink-0 rounded-md bg-[var(--bg-surface)] px-1.5 py-0.5 text-[10px] font-semibold text-[var(--text-secondary)]">
                {scopedOrders.length} {bi('tkt', 'សំបុត្រ', lang)}
              </span>
            </div>
          </div>

          <div className="min-h-[100px] sm:min-h-[112px] flex flex-col justify-between rounded-2xl border border-[var(--border-hairline)] bg-[var(--bg-subtle)]/75 p-3 sm:p-4 transition-colors hover:border-[var(--border-strong)]">
            <div className="flex items-center justify-between gap-1.5">
              <span className="km-label text-[11px] sm:text-xs font-medium text-[var(--text-muted)] truncate">
                {bi('Total Win Payout', 'សរុបប្រាក់សងរង្វាន់', lang)}
              </span>
              <span className="flex h-6 w-6 sm:h-7 sm:w-7 shrink-0 items-center justify-center rounded-lg bg-amber-500/12 text-amber-600 dark:text-amber-400">
                <Trophy className="h-3.5 w-3.5" aria-hidden="true" />
              </span>
            </div>
            <div className="mt-1 font-mono-digits text-lg sm:text-2xl font-bold tracking-tight text-[var(--text-primary)] truncate">
              {formatKHR(archiveStats.grandPayoutKHR)}
            </div>
            <div className="mt-1 flex items-center justify-between gap-1 font-mono-digits text-[11px] text-[var(--text-muted)]">
              <span className="truncate">
                {archiveStats.winners.length} {bi('won', 'ត្រូវ', lang)}
              </span>
              <span
                className={`shrink-0 rounded-md px-1.5 py-0.5 text-[10px] font-semibold ${
                  archiveStats.payoutRatioPct > 100
                    ? 'bg-rose-50 text-rose-700 dark:bg-rose-950/50 dark:text-rose-300'
                    : 'bg-amber-50 text-amber-700 dark:bg-amber-950/40 dark:text-amber-300'
                }`}
              >
                {archiveStats.payoutRatioPct}%
              </span>
            </div>
          </div>

          <div className="min-h-[100px] sm:min-h-[112px] flex flex-col justify-between rounded-2xl border border-[var(--border-hairline)] bg-[var(--bg-subtle)]/75 p-3 sm:p-4 transition-colors hover:border-[var(--border-strong)]">
            <div className="flex items-center justify-between gap-1.5">
              <span className="km-label text-[11px] sm:text-xs font-medium text-[var(--text-muted)] truncate">
                {bi('Net Gain / Loss', 'ចំណេញ / ខាតសុទ្ធ', lang)}
              </span>
              <span
                className={`flex h-6 w-6 sm:h-7 sm:w-7 shrink-0 items-center justify-center rounded-lg ${
                  archiveStats.grandProfitKHR >= 0
                    ? 'bg-emerald-500/12 text-emerald-600 dark:text-emerald-400'
                    : 'bg-rose-500/12 text-rose-600 dark:text-rose-400'
                }`}
              >
                <Wallet className="h-3.5 w-3.5" aria-hidden="true" />
              </span>
            </div>
            <div
              className={`mt-1 font-mono-digits text-lg sm:text-2xl font-bold tracking-tight truncate ${
                archiveStats.grandProfitKHR >= 0
                  ? 'text-[#0265DC] dark:text-blue-300'
                  : 'text-rose-600 dark:text-rose-400'
              }`}
            >
              {archiveStats.grandProfitKHR >= 0 ? '+' : ''}
              {formatKHR(archiveStats.grandProfitKHR)}
            </div>
            <div className="mt-1 flex items-center justify-between gap-1 font-mono-digits text-[11px] text-[var(--text-muted)]">
              <span className="truncate">{formatUSD(archiveStats.grandProfitKHR, rate)}</span>
              <span
                className={`km-label shrink-0 rounded-md px-1.5 py-0.5 text-[10px] font-semibold ${
                  archiveStats.grandProfitKHR >= 0
                    ? 'bg-emerald-50 text-emerald-700 dark:bg-emerald-950/40 dark:text-emerald-300'
                    : 'bg-rose-50 text-rose-700 dark:bg-rose-950/40 dark:text-rose-300'
                }`}
              >
                {archiveStats.grandProfitKHR >= 0 ? bi('Gain', 'ចំណេញ', lang) : bi('Loss', 'ខាត', lang)}
              </span>
            </div>
          </div>

          <div className="min-h-[100px] sm:min-h-[112px] flex flex-col justify-between rounded-2xl border border-[var(--border-hairline)] bg-[var(--bg-subtle)]/75 p-3 sm:p-4 transition-colors hover:border-[var(--border-strong)]">
            <div className="flex items-center justify-between gap-1.5">
              <span className="km-label text-[11px] sm:text-xs font-medium text-[var(--text-muted)] truncate">
                {bi('Active Sessions', 'វគ្គមានសំបុត្រ', lang)}
              </span>
              <span className="flex h-6 w-6 sm:h-7 sm:w-7 shrink-0 items-center justify-center rounded-lg bg-slate-500/12 text-slate-600 dark:text-slate-300">
                <Layers className="h-3.5 w-3.5" aria-hidden="true" />
              </span>
            </div>
            <div className="mt-1 flex items-baseline gap-1.5">
              <span className="font-mono-digits text-lg sm:text-2xl font-bold tracking-tight text-[var(--text-primary)]">
                {archiveStats.sessionRows.length}
              </span>
              <span className="km-label text-[11px] sm:text-xs font-medium text-[var(--text-muted)] truncate">
                {bi('sessions', 'វគ្គ', lang)} ({activeMarket === 'KH' ? bi('KH', 'ខ្មែរ', lang) : 'VN'})
              </span>
            </div>
            <div className="mt-1 flex items-center justify-between gap-1 font-mono-digits text-[10.5px] sm:text-[11px] text-[var(--text-muted)]">
              <span className="truncate">
                {bi('Cash', 'សាច់ប្រាក់', lang)}: {formatCompactKHR(archiveStats.grandCashKHR)}
              </span>
              <span className="truncate">
                {bi('Credit', 'ជំពាក់', lang)}: {formatCompactKHR(archiveStats.grandCreditKHR)}
              </span>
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
            {/* Quick Session Scope Toggle: Selected Session vs All Sessions */}
            {selectedSession && (
              <div className="inline-flex rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-subtle)] p-0.5">
                <button
                  type="button"
                  onClick={() => setSessionFilter('ALL')}
                  className={`km-label h-7 rounded-md px-2.5 text-[11px] font-semibold transition-colors ${
                    sessionFilter === 'ALL'
                      ? 'bg-[var(--bg-surface)] text-[#0265DC] shadow-xs'
                      : 'text-[var(--text-secondary)]'
                  }`}
                >
                  {bi('All', 'គ្រប់វគ្គ', lang)}
                </button>
                <button
                  type="button"
                  onClick={() => setSessionFilter(selectedSession)}
                  className={`km-label font-mono-digits h-7 rounded-md px-2.5 text-[11px] font-semibold transition-colors ${
                    sessionFilter === selectedSession
                      ? 'bg-[var(--bg-surface)] text-[#0265DC] shadow-xs'
                      : 'text-[var(--text-secondary)]'
                  }`}
                >
                  {SESSION_CONFIGS[selectedSession]?.windowTimeLabel}
                </button>
              </div>
            )}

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
          </div>
        </div>

        {/* TAB A: Per-Session P&L Rows (Unified Sleek Responsive Layout across Mobile, Tablet & Desktop) */}
        {viewTab === 'SESSIONS' && (
          <div className="space-y-3">
            {archiveStats.sessionRows.length === 0 ? (
              <div className="km-label py-10 text-center text-xs text-[var(--text-muted)]">
                {bi('No ticket records found for this filter.', 'គ្មានទិន្នន័យសំបុត្រសម្រាប់ចន្លោះនេះទេ។', lang)}
              </div>
            ) : (
              <>
                <div className="space-y-2">
                  {(showAllRows
                    ? archiveStats.sessionRows
                    : archiveStats.sessionRows.slice(0, DEFAULT_VISIBLE_CARDS)
                  ).map((row) => {
                    const accentBorder = !row.hasResults
                      ? 'border-l-slate-300 dark:border-l-slate-600'
                      : row.netProfitKHR >= 0
                        ? 'border-l-[#0265DC]'
                        : 'border-l-rose-500';
                    return (
                      <div
                        key={row.key}
                        onClick={() => {
                          setSessionFilter(row.session);
                          setViewTab('TICKETS');
                        }}
                        className={`rounded-xl border border-[var(--border-hairline)] border-l-[3px] ${accentBorder} bg-[var(--bg-subtle)]/50 px-3 py-2.5 sm:px-4 sm:py-3 hover:border-[var(--border-strong)] hover:bg-[var(--bg-subtle)] active:scale-[0.995] transition-all cursor-pointer flex flex-col gap-2 md:flex-row md:items-center md:gap-4`}
                      >
                        {/* Left: Session Identity (+ Mobile Action Buttons) */}
                        <div className="flex items-center justify-between gap-2 md:w-[240px] lg:w-[260px] shrink-0">
                          <div className="flex items-center gap-2 min-w-0">
                            <span
                              className={`shrink-0 rounded-md px-1.5 py-0.5 text-[10px] font-bold ${
                                row.gameMode === 'KH'
                                  ? 'bg-red-50 text-red-700 dark:bg-red-950/50 dark:text-red-300'
                                  : 'bg-blue-50 text-[#0265DC] dark:bg-blue-950/50 dark:text-blue-300'
                              }`}
                            >
                              {row.gameMode}
                            </span>
                            <div className="min-w-0">
                              <div className="flex items-center gap-1.5">
                                <span className="font-mono-digits text-sm sm:text-[15px] font-bold text-[var(--text-primary)] whitespace-nowrap">
                                  {row.sessionLabel}
                                </span>
                                <span className="font-mono-digits inline-flex items-center gap-0.5 rounded-md bg-[var(--bg-surface)] border border-[var(--border-hairline)] px-1.5 py-0.5 text-[10.5px] font-semibold text-[var(--text-secondary)]">
                                  <Receipt className="h-2.5 w-2.5 text-[var(--text-muted)]" aria-hidden="true" />
                                  {row.ticketCount}
                                </span>
                              </div>
                              <div className="font-mono-digits text-[11px] text-[var(--text-muted)] leading-tight">
                                {row.date}
                              </div>
                            </div>
                          </div>

                          {/* Mobile-only compact actions */}
                          <div
                            className="flex md:hidden items-center gap-1.5 shrink-0"
                            onClick={(e) => e.stopPropagation()}
                          >
                            {row.winnerCount > 0 && (
                              <span className="font-mono-digits inline-flex h-7 items-center gap-1 rounded-lg bg-blue-50 dark:bg-blue-950/50 px-2 text-[11px] font-bold text-[#0265DC] dark:text-blue-300">
                                <Trophy className="h-3 w-3" aria-hidden="true" />
                                {row.winnerCount}
                              </span>
                            )}
                            <button
                              type="button"
                              onClick={() => openSessionHardCopyA4(row.date, row.session)}
                              aria-label={bi('Print A4', 'ព្រីន A4', lang)}
                              className="apple-btn-press inline-flex h-8 items-center gap-1 rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-2.5 text-xs font-semibold text-[var(--text-primary)] hover:border-[#0265DC] hover:text-[#0265DC]"
                            >
                              <Printer className="h-3.5 w-3.5" aria-hidden="true" />
                              <span>A4</span>
                            </button>
                          </div>
                        </div>

                        {/* Middle: Crisp 3-Column Metrics Strip */}
                        <div className="grid grid-cols-3 gap-2 flex-1 rounded-lg bg-[var(--bg-surface)]/80 md:bg-transparent px-2.5 py-2 md:p-0 border border-[var(--border-hairline)] md:border-0">
                          <div className="min-w-0">
                            <div className="km-label text-[10px] sm:text-[10.5px] font-medium text-[var(--text-muted)] truncate">
                              {bi('Net Sales', 'លក់សុទ្ធ', lang)}
                            </div>
                            <div className="font-mono-digits text-[13px] sm:text-[15px] font-bold text-[var(--text-primary)] truncate">
                              {formatKHR(row.netSalesKHR)}
                            </div>
                          </div>

                          <div className="min-w-0 md:text-right">
                            <div className="km-label text-[10px] sm:text-[10.5px] font-medium text-[var(--text-muted)] truncate">
                              {bi('Payout', 'សងរង្វាន់', lang)}
                            </div>
                            <div className="font-mono-digits text-[13px] sm:text-[15px] font-bold text-[var(--text-secondary)] truncate">
                              {row.hasResults ? formatKHR(row.payoutKHR) : '—'}
                            </div>
                          </div>

                          <div className="min-w-0 text-right">
                            <div className="km-label text-[10px] sm:text-[10.5px] font-medium text-[var(--text-muted)] truncate">
                              {bi('Gain / Loss', 'ចំណេញ/ខាត', lang)}
                            </div>
                            {row.hasResults ? (
                              <div
                                className={`font-mono-digits text-[13px] sm:text-[15px] font-bold truncate ${
                                  row.netProfitKHR >= 0
                                    ? 'text-[#0265DC] dark:text-blue-300'
                                    : 'text-rose-600 dark:text-rose-400'
                                }`}
                              >
                                {row.netProfitKHR >= 0 ? '+' : ''}
                                {formatKHR(row.netProfitKHR)}
                              </div>
                            ) : (
                              <div className="inline-flex items-center justify-end">
                                <span className="km-label inline-flex rounded-md bg-slate-100 dark:bg-slate-800 px-1.5 py-0.5 text-[10px] font-semibold text-[var(--text-muted)]">
                                  {bi('Pending', 'រង់ចាំលទ្ធផល', lang)}
                                </span>
                              </div>
                            )}
                          </div>
                        </div>

                        {/* Right: Desktop/Tablet Actions */}
                        <div
                          className="hidden md:flex items-center justify-end gap-1.5 w-[116px] shrink-0"
                          onClick={(e) => e.stopPropagation()}
                        >
                          {row.winnerCount > 0 && (
                            <span className="font-mono-digits inline-flex h-8 items-center gap-1 rounded-lg bg-blue-50 dark:bg-blue-950/50 px-2 text-xs font-bold text-[#0265DC] dark:text-blue-300">
                              <Trophy className="h-3.5 w-3.5" aria-hidden="true" />
                              {row.winnerCount}
                            </span>
                          )}
                          <button
                            type="button"
                            onClick={() => openSessionHardCopyA4(row.date, row.session)}
                            aria-label={bi('Print A4', 'ព្រីន A4', lang)}
                            className="apple-btn-press inline-flex h-8 items-center gap-1 rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-2.5 text-xs font-semibold text-[var(--text-primary)] hover:border-[#0265DC] hover:text-[#0265DC]"
                          >
                            <Printer className="h-3.5 w-3.5" aria-hidden="true" />
                            <span>A4</span>
                          </button>
                        </div>
                      </div>
                    );
                  })}
                </div>

                {archiveStats.sessionRows.length > DEFAULT_VISIBLE_CARDS && (
                  <div className="flex justify-center pt-1">
                    <button
                      type="button"
                      onClick={() => setShowAllRows((v) => !v)}
                      className="apple-btn-secondary-pill km-label inline-flex h-9 items-center gap-1.5 rounded-xl px-4 text-xs font-semibold"
                    >
                      {showAllRows ? (
                        <>
                          <ChevronUp className="h-3.5 w-3.5" aria-hidden="true" />
                          <span>{bi('Show less', 'បង្ហាញតិច', lang)}</span>
                        </>
                      ) : (
                        <>
                          <ChevronDown className="h-3.5 w-3.5" aria-hidden="true" />
                          <span>
                            {bi(
                              `Show all ${archiveStats.sessionRows.length} sessions`,
                              `បង្ហាញវគ្គទាំងអស់ (${archiveStats.sessionRows.length})`,
                              lang
                            )}
                          </span>
                        </>
                      )}
                    </button>
                  </div>
                )}

                {/* Unified Grand Total Bar */}
                <div className="rounded-xl border border-[var(--border-strong)] bg-[var(--bg-subtle)] px-4 py-3 flex flex-wrap items-center justify-between gap-2">
                  <div className="km-label text-xs font-bold text-[var(--text-primary)]">
                    {bi('Grand Total', 'សរុបរួម', lang)} ({archiveStats.sessionRows.length}{' '}
                    {bi('sessions', 'វគ្គ', lang)} · {scopedOrders.length} {bi('tkt', 'សំបុត្រ', lang)})
                  </div>
                  <div className="flex flex-wrap items-center gap-3 font-mono-digits text-xs sm:text-sm font-bold">
                    <span className="text-[var(--text-primary)]">{formatKHR(archiveStats.grandNetSalesKHR)}</span>
                    <span className="text-[var(--text-muted)]">·</span>
                    <span className="text-[var(--text-secondary)]">{formatKHR(archiveStats.grandPayoutKHR)}</span>
                    <span className="text-[var(--text-muted)]">·</span>
                    <span
                      className={
                        archiveStats.grandProfitKHR >= 0
                          ? 'text-[#0265DC] dark:text-blue-300'
                          : 'text-rose-600 dark:text-rose-400'
                      }
                    >
                      {archiveStats.grandProfitKHR >= 0 ? '+' : ''}
                      {formatKHR(archiveStats.grandProfitKHR)}
                    </span>
                  </div>
                </div>
              </>
            )}
          </div>
        )}

        {/* TAB B: Winning Tickets Cards (Unified Responsive Card Grid across Mobile, Tablet & Desktop) */}
        {viewTab === 'WINNERS' && (
          <div className="space-y-3">
            {filteredWinners.length === 0 ? (
              <div className="km-label py-10 text-center text-xs text-[var(--text-muted)]">
                {bi('No winning tickets found in this range.', 'មិនមានសំបុត្រត្រូវរង្វាន់ក្នុងចន្លោះនេះទេ។', lang)}
              </div>
            ) : (
              <>
                <div className="grid grid-cols-1 gap-2.5 sm:gap-3 lg:grid-cols-2">
                  {(showAllRows
                    ? filteredWinners
                    : filteredWinners.slice(0, DEFAULT_VISIBLE_CARDS)
                  ).map((w) => (
                    <div
                      key={w.order.id}
                      onClick={() => onViewInvoice(w.order)}
                      className="rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-subtle)]/55 p-3.5 hover:border-[var(--border-strong)] hover:bg-[var(--bg-subtle)] active:scale-[0.99] transition-all cursor-pointer space-y-2.5"
                    >
                      <div className="flex items-start justify-between gap-2">
                        <div className="min-w-0">
                          <div className="font-mono-digits text-sm font-bold text-[var(--text-primary)]">
                            #{w.order.id}
                          </div>
                          <div className="km-label text-[11px] text-[var(--text-muted)] truncate">
                            {w.order.buyerName.split('·')[0]?.trim() || w.order.buyerName} · {w.order.date} · {w.sessionLabel}
                          </div>
                        </div>
                        <div onClick={(e) => e.stopPropagation()} className="shrink-0">
                          {w.order.settlementCleared ? (
                            <span className="km-label inline-flex h-8 items-center gap-1 rounded-lg bg-emerald-50 dark:bg-emerald-950/40 px-2.5 text-[11px] font-semibold text-emerald-700 dark:text-emerald-300">
                              <CheckCircle2 className="h-3.5 w-3.5" aria-hidden="true" />
                              {bi('Paid', 'ទូទាត់រួច', lang)}
                            </span>
                          ) : onMarkInvoiceClaimed ? (
                            <button
                              type="button"
                              onClick={() => onMarkInvoiceClaimed(w.order.id)}
                              className="apple-btn-press km-label h-8 inline-flex items-center gap-1 rounded-lg bg-[#0D9488] hover:bg-[#0F766E] px-2.5 text-[11px] font-semibold text-white"
                            >
                              <BadgeCheck className="h-3.5 w-3.5" aria-hidden="true" />
                              <span>{bi('Settle', 'ទូទាត់', lang)}</span>
                            </button>
                          ) : null}
                        </div>
                      </div>

                      <div className="flex flex-wrap items-center justify-between gap-2 border-t border-[var(--border-hairline)] pt-2">
                        <span className="font-mono-digits inline-flex rounded-md bg-blue-50 dark:bg-blue-950/50 px-2 py-0.5 text-xs font-bold text-[#0265DC] dark:text-blue-300">
                          {w.matchedSummary}
                        </span>
                        <div className="font-mono-digits text-right">
                          <span className="text-[11px] text-[var(--text-muted)] mr-1.5">
                            {formatKHR(w.order.netTotalKHR)} →
                          </span>
                          <span className="text-sm font-bold text-emerald-700 dark:text-emerald-300">
                            {formatKHR(w.settlement.totalRebateKHR)}
                          </span>
                        </div>
                      </div>
                    </div>
                  ))}
                </div>

                {filteredWinners.length > DEFAULT_VISIBLE_CARDS && (
                  <div className="flex justify-center pt-1">
                    <button
                      type="button"
                      onClick={() => setShowAllRows((v) => !v)}
                      className="apple-btn-secondary-pill km-label inline-flex h-9 items-center gap-1.5 rounded-xl px-4 text-xs font-semibold"
                    >
                      {showAllRows ? (
                        <>
                          <ChevronUp className="h-3.5 w-3.5" aria-hidden="true" />
                          <span>{bi('Show less', 'បង្ហាញតិច', lang)}</span>
                        </>
                      ) : (
                        <>
                          <ChevronDown className="h-3.5 w-3.5" aria-hidden="true" />
                          <span>
                            {bi(
                              `Show all ${filteredWinners.length} winners`,
                              `បង្ហាញអ្នកត្រូវរង្វាន់ទាំងអស់ (${filteredWinners.length})`,
                              lang
                            )}
                          </span>
                        </>
                      )}
                    </button>
                  </div>
                )}
              </>
            )}
          </div>
        )}

        {/* TAB C: Master All Tickets Cards (Unified Responsive Card Grid across Mobile, Tablet & Desktop) */}
        {viewTab === 'TICKETS' && (
          <div className="space-y-3">
            {filteredTickets.length === 0 ? (
              <div className="km-label py-10 text-center text-xs text-[var(--text-muted)]">
                {bi('No tickets found.', 'រកមិនឃើញសំបុត្រទេ។', lang)}
              </div>
            ) : (
              <>
                <div className="grid grid-cols-1 gap-2.5 sm:gap-3 lg:grid-cols-2">
                  {(showAllRows
                    ? filteredTickets
                    : filteredTickets.slice(0, DEFAULT_VISIBLE_CARDS)
                  ).map((o) => {
                    const winKHR = archiveStats.orderWinMap.get(o.id) ?? 0;
                    const deltaKHR = o.netTotalKHR - winKHR;
                    const cfg = SESSION_CONFIGS[o.session];
                    return (
                      <div
                        key={o.id}
                        onClick={() => onViewInvoice(o)}
                        className="rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-subtle)]/55 p-3.5 hover:border-[var(--border-strong)] hover:bg-[var(--bg-subtle)] active:scale-[0.99] transition-all cursor-pointer flex items-center justify-between gap-3"
                      >
                        <div className="min-w-0">
                          <div className="flex items-center gap-1.5">
                            <span className="font-mono-digits text-sm font-bold text-[var(--text-primary)]">
                              #{o.id}
                            </span>
                            <span className="font-mono-digits rounded bg-[var(--bg-surface)] px-1.5 py-0.5 text-[10px] font-semibold text-[var(--text-secondary)]">
                              {o.date} · {cfg.windowTimeLabel}
                            </span>
                          </div>
                          <div className="km-label mt-1 text-[11px] text-[var(--text-muted)] truncate">
                            {o.buyerName.split('·')[0]?.trim() || o.buyerName} · {o.lines.length}{' '}
                            {bi('lines', 'ជួរ', lang)}
                          </div>
                        </div>
                        <div className="text-right shrink-0 font-mono-digits">
                          <div className="text-sm font-bold text-[var(--text-primary)]">
                            {formatKHR(o.netTotalKHR)}
                          </div>
                          {winKHR > 0 ? (
                            <div className="text-[11px] font-bold text-[#0265DC] dark:text-blue-300">
                              🏆 {formatKHR(winKHR)}
                            </div>
                          ) : (
                            <div className="text-[11px] font-semibold text-emerald-600 dark:text-emerald-400">
                              +{formatKHR(deltaKHR)}
                            </div>
                          )}
                        </div>
                      </div>
                    );
                  })}
                </div>

                {filteredTickets.length > DEFAULT_VISIBLE_CARDS && (
                  <div className="flex justify-center pt-1">
                    <button
                      type="button"
                      onClick={() => setShowAllRows((v) => !v)}
                      className="apple-btn-secondary-pill km-label inline-flex h-9 items-center gap-1.5 rounded-xl px-4 text-xs font-semibold"
                    >
                      {showAllRows ? (
                        <>
                          <ChevronUp className="h-3.5 w-3.5" aria-hidden="true" />
                          <span>{bi('Show less', 'បង្ហាញតិច', lang)}</span>
                        </>
                      ) : (
                        <>
                          <ChevronDown className="h-3.5 w-3.5" aria-hidden="true" />
                          <span>
                            {bi(
                              `Show all ${filteredTickets.length} tickets`,
                              `បង្ហាញសំបុត្រទាំងអស់ (${filteredTickets.length})`,
                              lang
                            )}
                          </span>
                        </>
                      )}
                    </button>
                  </div>
                )}
              </>
            )}
          </div>
        )}
      </section>

      {/* Dedicated A4 Print Hard-Copy Portal — shares the exact same executive template as the Preview Modal */}
      <PrintPortal active={scopedOrders.length > 0} target="session-ledger" preset="a4">
        <div
          className="bg-white text-slate-950 p-1 space-y-5"
          style={{ printColorAdjust: 'exact', WebkitPrintColorAdjust: 'exact' }}
        >
          {/* Executive Header */}
          <div className="flex items-end justify-between gap-4 border-b-2 border-slate-900 pb-3">
            <div>
              <h1 className="km-label text-[20px] font-extrabold leading-tight text-slate-950">
                {bi('Archive P&L Summary Report (A4)', 'របាយការណ៍សរុបសំបុត្រ & ចំណេញខាត (A4)', lang)}
              </h1>
              <div className="mt-1 flex items-center gap-2 font-mono-digits text-[13px] font-semibold text-slate-700">
                <span className="inline-block rounded bg-slate-900 px-2 py-0.5 text-[11px] font-bold text-white">
                  {activeMarket === 'KH' ? bi('KH', 'ខ្មែរ', lang) : 'VN'}
                </span>
                <span>
                  {dateBounds.from === dateBounds.to
                    ? dateBounds.from
                    : `${dateBounds.from} → ${dateBounds.to}`}
                </span>
              </div>
            </div>
            <div className="text-right font-mono-digits">
              <div className="text-[14px] font-bold text-slate-950">
                {scopedOrders.length} {bi('Tickets', 'សំបុត្រ', lang)} · {archiveStats.winners.length}{' '}
                {bi('Winners', 'ត្រូវរង្វាន់', lang)}
              </div>
              <div className="text-[11px] font-medium text-slate-500">
                {bi('Sessions', 'វគ្គសរុប', lang)}: {archiveStats.sessionRows.length}
              </div>
            </div>
          </div>

          {/* Bold 4-Column KPI Summary Cards */}
          <div className="grid grid-cols-4 gap-3">
            <div className="rounded-xl border-[1.5px] border-slate-300 bg-slate-50 p-3">
              <div className="km-label text-[11.5px] font-bold text-slate-600">
                {bi('Total Net Sales', 'លក់សុទ្ធសរុប', lang)}
              </div>
              <div className="mt-1 font-mono-digits text-[18px] font-extrabold leading-tight text-slate-950">
                {formatKHR(archiveStats.grandNetSalesKHR)}
              </div>
              <div className="mt-1 font-mono-digits text-[12px] font-semibold text-slate-600">
                {formatUSD(archiveStats.grandNetSalesKHR, rate)}
              </div>
            </div>

            <div className="rounded-xl border-[1.5px] border-slate-300 bg-slate-50 p-3">
              <div className="km-label text-[11.5px] font-bold text-slate-600">
                {bi('Total Payout', 'សរុបសងរង្វាន់', lang)}
              </div>
              <div className="mt-1 font-mono-digits text-[18px] font-extrabold leading-tight text-slate-950">
                {formatKHR(archiveStats.grandPayoutKHR)}
              </div>
              <div className="mt-1 font-mono-digits text-[12px] font-semibold text-slate-600">
                {bi('Ratio', 'អត្រាសង', lang)}: {archiveStats.payoutRatioPct}%
              </div>
            </div>

            <div className="rounded-xl border-[1.5px] border-slate-300 bg-slate-50 p-3">
              <div className="km-label text-[11.5px] font-bold text-slate-600">
                {bi('Net Gain / Loss', 'ចំណេញ / ខាតសុទ្ធ', lang)}
              </div>
              <div
                className={`mt-1 font-mono-digits text-[18px] font-extrabold leading-tight ${
                  archiveStats.grandProfitKHR >= 0 ? 'text-[#0265DC]' : 'text-rose-700'
                }`}
              >
                {archiveStats.grandProfitKHR >= 0 ? '+' : ''}
                {formatKHR(archiveStats.grandProfitKHR)}
              </div>
              <div className="mt-1 font-mono-digits text-[12px] font-semibold text-slate-600">
                {formatUSD(archiveStats.grandProfitKHR, rate)}
              </div>
            </div>

            <div className="rounded-xl border-[1.5px] border-slate-300 bg-slate-50 p-3">
              <div className="km-label text-[11.5px] font-bold text-slate-600">
                {bi('Cash / Credit', 'សាច់ប្រាក់ / ជំពាក់', lang)}
              </div>
              <div className="mt-1 font-mono-digits text-[18px] font-extrabold leading-tight text-slate-950">
                {formatCompactKHR(archiveStats.grandCashKHR)}
              </div>
              <div className="mt-1 font-mono-digits text-[12px] font-semibold text-slate-600">
                {bi('Credit', 'ជំពាក់', lang)}: {formatCompactKHR(archiveStats.grandCreditKHR)}
              </div>
            </div>
          </div>

          {/* Session Breakdown Table */}
          <div>
            <h2 className="km-label text-[13.5px] font-extrabold text-slate-900 mb-2">
              {bi('Session Breakdown', 'សង្ខេបតាមម៉ោងវគ្គ', lang)} ({archiveStats.sessionRows.length})
            </h2>
            <div className="rounded-xl border-[1.5px] border-slate-400 overflow-hidden">
              <table className="w-full border-collapse text-[13.5px] font-mono-digits">
                <thead>
                  <tr className="bg-slate-100 border-b-[1.5px] border-slate-400 text-left text-[12px] font-bold text-slate-800">
                    <th className="km-label py-2.5 px-3">{bi('Date & Session', 'ថ្ងៃ និងម៉ោងវគ្គ', lang)}</th>
                    <th className="km-label py-2.5 px-2.5 text-right">{bi('Tickets', 'សំបុត្រ', lang)}</th>
                    <th className="km-label py-2.5 px-2.5 text-right">{bi('Net Sales', 'លក់សុទ្ធ', lang)}</th>
                    <th className="km-label py-2.5 px-2.5 text-right">{bi('Payout', 'សងរង្វាន់', lang)}</th>
                    <th className="km-label py-2.5 px-3 text-right">{bi('Gain / Loss', 'ចំណេញ / ខាត', lang)}</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200">
                  {archiveStats.sessionRows.map((r) => (
                    <tr key={r.key} className="even:bg-slate-50/70">
                      <td className="py-2 px-3 font-bold text-slate-900">
                        {r.date} · {r.sessionLabel}
                      </td>
                      <td className="py-2 px-2.5 text-right font-semibold text-slate-800">
                        {r.ticketCount}
                      </td>
                      <td className="py-2 px-2.5 text-right font-bold text-slate-900">
                        {formatKHR(r.netSalesKHR)}
                      </td>
                      <td className="py-2 px-2.5 text-right font-semibold text-slate-700">
                        {r.hasResults ? formatKHR(r.payoutKHR) : '—'}
                      </td>
                      <td
                        className={`py-2 px-3 text-right font-extrabold ${
                          !r.hasResults
                            ? 'text-slate-400'
                            : r.netProfitKHR >= 0
                              ? 'text-[#0265DC]'
                              : 'text-rose-700'
                        }`}
                      >
                        {r.hasResults
                          ? `${r.netProfitKHR >= 0 ? '+' : ''}${formatKHR(r.netProfitKHR)}`
                          : '—'}
                      </td>
                    </tr>
                  ))}
                </tbody>
                <tfoot>
                  <tr className="bg-slate-100 border-t-2 border-slate-900 text-[14px] font-extrabold text-slate-950">
                    <td className="km-label py-2.5 px-3">
                      {bi('Grand Total', 'សរុបរួម', lang)} ({archiveStats.sessionRows.length}{' '}
                      {bi('sessions', 'វគ្គ', lang)})
                    </td>
                    <td className="py-2.5 px-2.5 text-right">{scopedOrders.length}</td>
                    <td className="py-2.5 px-2.5 text-right">{formatKHR(archiveStats.grandNetSalesKHR)}</td>
                    <td className="py-2.5 px-2.5 text-right">{formatKHR(archiveStats.grandPayoutKHR)}</td>
                    <td
                      className={`py-2.5 px-3 text-right ${
                        archiveStats.grandProfitKHR >= 0 ? 'text-[#0265DC]' : 'text-rose-700'
                      }`}
                    >
                      {archiveStats.grandProfitKHR >= 0 ? '+' : ''}
                      {formatKHR(archiveStats.grandProfitKHR)}
                    </td>
                  </tr>
                </tfoot>
              </table>
            </div>
          </div>

          {/* Winners Table */}
          {archiveStats.winners.length > 0 && (
            <div style={{ breakInside: 'avoid' }}>
              <h2 className="km-label text-[13.5px] font-extrabold text-slate-900 mb-2">
                {bi('Winning Tickets', 'បញ្ជីសំបុត្រត្រូវរង្វាន់', lang)} ({archiveStats.winners.length})
              </h2>
              <div className="rounded-xl border-[1.5px] border-slate-400 overflow-hidden">
                <table className="w-full border-collapse text-[13px] font-mono-digits">
                  <thead>
                    <tr className="bg-slate-100 border-b-[1.5px] border-slate-400 text-left text-[12px] font-bold text-slate-800">
                      <th className="km-label py-2.5 px-3">{bi('Ticket & Session', 'លេខសំបុត្រ & ម៉ោងវគ្គ', lang)}</th>
                      <th className="km-label py-2.5 px-2.5">{bi('Customer', 'អតិថិជន', lang)}</th>
                      <th className="km-label py-2.5 px-2.5">{bi('Matched', 'លេខត្រូវ', lang)}</th>
                      <th className="km-label py-2.5 px-2.5 text-center">{bi('Status', 'ស្ថានភាព', lang)}</th>
                      <th className="km-label py-2.5 px-3 text-right">{bi('Payout', 'ប្រាក់សងរង្វាន់', lang)}</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-200">
                    {archiveStats.winners.map((w) => (
                      <tr key={w.order.id} className="even:bg-slate-50/70">
                        <td className="py-2 px-3 font-bold text-slate-900">
                          #{w.order.id}{' '}
                          <span className="font-medium text-slate-600">
                            ({w.order.date} · {w.sessionLabel})
                          </span>
                        </td>
                        <td className="py-2 px-2.5 km-label font-semibold text-slate-800">
                          {w.order.buyerName.split('·')[0]?.trim() || w.order.buyerName}
                        </td>
                        <td className="py-2 px-2.5 font-extrabold text-[#0265DC]">
                          {w.matchedSummary}
                        </td>
                        <td className="py-2 px-2.5 text-center km-label text-[11.5px] font-bold">
                          {w.order.settlementCleared
                            ? bi('Paid', 'ទូទាត់រួច', lang)
                            : bi('Unpaid', 'មិនទាន់បើក', lang)}
                        </td>
                        <td className="py-2 px-3 text-right font-extrabold text-slate-950">
                          {formatKHR(w.settlement.totalRebateKHR)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                  <tfoot>
                    <tr className="bg-slate-100 border-t-2 border-slate-900 text-[13.5px] font-extrabold text-slate-950">
                      <td colSpan={4} className="km-label py-2 px-3">
                        {bi('Total Win Payout', 'សរុបប្រាក់សងរង្វាន់', lang)} ({archiveStats.winners.length})
                      </td>
                      <td className="py-2 px-3 text-right">
                        {formatKHR(archiveStats.grandPayoutKHR)}
                      </td>
                    </tr>
                  </tfoot>
                </table>
              </div>
            </div>
          )}

          {/* Executive Verification Footer */}
          <div className="pt-4 border-t border-slate-300 flex items-center justify-between text-[11.5px] text-slate-600 font-mono-digits">
            <span>
              {bi('Printed', 'បោះពុម្ព', lang)}: {new Date().toLocaleString()}
            </span>
            <span className="km-label">
              {bi('Verified by', 'អ្នកពិនិត្យ', lang)}: __________________________
            </span>
          </div>
        </div>
      </PrintPortal>

      {/* Interactive A4 Hard-Copy Preview Modal (100% Visual Parity with PrintPortal A4 Sheet) */}
      <AccessibleModal
        isOpen={summaryPrintOpen}
        onClose={() => setSummaryPrintOpen(false)}
        labelledBy="archive-a4-preview-title"
        maxWidthClass="max-w-4xl"
      >
        <div className="flex flex-col max-h-[88vh]">
          <div className="flex items-center justify-between gap-3 border-b border-[var(--border-hairline)] px-5 py-3.5">
            <div className="flex items-center gap-2.5 min-w-0">
              <Printer className="h-4.5 w-4.5 text-[#0265DC] shrink-0" aria-hidden="true" />
              <div className="min-w-0">
                <h3 id="archive-a4-preview-title" className="km-label text-sm font-bold text-[var(--text-primary)] truncate">
                  {bi('Print Archive Summary A4 (Hard Copy)', 'ព្រីនរបាយការណ៍សរុប A4 (Hard Copy)', lang)}
                </h3>
                <p className="font-mono-digits text-xs text-[var(--text-muted)]">
                  {dateBounds.from === dateBounds.to ? dateBounds.from : `${dateBounds.from} → ${dateBounds.to}`} ·{' '}
                  {activeMarket} · {scopedOrders.length} {bi('tickets', 'សំបុត្រ', lang)}
                </p>
              </div>
            </div>
            <button
              type="button"
              onClick={() => setSummaryPrintOpen(false)}
              aria-label={bi('Close', 'បិទ', lang)}
              className="apple-btn-press inline-flex h-9 w-9 items-center justify-center rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-subtle)] text-[var(--text-primary)]"
            >
              <X className="h-4 w-4" aria-hidden="true" />
            </button>
          </div>

          <div className="flex-1 overflow-y-auto p-4 sm:p-6 bg-white text-slate-950 space-y-5">
            <div className="flex items-end justify-between gap-3 border-b-2 border-slate-900 pb-3">
              <div>
                <div className="km-label text-base sm:text-lg font-extrabold text-slate-950">
                  {bi('Archive P&L Summary Report (A4)', 'របាយការណ៍សរុបសំបុត្រ & ចំណេញខាត (A4)', lang)}
                </div>
                <div className="mt-1 flex items-center gap-2 font-mono-digits text-xs font-semibold text-slate-600">
                  <span className="inline-block rounded bg-slate-900 px-2 py-0.5 text-[10.5px] font-bold text-white">
                    {activeMarket === 'KH' ? bi('KH', 'ខ្មែរ', lang) : 'VN'}
                  </span>
                  <span>
                    {dateBounds.from === dateBounds.to ? dateBounds.from : `${dateBounds.from} → ${dateBounds.to}`}
                  </span>
                </div>
              </div>
              <div className="font-mono-digits text-xs sm:text-sm font-bold text-slate-900 text-right">
                {scopedOrders.length} {bi('tickets', 'សំបុត្រ', lang)} · ✓ {archiveStats.winners.length}{' '}
                {bi('won', 'ត្រូវ', lang)}
              </div>
            </div>

            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
              <div className="rounded-xl border-[1.5px] border-slate-300 bg-slate-50/80 p-3">
                <div className="km-label text-[11px] font-bold text-slate-600">{bi('Net Sales', 'លក់សុទ្ធសរុប', lang)}</div>
                <div className="mt-1 font-mono-digits text-base sm:text-lg font-extrabold text-slate-950">
                  {formatKHR(archiveStats.grandNetSalesKHR)}
                </div>
                <div className="mt-0.5 font-mono-digits text-[11.5px] font-semibold text-slate-500">
                  {formatUSD(archiveStats.grandNetSalesKHR, rate)}
                </div>
              </div>
              <div className="rounded-xl border-[1.5px] border-slate-300 bg-slate-50/80 p-3">
                <div className="km-label text-[11px] font-bold text-slate-600">{bi('Total Payout', 'សរុបសងរង្វាន់', lang)}</div>
                <div className="mt-1 font-mono-digits text-base sm:text-lg font-extrabold text-slate-950">
                  {formatKHR(archiveStats.grandPayoutKHR)}
                </div>
                <div className="mt-0.5 font-mono-digits text-[11.5px] font-semibold text-slate-500">
                  {archiveStats.payoutRatioPct}%
                </div>
              </div>
              <div className="rounded-xl border-[1.5px] border-slate-300 bg-slate-50/80 p-3">
                <div className="km-label text-[11px] font-bold text-slate-600">{bi('Net Gain / Loss', 'ចំណេញ / ខាតសុទ្ធ', lang)}</div>
                <div
                  className={`mt-1 font-mono-digits text-base sm:text-lg font-extrabold ${
                    archiveStats.grandProfitKHR >= 0 ? 'text-[#0265DC]' : 'text-rose-700'
                  }`}
                >
                  {archiveStats.grandProfitKHR >= 0 ? '+' : ''}
                  {formatKHR(archiveStats.grandProfitKHR)}
                </div>
                <div className="mt-0.5 font-mono-digits text-[11.5px] font-semibold text-slate-500">
                  {formatUSD(archiveStats.grandProfitKHR, rate)}
                </div>
              </div>
              <div className="rounded-xl border-[1.5px] border-slate-300 bg-slate-50/80 p-3">
                <div className="km-label text-[11px] font-bold text-slate-600">{bi('Cash / Credit', 'សាច់ប្រាក់ / ជំពាក់', lang)}</div>
                <div className="mt-1 font-mono-digits text-base sm:text-lg font-extrabold text-slate-950">
                  {formatCompactKHR(archiveStats.grandCashKHR)}
                </div>
                <div className="mt-0.5 font-mono-digits text-[11.5px] font-semibold text-slate-500">
                  {bi('Credit', 'ជំពាក់', lang)}: {formatCompactKHR(archiveStats.grandCreditKHR)}
                </div>
              </div>
            </div>

            <div className="rounded-xl border-[1.5px] border-slate-300 overflow-x-auto">
              <table className="w-full text-left text-[13px] font-mono-digits">
                <thead className="bg-slate-100 border-b-[1.5px] border-slate-300 text-xs font-bold text-slate-800">
                  <tr>
                    <th className="km-label py-2.5 px-3">{bi('Date & Session', 'ថ្ងៃ និងម៉ោងវគ្គ', lang)}</th>
                    <th className="km-label py-2.5 px-2 text-right">{bi('Tickets', 'សំបុត្រ', lang)}</th>
                    <th className="km-label py-2.5 px-2 text-right">{bi('Net Sales', 'លក់សុទ្ធ', lang)}</th>
                    <th className="km-label py-2.5 px-2 text-right">{bi('Payout', 'សងរង្វាន់', lang)}</th>
                    <th className="km-label py-2.5 px-3 text-right">{bi('Gain / Loss', 'ចំណេញ / ខាត', lang)}</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200">
                  {archiveStats.sessionRows.map((row) => (
                    <tr key={row.key} className="even:bg-slate-50/60">
                      <td className="py-2 px-3 font-bold text-slate-900">
                        {row.date} · {row.sessionLabel}
                      </td>
                      <td className="py-2 px-2 text-right font-semibold text-slate-700">{row.ticketCount}</td>
                      <td className="py-2 px-2 text-right font-bold text-slate-900">{formatKHR(row.netSalesKHR)}</td>
                      <td className="py-2 px-2 text-right font-semibold text-slate-700">
                        {row.hasResults ? formatKHR(row.payoutKHR) : '—'}
                      </td>
                      <td
                        className={`py-2 px-3 text-right font-extrabold ${
                          !row.hasResults
                            ? 'text-slate-400'
                            : row.netProfitKHR >= 0
                              ? 'text-[#0265DC]'
                              : 'text-rose-700'
                        }`}
                      >
                        {row.hasResults ? `${row.netProfitKHR >= 0 ? '+' : ''}${formatKHR(row.netProfitKHR)}` : '—'}
                      </td>
                    </tr>
                  ))}
                </tbody>
                <tfoot>
                  <tr className="bg-slate-100 border-t-2 border-slate-900 text-[13.5px] font-extrabold text-slate-950">
                    <td className="km-label py-2.5 px-3">
                      {bi('Grand Total', 'សរុបរួម', lang)} ({archiveStats.sessionRows.length}{' '}
                      {bi('sessions', 'វគ្គ', lang)})
                    </td>
                    <td className="py-2.5 px-2 text-right">{scopedOrders.length}</td>
                    <td className="py-2.5 px-2 text-right">{formatKHR(archiveStats.grandNetSalesKHR)}</td>
                    <td className="py-2.5 px-2 text-right">{formatKHR(archiveStats.grandPayoutKHR)}</td>
                    <td
                      className={`py-2.5 px-3 text-right ${
                        archiveStats.grandProfitKHR >= 0 ? 'text-[#0265DC]' : 'text-rose-700'
                      }`}
                    >
                      {archiveStats.grandProfitKHR >= 0 ? '+' : ''}
                      {formatKHR(archiveStats.grandProfitKHR)}
                    </td>
                  </tr>
                </tfoot>
              </table>
            </div>

            {archiveStats.winners.length > 0 && (
              <div>
                <h4 className="km-label text-xs font-extrabold text-slate-900 mb-2">
                  {bi('Winning Tickets', 'បញ្ជីសំបុត្រត្រូវរង្វាន់', lang)} ({archiveStats.winners.length})
                </h4>
                <div className="rounded-xl border-[1.5px] border-slate-300 overflow-x-auto">
                  <table className="w-full text-left text-[12.5px] font-mono-digits">
                    <thead className="bg-slate-100 border-b-[1.5px] border-slate-300 text-[11.5px] font-bold text-slate-800">
                      <tr>
                        <th className="km-label py-2 px-3">{bi('Ticket', 'លេខសំបុត្រ', lang)}</th>
                        <th className="km-label py-2 px-2">{bi('Customer', 'អតិថិជន', lang)}</th>
                        <th className="km-label py-2 px-2">{bi('Matched', 'លេខត្រូវ', lang)}</th>
                        <th className="km-label py-2 px-3 text-right">{bi('Payout', 'ប្រាក់សងរង្វាន់', lang)}</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-200">
                      {archiveStats.winners.map((w) => (
                        <tr key={w.order.id} className="even:bg-slate-50/60">
                          <td className="py-2 px-3 font-bold text-slate-900">
                            #{w.order.id}{' '}
                            <span className="font-medium text-slate-500">({w.sessionLabel})</span>
                          </td>
                          <td className="py-2 px-2 km-label font-semibold text-slate-700">
                            {w.order.buyerName.split('·')[0]?.trim() || w.order.buyerName}
                          </td>
                          <td className="py-2 px-2 font-extrabold text-[#0265DC]">{w.matchedSummary}</td>
                          <td className="py-2 px-3 text-right font-extrabold text-slate-950">
                            {formatKHR(w.settlement.totalRebateKHR)}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            )}
          </div>

          <div className="flex items-center justify-between gap-3 border-t border-[var(--border-hairline)] bg-[var(--bg-subtle)] px-5 py-3">
            <div className="font-mono-digits text-xs sm:text-sm font-bold text-[var(--text-primary)]">
              {bi('Net', 'សរុប', lang)}: {formatKHR(archiveStats.grandNetSalesKHR)} ({formatUSD(archiveStats.grandNetSalesKHR, rate)})
            </div>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => setSummaryPrintOpen(false)}
                className="apple-btn-secondary-pill km-label h-9 rounded-xl px-4 text-xs font-semibold"
              >
                {bi('Close', 'បិទ', lang)}
              </button>
              <button
                type="button"
                onClick={() => void handlePrintArchiveA4()}
                className="apple-btn-primary km-label h-9 inline-flex items-center gap-1.5 rounded-xl px-4 text-xs font-semibold"
              >
                <Printer className="h-3.5 w-3.5" aria-hidden="true" />
                <span>{bi('Print A4 Report', 'បោះពុម្ព A4', lang)}</span>
              </button>
            </div>
          </div>
        </div>
      </AccessibleModal>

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
