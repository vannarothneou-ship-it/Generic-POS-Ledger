import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowRightCircle,
  CheckCircle2,
  CheckSquare,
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
import {
  computeCustomerSettlementPreviews,
  createEmptyRegions,
  derivePostsFromRegions,
  extractStandardPool,
  generateDeterministicReferenceSheet,
  getCycleTierSchema,
  getDefaultRegionIds,
  getPostDerivationHint,
  getWindowKey,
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

type MobileTab = 'GRID' | 'CHANNELS' | 'SETTLE';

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

  const [stdFilterMode, setStdFilterMode] = useState<'ALL' | 'TIER_2' | 'TIER_3' | 'MULTI'>('ALL');
  const [stdSearch, setStdSearch] = useState<string>('');
  const [stdRegionFilter, setStdRegionFilter] = useState<RegionId | 'ALL'>('ALL');
  const [highlightedStdNum, setHighlightedStdNum] = useState<string | null>(null);
  const [mobileTab, setMobileTab] = useState<MobileTab>('GRID');
  const [showResetConfirm, setShowResetConfirm] = useState(false);

  const cellRefs = useRef<Array<HTMLInputElement | null>>([]);

  useEffect(() => {
    setRegionsForm(windowResult?.regions ?? createEmptyRegions(selectedSession));
    setPostOverrides(windowResult?.postOverrides ?? {});
    setLegacyPostsFallback(!windowResult?.regions && windowResult?.posts ? windowResult.posts : null);
    setHighlightedStdNum(null);
  }, [windowResult, selectedDate, selectedSession]);

  const hasAnyRegionData = useMemo(() => {
    return regionIds.some((rid) => {
      const col = regionsForm[rid];
      if (!col) return false;
      return Object.values(col.tiers).some((arr) =>
        arr?.some((v) => v.replace(/\D/g, '').length >= 2)
      );
    });
  }, [regionIds, regionsForm]);

  const effectivePosts: ChannelMatrixMap = useMemo(() => {
    if (hasAnyRegionData) {
      return derivePostsFromRegions(regionsForm, selectedSession, postOverrides);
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
    return derivePostsFromRegions(regionsForm, selectedSession, postOverrides);
  }, [hasAnyRegionData, regionsForm, selectedSession, postOverrides, legacyPostsFallback]);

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
      sourceLabel: windowResult?.sourceLabel ?? 'Manual Reference Table',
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

  const stdPool = useMemo(
    () => extractStandardPool(hasAnyRegionData ? regionsForm : undefined, regionIds),
    [hasAnyRegionData, regionsForm, regionIds]
  );

  const filteredStdPool = useMemo(() => {
    const q = stdSearch.trim();
    return stdPool.filter((entry) => {
      if (stdRegionFilter !== 'ALL' && entry.regionId !== stdRegionFilter) return false;
      if (stdFilterMode === 'TIER_2' && entry.skuTier !== 'TIER_2') return false;
      if (stdFilterMode === 'TIER_3' && entry.skuTier !== 'TIER_3') return false;
      if (stdFilterMode === 'MULTI' && entry.matchCount < 2) return false;
      if (q && !entry.number.includes(q)) return false;
      return true;
    });
  }, [stdPool, stdFilterMode, stdSearch, stdRegionFilter]);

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
    onSaveWindowResult(draft);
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
    if (!highlightedStdNum) return false;
    const d = val.replace(/\D/g, '');
    if (d.length < highlightedStdNum.length) return false;
    return d.slice(-highlightedStdNum.length) === highlightedStdNum;
  };

  return (
    <div className="space-y-4">
      {/* Top Toolbar & Status Header */}
      <section className="ledger-card rounded-[6px] border border-[#dce1e8] dark:border-[#222730] bg-white dark:bg-[#12151A] p-4 sm:p-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <h2 className="apple-display km-label text-base font-semibold text-[#111827] dark:text-[#F3F4F6]">
                {bi('Reference Codes, Channels & Settlement', 'ផ្ទៀងផ្ទាត់កូដយោង ប៉ុស្តិ៍ និងទូទាត់', lang)}
              </h2>
              <span
                className={`rounded-[5px] px-2 py-0.5 font-mono text-[11px] font-bold uppercase ${
                  isConfirmed
                    ? 'bg-[#1F8F7A]/15 text-[#1F8F7A] dark:text-[#34D399] border border-[#1F8F7A]/40'
                    : isDraft || hasAnyDigitsEntered
                    ? 'bg-[#D97706]/15 text-[#D97706] dark:text-[#F59E0B] border border-[#D97706]/40'
                    : 'bg-[#f4f6f9] dark:bg-[#171B22] text-[#6b7280] dark:text-[#7D8590] border border-[#dce1e8] dark:border-[#2A303C]'
                }`}
              >
                {isConfirmed
                  ? 'Confirmed Settled'
                  : isDraft || hasAnyDigitsEntered
                  ? 'Draft Preview'
                  : 'Unentered'}
              </span>
            </div>
            <p className="mt-0.5 text-xs text-[#6b7280] dark:text-[#7D8590]">
              {selectedDate} · {cfg.enName} ({cfg.sourceName})
              {windowResult?.sourceLabel ? ` · ${windowResult.sourceLabel}` : ''}
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={handleLoadReferenceSheet}
              title="Load deterministic reference codes for this date and session"
              className="apple-btn-secondary-pill km-label h-9 inline-flex items-center gap-1.5 px-3 text-xs font-semibold"
            >
              <DownloadCloud className="h-3.5 w-3.5" />
              <span>{bi('Fetch Reference Codes', 'ទាញលេខយោង', lang)}</span>
            </button>

            <button
              type="button"
              disabled={!hasAnyDigitsEntered}
              onClick={handleConfirmAndSettle}
              className="apple-btn-primary km-label h-9 inline-flex items-center gap-1.5 px-3.5 text-xs font-semibold disabled:bg-[#cbd5e1] dark:disabled:bg-[#222730] disabled:text-[#6b7280] dark:disabled:text-[#7D8590]"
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
                className="apple-btn-press h-9 inline-flex items-center gap-1 rounded-[6px] border border-[#dce1e8] dark:border-[#2A303C] bg-[#fafbfc] dark:bg-[#171B22] px-3 text-xs font-semibold text-[#374151] dark:text-[#D1D5DB]"
              >
                <RotateCcw className="h-3.5 w-3.5" />
                <span>Clear</span>
              </button>
            )}
          </div>
        </div>

        {/* Mobile Tab Switcher (< md) */}
        <div className="mt-3 grid grid-cols-3 gap-0.5 rounded-[6px] border border-[#dce1e8] dark:border-[#2A303C] bg-[#f4f6f9] dark:bg-[#171B22] p-0.5 md:hidden">
          {(
            [
              { id: 'GRID', label: 'Reference Grid' },
              { id: 'CHANNELS', label: 'Channels & S' },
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
                  : 'text-[#374151] dark:text-[#7D8590]'
              }`}
            >
              {tab.label}
            </button>
          ))}
        </div>
      </section>

      {/* Settlement KPI Summary Strip */}
      <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
        <div className="ledger-card rounded-[6px] border border-[#dce1e8] dark:border-[#222730] bg-white dark:bg-[#12151A] p-4">
          <div className="text-[11px] font-semibold uppercase tracking-wider text-[#6b7280] dark:text-[#7D8590]">
            Net Billed Sales
          </div>
          <div className="mt-1.5 font-mono-digits text-2xl font-bold text-[#111827] dark:text-[#F3F4F6]">
            {formatKHR(totalNetCollectedKHR)}
          </div>
          <div className="mt-0.5 font-mono-digits text-xs text-[#6b7280] dark:text-[#7D8590]">
            {formatUSD(totalNetCollectedKHR, rate)}
          </div>
        </div>

        <div className="ledger-card rounded-[6px] border border-[#dce1e8] dark:border-[#222730] bg-white dark:bg-[#12151A] p-4">
          <div className="km-label text-[11px] font-semibold uppercase tracking-wider text-[#6b7280] dark:text-[#7D8590]">
            Matched Entries (Channels + S)
          </div>
          <div className="mt-1.5 font-mono-digits text-2xl font-bold text-[#111827] dark:text-[#F3F4F6]">
            {settlementSummary.totalMatches} · {settlementSummary.matchedOrders.length} ord
          </div>
          <div className="mt-0.5 text-xs text-[#6b7280] dark:text-[#7D8590] tabular-nums">
            Across {activeOrders.length} active orders
          </div>
        </div>

        <div className="ledger-card rounded-[6px] border border-[#dce1e8] dark:border-[#222730] bg-white dark:bg-[#12151A] p-4">
          <div className="text-[11px] font-semibold uppercase tracking-wider text-[#6b7280] dark:text-[#7D8590]">
            Total Settlement Rebate
          </div>
          <div className="mt-1.5 font-mono-digits text-2xl font-bold text-[#D97706] dark:text-[#F59E0B]">
            {formatKHR(settlementSummary.totalSettlementKHR)}
          </div>
          <div className="mt-0.5 font-mono-digits text-xs text-[#6b7280] dark:text-[#7D8590]">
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
            className={`mt-1.5 font-mono-digits text-2xl font-bold ${
              netMarginKHR >= 0
                ? 'text-[var(--status-success-fg)]'
                : 'text-[var(--status-danger-fg)]'
            }`}
          >
            {formatMoney(netMarginKHR, rate, settings.currencyDisplay)}
          </div>
          <div className="mt-0.5 text-xs font-medium text-[#6b7280] dark:text-[#7D8590]">
            {isConfirmed ? 'Official Ledger' : 'Pre-Settle Preview'}
          </div>
        </div>
      </div>

      {/* Split Workspace: Left Reference Grid | Right Channels + Standard Pool */}
      <div className="grid grid-cols-1 gap-4 md:grid-cols-12">
        <section
          className={`md:col-span-7 ledger-card rounded-[6px] border border-[#dce1e8] dark:border-[#222730] bg-white dark:bg-[#12151A] p-4 sm:p-5 ${
            mobileTab === 'GRID' ? 'block' : 'hidden md:block'
          }`}
        >
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#edf0f5] dark:border-[#222730] pb-3">
            <div>
              <h3 className="apple-display km-label text-sm font-semibold text-[#111827] dark:text-[#F3F4F6]">
                {bi('Reference Code Matrix', 'តារាងកូដយោងពេញលេញ', lang)} ({cfg.sourceName})
              </h3>
              <p className="text-[11px] text-[#6b7280] dark:text-[#7D8590]">
                Auto-advances on full digits · Feeds Channels (ហូ, A, B, C, D, F) &amp; Standard (S) pool
              </p>
            </div>
            {highlightedStdNum && (
              <button
                type="button"
                onClick={() => setHighlightedStdNum(null)}
                className="inline-flex h-7 items-center gap-1 rounded-[5px] border border-[#1F8F7A]/50 bg-[#1F8F7A]/15 px-2.5 font-mono text-xs font-semibold text-[#1F8F7A] dark:text-[#34D399]"
              >
                <Sparkles className="h-3 w-3" />
                <span>Highlighting: *{highlightedStdNum} ×</span>
              </button>
            )}
          </div>

          <div className="mt-3 overflow-x-auto">
            <table className="w-full min-w-[400px] border-collapse text-left text-xs">
              <thead>
                <tr className="border-b border-[#dce1e8] dark:border-[#222730] text-[11px] font-semibold uppercase tracking-wider text-[#6b7280] dark:text-[#7D8590]">
                  <th className="py-2 pr-2 w-24">Tier</th>
                  {regionIds.map((rid) => (
                    <th key={rid} className="py-2 px-1.5">
                      <input
                        type="text"
                        value={regionsForm[rid]?.name ?? rid}
                        onChange={(e) => handleRegionNameChange(rid, e.target.value)}
                        aria-label={`Region ${rid} name`}
                        className="w-full rounded-[5px] border border-transparent hover:border-[#cbd5e1] dark:hover:border-[#2A303C] focus:border-[#0071e3] dark:focus:border-[#C9A86A] bg-transparent px-1.5 py-0.5 text-xs font-bold text-[#111827] dark:text-[#F3F4F6] focus:outline-none"
                      />
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody className="divide-y divide-[#edf0f5] dark:divide-[#222730]">
                {cycleTiers.map((tier) => {
                  const isPrimaryOrT8 = tier.key === 'primary' || tier.key === 'tier8';
                  return (
                    <tr
                      key={tier.key}
                      className={
                        isPrimaryOrT8
                          ? 'bg-[#f4f6f9] dark:bg-[#171B22]'
                          : 'hover:bg-[#fafbfc] dark:hover:bg-[#171B22]/50'
                      }
                    >
                      <td className="py-2 pr-2 align-top font-semibold text-[#374151] dark:text-[#D1D5DB] whitespace-nowrap">
                        <div>{tier.label}</div>
                        <div className="km-label text-[11px] font-normal text-[#6b7280] dark:text-[#7D8590]">
                          {tier.kmLabel} · {tier.digits}-digit
                        </div>
                      </td>
                      {regionIds.map((rid) => {
                        const colVals = regionsForm[rid]?.tiers?.[tier.key] ?? [];
                        return (
                          <td key={rid} className="py-1.5 px-1.5 align-top">
                            <div
                              className={`grid gap-1 ${
                                tier.count >= 4
                                  ? 'grid-cols-2'
                                  : tier.count >= 2
                                  ? 'grid-cols-1 sm:grid-cols-2'
                                  : 'grid-cols-1'
                              }`}
                            >
                              {Array.from({ length: tier.count }, (_, slotIdx) => {
                                const val = colVals[slotIdx] ?? '';
                                const flatIdx = cellIndexLookup.get(`${rid}_${tier.key}_${slotIdx}`);
                                const matchedHighlight = isCellHighlighted(val);
                                const isChannelSourceCell =
                                  (selectedSession === 'PM_1630' &&
                                    ((tier.key === 'tier8' && slotIdx === 0) ||
                                      (tier.key === 'tier7' && slotIdx === 0) ||
                                      (tier.key === 'primary' && (rid === 'S1' || rid === 'S2')))) ||
                                  (selectedSession === 'EV_1830' &&
                                    (tier.key === 'primary' ||
                                      tier.key === 'tier7' ||
                                      tier.key === 'tier6'));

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
                                    placeholder={'•'.repeat(tier.digits)}
                                    aria-label={`${rid} ${tier.label} slot ${slotIdx + 1}`}
                                    className={`font-code-condensed h-9 w-full rounded-[5px] border px-1.5 text-center text-lg font-extrabold tracking-wider transition-colors focus:outline-none ${
                                      matchedHighlight
                                        ? 'border-[#1F8F7A] bg-[#1F8F7A]/20 text-[#1F8F7A] dark:text-[#34D399]'
                                        : isChannelSourceCell
                                        ? 'border-[#0066cc]/45 dark:border-[#C9A86A]/45 bg-[#eef5ff] dark:bg-[rgba(201,168,106,0.08)] text-[#111827] dark:text-[#F3F4F6] focus:border-[#0071e3] dark:focus:border-[#C9A86A]'
                                        : 'border-[#dce1e8] dark:border-[#2A303C] bg-[#fafbfc] dark:bg-[#0B0D10] text-[#111827] dark:text-[#F3F4F6] focus:border-[#0071e3] dark:focus:border-[#C9A86A]'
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

        {/* Right: Derived Channels (ហូ, A, B, C, D, F) + Standard (S) Pool Inspector */}
        <div
          className={`md:col-span-5 space-y-4 ${
            mobileTab === 'CHANNELS' ? 'block' : 'hidden md:block'
          }`}
        >
          <section className="ledger-card rounded-[6px] border border-[#dce1e8] dark:border-[#222730] bg-white dark:bg-[#12151A] p-4 sm:p-5">
            <div className="border-b border-[#edf0f5] dark:border-[#222730] pb-3">
              <h3 className="apple-display km-label text-sm font-semibold text-[#111827] dark:text-[#F3F4F6]">
                {bi('Channel Reference Codes (ហូ, A, B, C, D, F)', 'លេខយោងតាមប៉ុស្តិ៍ (ហូ, A, B, C, D, F)', lang)}
              </h3>
              <p className="text-[11px] text-[#6b7280] dark:text-[#7D8590]">
                Auto-derived from Reference Matrix · Edit any field to override
              </p>
            </div>

            <div className="mt-3 space-y-2">
              {ALL_POSTS.map((post) => {
                const isOverridden = Boolean(postOverrides[post]);
                const nums = effectivePosts[post];
                return (
                  <div
                    key={post}
                    className="flex flex-wrap items-center justify-between gap-2 rounded-[6px] border border-[#dce1e8] dark:border-[#2A303C] bg-[#f4f6f9] dark:bg-[#171B22] px-3 py-2"
                  >
                    <div className="min-w-0">
                      <div className="flex items-center gap-2">
                        <span className="km-label inline-flex h-7 min-w-[1.75rem] px-1.5 items-center justify-center rounded-[5px] bg-[#0066cc] dark:bg-[rgba(201,168,106,0.18)] dark:text-[#C9A86A] dark:border dark:border-[#C9A86A]/45 text-xs font-bold text-white">
                          {POST_LABELS[post].short}
                        </span>
                        <span className="km-label text-xs font-semibold text-[#111827] dark:text-[#F3F4F6]">
                          {POST_LABELS[post].en}
                        </span>
                        {isOverridden && (
                          <button
                            type="button"
                            onClick={() => handleClearPostOverride(post)}
                            title="Reset back to auto-derived Reference Matrix value"
                            className="rounded-[4px] border border-[#D97706]/50 bg-[#D97706]/15 px-1.5 py-0.5 text-[10px] font-bold text-[#D97706]"
                          >
                            Override ×
                          </button>
                        )}
                      </div>
                      <div className="mt-0.5 text-[11px] text-[#6b7280] dark:text-[#7D8590]">
                        {getPostDerivationHint(selectedSession, post)}
                      </div>
                    </div>

                    <div className="flex items-center gap-2">
                      <div className="flex items-center gap-1">
                        <span className="km-label text-[11px] font-semibold text-[#6b7280] dark:text-[#7D8590]">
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
                          className="font-code-condensed h-10 w-12 rounded-[5px] border border-[#cbd5e1] dark:border-[#2A303C] bg-white dark:bg-[#0B0D10] text-center text-xl font-extrabold tracking-wider text-[#111827] dark:text-[#F3F4F6] focus:border-[#0071e3] dark:focus:border-[#C9A86A] focus:outline-none"
                        />
                      </div>
                      <div className="flex items-center gap-1">
                        <span className="km-label text-[11px] font-semibold text-[#6b7280] dark:text-[#7D8590]">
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
                          className="font-code-condensed h-10 w-16 rounded-[5px] border border-[#cbd5e1] dark:border-[#2A303C] bg-white dark:bg-[#0B0D10] text-center text-xl font-extrabold tracking-wider text-[#111827] dark:text-[#F3F4F6] focus:border-[#0071e3] dark:focus:border-[#C9A86A] focus:outline-none"
                        />
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          </section>

          {/* Standard (S) Pool Inspector */}
          <section className="ledger-card rounded-[6px] border border-[#dce1e8] dark:border-[#222730] bg-white dark:bg-[#12151A] p-4 sm:p-5">
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#edf0f5] dark:border-[#222730] pb-3">
              <div>
                <h3 className="apple-display km-label text-sm font-semibold text-[#111827] dark:text-[#F3F4F6]">
                  {bi('Standard (S) Match Pool', 'បញ្ជីកូដ Standard (S) និងចំនួនផ្ទួន', lang)}
                </h3>
                <p className="km-label text-[11px] text-[#6b7280] dark:text-[#7D8590]">
                  All 2 លេខ &amp; 3 លេខ endings across tiers · Multi-match calculates N × rate × factor
                </p>
              </div>
              <span className="font-mono-digits text-xs font-semibold text-[#1F8F7A] dark:text-[#34D399]">
                {stdPool.length} entries
              </span>
            </div>

            <div className="mt-3 flex flex-wrap items-center gap-2">
              <div className="relative flex-1 min-w-[130px]">
                <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-[#6b7280] dark:text-[#7D8590]" />
                <input
                  type="text"
                  inputMode="numeric"
                  value={stdSearch}
                  onChange={(e) => setStdSearch(e.target.value.replace(/\D/g, ''))}
                  placeholder="Find 68 or 456..."
                  className="font-mono-digits h-8 w-full rounded-[6px] border border-[#dce1e8] dark:border-[#2A303C] bg-[#f4f6f9] dark:bg-[#171B22] pl-8 pr-2.5 text-xs font-semibold text-[#111827] dark:text-[#F3F4F6] focus:border-[#0071e3] dark:focus:border-[#C9A86A] focus:outline-none"
                />
              </div>

              <div className="inline-flex rounded-[6px] border border-[#dce1e8] dark:border-[#2A303C] bg-[#f4f6f9] dark:bg-[#171B22] p-0.5 text-[11px] font-semibold">
                {(['ALL', 'TIER_2', 'TIER_3', 'MULTI'] as const).map((m) => (
                  <button
                    key={m}
                    type="button"
                    onClick={() => setStdFilterMode(m)}
                    className={`h-7 rounded-[4px] px-2 ${
                      stdFilterMode === m
                        ? 'bg-[#0066cc] text-white dark:bg-[rgba(201,168,106,0.14)] dark:text-[#C9A86A]'
                        : 'text-[#4b5563] dark:text-[#7D8590]'
                    }`}
                  >
                    {m === 'MULTI' ? '2+ Matches' : m === 'TIER_2' ? '2 លេខ' : m === 'TIER_3' ? '3 លេខ' : 'ALL'}
                  </button>
                ))}
              </div>

              {regionIds.length > 1 && (
                <select
                  value={stdRegionFilter}
                  onChange={(e) => setStdRegionFilter(e.target.value as RegionId | 'ALL')}
                  aria-label="Filter Standard pool by region"
                  className="h-8 rounded-[6px] border border-[#dce1e8] dark:border-[#2A303C] bg-[#f4f6f9] dark:bg-[#171B22] px-2 text-xs font-semibold text-[#111827] dark:text-[#F3F4F6] focus:outline-none"
                >
                  <option value="ALL">All Regions</option>
                  {regionIds.map((rid) => (
                    <option key={rid} value={rid}>
                      {rid}
                    </option>
                  ))}
                </select>
              )}
            </div>

            {filteredStdPool.length === 0 ? (
              <div className="py-6 text-center text-xs text-[#6b7280] dark:text-[#7D8590]">
                Enter codes in the Reference Matrix or click Fetch Reference Codes to inspect Standard matches.
              </div>
            ) : (
              <div className="mt-3 max-h-64 overflow-y-auto grid grid-cols-2 sm:grid-cols-3 gap-1.5 pr-1">
                {filteredStdPool.slice(0, 80).map((entry) => {
                  const isActive = highlightedStdNum === entry.number;
                  return (
                    <button
                      key={`${entry.regionId}_${entry.skuTier}_${entry.number}`}
                      type="button"
                      onClick={() =>
                        setHighlightedStdNum((prev) =>
                          prev === entry.number ? null : entry.number
                        )
                      }
                      className={`h-10 flex items-center justify-between rounded-[6px] border px-2.5 transition-colors ${
                        isActive
                          ? 'border-[#1F8F7A] bg-[#1F8F7A]/20 text-[#1F8F7A] dark:text-[#34D399]'
                          : entry.matchCount >= 2
                          ? 'border-[#D97706]/50 bg-[#D97706]/12 text-[#111827] dark:text-[#F3F4F6]'
                          : 'border-[#dce1e8] dark:border-[#2A303C] bg-[#fafbfc] dark:bg-[#171B22] text-[#111827] dark:text-[#F3F4F6]'
                      }`}
                    >
                      <span className="font-code-condensed text-base font-extrabold tracking-wide">
                        {entry.regionId}:{entry.number}
                      </span>
                      <span
                        className={`font-code-condensed rounded-[4px] px-1.5 py-0.5 text-xs font-extrabold ${
                          entry.matchCount >= 2
                            ? 'bg-[#D97706] text-black'
                            : 'bg-[#e2e8f0] dark:bg-[#222730] text-[#374151] dark:text-[#D1D5DB]'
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

      {/* Customer & Partner Pre-Settlement Summary & Matched Orders Table */}
      <div className={`space-y-4 ${mobileTab === 'SETTLE' ? 'block' : 'hidden md:block'}`}>
        <section className="ledger-card rounded-[6px] border border-[#dce1e8] dark:border-[#222730] bg-white dark:bg-[#12151A] p-4 sm:p-5">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#edf0f5] dark:border-[#222730] pb-3">
            <div className="flex items-center gap-2">
              <Users className="h-4 w-4 text-[#0066cc] dark:text-[#C9A86A]" />
              <h3 className="apple-display km-label text-sm font-semibold text-[#111827] dark:text-[#F3F4F6]">
                {bi('Customer & Partner Reconciliation Preview', 'សង្ខេបទូទាត់តាមអតិថិជន និងដៃគូ', lang)}
              </h3>
            </div>
            <span className="text-[11px] font-medium text-[#6b7280] dark:text-[#7D8590]">
              {isConfirmed ? 'Committed Official Ledger' : 'Live Preview Before Commit'}
            </span>
          </div>

          {customerPreviews.length === 0 ? (
            <div className="py-6 text-center text-xs text-[#6b7280] dark:text-[#7D8590]">
              No active orders in this session yet.
            </div>
          ) : (
            <div className="mt-3 overflow-x-auto overscroll-x-contain focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#0066cc] dark:focus-visible:outline-[#C9A86A]" role="region" aria-label="Customer and partner settlement preview table" tabIndex={0}>
              <table className="w-full min-w-[740px] text-left text-[13px]">
                <caption className="pb-2 text-left text-[10px] font-medium normal-case tracking-normal text-[#6b7280] dark:text-[#7D8590] md:hidden">Swipe horizontally to view all columns</caption>
                <thead>
                  <tr className="border-b border-[#dce1e8] dark:border-[#222730] text-[11px] font-semibold uppercase tracking-wider text-[#6b7280] dark:text-[#7D8590]">
                    <th className="py-2 pr-3">Customer / Partner</th>
                    <th className="py-2 pr-3 text-right">Net Billed</th>
                    <th className="py-2 pr-3 text-right">Unpaid Credit</th>
                    <th className="py-2 pr-3 text-right">Channel Rebate</th>
                    <th className="py-2 pr-3 text-right">Standard (S) Rebate</th>
                    <th className="py-2 text-right">Net Payable / Receivable</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#edf0f5] dark:divide-[#222730]">
                  {customerPreviews.map((bp) => (
                    <tr key={bp.buyerId} className="hover:bg-[#f4f6f9] dark:hover:bg-[#171B22]/70">
                      <td className="py-2.5 pr-3 font-medium text-[#111827] dark:text-[#F3F4F6]">
                        {bp.buyerName}
                        <span className="ml-2 font-mono-digits text-[11px] text-[#6b7280] dark:text-[#7D8590]">
                          ({bp.orderCount} ord)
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
                        {bp.standardRebateKHR > 0 ? formatKHR(bp.standardRebateKHR) : '—'}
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
                          <span className="text-[#6b7280] dark:text-[#7D8590]">Even (0 ៛)</span>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>

        {/* Detailed Matched Orders & Settlement Table */}
        <section className="ledger-card rounded-[6px] border border-[#dce1e8] dark:border-[#222730] bg-white dark:bg-[#12151A] p-4 sm:p-5">
          <div className="flex items-center gap-2 border-b border-[#edf0f5] dark:border-[#222730] pb-3">
            <CheckSquare className="h-4 w-4 text-[#0066cc] dark:text-[#C9A86A]" />
            <h3 className="apple-display km-label text-sm font-semibold text-[#111827] dark:text-[#F3F4F6]">
              {bi('Matched Orders & Settlements', 'វិក្កយបត្រផ្ទៀងផ្ទាត់ និងការទូទាត់', lang)}
            </h3>
          </div>

          {!hasAnyDigitsEntered ? (
            <div className="py-8 text-center text-xs text-[#6b7280] dark:text-[#7D8590]">
              Enter reference codes above or click{' '}
              <span className="font-semibold text-[#0066cc] dark:text-[#C9A86A]">
                Fetch Reference Codes
              </span>{' '}
              to scan all Channel &amp; Standard (S) orders for matches.
            </div>
          ) : settlementSummary.matchedOrders.length === 0 ? (
            <div className="py-8 text-center text-xs font-semibold text-[#1F8F7A] dark:text-[#34D399]">
              No matching codes found across {activeOrders.length} active orders. Operator retains 100% of Net Billed Sales.
            </div>
          ) : (
            <div className="mt-3 overflow-x-auto overscroll-x-contain focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#0066cc] dark:focus-visible:outline-[#C9A86A]" role="region" aria-label="Matched orders and settlements table" tabIndex={0}>
              <table className="w-full min-w-[780px] text-left text-[13px]">
                <caption className="pb-2 text-left text-[10px] font-medium normal-case tracking-normal text-[#6b7280] dark:text-[#7D8590] md:hidden">Swipe horizontally to view all columns</caption>
                <thead>
                  <tr className="border-b border-[#dce1e8] dark:border-[#222730] text-[11px] font-semibold uppercase tracking-wider text-[#6b7280] dark:text-[#7D8590]">
                    <th className="py-2 pr-3">Order #</th>
                    <th className="py-2 pr-3">Customer</th>
                    <th className="py-2 pr-3">Matched Codes</th>
                    <th className="py-2 pr-3 text-right">Total Rebate</th>
                    <th className="py-2 pr-3 text-right">Unpaid Order</th>
                    <th className="py-2 pr-3 text-right">Net Settlement Due</th>
                    <th className="py-2 text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#edf0f5] dark:divide-[#222730]">
                  {settlementSummary.matchedOrders.map((os) => (
                    <tr key={os.order.id} className="hover:bg-[#f4f6f9] dark:hover:bg-[#171B22]/70">
                      <td className="py-2.5 pr-3 align-top font-mono-digits font-semibold text-[#111827] dark:text-[#F3F4F6]">
                        #{os.order.id}
                        <div className="text-[11px] font-normal text-[#6b7280] dark:text-[#7D8590]">
                          {os.matchCount} match{os.matchCount > 1 ? 'es' : ''}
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
                              className="km-label rounded-[5px] border border-[#1F8F7A]/40 bg-[#1F8F7A]/12 px-2 py-0.5 text-xs font-semibold text-[#1F8F7A] dark:text-[#34D399]"
                            >
                              <span className="font-code-condensed text-sm font-extrabold tracking-wide">
                                {m.allocationMode === 'STANDARD'
                                  ? `S ${m.regionId ?? 'S1'}:${m.matchedNumber}`
                                  : `${formatPostBadge(m.post)}:${m.matchedNumber}`}
                              </span>{' '}
                              <span className="font-mono-digits text-[11px]">
                                {m.allocationMode === 'STANDARD'
                                  ? `(${m.matchMultiplierCount ?? 1}×${m.unitRateKHR.toLocaleString()}×${m.rateFactor})`
                                  : `(${m.unitRateKHR.toLocaleString()}×${m.rateFactor})`}
                              </span>
                            </span>
                          ))}
                        </div>
                      </td>
                      <td className="py-2.5 pr-3 text-right align-top font-mono-digits font-semibold text-[#111827] dark:text-[#F3F4F6]">
                        {formatKHR(os.totalRebateKHR)}
                      </td>
                      <td className="py-2.5 pr-3 text-right align-top font-mono-digits text-[#D97706] dark:text-[#F59E0B]">
                        {os.unpaidCostKHR > 0 ? `-${formatKHR(os.unpaidCostKHR)}` : '—'}
                      </td>
                      <td className="py-2.5 pr-3 text-right align-top font-mono-digits">
                        <div className="font-bold text-[#1F8F7A] dark:text-[#34D399]">
                          {formatKHR(os.netSettlementDueKHR)}
                        </div>
                        <div className="text-[11px] text-[#6b7280] dark:text-[#7D8590]">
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
                              className="apple-btn-press h-8 min-h-[44px] rounded-[5px] border border-[#dce1e8] dark:border-[#2A303C] bg-[#fafbfc] dark:bg-[#171B22] px-2.5 text-xs font-semibold text-[#111827] dark:text-[#D1D5DB] hover:border-[#0066cc] dark:hover:border-[#C9A86A]"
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
          <div className="w-full max-w-md rounded-[6px] border border-[#DC2626]/45 bg-white p-4 shadow-xl dark:border-[#DC2626]/60 dark:bg-[#12151A]">
            <h3 id="settlement-reset-title" className="text-sm font-semibold text-[#DC2626] dark:text-[#F87171]">
              Clear reference data?
            </h3>
            <p id="settlement-reset-description" className="mt-2 text-sm text-[#374151] dark:text-[#D1D5DB]">
              This resets the current session's reference codes and changes its status to Unentered.
              It does not delete orders or payment records. You will need to enter and confirm the
              reference data again before relying on the settlement preview.
            </p>
            <div className="mt-4 flex justify-end gap-2">
              <button
                type="button"
                autoFocus
                onClick={() => setShowResetConfirm(false)}
                className="apple-btn-press h-9 min-h-[44px] rounded-[6px] border border-[#dce1e8] bg-[#fafbfc] px-3 text-xs font-semibold text-[#374151] dark:border-[#2A303C] dark:bg-[#171B22] dark:text-[#D1D5DB]"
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
                Clear reference data
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
