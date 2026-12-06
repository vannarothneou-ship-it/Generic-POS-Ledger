import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowRightCircle,
  CheckCircle2,
  CheckSquare,
  ClipboardPaste,
  DownloadCloud,
  RotateCcw,
  Search,
  Sparkles,
  Users,
} from 'lucide-react';
import {
  ALL_POSTS,
  AppSettings,
  BatchOrder,
  BatchTierKey,
  ChannelMatrixMap,
  ChannelReferenceCodes,
  OrderSettlement,
  POST_LABELS,
  PostId,
  RegionCycleColumn,
  RegionId,
  SessionId,
  SESSION_CONFIGS,
  WindowReferenceRecord,
} from '../types/pos';
import { bi, formatKHR, formatMoney, formatPostBadge, formatUSD } from '../utils/formatters';
import { hasRegionReferenceData, resolveEffectivePosts } from '../utils/settlementSelectors';
import {
  computeCustomerSettlementPreviews,
  createEmptyRegions,
  derivePostsFromRegions,
  EV_SEQUENCE_SLOTS,
  extractLoPool,
  generateDeterministicReferenceSheet,
  getCycleTierSchema,
  getDefaultRegionIds,
  getEveningSequenceNumber,
  getPostDerivationHint,
  getSourcePostsForCell,
  getWindowKey,
  parseSessionPrizeText,
  settleSession,
} from '../utils/settlementEngine';

interface SettlementModuleProps {
  selectedDate: string;
  selectedSession: SessionId;
  sessionOrders: BatchOrder[];
  windowResult: WindowReferenceRecord | undefined;
  settings: AppSettings;
  onSaveWindowResult: (record: WindowReferenceRecord) => void;
  onMarkSettlementCleared: (orderId: string) => void;
  onRolloverToEvening: (settlement: OrderSettlement) => void;
}

type MobileTab = 'GRID' | 'POSTS' | 'SETTLE';

