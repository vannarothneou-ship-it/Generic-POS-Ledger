import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowRightCircle,
  CheckCircle2,
  DownloadCloud,
  RotateCcw,
  Search,
  Sparkles,
  Trophy,
  Users,
} from 'lucide-react';
import {
  ALL_POSTS,
  AppSettings,
  DrawPostMap,
  DrawResultRecord,
  POST_LABELS,
  PostDrawNumbers,
  PostId,
  PrizeTierKey,
  SessionId,
  SESSION_CONFIGS,
  StationDrawColumn,
  StationId,
  Ticket,
  TicketSettlement,
} from '../types/lottery';
import { bi, formatKHR, formatMoney, formatPostBadge, formatUSD } from '../utils/formatters';
import {
  computeBuyerSettlementPreviews,
  createEmptyStations,
  derivePostsFromStations,
  extractLoPool,
  generateSimulatedLiveDraw,
  getDefaultStationIds,
  getDrawKey,
  getPostDerivationHint,
  getPrizeTierSchema,
  settleSession,
} from '../utils/settlementEngine';

interface SettlementModuleProps {
  selectedDate: string;
  selectedSession: SessionId;
  sessionTickets: Ticket[];
  drawResult: DrawResultRecord | undefined;
  settings: AppSettings;
  onSaveDrawResult: (record: DrawResultRecord) => void;
  onMarkPayoutSettled: (ticketId: string) => void;
  onRolloverToEvening: (settlement: TicketSettlement) => void;
}

type MobileTab = 'DRAW' | 'POSTS_LO' | 'SETTLE';