export const SettlementModule: React.FC<SettlementModuleProps> = ({
  selectedDate,
  selectedSession,
  sessionOrders,
  windowResult,
  settings,
  onSaveWindowResult,
  onMarkSettlementCleared,
  onRolloverToEvening,
}) => {
  const lang = settings.languageMode;
  const rate = settings.exchangeRateKHRPerUSD;
  const cfg = SESSION_CONFIGS[selectedSession];

  const cycleTiers = useMemo(() => getCycleTierSchema(selectedSession), [selectedSession]);
  const regionIds = useMemo(() => getDefaultRegionIds(selectedSession), [selectedSession]);

  const [regionsForm, setRegionsForm] = useState<Partial<Record<RegionId, RegionCycleColumn>>>(
    () => windowResult?.regions ?? createEmptyRegions(selectedSession)
  );
  const [postOverrides, setPostOverrides] = useState<Partial<Record<PostId, ChannelReferenceCodes>>>(
    () => windowResult?.postOverrides ?? {}
  );
  const [legacyPostsFallback, setLegacyPostsFallback] = useState<ChannelMatrixMap | null>(
    () => (!windowResult?.regions && windowResult?.posts ? windowResult.posts : null)
  );

  const [loFilterMode, setLoFilterMode] = useState<'ALL' | 'TIER_2' | 'TIER_3' | 'MULTI'>('ALL');
  const [loSearch, setLoSearch] = useState<string>('');
  const [highlightedLoNum, setHighlightedLoNum] = useState<string | null>(null);
  const [hoveredPost, setHoveredPost] = useState<PostId | null>(null);
  const [selectedPost, setSelectedPost] = useState<PostId | null>(null);
  const [mobileTab, setMobileTab] = useState<MobileTab>('GRID');
  const [showResetConfirm, setShowResetConfirm] = useState(false);
  const [evDrawView, setEvDrawView] = useState<'GRID' | 'SEQUENCE'>('GRID');
  const [showPasteDrawer, setShowPasteDrawer] = useState(false);
  const [pasteText, setPasteText] = useState('');
  const [pasteFeedback, setPasteFeedback] = useState<{
    parsedCount: number;
    totalSlots: number;
    warnings: string[];
  } | null>(null);

  const activePostHighlight = hoveredPost ?? selectedPost;
  const cellRefs = useRef<Array<HTMLInputElement | null>>([]);

  useEffect(() => {
    setRegionsForm(windowResult?.regions ?? createEmptyRegions(selectedSession));
    setPostOverrides(windowResult?.postOverrides ?? {});
    setLegacyPostsFallback(!windowResult?.regions && windowResult?.posts ? windowResult.posts : null);
    setHighlightedLoNum(null);
    setHoveredPost(null);
    setSelectedPost(null);
    setPasteFeedback(null);
  }, [windowResult, selectedDate, selectedSession]);

  const hasAnyRegionData = useMemo(
    () => hasRegionReferenceData(regionIds, regionsForm),
    [regionIds, regionsForm]
  );

  const effectivePosts: ChannelMatrixMap = useMemo(
    () =>
      resolveEffectivePosts(
        hasAnyRegionData,
        regionsForm,
        selectedSession,
        postOverrides,
        legacyPostsFallback
      ),
    [hasAnyRegionData, regionsForm, selectedSession, postOverrides, legacyPostsFallback]
  );

  const activeOrders = useMemo(
    () => sessionOrders.filter((o) => o.status === 'ACTIVE'),
    [sessionOrders]
  );

  const previewRecord: WindowReferenceRecord = useMemo(
    () => ({
      key: getWindowKey(selectedDate, selectedSession),
      date: selectedDate,
      session: selectedSession,
      posts: effectivePosts,
      regions: hasAnyRegionData ? regionsForm : undefined,
      postOverrides,
      status: windowResult?.status === 'UNENTERED' || !windowResult ? 'DRAFT' : windowResult.status,
      sourceLabel: windowResult?.sourceLabel ?? 'Manual S1 Draw Sheet',
      fetchedAt: windowResult?.fetchedAt,
      confirmedAt: windowResult?.confirmedAt,
    }),
    [selectedDate, selectedSession, effectivePosts, hasAnyRegionData, regionsForm, postOverrides, windowResult]
  );

  const settlementSummary = useMemo(
    () => settleSession(activeOrders, previewRecord),
    [activeOrders, previewRecord]
  );

  const customerPreviews = useMemo(
    () => computeCustomerSettlementPreviews(settlementSummary.settlements),
    [settlementSummary.settlements]
  );

  const loPool = useMemo(
    () => extractLoPool(hasAnyRegionData ? regionsForm : undefined, regionIds),
    [hasAnyRegionData, regionsForm, regionIds]
  );

  const filteredLoPool = useMemo(() => {
    const q = loSearch.trim();
    return loPool.filter((entry) => {
      if (loFilterMode === 'TIER_2' && entry.skuTier !== 'TIER_2') return false;
      if (loFilterMode === 'TIER_3' && entry.skuTier !== 'TIER_3') return false;
      if (loFilterMode === 'MULTI' && entry.matchCount < 2) return false;
      if (q && !entry.number.includes(q)) return false;
      return true;
    });
  }, [loPool, loFilterMode, loSearch]);

  const totalNetCollectedKHR = activeOrders.reduce((s, o) => s + o.netTotalKHR, 0);
  const netMarginKHR = totalNetCollectedKHR - settlementSummary.totalSettlementKHR;

  const cellIndexLookup = useMemo(() => {
    const map = new Map<string, number>();
    let idx = 0;
    for (const tier of cycleTiers) {
      for (let i = 0; i < tier.count; i++) {
        for (const rid of regionIds) {
          map.set(`${rid}_${tier.key}_${i}`, idx++);
        }
      }
    }
    return map;
  }, [cycleTiers, regionIds]);

  const handleRegionCellChange = (
    regionId: RegionId,
    tierKey: BatchTierKey,
    slotIndex: number,
    expectedDigits: number,
    rawVal: string
  ) => {
    const digitsOnly = rawVal.replace(/\D/g, '').slice(0, expectedDigits);
    setLegacyPostsFallback(null);
    setRegionsForm((prev) => {
      const col = prev[regionId] ?? {
        id: regionId,
        name: regionId,
        tiers: {},
      };
      const existingArr = [...(col.tiers[tierKey] ?? [])];
      existingArr[slotIndex] = digitsOnly;
      return {
        ...prev,
        [regionId]: {
          ...col,
          tiers: {
            ...col.tiers,
            [tierKey]: existingArr,
          },
        },
      };
    });

    if (digitsOnly.length === expectedDigits) {
      const curIdx = cellIndexLookup.get(`${regionId}_${tierKey}_${slotIndex}`);
      if (curIdx !== undefined) {
        const nextEl = cellRefs.current[curIdx + 1];
        if (nextEl) {
          nextEl.focus();
          nextEl.select();
        }
      }
    }
  };

  const handleRegionNameChange = (regionId: RegionId, name: string) => {
    setRegionsForm((prev) => {
      const col = prev[regionId];
      if (!col) return prev;
      return {
        ...prev,
        [regionId]: { ...col, name },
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

  const handleLoadReferenceSheet = () => {
    const draft = generateDeterministicReferenceSheet(selectedDate, selectedSession);
    setRegionsForm(draft.regions ?? createEmptyRegions(selectedSession));
    setPostOverrides({});
    setLegacyPostsFallback(null);
    setPasteFeedback(null);
    onSaveWindowResult(draft);
  };

  const handleParsePastedSheet = () => {
    const parsed = parseSessionPrizeText(pasteText, selectedSession);
    setPasteFeedback({
      parsedCount: parsed.parsedCount,
      totalSlots: parsed.totalSlots,
      warnings: parsed.warnings,
    });
    if (parsed.parsedCount === 0) return;

    setRegionsForm(parsed.regions);
    setPostOverrides({});
    setLegacyPostsFallback(null);
    onSaveWindowResult({
      key: getWindowKey(selectedDate, selectedSession),
      date: selectedDate,
      session: selectedSession,
      posts: parsed.posts,
      regions: parsed.regions,
      postOverrides: {},
      status: 'DRAFT',
      sourceLabel: `Pasted S1 Sheet (${cfg.windowTimeLabel})`,
      fetchedAt: new Date().toISOString(),
    });
  };

  const handleConfirmAndSettle = () => {
    const confirmed: WindowReferenceRecord = {
      key: getWindowKey(selectedDate, selectedSession),
      date: selectedDate,
      session: selectedSession,
      posts: effectivePosts,
      regions: hasAnyRegionData ? regionsForm : undefined,
      postOverrides,
      status: 'CONFIRMED',
      sourceLabel: windowResult?.sourceLabel ?? `${cfg.sourceName} Official Sheet`,
      fetchedAt: windowResult?.fetchedAt ?? new Date().toISOString(),
      confirmedAt: new Date().toISOString(),
    };
    onSaveWindowResult(confirmed);
  };

  const handleResetToUnentered = () => {
    const emptyRegions = createEmptyRegions(selectedSession);
    setRegionsForm(emptyRegions);
    setPostOverrides({});
    setLegacyPostsFallback(null);
    onSaveWindowResult({
      key: getWindowKey(selectedDate, selectedSession),
      date: selectedDate,
      session: selectedSession,
      posts: derivePostsFromRegions(emptyRegions, selectedSession),
      regions: emptyRegions,
      postOverrides: {},
      status: 'UNENTERED',
    });
  };

  const isConfirmed = windowResult?.status === 'CONFIRMED';
  const isDraft = windowResult?.status === 'DRAFT';

  const hasAnyDigitsEntered =
    hasAnyRegionData ||
    ALL_POSTS.some(
      (p) => effectivePosts[p].twoDigit.length === 2 || effectivePosts[p].threeDigit.length === 3
    );

  const isCellHighlighted = (val: string): boolean => {
    if (!highlightedLoNum) return false;
    const d = val.replace(/\D/g, '');
    if (d.length < highlightedLoNum.length) return false;
    return d.slice(-highlightedLoNum.length) === highlightedLoNum;
  };

  return (
    <div className="space-y-4">
      {/* Top Toolbar & Status Header */}
      <section className="ledger-card rounded-[6px] border border-[#dce1e8] dark:border-[#262B36] bg-white dark:bg-[#161920] p-4 sm:p-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <h2 className="apple-display km-label text-base font-semibold text-[#111827] dark:text-[#F3F4F6]">
                {bi('Results & Settle', 'លទ្ធផល និងទូទាត់', lang)}
              </h2>
              <span
                className={`rounded-[5px] px-2 py-0.5 font-mono text-[11px] font-semibold uppercase ${
                  isConfirmed
                    ? 'bg-[#1F8F7A]/15 text-[#1F8F7A] dark:text-[#34D399] border border-[#1F8F7A]/40'
                    : isDraft || hasAnyDigitsEntered
                    ? 'bg-[#D97706]/15 text-[#D97706] dark:text-[#F59E0B] border border-[#D97706]/40'
                    : 'bg-[#f4f6f9] dark:bg-[#1E232D] text-[#6b7280] dark:text-[#8B93A1] border border-[#dce1e8] dark:border-[#262B36]'
                }`}
              >
                {isConfirmed
                  ? 'Confirmed Settled'
                  : isDraft || hasAnyDigitsEntered
                  ? 'Draft Preview'
                  : 'Unentered'}
              </span>
            </div>
            <p className="mt-0.5 text-xs text-[#6b7280] dark:text-[#8B93A1]">
              {selectedDate} · {cfg.enName} ({cfg.sourceName})
              {windowResult?.sourceLabel ? ` · ${windowResult.sourceLabel}` : ''}
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={handleLoadReferenceSheet}
              title="Load deterministic S1 draw results for this date and session"
              className="apple-btn-secondary-pill km-label h-9 inline-flex items-center gap-1.5 px-3 text-xs font-semibold"
            >
              <DownloadCloud className="h-3.5 w-3.5" />
              <span>{bi('Fetch Draw Results', 'ទាញលទ្ធផលឆ្នោត', lang)}</span>
            </button>

            <button
              type="button"
              disabled={!hasAnyDigitsEntered}
              onClick={handleConfirmAndSettle}
              className="apple-btn-primary km-label h-9 inline-flex items-center gap-1.5 px-3.5 text-xs font-semibold disabled:bg-[#cbd5e1] dark:disabled:bg-[#262B36] disabled:text-[#6b7280] dark:disabled:text-[#8B93A1]"
            >
              <CheckCircle2 className="h-3.5 w-3.5" />
              <span>
                {isConfirmed
                  ? bi('Update Settlement', 'ធ្វើបច្ចុប្បន្នភាពការទូទាត់', lang)
                  : bi('Confirm & Settle', 'បញ្ជាក់ និងទូទាត់', lang)}
              </span>
            </button>

            {(isConfirmed || isDraft || hasAnyDigitsEntered) && (
              <button
                type="button"
                onClick={() => setShowResetConfirm(true)}
                className="apple-btn-press h-9 inline-flex items-center gap-1 rounded-[6px] border border-[#dce1e8] dark:border-[#262B36] bg-[#fafbfc] dark:bg-[#1E232D] px-3 text-xs font-semibold text-[#374151] dark:text-[#D1D5DB]"
              >
                <RotateCcw className="h-3.5 w-3.5" />
                <span>Clear</span>
              </button>
            )}
          </div>
        </div>

        {/* Mobile Tab Switcher (< md) */}
        <div className="mt-3 grid grid-cols-3 gap-0.5 rounded-[6px] border border-[#dce1e8] dark:border-[#262B36] bg-[#f4f6f9] dark:bg-[#1E232D] p-0.5 md:hidden">
          {(
            [
              { id: 'GRID', label: 'S1 Draw' },
              { id: 'POSTS', label: 'Posts & Lo' },
              { id: 'SETTLE', label: 'Settlement' },
            ] as const
          ).map((tab) => (
            <button
              key={tab.id}
              type="button"
              onClick={() => setMobileTab(tab.id)}
              className={`h-8 rounded-[5px] px-2 text-xs font-semibold ${
                mobileTab === tab.id
                  ? 'bg-[#0066cc] text-white dark:bg-[rgba(201,168,106,0.14)] dark:text-[#C9A86A]'
                  : 'text-[#374151] dark:text-[#8B93A1]'
              }`}
            >
              {tab.label}
            </button>
          ))}
        </div>
      </section>

      {/* Settlement KPI Summary Strip */}
      <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
        <div className="ledger-card rounded-[6px] border border-[#dce1e8] dark:border-[#262B36] bg-white dark:bg-[#161920] p-4">
          <div className="text-[11px] font-semibold uppercase tracking-wider text-[#6b7280] dark:text-[#8B93A1]">
            Net Billed Sales
          </div>
          <div className="mt-1.5 font-mono-digits text-2xl font-semibold text-[#111827] dark:text-[#F3F4F6]">
            {formatKHR(totalNetCollectedKHR)}
          </div>
          <div className="mt-0.5 font-mono-digits text-xs text-[#6b7280] dark:text-[#8B93A1]">
            {formatUSD(totalNetCollectedKHR, rate)}
          </div>
        </div>

        <div className="ledger-card rounded-[6px] border border-[#dce1e8] dark:border-[#262B36] bg-white dark:bg-[#161920] p-4">
          <div className="km-label text-[11px] font-semibold uppercase tracking-wider text-[#6b7280] dark:text-[#8B93A1]">
            Matched Bets (Posts + Lo)
          </div>
          <div className="mt-1.5 font-mono-digits text-2xl font-semibold text-[#111827] dark:text-[#F3F4F6]">
            {settlementSummary.totalMatches} · {settlementSummary.matchedOrders.length} tkt
          </div>
          <div className="mt-0.5 text-xs text-[#6b7280] dark:text-[#8B93A1] tabular-nums">
            Across {activeOrders.length} active tickets
          </div>
        </div>

        <div className="ledger-card rounded-[6px] border border-[#dce1e8] dark:border-[#262B36] bg-white dark:bg-[#161920] p-4">
          <div className="text-[11px] font-semibold uppercase tracking-wider text-[#6b7280] dark:text-[#8B93A1]">
            Total Payout Due
          </div>
          <div className="mt-1.5 font-mono-digits text-2xl font-semibold text-[#D97706] dark:text-[#F59E0B]">
            {formatKHR(settlementSummary.totalSettlementKHR)}
          </div>
          <div className="mt-0.5 font-mono-digits text-xs text-[#6b7280] dark:text-[#8B93A1]">
            {formatUSD(settlementSummary.totalSettlementKHR, rate)}
          </div>
        </div>

        <div
          className={`ledger-card status-panel rounded-[6px] border p-4 ${
            netMarginKHR >= 0 ? 'status-panel--positive' : 'status-panel--negative'
          }`}
        >
          <div className="text-[11px] font-semibold uppercase tracking-wider text-[#374151] dark:text-[#D1D5DB]">
            Session Net {netMarginKHR >= 0 ? 'SURPLUS' : 'DEFICIT'}
          </div>
          <div
            className={`mt-1.5 font-mono-digits text-2xl font-semibold ${
              netMarginKHR >= 0
                ? 'text-[var(--status-success-fg)]'
                : 'text-[var(--status-danger-fg)]'
            }`}
          >
            {formatMoney(netMarginKHR, rate, settings.currencyDisplay)}
          </div>
          <div className="mt-0.5 text-xs font-medium text-[#6b7280] dark:text-[#8B93A1]">
            {isConfirmed ? 'Official Ledger' : 'Pre-Settle Preview'}
          </div>
        </div>
      </div>

      {/* Split Workspace: Left S1 Draw Results | Right Derived Posts (ហូ, A, B, C, D) + Lo (ឡូ) Pool */}
      <div className="grid grid-cols-1 gap-4 md:grid-cols-12">
        <section
          className={`md:col-span-7 ledger-card rounded-[6px] border border-[#dce1e8] dark:border-[#262B36] bg-white dark:bg-[#161920] p-4 sm:p-5 ${
            mobileTab === 'GRID' ? 'block' : 'hidden md:block'
          }`}
        >
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#edf0f5] dark:border-[#262B36] pb-3">
            <div>
              <h3 className="apple-display km-label text-sm font-semibold text-[#111827] dark:text-[#F3F4F6]">
                {bi('S1 Draw Results', 'តារាងលទ្ធផល S1', lang)} ({cfg.sourceName})
              </h3>
              <p className="text-[11px] text-[#6b7280] dark:text-[#8B93A1]">
                Auto-advances on full digits · Derives Posts (ហូ, A, B, C, D) &amp; Lo (ឡូ) pool
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-1.5">
              {selectedSession === 'EV_1830' && (
                <div
                  role="group"
                  aria-label="6:30 PM S1 layout mode"
                  className="inline-flex rounded-[6px] border border-[#dce1e8] dark:border-[#262B36] bg-[#f4f6f9] dark:bg-[#1E232D] p-0.5 text-[11px] font-medium"
                >
                  <button
                    type="button"
                    onClick={() => setEvDrawView('GRID')}
                    className={`h-6 rounded-[4px] px-2 ${
                      evDrawView === 'GRID'
                        ? 'bg-[#0066cc] text-white dark:bg-[rgba(201,168,106,0.16)] dark:text-[#C9A86A]'
                        : 'text-[#4b5563] dark:text-[#8B93A1]'
                    }`}
                  >
                    G.7–ĐB
                  </button>
                  <button
                    type="button"
                    onClick={() => setEvDrawView('SEQUENCE')}
                    className={`h-6 rounded-[4px] px-2 font-mono-digits ${
                      evDrawView === 'SEQUENCE'
                        ? 'bg-[#0066cc] text-white dark:bg-[rgba(201,168,106,0.16)] dark:text-[#C9A86A]'
                        : 'text-[#4b5563] dark:text-[#8B93A1]'
                    }`}
                  >
                    19→1 Seq
                  </button>
                </div>
              )}

              <button
                type="button"
                onClick={() => setShowPasteDrawer((v) => !v)}
                aria-expanded={showPasteDrawer}
                className={`apple-btn-press inline-flex h-7 items-center gap-1 rounded-[5px] border px-2.5 text-xs font-medium ${
                  showPasteDrawer
                    ? 'border-[#0066cc] dark:border-[#C9A86A] bg-[#0066cc]/10 dark:bg-[rgba(201,168,106,0.14)] text-[#0066cc] dark:text-[#C9A86A]'
                    : 'border-[#dce1e8] dark:border-[#262B36] bg-[#fafbfc] dark:bg-[#1E232D] text-[#374151] dark:text-[#D1D5DB]'
                }`}
              >
                <ClipboardPaste className="h-3 w-3" />
                <span>Paste S1</span>
              </button>

              {activePostHighlight && (
                <button
                  type="button"
                  onClick={() => {
                    setHoveredPost(null);
                    setSelectedPost(null);
                  }}
                  className="inline-flex h-7 items-center gap-1 rounded-[5px] border border-[#0066cc]/50 dark:border-[#C9A86A]/50 bg-[#0066cc]/10 dark:bg-[rgba(201,168,106,0.14)] px-2.5 text-xs font-medium text-[#0066cc] dark:text-[#C9A86A]"
                >
                  <Sparkles className="h-3 w-3" />
                  <span>Post {formatPostBadge(activePostHighlight)} ×</span>
                </button>
              )}
              {highlightedLoNum && (
                <button
                  type="button"
                  onClick={() => setHighlightedLoNum(null)}
                  className="inline-flex h-7 items-center gap-1 rounded-[5px] border border-[#1F8F7A]/50 bg-[#1F8F7A]/15 px-2.5 font-mono text-xs font-medium text-[#1F8F7A] dark:text-[#34D399]"
                >
                  <Sparkles className="h-3 w-3" />
                  <span>Lo *{highlightedLoNum} ×</span>
                </button>
              )}
            </div>
          </div>

          {showPasteDrawer && (
            <div className="mt-3 rounded-[6px] border border-[#dce1e8] dark:border-[#262B36] bg-[#fafbfc] dark:bg-[#0F1115] p-3 space-y-2">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <label htmlFor="s1-paste-textarea" className="text-xs font-medium text-[#374151] dark:text-[#D1D5DB]">
                  {selectedSession === 'PM_1630'
                    ? 'Paste 4:30 PM S1 sheet (G.8–G.1 & Special, or raw digits)'
                    : 'Paste 6:30 PM S1 sheet (G.7–G.ĐB, 19→1 sequence, or raw digits)'}
                </label>
                <button
                  type="button"
                  onClick={() => {
                    setPasteText('');
                    setPasteFeedback(null);
                  }}
                  className="text-[11px] font-medium text-[#6b7280] dark:text-[#8B93A1] hover:text-[#111827] dark:hover:text-[#F3F4F6]"
                >
                  Clear text
                </button>
              </div>
              <textarea
                id="s1-paste-textarea"
                rows={4}
                value={pasteText}
                onChange={(e) => setPasteText(e.target.value)}
                placeholder={
                  selectedSession === 'PM_1630'
                    ? 'G.8: 68\nG.7: 468\nG.6: 1268 9919 3344\n...\nG.1: 990711\nSpecial: 551234'
                    : 'G.7: 41 42 43 44\nG.6: 101 202 303\n19) 1234\n...\nG.1: 77512\nG.ĐB: 81234'
                }
                className="font-mono-digits w-full rounded-[6px] border border-[#dce1e8] dark:border-[#262B36] bg-white dark:bg-[#161920] p-2.5 text-xs font-medium text-[#111827] dark:text-[#F3F4F6] focus:border-[#0071e3] dark:focus:border-[#C9A86A] focus:outline-none"
              />
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="text-[11px] text-[#6b7280] dark:text-[#8B93A1]">
                  {pasteFeedback ? (
                    <span className={pasteFeedback.parsedCount > 0 ? 'text-[#1F8F7A] dark:text-[#34D399]' : 'text-[#D97706] dark:text-[#F59E0B]'}>
                      Parsed {pasteFeedback.parsedCount}/{pasteFeedback.totalSlots} slots
                      {pasteFeedback.warnings.length > 0 ? ` · ${pasteFeedback.warnings[0]}` : ''}
                    </span>
                  ) : (
                    <span>Supports labeled rows or space/newline digits</span>
                  )}
                </div>
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() => setShowPasteDrawer(false)}
                    className="apple-btn-press h-7 rounded-[5px] border border-[#dce1e8] dark:border-[#262B36] bg-white dark:bg-[#1E232D] px-2.5 text-xs font-medium text-[#374151] dark:text-[#D1D5DB]"
                  >
                    Close
                  </button>
                  <button
                    type="button"
                    onClick={handleParsePastedSheet}
                    className="apple-btn-primary h-7 px-3 text-xs font-semibold"
                  >
                    Parse into S1
                  </button>
                </div>
              </div>
            </div>
          )}

          {selectedSession === 'EV_1830' && evDrawView === 'SEQUENCE' ? (
            <div className="mt-3 space-y-3">
              {/* Key Post-Source Tiers (G.7, G.6, G.ĐB) */}
              <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
                {(['tier7', 'tier6', 'primary'] as const).map((tierKey) => {
                  const tierSpec = cycleTiers.find((t) => t.key === tierKey);
                  if (!tierSpec) return null;
                  const colVals = regionsForm.S1?.tiers?.[tierKey] ?? [];
                  return (
                    <div
                      key={tierKey}
                      className="rounded-[6px] border border-[#dce1e8] dark:border-[#262B36] bg-[#fafbfc] dark:bg-[#0F1115] p-2.5"
                    >
                      <div className="mb-1.5 flex items-center justify-between text-xs">
                        <span className="font-semibold text-[#111827] dark:text-[#F3F4F6]">
                          {tierSpec.label}
                        </span>
                        <span className="font-mono-digits text-[11px] text-[#6b7280] dark:text-[#8B93A1]">
                          {tierSpec.digits}D × {tierSpec.count}
                        </span>
                      </div>
                      <div className={`grid gap-1.5 ${tierSpec.count >= 4 ? 'grid-cols-2' : tierSpec.count === 3 ? 'grid-cols-3' : 'grid-cols-1'}`}>
                        {Array.from({ length: tierSpec.count }, (_, slotIdx) => {
                          const val = colVals[slotIdx] ?? '';
                          const sourcePosts = getSourcePostsForCell(selectedSession, tierKey, slotIdx);
                          const loMatched = isCellHighlighted(val);
                          const postMatched =
                            activePostHighlight !== null && sourcePosts.includes(activePostHighlight);
                          return (
                            <input
                              key={slotIdx}
                              type="text"
                              inputMode="numeric"
                              maxLength={tierSpec.digits}
                              value={val}
                              onChange={(e) =>
                                handleRegionCellChange('S1', tierKey, slotIdx, tierSpec.digits, e.target.value)
                              }
                              placeholder={'•'.repeat(tierSpec.digits)}
                              aria-label={`S1 ${tierSpec.label} slot ${slotIdx + 1}`}
                              className={`font-mono-digits h-8 w-full rounded-[5px] border px-1.5 text-center text-sm font-medium tracking-wider focus:outline-none ${
                                loMatched
                                  ? 'border-[#1F8F7A] bg-[#1F8F7A]/20 text-[#1F8F7A] dark:text-[#34D399]'
                                  : postMatched
                                  ? 'border-[#0066cc] dark:border-[#C9A86A] bg-[#0066cc]/15 dark:bg-[rgba(201,168,106,0.22)] text-[#0066cc] dark:text-[#F3F4F6]'
                                  : 'border-[#dce1e8] dark:border-[#262B36] bg-white dark:bg-[#161920] text-[#111827] dark:text-[#F3F4F6] focus:border-[#0071e3] dark:focus:border-[#C9A86A]'
                              }`}
                            />
                          );
                        })}
                      </div>
                    </div>
                  );
                })}
              </div>

              {/* Numbered 19 -> 1 Multi-Digit Draw Slots (G.5 through G.1) */}
              <div className="rounded-[6px] border border-[#dce1e8] dark:border-[#262B36] bg-[#fafbfc] dark:bg-[#0F1115] p-3">
                <div className="mb-2 flex items-center justify-between">
                  <span className="text-xs font-semibold text-[#111827] dark:text-[#F3F4F6]">
                    Numbered Multi-Digit Sequence (19 → 1)
                  </span>
                  <span className="font-mono-digits text-[11px] text-[#6b7280] dark:text-[#8B93A1]">
                    G.5 (4D×6) · G.4 (4D×4) · G.3 (5D×6) · G.2 (5D×2) · G.1 (5D×1)
                  </span>
                </div>
                <div className="grid grid-cols-2 gap-1.5 sm:grid-cols-4">
                  {EV_SEQUENCE_SLOTS.map((slot) => {
                    const val = regionsForm.S1?.tiers?.[slot.tierKey]?.[slot.slotIndex] ?? '';
                    const sourcePosts = getSourcePostsForCell(selectedSession, slot.tierKey, slot.slotIndex);
                    const loMatched = isCellHighlighted(val);
                    const postMatched =
                      activePostHighlight !== null && sourcePosts.includes(activePostHighlight);
                    return (
                      <div
                        key={slot.sequenceNumber}
                        className="flex items-center gap-1.5 rounded-[5px] border border-[#dce1e8] dark:border-[#262B36] bg-white dark:bg-[#161920] px-2 py-1"
                      >
                        <div className="w-10 shrink-0 leading-tight">
                          <div className="font-mono-digits text-xs font-medium text-[#0066cc] dark:text-[#C9A86A]">
                            #{slot.sequenceNumber}
                          </div>
                          <div className="font-mono-digits text-[10px] text-[#6b7280] dark:text-[#8B93A1]">
                            {slot.tierLabel}
                          </div>
                        </div>
                        <input
                          type="text"
                          inputMode="numeric"
                          maxLength={slot.digits}
                          value={val}
                          onChange={(e) =>
                            handleRegionCellChange(
                              'S1',
                              slot.tierKey,
                              slot.slotIndex,
                              slot.digits,
                              e.target.value
                            )
                          }
                          placeholder={'•'.repeat(slot.digits)}
                          aria-label={`Sequence #${slot.sequenceNumber} (${slot.tierLabel})`}
                          className={`font-mono-digits h-7 min-w-0 flex-1 rounded-[4px] border px-1 text-center text-sm font-medium tracking-wider focus:outline-none ${
                            loMatched
                              ? 'border-[#1F8F7A] bg-[#1F8F7A]/20 text-[#1F8F7A] dark:text-[#34D399]'
                              : postMatched
                              ? 'border-[#0066cc] dark:border-[#C9A86A] bg-[#0066cc]/15 dark:bg-[rgba(201,168,106,0.22)] text-[#0066cc] dark:text-[#F3F4F6]'
                              : 'border-transparent bg-[#f4f6f9] dark:bg-[#0F1115] text-[#111827] dark:text-[#F3F4F6] focus:border-[#0071e3] dark:focus:border-[#C9A86A]'
                          }`}
                        />
                      </div>
                    );
                  })}
                </div>
              </div>
            </div>
          ) : (
            <div className="mt-3 overflow-x-auto">
              <table className="w-full min-w-[360px] border-collapse text-left text-xs">
                <thead>
                  <tr className="border-b border-[#dce1e8] dark:border-[#262B36] text-[11px] font-semibold uppercase tracking-wider text-[#6b7280] dark:text-[#8B93A1]">
                    <th className="py-2 pr-2 w-28">Tier</th>
                    {regionIds.map((rid) => (
                      <th key={rid} className="py-2 px-1.5">
                        <input
                          type="text"
                          value={regionsForm[rid]?.name ?? rid}
                          onChange={(e) => handleRegionNameChange(rid, e.target.value)}
                          aria-label={`Station ${rid} name`}
                          className="w-full rounded-[5px] border border-transparent hover:border-[#cbd5e1] dark:hover:border-[#262B36] focus:border-[#0071e3] dark:focus:border-[#C9A86A] bg-transparent px-1.5 py-0.5 text-xs font-semibold text-[#111827] dark:text-[#F3F4F6] focus:outline-none"
                        />
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#edf0f5] dark:divide-[#262B36]">
                  {cycleTiers.map((tier) => {
                    const isPrimaryOrTop =
                      tier.key === 'primary' ||
                      tier.key === 'tier8' ||
                      (selectedSession === 'EV_1830' && tier.key === 'tier7');
                    return (
                      <tr
                        key={tier.key}
                        className={
                          isPrimaryOrTop
                            ? 'bg-[#f4f6f9] dark:bg-[#1E232D]/60'
                            : 'hover:bg-[#fafbfc] dark:hover:bg-[#1E232D]/40'
                        }
                      >
                        <td className="py-2 pr-2 align-top font-semibold text-[#374151] dark:text-[#D1D5DB] whitespace-nowrap">
                          <div>{tier.label}</div>
                          <div className="km-label text-[11px] font-normal text-[#6b7280] dark:text-[#8B93A1]">
                            {tier.kmLabel} · {tier.digits}D × {tier.count}
                          </div>
                        </td>
                        {regionIds.map((rid) => {
                          const colVals = regionsForm[rid]?.tiers?.[tier.key] ?? [];
                          return (
                            <td key={rid} className="py-1.5 px-1.5 align-top">
                              <div
                                className={`grid gap-1.5 ${
                                  tier.count >= 4
                                    ? 'grid-cols-2 sm:grid-cols-4'
                                    : tier.count >= 2
                                    ? 'grid-cols-2 sm:grid-cols-3'
                                    : 'grid-cols-1'
                                }`}
                              >
                                {Array.from({ length: tier.count }, (_, slotIdx) => {
                                  const val = colVals[slotIdx] ?? '';
                                  const flatIdx = cellIndexLookup.get(`${rid}_${tier.key}_${slotIdx}`);
                                  const sourcePosts = getSourcePostsForCell(selectedSession, tier.key, slotIdx);
                                  const loMatched = isCellHighlighted(val);
                                  const postMatched =
                                    activePostHighlight !== null &&
                                    sourcePosts.includes(activePostHighlight);
                                  const isChannelSourceCell = sourcePosts.length > 0;
                                  const evSeqNum =
                                    selectedSession === 'EV_1830'
                                      ? getEveningSequenceNumber(tier.key, slotIdx)
                                      : null;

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
                                        handleRegionCellChange(
                                          rid,
                                          tier.key,
                                          slotIdx,
                                          tier.digits,
                                          e.target.value
                                        )
                                      }
                                      placeholder={evSeqNum ? `#${evSeqNum}` : '•'.repeat(tier.digits)}
                                      title={evSeqNum ? `${tier.label} · Sequence #${evSeqNum}` : `${tier.label} slot ${slotIdx + 1}`}
                                      aria-label={`${rid} ${tier.label} slot ${slotIdx + 1}`}
                                      className={`font-mono-digits h-9 w-full rounded-[5px] border px-1.5 text-center text-base font-medium tracking-wider transition-colors focus:outline-none ${
                                        loMatched
                                          ? 'border-[#1F8F7A] bg-[#1F8F7A]/20 text-[#1F8F7A] dark:text-[#34D399]'
                                          : postMatched
                                          ? 'border-[#0066cc] dark:border-[#C9A86A] bg-[#0066cc]/15 dark:bg-[rgba(201,168,106,0.22)] text-[#0066cc] dark:text-[#F3F4F6]'
                                          : isChannelSourceCell
                                          ? 'border-[#0066cc]/35 dark:border-[#C9A86A]/35 bg-[#eef5ff] dark:bg-[rgba(201,168,106,0.06)] text-[#111827] dark:text-[#F3F4F6] focus:border-[#0071e3] dark:focus:border-[#C9A86A]'
                                          : 'border-[#dce1e8] dark:border-[#262B36] bg-[#fafbfc] dark:bg-[#0F1115] text-[#111827] dark:text-[#F3F4F6] focus:border-[#0071e3] dark:focus:border-[#C9A86A]'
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
          )}
        </section>

        {/* Right: Derived Posts (ហូ, A, B, C, D) + Lo (ឡូ) Pool Inspector */}
        <div
          className={`md:col-span-5 space-y-4 ${
            mobileTab === 'POSTS' ? 'block' : 'hidden md:block'
          }`}
        >
          <section className="ledger-card rounded-[6px] border border-[#dce1e8] dark:border-[#262B36] bg-white dark:bg-[#161920] p-4 sm:p-5">
            <div className="border-b border-[#edf0f5] dark:border-[#262B36] pb-3">
              <h3 className="apple-display km-label text-sm font-semibold text-[#111827] dark:text-[#F3F4F6]">
                {bi('Derived Posts (ហូ, A, B, C, D)', 'ប៉ុស្តិ៍ទាញចេញ (ហូ, A, B, C, D)', lang)}
              </h3>
              <p className="text-[11px] text-[#6b7280] dark:text-[#8B93A1]">
                Hover or click a post to highlight its source cells in S1 · Edit any input to override
              </p>
            </div>

            <div className="mt-3 space-y-2">
              {ALL_POSTS.map((post) => {
                const isOverridden = Boolean(postOverrides[post]);
                const isPostActive = activePostHighlight === post;
                const nums = effectivePosts[post];
                return (
                  <div
                    key={post}
                    onMouseEnter={() => setHoveredPost(post)}
                    onMouseLeave={() => setHoveredPost((prev) => (prev === post ? null : prev))}
                    className={`flex flex-wrap items-center justify-between gap-2 rounded-[6px] border px-3 py-2 transition-colors ${
                      isPostActive
                        ? 'border-[#0066cc] dark:border-[#C9A86A] bg-[#0066cc]/8 dark:bg-[rgba(201,168,106,0.1)]'
                        : 'border-[#dce1e8] dark:border-[#262B36] bg-[#f4f6f9] dark:bg-[#1E232D]'
                    }`}
                  >
                    <div className="min-w-0">
                      <div className="flex items-center gap-2">
                        <button
                          type="button"
                          onClick={() => setSelectedPost((prev) => (prev === post ? null : post))}
                          aria-pressed={selectedPost === post}
                          title={`Highlight S1 source cells for Post ${POST_LABELS[post].short}`}
                          className={`km-label inline-flex h-7 min-w-[1.75rem] px-1.5 items-center justify-center rounded-[5px] text-xs font-medium transition-colors ${
                            isPostActive
                              ? 'bg-[#0066cc] text-white dark:bg-[#C9A86A] dark:text-[#0F1115]'
                              : 'bg-[#0066cc]/15 text-[#0066cc] dark:bg-[rgba(201,168,106,0.16)] dark:text-[#C9A86A] border border-[#0066cc]/30 dark:border-[#C9A86A]/40'
                          }`}
                        >
                          {POST_LABELS[post].short}
                        </button>
                        <span className="km-label text-xs font-semibold text-[#111827] dark:text-[#F3F4F6]">
                          {POST_LABELS[post].en}
                        </span>
                        <span
                          aria-label={`Post ${POST_LABELS[post].short} 2D-3D pair`}
                          className="font-mono-digits text-xs font-medium text-[#0066cc] dark:text-[#C9A86A]"
                        >
                          {nums.twoDigit || '••'}-{nums.threeDigit || '•••'}
                        </span>
                        {isOverridden && (
                          <button
                            type="button"
                            onClick={() => handleClearPostOverride(post)}
                            title="Reset back to auto-derived S1 value"
                            className="rounded-[4px] border border-[#D97706]/50 bg-[#D97706]/15 px-1.5 py-0.5 text-[10px] font-semibold text-[#D97706]"
                          >
                            Override ×
                          </button>
                        )}
                      </div>
                      <div className="mt-0.5 text-[11px] text-[#6b7280] dark:text-[#8B93A1]">
                        {getPostDerivationHint(selectedSession, post)}
                      </div>
                    </div>

                    <div className="flex items-center gap-2">
                      <div className="flex items-center gap-1">
                        <span className="text-[11px] font-medium text-[#6b7280] dark:text-[#8B93A1]">
                          2D
                        </span>
                        <input
                          id={`res-${post}-2d`}
                          type="text"
                          inputMode="numeric"
                          maxLength={2}
                          value={nums.twoDigit}
                          onChange={(e) => handlePostOverrideChange(post, 'twoDigit', e.target.value)}
                          placeholder="00"
                          className="font-mono-digits h-9 w-12 rounded-[5px] border border-[#cbd5e1] dark:border-[#262B36] bg-white dark:bg-[#0F1115] text-center text-base font-medium tracking-wider text-[#111827] dark:text-[#F3F4F6] focus:border-[#0071e3] dark:focus:border-[#C9A86A] focus:outline-none"
                        />
                      </div>
                      <div className="flex items-center gap-1">
                        <span className="text-[11px] font-medium text-[#6b7280] dark:text-[#8B93A1]">
                          3D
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
                          className="font-mono-digits h-9 w-14 rounded-[5px] border border-[#cbd5e1] dark:border-[#262B36] bg-white dark:bg-[#0F1115] text-center text-base font-medium tracking-wider text-[#111827] dark:text-[#F3F4F6] focus:border-[#0071e3] dark:focus:border-[#C9A86A] focus:outline-none"
                        />
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          </section>

          {/* Lo (ឡូ) Pool Inspector */}
          <section className="ledger-card rounded-[6px] border border-[#dce1e8] dark:border-[#262B36] bg-white dark:bg-[#161920] p-4 sm:p-5">
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#edf0f5] dark:border-[#262B36] pb-3">
              <div>
                <h3 className="apple-display km-label text-sm font-semibold text-[#111827] dark:text-[#F3F4F6]">
                  {bi('Lo (ឡូ) Multi-Hit Pool', 'បញ្ជីឡូ (Lo) និងចំនួនផ្ទួន', lang)}
                </h3>
                <p className="km-label text-[11px] text-[#6b7280] dark:text-[#8B93A1]">
                  All 2D &amp; 3D endings across S1 · Multi-hit pays hits × bet × rate
                </p>
              </div>
              <span className="font-mono-digits text-xs font-medium text-[#1F8F7A] dark:text-[#34D399]">
                {loPool.length} entries
              </span>
            </div>

            <div className="mt-3 flex flex-wrap items-center gap-2">
              <div className="relative flex-1 min-w-[130px]">
                <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-[#6b7280] dark:text-[#8B93A1]" />
                <input
                  type="text"
                  inputMode="numeric"
                  value={loSearch}
                  onChange={(e) => setLoSearch(e.target.value.replace(/\D/g, ''))}
                  placeholder="Find 68 or 456..."
                  className="font-mono-digits h-8 w-full rounded-[6px] border border-[#dce1e8] dark:border-[#262B36] bg-[#f4f6f9] dark:bg-[#1E232D] pl-8 pr-2.5 text-xs font-medium text-[#111827] dark:text-[#F3F4F6] focus:border-[#0071e3] dark:focus:border-[#C9A86A] focus:outline-none"
                />
              </div>

              <div className="inline-flex rounded-[6px] border border-[#dce1e8] dark:border-[#262B36] bg-[#f4f6f9] dark:bg-[#1E232D] p-0.5 text-[11px] font-semibold">
                {(['ALL', 'TIER_2', 'TIER_3', 'MULTI'] as const).map((m) => (
                  <button
                    key={m}
                    type="button"
                    onClick={() => setLoFilterMode(m)}
                    className={`h-7 rounded-[4px] px-2 ${
                      loFilterMode === m
                        ? 'bg-[#0066cc] text-white dark:bg-[rgba(201,168,106,0.14)] dark:text-[#C9A86A]'
                        : 'text-[#4b5563] dark:text-[#8B93A1]'
                    }`}
                  >
                    {m === 'MULTI' ? '2+ Hits' : m === 'TIER_2' ? '2D' : m === 'TIER_3' ? '3D' : 'ALL'}
                  </button>
                ))}
              </div>
            </div>

            {filteredLoPool.length === 0 ? (
              <div className="py-6 text-center text-xs text-[#6b7280] dark:text-[#8B93A1]">
                Enter numbers in the S1 Draw table or click Fetch Draw Results to inspect Lo hits.
              </div>
            ) : (
              <div className="mt-3 max-h-64 overflow-y-auto grid grid-cols-2 sm:grid-cols-3 gap-1.5 pr-1">
                {filteredLoPool.slice(0, 80).map((entry) => {
                  const isActive = highlightedLoNum === entry.number;
                  return (
                    <button
                      key={`${entry.regionId}_${entry.skuTier}_${entry.number}`}
                      type="button"
                      onClick={() =>
                        setHighlightedLoNum((prev) =>
                          prev === entry.number ? null : entry.number
                        )
                      }
                      className={`h-9 flex items-center justify-between rounded-[6px] border px-2.5 transition-colors ${
                        isActive
                          ? 'border-[#1F8F7A] bg-[#1F8F7A]/20 text-[#1F8F7A] dark:text-[#34D399]'
                          : entry.matchCount >= 2
                          ? 'border-[#D97706]/50 bg-[#D97706]/12 text-[#111827] dark:text-[#F3F4F6]'
                          : 'border-[#dce1e8] dark:border-[#262B36] bg-[#fafbfc] dark:bg-[#1E232D] text-[#111827] dark:text-[#F3F4F6]'
                      }`}
                    >
                      <span className="font-mono-digits text-sm font-medium tracking-wide">
                        {entry.number}
                      </span>
                      <span
                        className={`font-mono-digits rounded-[4px] px-1.5 py-0.5 text-xs font-medium ${
                          entry.matchCount >= 2
                            ? 'bg-[#D97706] text-black'
                            : 'bg-[#e2e8f0] dark:bg-[#262B36] text-[#374151] dark:text-[#D1D5DB]'
                        }`}
                      >
                        ×{entry.matchCount}
                      </span>
                    </button>
                  );
                })}
              </div>
            )}
          </section>
        </div>
      </div>

      {/* Buyer / Agent Pre-Settlement Summary & Matched Tickets Table */}
      <div className={`space-y-4 ${mobileTab === 'SETTLE' ? 'block' : 'hidden md:block'}`}>
        <section className="ledger-card rounded-[6px] border border-[#dce1e8] dark:border-[#262B36] bg-white dark:bg-[#161920] p-4 sm:p-5">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#edf0f5] dark:border-[#262B36] pb-3">
            <div className="flex items-center gap-2">
              <Users className="h-4 w-4 text-[#0066cc] dark:text-[#C9A86A]" />
              <h3 className="apple-display km-label text-sm font-semibold text-[#111827] dark:text-[#F3F4F6]">
                {bi('Buyer & Agent Pre-Settlement Summary', 'សង្ខេបទូទាត់តាមអតិថិជន និងភ្នាក់ងារ', lang)}
              </h3>
            </div>
            <span className="text-[11px] font-medium text-[#6b7280] dark:text-[#8B93A1]">
              {isConfirmed ? 'Committed Official Ledger' : 'Live Preview Before Commit'}
            </span>
          </div>

          {customerPreviews.length === 0 ? (
            <div className="py-6 text-center text-xs text-[#6b7280] dark:text-[#8B93A1]">
              No active tickets in this session yet.
            </div>
          ) : (
            <div className="mt-3 overflow-x-auto overscroll-x-contain focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#0066cc] dark:focus-visible:outline-[#C9A86A]" role="region" aria-label="Buyer and agent settlement preview table" tabIndex={0}>
              <table className="w-full min-w-[740px] text-left text-[13px]">
                <caption className="pb-2 text-left text-[10px] font-medium normal-case tracking-normal text-[#6b7280] dark:text-[#8B93A1] md:hidden">Swipe horizontally to view all columns</caption>
                <thead>
                  <tr className="border-b border-[#dce1e8] dark:border-[#262B36] text-[11px] font-semibold uppercase tracking-wider text-[#6b7280] dark:text-[#8B93A1]">
                    <th className="py-2 pr-3">Buyer / Agent</th>
                    <th className="py-2 pr-3 text-right">Net Billed</th>
                    <th className="py-2 pr-3 text-right">Unpaid Credit</th>
                    <th className="py-2 pr-3 text-right">Post Payout</th>
                    <th className="py-2 pr-3 text-right">Lo (ឡូ) Payout</th>
                    <th className="py-2 text-right">Net Payable / Receivable</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#edf0f5] dark:divide-[#262B36]">
                  {customerPreviews.map((bp) => (
                    <tr key={bp.buyerId} className="hover:bg-[#f4f6f9] dark:hover:bg-[#1E232D]/70">
                      <td className="py-2.5 pr-3 font-medium text-[#111827] dark:text-[#F3F4F6]">
                        {bp.buyerName}
                        <span className="ml-2 font-mono-digits text-[11px] text-[#6b7280] dark:text-[#8B93A1]">
                          ({bp.orderCount} tkt)
                        </span>
                      </td>
                      <td className="py-2.5 pr-3 text-right font-mono-digits text-sm text-[#374151] dark:text-[#D1D5DB]">
                        {formatKHR(bp.netBilledKHR)}
                      </td>
                      <td className="py-2.5 pr-3 text-right font-mono-digits text-sm text-[#D97706] dark:text-[#F59E0B]">
                        {bp.unpaidCreditKHR > 0 ? formatKHR(bp.unpaidCreditKHR) : '—'}
                      </td>
                      <td className="py-2.5 pr-3 text-right font-mono-digits text-sm text-[#111827] dark:text-[#F3F4F6]">
                        {bp.channelRebateKHR > 0 ? formatKHR(bp.channelRebateKHR) : '—'}
                      </td>
                      <td className="py-2.5 pr-3 text-right font-mono-digits text-sm text-[#1F8F7A] dark:text-[#34D399]">
                        {bp.loRebateKHR > 0 ? formatKHR(bp.loRebateKHR) : '—'}
                      </td>
                      <td className="py-2.5 text-right font-mono-digits text-sm font-semibold">
                        {bp.netSettlementToBuyerKHR > 0 ? (
                          <span className="text-[#1F8F7A] dark:text-[#34D399]">
                            Pay {formatKHR(bp.netSettlementToBuyerKHR)}
                          </span>
                        ) : bp.netSettlementToBuyerKHR < 0 ? (
                          <span className="text-[#D97706] dark:text-[#F59E0B]">
                            Collect {formatKHR(Math.abs(bp.netSettlementToBuyerKHR))}
                          </span>
                        ) : (
                          <span className="text-[#6b7280] dark:text-[#8B93A1]">Even (0 ៛)</span>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>

        {/* Detailed Matched Tickets & Settlement Table */}
        <section className="ledger-card rounded-[6px] border border-[#dce1e8] dark:border-[#262B36] bg-white dark:bg-[#161920] p-4 sm:p-5">
          <div className="flex items-center gap-2 border-b border-[#edf0f5] dark:border-[#262B36] pb-3">
            <CheckSquare className="h-4 w-4 text-[#0066cc] dark:text-[#C9A86A]" />
            <h3 className="apple-display km-label text-sm font-semibold text-[#111827] dark:text-[#F3F4F6]">
              {bi('Matched Tickets & Payouts', 'សំបុត្រត្រូវលេខ និងការទូទាត់', lang)}
            </h3>
          </div>

          {!hasAnyDigitsEntered ? (
            <div className="py-8 text-center text-xs text-[#6b7280] dark:text-[#8B93A1]">
              Enter S1 draw results above or click{' '}
              <span className="font-semibold text-[#0066cc] dark:text-[#C9A86A]">
                Fetch Draw Results
              </span>{' '}
              to scan all Post &amp; Lo (ឡូ) tickets for hits.
            </div>
          ) : settlementSummary.matchedOrders.length === 0 ? (
            <div className="py-8 text-center text-xs font-semibold text-[#1F8F7A] dark:text-[#34D399]">
              No winning numbers found across {activeOrders.length} active tickets. Operator retains 100% of Net Billed Sales.
            </div>
          ) : (
            <div className="mt-3 overflow-x-auto overscroll-x-contain focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#0066cc] dark:focus-visible:outline-[#C9A86A]" role="region" aria-label="Matched tickets and payouts table" tabIndex={0}>
              <table className="w-full min-w-[780px] text-left text-[13px]">
                <caption className="pb-2 text-left text-[10px] font-medium normal-case tracking-normal text-[#6b7280] dark:text-[#8B93A1] md:hidden">Swipe horizontally to view all columns</caption>
                <thead>
                  <tr className="border-b border-[#dce1e8] dark:border-[#262B36] text-[11px] font-semibold uppercase tracking-wider text-[#6b7280] dark:text-[#8B93A1]">
                    <th className="py-2 pr-3">Ticket #</th>
                    <th className="py-2 pr-3">Buyer</th>
                    <th className="py-2 pr-3">Winning Hits</th>
                    <th className="py-2 pr-3 text-right">Total Payout</th>
                    <th className="py-2 pr-3 text-right">Unpaid Ticket</th>
                    <th className="py-2 pr-3 text-right">Net Payout Due</th>
                    <th className="py-2 text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#edf0f5] dark:divide-[#262B36]">
                  {settlementSummary.matchedOrders.map((os) => (
                    <tr key={os.order.id} className="hover:bg-[#f4f6f9] dark:hover:bg-[#1E232D]/70">
                      <td className="py-2.5 pr-3 align-top font-mono-digits font-semibold text-[#111827] dark:text-[#F3F4F6]">
                        #{os.order.id}
                        <div className="text-[11px] font-normal text-[#6b7280] dark:text-[#8B93A1]">
                          {os.matchCount} hit{os.matchCount > 1 ? 's' : ''}
                        </div>
                      </td>
                      <td className="py-2.5 pr-3 align-top font-medium text-[#111827] dark:text-[#F3F4F6]">
                        {os.order.buyerName}
                      </td>
                      <td className="py-2.5 pr-3 align-top">
                        <div className="flex flex-wrap gap-1.5">
                          {os.matches.map((m) => (
                            <span
                              key={`${m.lineId}:${m.allocationMode}:${m.post}:${m.regionId ?? ''}:${m.matchedNumber}`}
                              className="km-label rounded-[5px] border border-[#1F8F7A]/40 bg-[#1F8F7A]/12 px-2 py-0.5 text-xs font-medium text-[#1F8F7A] dark:text-[#34D399]"
                            >
                              <span className="font-mono-digits text-sm font-medium tracking-wide">
                                {m.allocationMode === 'LO'
                                  ? `Lo:${m.matchedNumber}`
                                  : `${formatPostBadge(m.post)}:${m.matchedNumber}`}
                              </span>{' '}
                              <span className="font-mono-digits text-[11px]">
                                {m.allocationMode === 'LO'
                                  ? `(${m.matchMultiplierCount ?? 1}×${m.unitRateKHR.toLocaleString()}×${m.rateFactor})`
                                  : `(${m.unitRateKHR.toLocaleString()}×${m.rateFactor})`}
                              </span>
                            </span>
                          ))}
                        </div>
                      </td>
                      <td className="py-2.5 pr-3 text-right align-top font-mono-digits font-medium text-[#111827] dark:text-[#F3F4F6]">
                        {formatKHR(os.totalRebateKHR)}
                      </td>
                      <td className="py-2.5 pr-3 text-right align-top font-mono-digits text-[#D97706] dark:text-[#F59E0B]">
                        {os.unpaidCostKHR > 0 ? `-${formatKHR(os.unpaidCostKHR)}` : '—'}
                      </td>
                      <td className="py-2.5 pr-3 text-right align-top font-mono-digits">
                        <div className="font-semibold text-[#1F8F7A] dark:text-[#34D399]">
                          {formatKHR(os.netSettlementDueKHR)}
                        </div>
                        <div className="text-[11px] text-[#6b7280] dark:text-[#8B93A1]">
                          {formatUSD(os.netSettlementDueKHR, rate)}
                        </div>
                      </td>
                      <td className="py-2.5 text-right align-top">
                        <div className="inline-flex flex-wrap justify-end gap-1.5">
                          {os.order.settlementCleared ? (
                            <span className="inline-flex h-8 items-center gap-1 rounded-[5px] border border-[#1F8F7A]/40 bg-[#1F8F7A]/12 px-2.5 text-xs font-semibold text-[#1F8F7A] dark:text-[#34D399]">
                              <CheckCircle2 className="h-3.5 w-3.5" />
                              Settled
                            </span>
                          ) : (
                            <button
                              type="button"
                              onClick={() => onMarkSettlementCleared(os.order.id)}
                              className="apple-btn-press h-8 min-h-[44px] rounded-[5px] border border-[#dce1e8] dark:border-[#262B36] bg-[#fafbfc] dark:bg-[#1E232D] px-2.5 text-xs font-semibold text-[#111827] dark:text-[#D1D5DB] hover:border-[#0066cc] dark:hover:border-[#C9A86A]"
                            >
                              Mark Settled
                            </button>
                          )}

                          {selectedSession === 'PM_1630' && os.netSettlementDueKHR > 0 && (
                            <button
                              type="button"
                              onClick={() => onRolloverToEvening(os)}
                              className="apple-btn-primary h-8 min-h-[44px] inline-flex items-center gap-1 px-2.5 text-xs font-semibold"
                            >
                              <span>Roll Over to 6:30 PM</span>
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

      {showResetConfirm && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/65 p-4"
          role="alertdialog"
          aria-modal="true"
          aria-labelledby="settlement-reset-title"
          aria-describedby="settlement-reset-description"
          onKeyDown={(event) => {
            if (event.key === 'Escape') setShowResetConfirm(false);
          }}
        >
          <div className="w-full max-w-md rounded-[6px] border border-[#DC2626]/45 bg-white p-4 shadow-xl dark:border-[#DC2626]/60 dark:bg-[#161920]">
            <h3 id="settlement-reset-title" className="text-sm font-semibold text-[#DC2626] dark:text-[#F87171]">
              Clear draw results?
            </h3>
            <p id="settlement-reset-description" className="mt-2 text-sm text-[#374151] dark:text-[#D1D5DB]">
              This resets the current session's S1 draw results and changes its status to Unentered.
              It does not delete tickets or payment records. You will need to enter and confirm the
              draw results again before relying on the settlement preview.
            </p>
            <div className="mt-4 flex justify-end gap-2">
              <button
                type="button"
                autoFocus
                onClick={() => setShowResetConfirm(false)}
                className="apple-btn-press h-9 min-h-[44px] rounded-[6px] border border-[#dce1e8] bg-[#fafbfc] px-3 text-xs font-semibold text-[#374151] dark:border-[#262B36] dark:bg-[#1E232D] dark:text-[#D1D5DB]"
              >
                Keep data
              </button>
              <button
                type="button"
                onClick={() => {
                  handleResetToUnentered();
                  setShowResetConfirm(false);
                }}
                className="apple-btn-press h-9 min-h-[44px] rounded-[6px] bg-[#DC2626] px-3 text-xs font-semibold text-white hover:bg-[#b91c1c]"
              >
                Clear draw results
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