export const SettlementModule: React.FC<SettlementModuleProps> = ({
  selectedDate,
  selectedSession,
  sessionTickets,
  drawResult,
  settings,
  onSaveDrawResult,
  onMarkPayoutSettled,
  onRolloverToEvening,
}) => {
  const lang = settings.languageMode;
  const rate = settings.exchangeRateKHRPerUSD;
  const cfg = SESSION_CONFIGS[selectedSession];

  const prizeTiers = useMemo(() => getPrizeTierSchema(selectedSession), [selectedSession]);
  const stationIds = useMemo(() => getDefaultStationIds(selectedSession), [selectedSession]);

  const [stationsForm, setStationsForm] = useState<Partial<Record<StationId, StationDrawColumn>>>(
    () => drawResult?.stations ?? createEmptyStations(selectedSession)
  );
  const [postOverrides, setPostOverrides] = useState<Partial<Record<PostId, PostDrawNumbers>>>(
    () => drawResult?.postOverrides ?? {}
  );
  const [legacyPostsFallback, setLegacyPostsFallback] = useState<DrawPostMap | null>(
    () => (!drawResult?.stations && drawResult?.posts ? drawResult.posts : null)
  );

  // Interactive Lo filter & Draw Table highlight state
  const [loFilterMode, setLoFilterMode] = useState<'ALL' | '2D' | '3D' | 'MULTI'>('ALL');
  const [loSearch, setLoSearch] = useState<string>('');
  const [loStationFilter, setLoStationFilter] = useState<StationId | 'ALL'>('ALL');
  const [highlightedLoNum, setHighlightedLoNum] = useState<string | null>(null);
  const [mobileTab, setMobileTab] = useState<MobileTab>('DRAW');

  // Refs for fast keyboard auto-advance across Draw Result Table cells
  const cellRefs = useRef<Array<HTMLInputElement | null>>([]);

  useEffect(() => {
    setStationsForm(drawResult?.stations ?? createEmptyStations(selectedSession));
    setPostOverrides(drawResult?.postOverrides ?? {});
    setLegacyPostsFallback(!drawResult?.stations && drawResult?.posts ? drawResult.posts : null);
    setHighlightedLoNum(null);
  }, [drawResult, selectedDate, selectedSession]);

  const hasAnyStationData = useMemo(() => {
    return stationIds.some((sid) => {
      const col = stationsForm[sid];
      if (!col) return false;
      return Object.values(col.prizes).some((arr) =>
        arr?.some((v) => v.replace(/\D/g, '').length >= 2)
      );
    });
  }, [stationIds, stationsForm]);

  const effectivePosts: DrawPostMap = useMemo(() => {
    if (hasAnyStationData) {
      return derivePostsFromStations(stationsForm, selectedSession, postOverrides);
    }
    if (legacyPostsFallback) {
      const merged = { ...legacyPostsFallback };
      for (const p of ALL_POSTS) {
        if (postOverrides[p]) {
          merged[p] = postOverrides[p]!;
        }
      }
      return merged;
    }
    return derivePostsFromStations(stationsForm, selectedSession, postOverrides);
  }, [hasAnyStationData, stationsForm, selectedSession, postOverrides, legacyPostsFallback]);

  const activeTickets = useMemo(
    () => sessionTickets.filter((t) => t.status === 'ACTIVE'),
    [sessionTickets]
  );

  const previewRecord: DrawResultRecord = useMemo(
    () => ({
      key: getDrawKey(selectedDate, selectedSession),
      date: selectedDate,
      session: selectedSession,
      posts: effectivePosts,
      stations: hasAnyStationData ? stationsForm : undefined,
      postOverrides,
      status: drawResult?.status === 'UNENTERED' || !drawResult ? 'DRAFT' : drawResult.status,
      sourceLabel: drawResult?.sourceLabel ?? 'Manual Draw Table',
      fetchedAt: drawResult?.fetchedAt,
      confirmedAt: drawResult?.confirmedAt,
    }),
    [selectedDate, selectedSession, effectivePosts, hasAnyStationData, stationsForm, postOverrides, drawResult]
  );

  const settlementSummary = useMemo(
    () => settleSession(activeTickets, previewRecord),
    [activeTickets, previewRecord]
  );

  const buyerPreviews = useMemo(
    () => computeBuyerSettlementPreviews(settlementSummary.settlements),
    [settlementSummary.settlements]
  );

  const loPool = useMemo(
    () => extractLoPool(hasAnyStationData ? stationsForm : undefined, stationIds),
    [hasAnyStationData, stationsForm, stationIds]
  );

  const filteredLoPool = useMemo(() => {
    const q = loSearch.trim();
    return loPool.filter((entry) => {
      if (loStationFilter !== 'ALL' && entry.stationId !== loStationFilter) return false;
      if (loFilterMode === '2D' && entry.betType !== '2D') return false;
      if (loFilterMode === '3D' && entry.betType !== '3D') return false;
      if (loFilterMode === 'MULTI' && entry.hitCount < 2) return false;
      if (q && !entry.number.includes(q)) return false;
      return true;
    });
  }, [loPool, loFilterMode, loSearch, loStationFilter]);

  const totalNetCollectedKHR = activeTickets.reduce((s, t) => s + t.netTotalKHR, 0);
  const netProfitKHR = totalNetCollectedKHR - settlementSummary.totalPaybackKHR;

  // Ordered flat cell index mapping for fast keyboard auto-advance
  const cellIndexLookup = useMemo(() => {
    const map = new Map<string, number>();
    let idx = 0;
    for (const tier of prizeTiers) {
      for (let i = 0; i < tier.count; i++) {
        for (const sid of stationIds) {
          map.set(`${sid}_${tier.key}_${i}`, idx++);
        }
      }
    }
    return map;
  }, [prizeTiers, stationIds]);

  const handleStationCellChange = (
    stationId: StationId,
    tierKey: PrizeTierKey,
    slotIndex: number,
    expectedDigits: number,
    rawVal: string
  ) => {
    const digitsOnly = rawVal.replace(/\D/g, '').slice(0, expectedDigits);
    setLegacyPostsFallback(null);
    setStationsForm((prev) => {
      const col = prev[stationId] ?? {
        id: stationId,
        name: stationId,
        prizes: {},
      };
      const existingArr = [...(col.prizes[tierKey] ?? [])];
      existingArr[slotIndex] = digitsOnly;
      return {
        ...prev,
        [stationId]: {
          ...col,
          prizes: {
            ...col.prizes,
            [tierKey]: existingArr,
          },
        },
      };
    });

    // Auto-advance when full digits entered
    if (digitsOnly.length === expectedDigits) {
      const curIdx = cellIndexLookup.get(`${stationId}_${tierKey}_${slotIndex}`);
      if (curIdx !== undefined) {
        const nextEl = cellRefs.current[curIdx + 1];
        if (nextEl) {
          nextEl.focus();
          nextEl.select();
        }
      }
    }
  };

  const handleStationNameChange = (stationId: StationId, name: string) => {
    setStationsForm((prev) => {
      const col = prev[stationId];
      if (!col) return prev;
      return {
        ...prev,
        [stationId]: { ...col, name },
      };
    });
  };

  const handlePostOverrideChange = (
    post: PostId,
    field: 'twoDigit' | 'threeDigit',
    value: string
  ) => {
    const digitsOnly = value.replace(/\D/g, '').slice(0, field === 'twoDigit' ? 2 : 3);
    setPostOverrides((prev) => {
      const base = effectivePosts[post];
      const existing = prev[post] ?? { twoDigit: base.twoDigit, threeDigit: base.threeDigit };
      return {
        ...prev,
        [post]: {
          ...existing,
          [field]: digitsOnly,
        },
      };
    });
  };

  const handleClearPostOverride = (post: PostId) => {
    setPostOverrides((prev) => {
      const next = { ...prev };
      delete next[post];
      return next;
    });
  };

  const handleFetchLiveResults = () => {
    const draft = generateSimulatedLiveDraw(selectedDate, selectedSession);
    setStationsForm(draft.stations ?? createEmptyStations(selectedSession));
    setPostOverrides({});
    setLegacyPostsFallback(null);
    onSaveDrawResult(draft);
  };

  const handleConfirmAndSettle = () => {
    const confirmed: DrawResultRecord = {
      key: getDrawKey(selectedDate, selectedSession),
      date: selectedDate,
      session: selectedSession,
      posts: effectivePosts,
      stations: hasAnyStationData ? stationsForm : undefined,
      postOverrides,
      status: 'CONFIRMED',
      sourceLabel: drawResult?.sourceLabel ?? `${cfg.sourceName} Official Sheet`,
      fetchedAt: drawResult?.fetchedAt ?? new Date().toISOString(),
      confirmedAt: new Date().toISOString(),
    };
    onSaveDrawResult(confirmed);
  };

  const handleResetToUnentered = () => {
    const emptyStations = createEmptyStations(selectedSession);
    setStationsForm(emptyStations);
    setPostOverrides({});
    setLegacyPostsFallback(null);
    onSaveDrawResult({
      key: getDrawKey(selectedDate, selectedSession),
      date: selectedDate,
      session: selectedSession,
      posts: derivePostsFromStations(emptyStations, selectedSession),
      stations: emptyStations,
      postOverrides: {},
      status: 'UNENTERED',
    });
  };

  const isConfirmed = drawResult?.status === 'CONFIRMED';
  const isDraft = drawResult?.status === 'DRAFT';

  const hasAnyDigitsEntered =
    hasAnyStationData ||
    ALL_POSTS.some(
      (p) => effectivePosts[p].twoDigit.length === 2 || effectivePosts[p].threeDigit.length === 3
    );

  // Determine if a draw table cell highlights due to highlighted Lo number
  const isCellHighlighted = (val: string): boolean => {
    if (!highlightedLoNum) return false;
    const d = val.replace(/\D/g, '');
    if (d.length < highlightedLoNum.length) return false;
    return d.slice(-highlightedLoNum.length) === highlightedLoNum;
  };

  return (
    <div className="space-y-5">
      {/* Top Toolbar & Status Header */}
      <section className="ledger-card rounded-[18px] border border-[#dce1e8] dark:border-[#2A303C] bg-white dark:bg-[#181e29] p-4 sm:p-5">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div>
            <div className="flex flex-wrap items-center gap-2.5">
              <h2 className="apple-display km-label text-lg font-semibold text-[#111827] dark:text-white">
                {bi('Reference Results, Channels & Lo Settlement', 'តារាងលទ្ធផល ប៉ុស្តិ៍ និងទូទាត់ឡូ', lang)}
              </h2>
              <span
                className={`rounded-[6px] px-2.5 py-0.5 font-mono text-[11px] font-bold uppercase ${
                  isConfirmed
                    ? 'bg-emerald-100 dark:bg-emerald-950 text-emerald-800 dark:text-emerald-300 border border-emerald-300 dark:border-emerald-700'
                    : isDraft || hasAnyDigitsEntered
                    ? 'bg-amber-100 dark:bg-amber-950 text-amber-800 dark:text-amber-300 border border-amber-300 dark:border-amber-700'
                    : 'bg-[#f4f6f9] dark:bg-[#1f2634] text-[#6b7280] dark:text-[#94a3b8] border border-[#dce1e8] dark:border-[#374151]'
                }`}
              >
                {isConfirmed
                  ? 'Confirmed Settled'
                  : isDraft || hasAnyDigitsEntered
                  ? 'Draft Preview'
                  : 'Unentered'}
              </span>
            </div>
            <p className="mt-0.5 text-xs text-[#6b7280] dark:text-[#94a3b8]">
              {selectedDate} · {cfg.enName} ({cfg.sourceName})
              {drawResult?.sourceLabel ? ` · ${drawResult.sourceLabel}` : ''}
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={handleFetchLiveResults}
              title="Fetch deterministic reference codes for this date and session"
              className="apple-btn-secondary-pill km-label min-h-[44px] inline-flex items-center gap-2 px-4 py-2 text-xs font-semibold"
            >
              <DownloadCloud className="h-4 w-4" />
              <span>{bi('Fetch Reference Codes', 'ទាញលេខយោង', lang)}</span>
            </button>

            <button
              type="button"
              disabled={!hasAnyDigitsEntered}
              onClick={handleConfirmAndSettle}
              className="apple-btn-primary km-label min-h-[44px] inline-flex items-center gap-2 px-4 py-2 text-xs sm:text-sm font-semibold disabled:bg-[#cbd5e1] dark:disabled:bg-[#374151] disabled:text-[#6b7280] dark:disabled:text-[#94a3b8]"
            >
              <CheckCircle2 className="h-4 w-4" />
              <span>
                {isConfirmed
                  ? bi('Update Settlement', 'ធ្វើបច្ចុប្បន្នភាពលទ្ធផល', lang)
                  : bi('Confirm & Settle', 'បញ្ជាក់ និងទូទាត់', lang)}
              </span>
            </button>

            {(isConfirmed || isDraft || hasAnyDigitsEntered) && (
              <button
                type="button"
                onClick={handleResetToUnentered}
                className="apple-btn-press min-h-[44px] inline-flex items-center gap-1.5 rounded-[10px] border border-[#dce1e8] dark:border-[#374151] bg-[#fafbfc] dark:bg-[#1f2634] px-3.5 py-2 text-xs font-semibold text-[#374151] dark:text-[#e2e8f0]"
              >
                <RotateCcw className="h-3.5 w-3.5" />
                <span>Clear</span>
              </button>
            )}
          </div>
        </div>

        {/* Mobile Tab Switcher (< md) */}
        <div className="mt-4 grid grid-cols-3 gap-1 rounded-full border border-[#dce1e8] dark:border-[#374151] bg-[#f4f6f9] dark:bg-[#1f2634] p-1 md:hidden">
          {(
            [
              { id: 'DRAW', label: 'Result Grid' },
              { id: 'POSTS_LO', label: 'Channels & Lo' },
              { id: 'SETTLE', label: 'Settlement' },
            ] as const
          ).map((tab) => (
            <button
              key={tab.id}
              type="button"
              onClick={() => setMobileTab(tab.id)}
              className={`min-h-[42px] rounded-full px-2 py-1 text-xs font-semibold ${
                mobileTab === tab.id
                  ? 'bg-[#0066cc] text-white'
                  : 'text-[#374151] dark:text-[#e2e8f0]'
              }`}
            >
              {tab.label}
            </button>
          ))}
        </div>
      </section>

      {/* Settlement KPI Summary Strip */}
      <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
        <div className="ledger-card rounded-[16px] border border-[#dce1e8] dark:border-[#2A303C] bg-white dark:bg-[#181e29] p-4 sm:p-5">
          <div className="text-xs font-semibold text-[#6b7280] dark:text-[#94a3b8]">
            Net Billed Sales
          </div>
          <div className="mt-2 font-mono-digits text-[1.75rem] sm:text-[2.125rem] leading-tight font-bold text-[#111827] dark:text-white">
            {formatKHR(totalNetCollectedKHR)}
          </div>
          <div className="mt-1 font-mono-digits text-sm text-[#6b7280] dark:text-[#94a3b8]">
            {formatUSD(totalNetCollectedKHR, rate)}
          </div>
        </div>

        <div className="ledger-card rounded-[16px] border border-[#dce1e8] dark:border-[#2A303C] bg-white dark:bg-[#181e29] p-4 sm:p-5">
          <div className="km-label text-xs font-semibold text-[#6b7280] dark:text-[#94a3b8]">
            Matched Hits (Channels + Lo)
          </div>
          <div className="mt-2 font-mono-digits text-[1.75rem] sm:text-[2.125rem] leading-tight font-bold text-[#111827] dark:text-white">
            {settlementSummary.totalHits} hits · {settlementSummary.winners.length} orders
          </div>
          <div className="mt-1 text-sm text-[#6b7280] dark:text-[#94a3b8] tabular-nums">
            Across {activeTickets.length} active orders
          </div>
        </div>

        <div className="ledger-card rounded-[16px] border border-[#dce1e8] dark:border-[#2A303C] bg-white dark:bg-[#181e29] p-4 sm:p-5">
          <div className="text-xs font-semibold text-[#6b7280] dark:text-[#94a3b8]">
            Total Payback Owed
          </div>
          <div className="mt-2 font-mono-digits text-[1.75rem] sm:text-[2.125rem] leading-tight font-bold text-amber-800 dark:text-amber-300">
            {formatKHR(settlementSummary.totalPaybackKHR)}
          </div>
          <div className="mt-1 font-mono-digits text-sm text-[#6b7280] dark:text-[#94a3b8]">
            {formatUSD(settlementSummary.totalPaybackKHR, rate)}
          </div>
        </div>

        <div
          className={`ledger-card rounded-[16px] border p-4 sm:p-5 ${
            netProfitKHR >= 0
              ? 'border-emerald-300 dark:border-emerald-800 bg-emerald-50 dark:bg-emerald-950/50'
              : 'border-red-300 dark:border-red-800 bg-red-50 dark:bg-red-950/50'
          }`}
        >
          <div className="text-xs font-semibold text-[#374151] dark:text-[#e2e8f0]">
            Session Net {netProfitKHR >= 0 ? 'PROFIT' : 'LOSS'}
          </div>
          <div
            className={`mt-2 font-mono-digits text-[1.75rem] sm:text-[2.125rem] leading-tight font-bold ${
              netProfitKHR >= 0
                ? 'text-emerald-800 dark:text-emerald-300'
                : 'text-red-800 dark:text-red-300'
            }`}
          >
            {formatMoney(netProfitKHR, rate, settings.currencyDisplay)}
          </div>
          <div className="mt-1 text-sm font-semibold text-[#6b7280] dark:text-[#94a3b8]">
            {isConfirmed ? 'Official Ledger' : 'Pre-Settle Preview'}
          </div>
        </div>
      </div>

      {/* Responsive Split Workspace: Left Reference Result Table | Right Channels (ហូ, A, B, C, D, F) + Lo Pool */}
      <div className="grid grid-cols-1 gap-5 md:grid-cols-12">
        {/* Left: Multi-Station Reference Result Table */}
        <section
          className={`md:col-span-7 ledger-card rounded-[18px] border border-[#dce1e8] dark:border-[#2A303C] bg-white dark:bg-[#181e29] p-4 sm:p-5 ${
            mobileTab === 'DRAW' ? 'block' : 'hidden md:block'
          }`}
        >
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#edf0f5] dark:border-[#2A303C] pb-3">
            <div>
              <h3 className="apple-display km-label text-base font-semibold text-[#111827] dark:text-white">
                {bi('Reference Result Grid', 'តារាងលទ្ធផលពេញលេញ', lang)} ({cfg.sourceName})
              </h3>
              <p className="text-xs text-[#6b7280] dark:text-[#94a3b8]">
                Auto-advances on full digits · Feeds Channels (ហូ, A, B, C, D, F) &amp; Lo pool automatically
              </p>
            </div>
            {highlightedLoNum && (
              <button
                type="button"
                onClick={() => setHighlightedLoNum(null)}
                className="inline-flex min-h-[36px] items-center gap-1 rounded-[8px] border border-emerald-500/50 bg-emerald-500/15 px-3 py-1 font-mono text-xs font-semibold text-emerald-700 dark:text-emerald-300"
              >
                <Sparkles className="h-3.5 w-3.5" />
                <span>Highlighting: *{highlightedLoNum} ×</span>
              </button>
            )}
          </div>

          <div className="mt-3 overflow-x-auto">
            <table className="w-full min-w-[400px] border-collapse text-left text-xs">
              <thead>
                <tr className="border-b border-[#dce1e8] dark:border-[#374151] text-[11px] font-semibold text-[#6b7280] dark:text-[#94a3b8]">
                  <th className="py-2 pr-2 w-24">Tier</th>
                  {stationIds.map((sid) => (
                    <th key={sid} className="py-2 px-1.5">
                      <input
                        type="text"
                        value={stationsForm[sid]?.name ?? sid}
                        onChange={(e) => handleStationNameChange(sid, e.target.value)}
                        aria-label={`Station ${sid} name`}
                        className="w-full rounded-[6px] border border-transparent hover:border-[#cbd5e1] dark:hover:border-[#374151] focus:border-[#0071e3] bg-transparent px-1.5 py-0.5 text-xs font-bold text-[#111827] dark:text-white focus:outline-none"
                      />
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody className="divide-y divide-[#edf0f5] dark:divide-[#2A303C]">
                {prizeTiers.map((tier) => {
                  const isSpecialOrMain = tier.key === 'special' || tier.key === 'eighth';
                  return (
                    <tr
                      key={tier.key}
                      className={
                        isSpecialOrMain
                          ? 'bg-[#f4f6f9] dark:bg-[#131822]'
                          : 'hover:bg-[#fafbfc] dark:hover:bg-[#1f2634]/60'
                      }
                    >
                      <td className="py-2.5 pr-2 align-top font-semibold text-[#374151] dark:text-[#e2e8f0] whitespace-nowrap">
                        <div>{tier.label}</div>
                        <div className="km-label text-[11px] font-normal text-[#6b7280] dark:text-[#94a3b8]">
                          {tier.kmLabel} · {tier.digits}D
                        </div>
                      </td>
                      {stationIds.map((sid) => {
                        const colVals = stationsForm[sid]?.prizes?.[tier.key] ?? [];
                        return (
                          <td key={sid} className="py-2 px-1.5 align-top">
                            <div
                              className={`grid gap-1.5 ${
                                tier.count >= 4
                                  ? 'grid-cols-2'
                                  : tier.count >= 2
                                  ? 'grid-cols-1 sm:grid-cols-2'
                                  : 'grid-cols-1'
                              }`}
                            >
                              {Array.from({ length: tier.count }, (_, slotIdx) => {
                                const val = colVals[slotIdx] ?? '';
                                const flatIdx = cellIndexLookup.get(`${sid}_${tier.key}_${slotIdx}`);
                                const matchedHighlight = isCellHighlighted(val);
                                const isPostSourceCell =
                                  (selectedSession === 'PM_1630' &&
                                    ((tier.key === 'eighth' && slotIdx === 0) ||
                                      (tier.key === 'seventh' && slotIdx === 0) ||
                                      (tier.key === 'special' && (sid === 'S1' || sid === 'S2')))) ||
                                  (selectedSession === 'EV_1830' &&
                                    (tier.key === 'special' || tier.key === 'seventh' || tier.key === 'sixth'));

                                return (
                                  <input
                                    key={slotIdx}
                                    ref={(el) => {
                                      if (flatIdx !== undefined) {
                                        cellRefs.current[flatIdx] = el;
                                      }
                                    }}
                                    type="text"
                                    inputMode="numeric"
                                    maxLength={tier.digits}
                                    value={val}
                                    onChange={(e) =>
                                      handleStationCellChange(
                                        sid,
                                        tier.key,
                                        slotIdx,
                                        tier.digits,
                                        e.target.value
                                      )
                                    }
                                    placeholder={'•'.repeat(tier.digits)}
                                    aria-label={`${sid} ${tier.label} slot ${slotIdx + 1}`}
                                    className={`font-code-condensed h-11 w-full rounded-[8px] border px-1.5 text-center text-xl sm:text-[1.375rem] font-extrabold tracking-wider transition-colors focus:outline-none ${
                                      matchedHighlight
                                        ? 'border-emerald-500 bg-emerald-500/20 text-emerald-700 dark:text-emerald-200 ring-1 ring-emerald-500'
                                        : isPostSourceCell
                                        ? 'border-[#0066cc]/45 dark:border-[#2997ff]/45 bg-[#eef5ff] dark:bg-[#192338] text-[#111827] dark:text-white focus:border-[#0071e3]'
                                        : 'border-[#dce1e8] dark:border-[#374151] bg-[#fafbfc] dark:bg-[#111620] text-[#111827] dark:text-white focus:border-[#0071e3]'
                                    }`}
                                  />
                                );
                              })}
                            </div>
                          </td>
                        );
                      })}
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </section>

        {/* Right: Derived Channels (ហូ, A, B, C, D, F) + Lo Pool Inspector */}
        <div
          className={`md:col-span-5 space-y-5 ${
            mobileTab === 'POSTS_LO' ? 'block' : 'hidden md:block'
          }`}
        >
          {/* Channels ហូ, A, B, C, D, F Panel */}
          <section className="ledger-card rounded-[18px] border border-[#dce1e8] dark:border-[#2A303C] bg-white dark:bg-[#181e29] p-4 sm:p-5">
            <div className="flex items-center justify-between gap-2 border-b border-[#edf0f5] dark:border-[#2A303C] pb-3">
              <div>
                <h3 className="apple-display km-label text-base font-semibold text-[#111827] dark:text-white">
                  {bi('Channel Results (ហូ, A, B, C, D, F)', 'លទ្ធផលតាមប៉ុស្តិ៍ (ហូ, A, B, C, D, F)', lang)}
                </h3>
                <p className="text-xs text-[#6b7280] dark:text-[#94a3b8]">
                  Auto-derived from Reference Grid · Edit any field to override manually
                </p>
              </div>
            </div>

            <div className="mt-3 space-y-2.5">
              {ALL_POSTS.map((post) => {
                const isOverridden = Boolean(postOverrides[post]);
                const nums = effectivePosts[post];
                return (
                  <div
                    key={post}
                    className="flex flex-wrap items-center justify-between gap-2.5 rounded-[12px] border border-[#dce1e8] dark:border-[#374151] bg-[#f4f6f9] dark:bg-[#1f2634] px-3.5 py-2.5"
                  >
                    <div className="min-w-0">
                      <div className="flex items-center gap-2">
                        <span className="km-label inline-flex h-8 min-w-[2rem] px-1.5 items-center justify-center rounded-[8px] bg-[#0066cc] text-sm font-bold text-white">
                          {POST_LABELS[post].short}
                        </span>
                        <span className="km-label text-sm font-semibold text-[#111827] dark:text-white">
                          {POST_LABELS[post].en}
                        </span>
                        {isOverridden && (
                          <button
                            type="button"
                            onClick={() => handleClearPostOverride(post)}
                            title="Reset back to auto-derived Reference Grid value"
                            className="rounded-[6px] border border-amber-400/60 bg-amber-500/15 px-2 py-0.5 text-[11px] font-bold text-amber-700 dark:text-amber-300"
                          >
                            Override ×
                          </button>
                        )}
                      </div>
                      <div className="mt-0.5 text-[11px] text-[#6b7280] dark:text-[#94a3b8]">
                        {getPostDerivationHint(selectedSession, post)}
                      </div>
                    </div>

                    <div className="flex items-center gap-2.5">
                      <div className="flex items-center gap-1.5">
                        <span className="km-label text-xs font-semibold text-[#6b7280] dark:text-[#94a3b8]">
                          2 លេខ
                        </span>
                        <input
                          id={`res-${post}-2d`}
                          type="text"
                          inputMode="numeric"
                          maxLength={2}
                          value={nums.twoDigit}
                          onChange={(e) => handlePostOverrideChange(post, 'twoDigit', e.target.value)}
                          placeholder="00"
                          className="font-code-condensed h-12 w-14 rounded-[9px] border border-[#cbd5e1] dark:border-[#374151] bg-white dark:bg-[#111620] text-center text-2xl font-extrabold tracking-wider text-[#111827] dark:text-white focus:border-[#0071e3] focus:outline-none"
                        />
                      </div>
                      <div className="flex items-center gap-1.5">
                        <span className="km-label text-xs font-semibold text-[#6b7280] dark:text-[#94a3b8]">
                          3 លេខ
                        </span>
                        <input
                          id={`res-${post}-3d`}
                          type="text"
                          inputMode="numeric"
                          maxLength={3}
                          value={nums.threeDigit}
                          onChange={(e) =>
                            handlePostOverrideChange(post, 'threeDigit', e.target.value)
                          }
                          placeholder="000"
                          className="font-code-condensed h-12 w-[4.5rem] rounded-[9px] border border-[#cbd5e1] dark:border-[#374151] bg-white dark:bg-[#111620] text-center text-2xl font-extrabold tracking-wider text-[#111827] dark:text-white focus:border-[#0071e3] focus:outline-none"
                        />
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          </section>

          {/* ឡូ (Lo) Extracted Pool & Hit Counter */}
          <section className="ledger-card rounded-[18px] border border-[#dce1e8] dark:border-[#2A303C] bg-white dark:bg-[#181e29] p-4 sm:p-5">
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#edf0f5] dark:border-[#2A303C] pb-3">
              <div>
                <h3 className="apple-display km-label text-base font-semibold text-[#111827] dark:text-white">
                  {bi('ឡូ (Lo) Hit Pool', 'បញ្ជីលេខឡូ និងចំនួនជាន់', lang)}
                </h3>
                <p className="km-label text-xs text-[#6b7280] dark:text-[#94a3b8]">
                  All 2 លេខ &amp; 3 លេខ endings across tiers · Multi-hit pays N × bet × rate
                </p>
              </div>
              <span className="font-mono-digits text-xs font-semibold text-emerald-700 dark:text-emerald-400">
                {loPool.length} entries
              </span>
            </div>

            <div className="mt-3 flex flex-wrap items-center gap-2">
              <div className="relative flex-1 min-w-[140px]">
                <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-[#6b7280]" />
                <input
                  type="text"
                  inputMode="numeric"
                  value={loSearch}
                  onChange={(e) => setLoSearch(e.target.value.replace(/\D/g, ''))}
                  placeholder="Find 68 or 456..."
                  className="font-mono-digits h-10 w-full rounded-[9px] border border-[#dce1e8] dark:border-[#374151] bg-[#f4f6f9] dark:bg-[#1f2634] pl-8 pr-2.5 text-sm font-semibold text-[#111827] dark:text-white focus:border-[#0071e3] focus:outline-none"
                />
              </div>

              <div className="inline-flex rounded-[9px] border border-[#dce1e8] dark:border-[#374151] bg-[#f4f6f9] dark:bg-[#1f2634] p-0.5 text-xs font-semibold">
                {(['ALL', '2D', '3D', 'MULTI'] as const).map((m) => (
                  <button
                    key={m}
                    type="button"
                    onClick={() => setLoFilterMode(m)}
                    className={`min-h-[36px] rounded-[7px] px-2.5 py-1 ${
                      loFilterMode === m
                        ? 'bg-[#0066cc] text-white'
                        : 'text-[#4b5563] dark:text-[#94a3b8]'
                    }`}
                  >
                    {m === 'MULTI' ? '2+ Hits' : m === '2D' ? '2 លេខ' : m === '3D' ? '3 លេខ' : m}
                  </button>
                ))}
              </div>

              {stationIds.length > 1 && (
                <select
                  value={loStationFilter}
                  onChange={(e) => setLoStationFilter(e.target.value as StationId | 'ALL')}
                  aria-label="Filter Lo by station"
                  className="h-10 rounded-[9px] border border-[#dce1e8] dark:border-[#374151] bg-[#f4f6f9] dark:bg-[#1f2634] px-2.5 text-xs font-semibold text-[#111827] dark:text-white focus:outline-none"
                >
                  <option value="ALL">All Stations</option>
                  {stationIds.map((sid) => (
                    <option key={sid} value={sid}>
                      {sid}
                    </option>
                  ))}
                </select>
              )}
            </div>

            {filteredLoPool.length === 0 ? (
              <div className="py-6 text-center text-xs text-[#6b7280] dark:text-[#94a3b8]">
                Enter codes in the Reference Grid or click Fetch Reference Codes to inspect Lo hits.
              </div>
            ) : (
              <div className="mt-3 max-h-72 overflow-y-auto grid grid-cols-2 sm:grid-cols-3 gap-2 pr-1">
                {filteredLoPool.slice(0, 80).map((entry) => {
                  const isActive = highlightedLoNum === entry.number;
                  return (
                    <button
                      key={`${entry.stationId}_${entry.betType}_${entry.number}`}
                      type="button"
                      onClick={() =>
                        setHighlightedLoNum((prev) =>
                          prev === entry.number ? null : entry.number
                        )
                      }
                      className={`min-h-[44px] flex items-center justify-between rounded-[9px] border px-2.5 py-2 transition-colors ${
                        isActive
                          ? 'border-emerald-500 bg-emerald-500/20 text-emerald-700 dark:text-emerald-200'
                          : entry.hitCount >= 2
                          ? 'border-amber-400/60 dark:border-amber-700 bg-amber-50 dark:bg-amber-950/40 text-[#111827] dark:text-white'
                          : 'border-[#dce1e8] dark:border-[#374151] bg-[#fafbfc] dark:bg-[#1f2634] text-[#111827] dark:text-white hover:border-[#0066cc]'
                      }`}
                    >
                      <span className="font-code-condensed text-lg sm:text-xl font-extrabold tracking-wide">
                        {entry.stationId}:{entry.number}
                      </span>
                      <span
                        className={`font-code-condensed rounded px-1.5 py-0.5 text-sm font-extrabold ${
                          entry.hitCount >= 2
                            ? 'bg-amber-500 text-black'
                            : 'bg-[#e2e8f0] dark:bg-[#374151] text-[#374151] dark:text-[#e2e8f0]'
                        }`}
                      >
                        ×{entry.hitCount}
                      </span>
                    </button>
                  );
                })}
              </div>
            )}
          </section>
        </div>
      </div>

      {/* Pre-Settlement Customer & Partner Summary & Detailed Winners Table */}
      <div className={`space-y-5 ${mobileTab === 'SETTLE' ? 'block' : 'hidden md:block'}`}>
        {/* Customer & Partner Pre-Settlement Breakdown */}
        <section className="ledger-card rounded-[18px] border border-[#dce1e8] dark:border-[#2A303C] bg-white dark:bg-[#181e29] p-5">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#edf0f5] dark:border-[#2A303C] pb-3.5">
            <div className="flex items-center gap-2">
              <Users className="h-5 w-5 text-[#0066cc] dark:text-[#2997ff]" />
              <h3 className="apple-display km-label text-base sm:text-lg font-semibold text-[#111827] dark:text-white">
                {bi('Customer & Partner Pre-Settlement Preview', 'សង្ខេបទូទាត់តាមអតិថិជន និងដៃគូ', lang)}
              </h3>
            </div>
            <span className="text-xs font-medium text-[#6b7280] dark:text-[#94a3b8]">
              {isConfirmed ? 'Committed Official Ledger' : 'Live Preview Before Commit'}
            </span>
          </div>

          {buyerPreviews.length === 0 ? (
            <div className="py-8 text-center text-sm text-[#6b7280] dark:text-[#94a3b8]">
              No active orders in this session yet.
            </div>
          ) : (
            <div className="mt-3 overflow-x-auto">
              <table className="w-full min-w-[740px] text-left text-sm">
                <thead>
                  <tr className="border-b border-[#dce1e8] dark:border-[#374151] text-xs font-semibold text-[#6b7280] dark:text-[#94a3b8]">
                    <th className="py-2.5 pr-3">Customer / Partner</th>
                    <th className="py-2.5 pr-3 text-right">Net Billed</th>
                    <th className="py-2.5 pr-3 text-right">Unpaid Credit</th>
                    <th className="py-2.5 pr-3 text-right">Channel Payout</th>
                    <th className="py-2.5 pr-3 text-right">Lo Payout</th>
                    <th className="py-2.5 text-right">Net Payable / Receivable</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#edf0f5] dark:divide-[#2A303C]">
                  {buyerPreviews.map((bp) => (
                    <tr key={bp.buyerId} className="hover:bg-[#f4f6f9] dark:hover:bg-[#1f2634]">
                      <td className="py-3 pr-3 font-semibold text-[#111827] dark:text-white">
                        {bp.buyerName}
                        <span className="ml-2 font-mono-digits text-xs font-normal text-[#6b7280] dark:text-[#94a3b8]">
                          ({bp.ticketCount} ord)
                        </span>
                      </td>
                      <td className="py-3 pr-3 text-right font-mono-digits text-base text-[#374151] dark:text-[#e2e8f0]">
                        {formatKHR(bp.netBilledKHR)}
                      </td>
                      <td className="py-3 pr-3 text-right font-mono-digits text-base text-amber-700 dark:text-amber-300">
                        {bp.unpaidCreditKHR > 0 ? formatKHR(bp.unpaidCreditKHR) : '—'}
                      </td>
                      <td className="py-3 pr-3 text-right font-mono-digits text-base text-[#111827] dark:text-white">
                        {bp.postWinningsKHR > 0 ? formatKHR(bp.postWinningsKHR) : '—'}
                      </td>
                      <td className="py-3 pr-3 text-right font-mono-digits text-base text-emerald-700 dark:text-emerald-300">
                        {bp.loWinningsKHR > 0 ? formatKHR(bp.loWinningsKHR) : '—'}
                      </td>
                      <td className="py-3 text-right font-mono-digits text-base font-semibold">
                        {bp.netPayableToBuyerKHR > 0 ? (
                          <span className="text-emerald-700 dark:text-emerald-300">
                            Pay {formatKHR(bp.netPayableToBuyerKHR)}
                          </span>
                        ) : bp.netPayableToBuyerKHR < 0 ? (
                          <span className="text-amber-700 dark:text-amber-300">
                            Collect {formatKHR(Math.abs(bp.netPayableToBuyerKHR))}
                          </span>
                        ) : (
                          <span className="text-[#6b7280] dark:text-[#94a3b8]">Even (0 ៛)</span>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>

        {/* Detailed Matched Orders & Payouts Summary Table */}
        <section className="ledger-card rounded-[18px] border border-[#dce1e8] dark:border-[#2A303C] bg-white dark:bg-[#181e29] p-5">
          <div className="flex items-center gap-2 border-b border-[#edf0f5] dark:border-[#2A303C] pb-3.5">
            <Trophy className="h-5 w-5 text-[#0066cc] dark:text-[#2997ff]" />
            <h3 className="apple-display km-label text-lg font-semibold text-[#111827] dark:text-white">
              {bi('Matched Orders & Payouts', 'វិក្កយបត្រឈ្នះ និងការទូទាត់', lang)}
            </h3>
          </div>

          {!hasAnyDigitsEntered ? (
            <div className="py-10 text-center text-sm text-[#6b7280] dark:text-[#94a3b8]">
              Enter reference codes above or click{' '}
              <span className="font-semibold text-[#0066cc] dark:text-[#2997ff]">
                Fetch Reference Codes
              </span>{' '}
              to scan all Channel &amp; Lo orders for matches.
            </div>
          ) : settlementSummary.winners.length === 0 ? (
            <div className="py-10 text-center text-sm font-semibold text-emerald-800 dark:text-emerald-300">
              No matching hits found for these reference codes across {activeTickets.length} active orders. Operator keeps 100% of Net Billed Sales.
            </div>
          ) : (
            <div className="mt-4 overflow-x-auto">
              <table className="w-full min-w-[780px] text-left text-sm">
                <thead>
                  <tr className="border-b border-[#dce1e8] dark:border-[#374151] text-xs font-semibold text-[#6b7280] dark:text-[#94a3b8]">
                    <th className="py-3 pr-3">Order #</th>
                    <th className="py-3 pr-3">Customer</th>
                    <th className="py-3 pr-3">Matched Hits</th>
                    <th className="py-3 pr-3 text-right">Total Payout</th>
                    <th className="py-3 pr-3 text-right">Unpaid Order</th>
                    <th className="py-3 pr-3 text-right">Net Payout Due</th>
                    <th className="py-3 text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#edf0f5] dark:divide-[#2A303C]">
                  {settlementSummary.winners.map((ws) => (
                    <tr key={ws.ticket.id} className="hover:bg-[#f4f6f9] dark:hover:bg-[#1f2634]">
                      <td className="py-3.5 pr-3 align-top font-mono-digits text-base font-semibold text-[#111827] dark:text-white">
                        #{ws.ticket.id}
                        <div className="text-xs font-normal text-[#6b7280] dark:text-[#94a3b8]">
                          {ws.hitCount} match{ws.hitCount > 1 ? 'es' : ''}
                        </div>
                      </td>
                      <td className="py-3.5 pr-3 align-top font-semibold text-[#111827] dark:text-white">
                        {ws.ticket.buyerName}
                      </td>
                      <td className="py-3.5 pr-3 align-top">
                        <div className="flex flex-wrap gap-1.5">
                          {ws.hits.map((h, idx) => (
                            <span
                              key={idx}
                              className="km-label rounded border border-emerald-300 dark:border-emerald-700 bg-emerald-50 dark:bg-emerald-950/60 px-2.5 py-1 text-xs font-semibold text-emerald-900 dark:text-emerald-200"
                            >
                              <span className="font-code-condensed text-base font-extrabold tracking-wide">
                                {h.betMode === 'LO'
                                  ? `ឡូ ${h.stationId ?? 'S1'}:${h.matchedNumber}`
                                  : `${formatPostBadge(h.post)}:${h.matchedNumber}`}
                              </span>{' '}
                              <span className="font-mono-digits">
                                {h.betMode === 'LO'
                                  ? `(${h.hitMultiplierCount ?? 1}×${h.unitBetKHR.toLocaleString()}×${h.multiplier})`
                                  : `(${h.unitBetKHR.toLocaleString()}×${h.multiplier})`}
                              </span>
                            </span>
                          ))}
                        </div>
                      </td>
                      <td className="py-3.5 pr-3 text-right align-top font-mono-digits text-base font-semibold text-[#111827] dark:text-white">
                        {formatKHR(ws.totalWinningsKHR)}
                      </td>
                      <td className="py-3.5 pr-3 text-right align-top font-mono-digits text-base text-amber-700 dark:text-amber-300">
                        {ws.unpaidCostKHR > 0 ? `-${formatKHR(ws.unpaidCostKHR)}` : '—'}
                      </td>
                      <td className="py-3.5 pr-3 text-right align-top font-mono-digits">
                        <div className="text-base font-bold text-emerald-800 dark:text-emerald-300">
                          {formatKHR(ws.netPayoutDueKHR)}
                        </div>
                        <div className="text-xs text-[#6b7280] dark:text-[#94a3b8]">
                          {formatUSD(ws.netPayoutDueKHR, rate)}
                        </div>
                      </td>
                      <td className="py-3.5 text-right align-top">
                        <div className="inline-flex flex-wrap justify-end gap-2">
                          {ws.ticket.payoutSettled ? (
                            <span className="inline-flex min-h-[40px] items-center gap-1 rounded-[8px] border border-emerald-200 dark:border-emerald-800 bg-emerald-50 dark:bg-emerald-950/60 px-3 py-1.5 text-xs font-semibold text-emerald-800 dark:text-emerald-200">
                              <CheckCircle2 className="h-3.5 w-3.5" />
                              Paid Out
                            </span>
                          ) : (
                            <button
                              type="button"
                              onClick={() => onMarkPayoutSettled(ws.ticket.id)}
                              className="apple-btn-press min-h-[40px] rounded-[8px] border border-[#dce1e8] dark:border-[#374151] bg-[#fafbfc] dark:bg-[#1f2634] px-3 py-1.5 text-xs font-semibold text-[#111827] dark:text-white hover:bg-[#f4f6f9] dark:hover:bg-[#262f40]"
                            >
                              Mark Settled
                            </button>
                          )}

                          {selectedSession === 'PM_1630' && ws.netPayoutDueKHR > 0 && (
                            <button
                              type="button"
                              onClick={() => onRolloverToEvening(ws)}
                              className="apple-btn-primary min-h-[40px] inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-semibold"
                            >
                              <span>Roll Over Balance to 6:30 PM</span>
                              <ArrowRightCircle className="h-3.5 w-3.5" />
                            </button>
                          )}
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>
      </div>
    </div>
  );
};
