import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  ArrowRightCircle,
  CheckCircle2,
  CheckSquare,
  ClipboardPaste,
  DownloadCloud,
  RefreshCw,
  RotateCcw,
  Search,
  SlidersHorizontal,
  Sparkles,
  Users,
} from 'lucide-react';
import { fetchOfficialDrawResults } from '../services/officialResultsClient';
import {
  AppSettings,
  BatchOrder,
  BatchTierKey,
  ChannelMatrixMap,
  ChannelReferenceCodes,
  FIN_REGION_IDS,
  FinMappingMode,
  getSessionPosts,
  LoBillingMode,
  LoRuleConfig,
  LoRulePreset,
  OfficialSourceMeta,
  OrderSettlement,
  POST_LABELS,
  PostId,
  RegionCycleColumn,
  RegionId,
  SessionId,
  SESSION_CONFIGS,
  WindowReferenceRecord,
} from '../types/pos';
import { bi, formatKHR, formatMoney, formatPostBadge, formatTimeShort, formatUSD } from '../utils/formatters';
import { hasRegionReferenceData, resolveEffectivePosts } from '../utils/settlementSelectors';
import {
  computeCustomerSettlementPreviews,
  createEmptyRegions,
  DEFAULT_EV_LO_RULE_CONFIG,
  DEFAULT_LO_RULE_BY_SESSION,
  DEFAULT_PM_LO_RULE_CONFIG,
  derivePostsFromRegions,
  EV_SEQUENCE_SLOTS,
  extractLoPool,
  getCycleTierSchema,
  getDefaultRegionIds,
  getDefaultRegionNames,
  getEveningSequenceNumber,
  getLoDrawSlotCount,
  getPostDerivationHint,
  getSessionLoRuleConfig,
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
  onUpdateSettings?: (patch: Partial<AppSettings>) => void;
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
  onUpdateSettings,
}) => {
  const lang = settings.languageMode;
  const rate = settings.exchangeRateKHRPerUSD;
  const cfg = SESSION_CONFIGS[selectedSession];
  const sessionPosts = useMemo(() => getSessionPosts(selectedSession), [selectedSession]);

  const cycleTiers = useMemo(() => getCycleTierSchema(selectedSession), [selectedSession]);
  const regionIds = useMemo(() => getDefaultRegionIds(selectedSession), [selectedSession]);
  const defaultRegionNames = useMemo(() => getDefaultRegionNames(selectedSession), [selectedSession]);

  const loRuleInput = useMemo(
    () => settings.loRuleBySession ?? settings.loRuleConfig,
    [settings.loRuleBySession, settings.loRuleConfig]
  );

  const activeLoRuleConfig: LoRuleConfig = useMemo(
    () => getSessionLoRuleConfig(loRuleInput, selectedSession),
    [loRuleInput, selectedSession]
  );

  const loSlot2D = useMemo(
    () => getLoDrawSlotCount(selectedSession, 'TIER_2', activeLoRuleConfig),
    [selectedSession, activeLoRuleConfig]
  );
  const loSlot3D = useMemo(
    () => getLoDrawSlotCount(selectedSession, 'TIER_3', activeLoRuleConfig),
    [selectedSession, activeLoRuleConfig]
  );

  const [regionsForm, setRegionsForm] = useState<Partial<Record<RegionId, RegionCycleColumn>>>(
    () => windowResult?.regions ?? createEmptyRegions(selectedSession)
  );
  const [postOverrides, setPostOverrides] = useState<Partial<Record<PostId, ChannelReferenceCodes>>>(
    () => windowResult?.postOverrides ?? {}
  );
  const [finMappingMode, setFinMappingMode] = useState<FinMappingMode>(
    () => windowResult?.finMappingMode ?? 'STATION_G8_G7'
  );
  const [legacyPostsFallback, setLegacyPostsFallback] = useState<ChannelMatrixMap | null>(
    () => (!windowResult?.regions && windowResult?.posts ? windowResult.posts : null)
  );
  const [sourceMeta, setSourceMeta] = useState<OfficialSourceMeta | undefined>(
    () => windowResult?.officialSourceMeta
  );
  const [isFetchingOfficial, setIsFetchingOfficial] = useState(false);
  const [fetchErrorWarning, setFetchErrorWarning] = useState<string | null>(null);

  const [loFilterMode, setLoFilterMode] = useState<'ALL' | 'TIER_2' | 'TIER_3' | 'MULTI'>('ALL');
  const [loSearch, setLoSearch] = useState<string>('');
  const [showLoRuleConfig, setShowLoRuleConfig] = useState(false);
  const [highlightedLoNum, setHighlightedLoNum] = useState<string | null>(null);
  const [hoveredPost, setHoveredPost] = useState<PostId | null>(null);
  const [selectedPost, setSelectedPost] = useState<PostId | null>(null);
  const [mobileTab, setMobileTab] = useState<MobileTab>('GRID');
  const [showResetConfirm, setShowResetConfirm] = useState(false);
  const [drawBoardView, setDrawBoardView] = useState<'SLIP' | 'GRID'>('SLIP');
  const [expandedFinTiers, setExpandedFinTiers] = useState<boolean>(false);
  const [showPasteDrawer, setShowPasteDrawer] = useState(false);
  const [pasteText, setPasteText] = useState('');
  const [pasteFeedback, setPasteFeedback] = useState<{
    parsedCount: number;
    totalSlots: number;
    warnings: string[];
  } | null>(null);
  const [compareSearch, setCompareSearch] = useState('');

  const activePostHighlight = hoveredPost ?? selectedPost;
  const cellRefs = useRef<Array<HTMLInputElement | null>>([]);

  useEffect(() => {
    setRegionsForm(windowResult?.regions ?? createEmptyRegions(selectedSession));
    setPostOverrides(windowResult?.postOverrides ?? {});
    setFinMappingMode(windowResult?.finMappingMode ?? 'STATION_G8_G7');
    setLegacyPostsFallback(!windowResult?.regions && windowResult?.posts ? windowResult.posts : null);
    setSourceMeta(windowResult?.officialSourceMeta);
    setFetchErrorWarning(windowResult?.officialSourceMeta?.warning ?? null);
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
        legacyPostsFallback,
        finMappingMode
      ),
    [hasAnyRegionData, regionsForm, selectedSession, postOverrides, legacyPostsFallback, finMappingMode]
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
      finMappingMode: selectedSession === 'PM_1630' ? finMappingMode : undefined,
      status: windowResult?.status === 'UNENTERED' || !windowResult ? 'DRAFT' : windowResult.status,
      sourceLabel: windowResult?.sourceLabel ?? bi('Manual S1 Entry', 'បញ្ចូល S1 ដោយដៃ', lang),
      fetchedAt: windowResult?.fetchedAt,
      confirmedAt: windowResult?.confirmedAt,
      officialSourceMeta: sourceMeta,
    }),
    [
      selectedDate,
      selectedSession,
      effectivePosts,
      hasAnyRegionData,
      regionsForm,
      postOverrides,
      finMappingMode,
      windowResult,
      sourceMeta,
      lang,
    ]
  );

  const settlementSummary = useMemo(
    () => settleSession(activeOrders, previewRecord, loRuleInput),
    [activeOrders, previewRecord, loRuleInput]
  );

  const customerPreviews = useMemo(
    () => computeCustomerSettlementPreviews(settlementSummary.settlements),
    [settlementSummary.settlements]
  );

  const loPool = useMemo(
    () =>
      extractLoPool(
        hasAnyRegionData ? regionsForm : undefined,
        ['S1'],
        activeLoRuleConfig
      ),
    [hasAnyRegionData, regionsForm, activeLoRuleConfig]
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
        map.set(`S1_${tier.key}_${i}`, idx++);
      }
    }
    return map;
  }, [cycleTiers]);

  const handleRegionCellChange = (
    regionId: RegionId,
    tierKey: BatchTierKey,
    slotIndex: number,
    expectedDigits: number,
    rawVal: string
  ) => {
    const digitsOnly = rawVal.replace(/\D/g, '').slice(0, expectedDigits);
    setLegacyPostsFallback(null);
    setSourceMeta({ provider: 'Manual S1 Entry', feedStatus: 'MANUAL' });
    setFetchErrorWarning(null);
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
      const col = prev[regionId] ?? {
        id: regionId,
        name: defaultRegionNames[regionId],
        tiers: {},
      };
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
    const isMultiPostA = selectedSession === 'EV_1830' && post === 'A';
    const sanitized = isMultiPostA
      ? value.replace(/[^\d\s,]/g, '').slice(0, 24)
      : value.replace(/\D/g, '').slice(0, field === 'twoDigit' ? 2 : 3);
    setSourceMeta({ provider: 'Manual Post Override', feedStatus: 'MANUAL' });
    setPostOverrides((prev) => {
      const base = effectivePosts[post];
      const existing = prev[post] ?? {
        twoDigit:
          base.twoDigits && base.twoDigits.length > 0 ? base.twoDigits.join(' ') : base.twoDigit,
        threeDigit:
          base.threeDigits && base.threeDigits.length > 0
            ? base.threeDigits.join(' ')
            : base.threeDigit,
      };
      return {
        ...prev,
        [post]: {
          ...existing,
          [field]: sanitized,
          ...(field === 'twoDigit' ? { twoDigits: undefined } : { threeDigits: undefined }),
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

  const handleFetchOfficialResults = async (refresh: boolean = false) => {
    setIsFetchingOfficial(true);
    setFetchErrorWarning(null);
    try {
      const res = await fetchOfficialDrawResults(selectedDate, selectedSession, { refresh });
      if (res.record && res.status !== 'UNAVAILABLE') {
        const nextRegions = res.record.regions ?? createEmptyRegions(selectedSession);
        const nextMode = res.record.finMappingMode ?? finMappingMode;
        setRegionsForm(nextRegions);
        setPostOverrides({});
        setFinMappingMode(nextMode);
        setLegacyPostsFallback(null);
        setPasteFeedback(null);
        setSourceMeta(res.record.officialSourceMeta);
        setFetchErrorWarning(res.warning ?? null);
        onSaveWindowResult({
          ...res.record,
          finMappingMode: selectedSession === 'PM_1630' ? nextMode : undefined,
          status: windowResult?.status === 'CONFIRMED' ? 'CONFIRMED' : 'DRAFT',
          confirmedAt: windowResult?.confirmedAt,
        });
      } else {
        const unavailableMeta: OfficialSourceMeta = {
          provider: res.provider,
          feedStatus: 'UNAVAILABLE',
          cached: false,
          warning: res.warning,
        };
        setSourceMeta(unavailableMeta);
        setFetchErrorWarning(
          res.warning ??
            bi(
              'Official feed unavailable for this date. Use manual entry or Paste S1.',
              'មិនទាន់មានលទ្ធផលផ្លូវការសម្រាប់ថ្ងៃនេះទេ។ សូមបញ្ចូលដោយដៃ ឬប្រើ Paste S1។',
              lang
            )
        );
      }
    } finally {
      setIsFetchingOfficial(false);
    }
  };

  const handleParsePastedSheet = () => {
    const parsed = parseSessionPrizeText(pasteText, selectedSession);
    setPasteFeedback({
      parsedCount: parsed.parsedCount,
      totalSlots: parsed.totalSlots,
      warnings: parsed.warnings,
    });
    if (parsed.parsedCount === 0) return;

    const mergedRegions: Partial<Record<RegionId, RegionCycleColumn>> = {
      ...regionsForm,
      S1: parsed.regions.S1,
    };
    const manualMeta: OfficialSourceMeta = {
      provider: 'Pasted S1 Sheet',
      feedStatus: 'MANUAL',
      regionLabel: `S1 (${cfg.windowTimeLabel})`,
    };
    setRegionsForm(mergedRegions);
    setPostOverrides({});
    setLegacyPostsFallback(null);
    setSourceMeta(manualMeta);
    setFetchErrorWarning(null);
    onSaveWindowResult({
      key: getWindowKey(selectedDate, selectedSession),
      date: selectedDate,
      session: selectedSession,
      posts: derivePostsFromRegions(mergedRegions, selectedSession, {}, finMappingMode),
      regions: mergedRegions,
      postOverrides: {},
      finMappingMode: selectedSession === 'PM_1630' ? finMappingMode : undefined,
      status: 'DRAFT',
      sourceLabel: `Pasted S1 Sheet (${cfg.windowTimeLabel})`,
      fetchedAt: new Date().toISOString(),
      officialSourceMeta: manualMeta,
    });
  };

  const handleConfirmAndSettle = () => {
    const confirmedMeta: OfficialSourceMeta = sourceMeta ?? {
      provider: 'Manual Entry',
      feedStatus: 'MANUAL',
    };
    const confirmed: WindowReferenceRecord = {
      key: getWindowKey(selectedDate, selectedSession),
      date: selectedDate,
      session: selectedSession,
      posts: effectivePosts,
      regions: hasAnyRegionData ? regionsForm : undefined,
      postOverrides,
      finMappingMode: selectedSession === 'PM_1630' ? finMappingMode : undefined,
      status: 'CONFIRMED',
      sourceLabel: windowResult?.sourceLabel ?? `${cfg.sourceName} Sheet`,
      fetchedAt: windowResult?.fetchedAt ?? new Date().toISOString(),
      confirmedAt: new Date().toISOString(),
      officialSourceMeta: confirmedMeta,
    };
    onSaveWindowResult(confirmed);
  };

  const handleResetToUnentered = () => {
    const emptyRegions = createEmptyRegions(selectedSession);
    setRegionsForm(emptyRegions);
    setPostOverrides({});
    setLegacyPostsFallback(null);
    setSourceMeta(undefined);
    setFetchErrorWarning(null);
    onSaveWindowResult({
      key: getWindowKey(selectedDate, selectedSession),
      date: selectedDate,
      session: selectedSession,
      posts: derivePostsFromRegions(emptyRegions, selectedSession, {}, finMappingMode),
      regions: emptyRegions,
      postOverrides: {},
      finMappingMode: selectedSession === 'PM_1630' ? finMappingMode : undefined,
      status: 'UNENTERED',
    });
  };

  const updateLoRule = (patch: Partial<LoRuleConfig>) => {
    if (!onUpdateSettings) return;
    const baseBySession = settings.loRuleBySession ?? {
      PM_1630: settings.loRuleConfig
        ? getSessionLoRuleConfig(settings.loRuleConfig, 'PM_1630')
        : DEFAULT_PM_LO_RULE_CONFIG,
      EV_1830: settings.loRuleConfig
        ? getSessionLoRuleConfig(settings.loRuleConfig, 'EV_1830')
        : DEFAULT_EV_LO_RULE_CONFIG,
    };
    const nextForSession: LoRuleConfig = {
      ...DEFAULT_LO_RULE_BY_SESSION[selectedSession],
      ...activeLoRuleConfig,
      ...patch,
    };
    onUpdateSettings({
      loRuleBySession: {
        ...baseBySession,
        [selectedSession]: nextForSession,
      },
    });
  };

  const handleLoPresetChange = (preset: LoRulePreset) => {
    if (preset === 'ALL_TIERS') {
      updateLoRule({
        preset,
        includedTiers: cycleTiers.map((t) => t.key),
      });
    } else if (preset === 'TOP_PRIZES_ONLY') {
      updateLoRule({
        preset,
        includedTiers:
          selectedSession === 'PM_1630'
            ? ['tier8', 'tier7', 'tier6', 'tier1', 'primary']
            : ['tier7', 'tier6', 'tier1', 'primary'],
      });
    } else {
      updateLoRule({ preset: 'CUSTOM_TIERS' });
    }
  };

  const handleToggleLoTier = (tierKey: BatchTierKey) => {
    const current = new Set(activeLoRuleConfig.includedTiers);
    if (current.has(tierKey)) {
      current.delete(tierKey);
    } else {
      current.add(tierKey);
    }
    updateLoRule({
      preset: 'CUSTOM_TIERS',
      includedTiers: Array.from(current),
    });
  };

  const isConfirmed = windowResult?.status === 'CONFIRMED';
  const isDraft = windowResult?.status === 'DRAFT';

  const hasAnyDigitsEntered =
    hasAnyRegionData ||
    sessionPosts.some(
      (p) =>
        effectivePosts[p].twoDigit.length === 2 ||
        effectivePosts[p].threeDigit.length === 3 ||
        (effectivePosts[p].twoDigits?.length ?? 0) > 0 ||
        (effectivePosts[p].threeDigits?.length ?? 0) > 0
    );

  const isCellHighlighted = (val: string): boolean => {
    if (!highlightedLoNum) return false;
    const d = val.replace(/\D/g, '');
    if (d.length < highlightedLoNum.length) return false;
    return d.slice(-highlightedLoNum.length) === highlightedLoNum;
  };

  // Pre-settlement number comparison list across all active ticket lines
  const comparisonRows = useMemo(() => {
    const matchByLineAndPost = new Map<string, { payoutKHR: number; multiplier: number }>();
    for (const os of settlementSummary.settlements) {
      for (const m of os.matches) {
        const key = `${os.order.id}:${m.lineId}:${m.allocationMode ?? 'CHANNEL'}:${m.post}:${m.matchedNumber}`;
        const prev = matchByLineAndPost.get(key);
        matchByLineAndPost.set(key, {
          payoutKHR: (prev?.payoutKHR ?? 0) + m.settlementKHR,
          multiplier: (prev?.multiplier ?? 0) + (m.matchMultiplierCount ?? 1),
        });
      }
    }

    const q = compareSearch.trim().toLowerCase();
    const rows: Array<{
      id: string;
      orderId: string;
      buyerName: string;
      rawCode: string;
      modeLabel: string;
      numbers: string[];
      matchedNumbers: string[];
      nearHits: string[];
      unitRateKHR: number;
      payoutKHR: number;
      status: 'MATCH' | 'NEAR' | 'MISS' | 'PENDING';
    }> = [];

    for (const order of activeOrders) {
      for (const line of order.lines) {
        const matchedNums: string[] = [];
        const nearHits: string[] = [];
        let payoutKHR = 0;

        if (line.allocationMode === 'LO') {
          for (const num of line.expandedNumbers) {
            const hit = matchByLineAndPost.get(`${order.id}:${line.id}:LO:A:${num}`);
            if (hit) {
              matchedNums.push(`${num}×${hit.multiplier}`);
              payoutKHR += hit.payoutKHR;
            }
          }
        } else {
          for (const post of line.posts) {
            if (!sessionPosts.includes(post)) continue;
            for (const num of line.expandedNumbers) {
              const hit = matchByLineAndPost.get(`${order.id}:${line.id}:CHANNEL:${post}:${num}`);
              if (hit) {
                matchedNums.push(`${formatPostBadge(post)}:${num}`);
                payoutKHR += hit.payoutKHR;
              }
            }
          }
        }

        // Detect near-hits when a placed bet has zero exact hits
        if (hasAnyDigitsEntered && payoutKHR === 0 && line.allocationMode !== 'LO') {
          const placedSet = new Set(line.posts);
          for (const num of line.expandedNumbers) {
            for (const otherPost of sessionPosts) {
              const ref = effectivePosts[otherPost];
              if (!ref) continue;
              const targets =
                line.skuTier === 'TIER_2'
                  ? (ref.twoDigits && ref.twoDigits.length > 0 ? ref.twoDigits : ref.twoDigit ? [ref.twoDigit] : [])
                  : (ref.threeDigits && ref.threeDigits.length > 0 ? ref.threeDigits : ref.threeDigit ? [ref.threeDigit] : []);
              if (!placedSet.has(otherPost) && targets.includes(num)) {
                nearHits.push(`${bi('Hit', 'ត្រូវនៅ', lang)} ${formatPostBadge(otherPost)}:${num}`);
              }
              if (line.skuTier === 'TIER_2') {
                const threeTargets =
                  ref.threeDigits && ref.threeDigits.length > 0
                    ? ref.threeDigits
                    : ref.threeDigit
                    ? [ref.threeDigit]
                    : [];
                if (threeTargets.some((t3) => t3.length === 3 && t3.slice(-2) === num)) {
                  nearHits.push(`2D∈3D ${formatPostBadge(otherPost)}:*${num}`);
                }
              }
            }
          }
        }

        const dedupedNearHits = Array.from(new Set(nearHits)).slice(0, 3);
        const modeLabel =
          line.allocationMode === 'LO'
            ? `Lo×${line.loSlotCount ?? (line.skuTier === 'TIER_3' ? loSlot3D : loSlot2D)}`
            : line.posts.filter((p) => sessionPosts.includes(p)).map(formatPostBadge).join(', ') || '—';

        if (q) {
          const hay = `${order.id} ${order.buyerName} ${line.normalizedCode} ${line.expandedNumbers.join(' ')} ${modeLabel}`.toLowerCase();
          if (!hay.includes(q)) continue;
        }

        rows.push({
          id: `${order.id}_${line.id}`,
          orderId: order.id,
          buyerName: order.buyerName,
          rawCode: line.normalizedCode,
          modeLabel,
          numbers: line.expandedNumbers,
          matchedNumbers: matchedNums,
          nearHits: dedupedNearHits,
          unitRateKHR: line.unitRateKHR,
          payoutKHR,
          status: !hasAnyDigitsEntered
            ? 'PENDING'
            : payoutKHR > 0
            ? 'MATCH'
            : dedupedNearHits.length > 0
            ? 'NEAR'
            : 'MISS',
        });
      }
    }

    rows.sort((a, b) => {
      if (b.payoutKHR !== a.payoutKHR) return b.payoutKHR - a.payoutKHR;
      if (a.status === 'NEAR' && b.status !== 'NEAR') return -1;
      if (b.status === 'NEAR' && a.status !== 'NEAR') return 1;
      return a.orderId.localeCompare(b.orderId);
    });
    return rows;
  }, [activeOrders, settlementSummary.settlements, sessionPosts, effectivePosts, hasAnyDigitsEntered, compareSearch, loSlot2D, loSlot3D, lang]);

  const feedStatus = sourceMeta?.feedStatus ?? (hasAnyDigitsEntered ? 'MANUAL' : 'UNAVAILABLE');
  const feedBadgeLabel =
    feedStatus === 'LIVE'
      ? bi('Live Official', 'ផ្សាយផ្ទាល់ផ្លូវការ', lang)
      : feedStatus === 'CACHED'
      ? bi('Official Verified', 'ផ្លូវការ (រក្សាទុក)', lang)
      : feedStatus === 'MANUAL'
      ? bi('Manual / Pasted', 'បញ្ចូលដោយដៃ', lang)
      : bi('Waiting Official Feed', 'កំពុងរង់ចាំលទ្ធផល', lang);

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
                  ? bi('Official Verified', 'ផ្លូវការ / បានបញ្ជាក់', lang)
                  : isDraft || hasAnyDigitsEntered
                  ? bi('Live / Draft Preview', 'កំពុងផ្ទៀងផ្ទាត់', lang)
                  : bi('Waiting', 'កំពុងរង់ចាំ', lang)}
              </span>

              <span
                className={`rounded-[5px] px-2 py-0.5 text-[11px] font-semibold border ${
                  feedStatus === 'LIVE'
                    ? 'bg-[#1F8F7A]/12 text-[#1F8F7A] dark:text-[#34D399] border-[#1F8F7A]/35'
                    : feedStatus === 'CACHED'
                    ? 'bg-[#0066cc]/12 text-[#0066cc] dark:text-[#60A5FA] border-[#0066cc]/35'
                    : feedStatus === 'MANUAL'
                    ? 'bg-[#f4f6f9] dark:bg-[#1E232D] text-[#374151] dark:text-[#D1D5DB] border-[#dce1e8] dark:border-[#262B36]'
                    : 'bg-[#D97706]/12 text-[#b45309] dark:text-[#F59E0B] border-[#D97706]/35'
                }`}
              >
                {feedBadgeLabel}
              </span>
            </div>
            <p className="mt-1 km-label text-xs text-[#6b7280] dark:text-[#8B93A1]">
              {selectedDate} · {lang === 'KM' ? cfg.kmName : cfg.enName} ({cfg.sourceName})
              {windowResult?.fetchedAt ? ` · ${formatTimeShort(windowResult.fetchedAt)}` : ''}
              {windowResult?.sourceLabel ? ` · ${windowResult.sourceLabel}` : ''}
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              disabled={isFetchingOfficial}
              onClick={() => void handleFetchOfficialResults(false)}
              title={bi(
                'Fetch official XSMN (4:30 PM) / XSMB (6:30 PM) results',
                'ទាញលទ្ធផលផ្លូវការពីបណ្តាញ XSMN / XSMB',
                lang
              )}
              className="apple-btn-secondary-pill km-label h-9 inline-flex items-center gap-1.5 px-3 text-xs font-semibold disabled:opacity-60"
            >
              <DownloadCloud className="h-3.5 w-3.5" />
              <span>
                {isFetchingOfficial
                  ? bi('Fetching…', 'កំពុងទាញ…', lang)
                  : bi('Fetch Official Results', 'ទាញលទ្ធផលផ្លូវការ', lang)}
              </span>
            </button>

            <button
              type="button"
              disabled={isFetchingOfficial}
              onClick={() => void handleFetchOfficialResults(true)}
              aria-label={bi('Refresh official results', 'ធ្វើបច្ចុប្បន្នភាពលទ្ធផល', lang)}
              title={bi('Force refresh official results', 'ទាញលទ្ធផលថ្មីឡើងវិញ', lang)}
              className="apple-btn-press h-9 inline-flex items-center gap-1 rounded-[6px] border border-[#dce1e8] dark:border-[#262B36] bg-[#fafbfc] dark:bg-[#1E232D] px-2.5 text-xs font-semibold text-[#374151] dark:text-[#D1D5DB] disabled:opacity-60"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${isFetchingOfficial ? 'animate-spin' : ''}`} />
              <span className="hidden sm:inline">{bi('Refresh', 'ផ្ទុកឡើងវិញ', lang)}</span>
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
                className="apple-btn-press km-label h-9 inline-flex items-center gap-1 rounded-[6px] border border-[#dce1e8] dark:border-[#262B36] bg-[#fafbfc] dark:bg-[#1E232D] px-3 text-xs font-semibold text-[#374151] dark:text-[#D1D5DB]"
              >
                <RotateCcw className="h-3.5 w-3.5" />
                <span>{bi('Clear', 'សម្អាត', lang)}</span>
              </button>
            )}
          </div>
        </div>

        {fetchErrorWarning && (
          <div
            role="status"
            className="mt-3 flex items-start gap-2 rounded-[6px] border border-[#D97706]/40 bg-[#D97706]/10 px-3 py-2 text-xs text-[#92400e] dark:text-[#FCD34D]"
          >
            <AlertCircle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
            <span className="km-label">{fetchErrorWarning}</span>
          </div>
        )}

        {/* Mobile Tab Switcher (< md) */}
        <div className="mt-3 grid grid-cols-3 gap-0.5 rounded-[6px] border border-[#dce1e8] dark:border-[#262B36] bg-[#f4f6f9] dark:bg-[#1E232D] p-0.5 md:hidden">
          {(
            [
              { id: 'GRID', label: bi('S1 Draw', 'តារាង S1', lang) },
              { id: 'POSTS', label: bi('Posts & Lo', 'ប៉ុស្តិ៍ និងឡូ', lang) },
              { id: 'SETTLE', label: bi('Settlement', 'ការទូទាត់', lang) },
            ] as const
          ).map((tab) => (
            <button
              key={tab.id}
              type="button"
              onClick={() => setMobileTab(tab.id)}
              className={`km-label h-8 rounded-[5px] px-2 text-xs font-semibold ${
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
          <div className="km-label text-[11px] font-semibold uppercase tracking-wider text-[#6b7280] dark:text-[#8B93A1]">
            {bi('Net Billed Sales', 'សរុបលក់សុទ្ធ', lang)}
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
            {bi('Matched Bets (Posts + Lo)', 'លេខត្រូវ (ប៉ុស្តិ៍ + ឡូ)', lang)}
          </div>
          <div className="mt-1.5 font-mono-digits text-2xl font-semibold text-[#111827] dark:text-[#F3F4F6]">
            {settlementSummary.totalMatches} · {settlementSummary.matchedOrders.length} tkt
          </div>
          <div className="mt-0.5 km-label text-xs text-[#6b7280] dark:text-[#8B93A1] tabular-nums">
            {bi(`Across ${activeOrders.length} active tickets`, `ក្នុងសំបុត្រសកម្ម ${activeOrders.length}`, lang)}
          </div>
        </div>

        <div className="ledger-card rounded-[6px] border border-[#dce1e8] dark:border-[#262B36] bg-white dark:bg-[#161920] p-4">
          <div className="km-label text-[11px] font-semibold uppercase tracking-wider text-[#6b7280] dark:text-[#8B93A1]">
            {bi('Total Payout Due', 'សរុបត្រូវសងរង្វាន់', lang)}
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
          <div className="km-label text-[11px] font-semibold uppercase tracking-wider text-[#374151] dark:text-[#D1D5DB]">
            {netMarginKHR >= 0
              ? bi('Session Net SURPLUS', 'ចំណេញសុទ្ធក្នុងវគ្គ', lang)
              : bi('Session Net DEFICIT', 'ខាតសុទ្ធក្នុងវគ្គ', lang)}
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
          <div className="mt-0.5 km-label text-xs font-medium text-[#6b7280] dark:text-[#8B93A1]">
            {isConfirmed
              ? bi('Official Ledger', 'បញ្ជីផ្លូវការ', lang)
              : bi('Pre-Settle Preview', 'ការប៉ាន់ស្មានមុនទូទាត់', lang)}
          </div>
        </div>
      </div>

      {/* Split Workspace: Left S1 Draw Results | Right Derived Session Posts + Lo (ឡូ) Pool */}
      <div className="grid grid-cols-1 gap-4 md:grid-cols-12">
        <section
          className={`md:col-span-7 space-y-4 ${
            mobileTab === 'GRID' ? 'block' : 'hidden md:block'
          }`}
        >
          {/* Main S1 Printed Slip / Tier Grid Card */}
          <div className="ledger-card rounded-[6px] border border-[#dce1e8] dark:border-[#262B36] bg-white dark:bg-[#161920] p-4 sm:p-5">
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#edf0f5] dark:border-[#262B36] pb-3">
              <div>
                <h3 className="apple-display km-label text-sm font-semibold text-[#111827] dark:text-[#F3F4F6]">
                  {bi('S1 Draw Results', 'តារាងលទ្ធផល S1', lang)} ({cfg.sourceName})
                </h3>
                <p className="km-label text-[11px] text-[#6b7280] dark:text-[#8B93A1]">
                  {selectedSession === 'PM_1630'
                    ? bi(
                        'Posts ហូ, A, B, C, D, F, I, N · Lo S1 (18× 2D / 17× 3D)',
                        'ប៉ុស្តិ៍ ហូ, A, B, C, D, F, I, N · ឡូ S1 (18× 2D / 17× 3D)',
                        lang
                      )
                    : bi(
                        '6:30 PM (XSMB): Posts A, B, C, D only · Lo S1 (27× 2D / 23× 3D)',
                        'ម៉ោង ៦:៣០ (XSMB): ប៉ុស្តិ៍ A, B, C, D ប៉ុណ្ណោះ · ឡូ S1 (27× 2D / 23× 3D)',
                        lang
                      )}
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-1.5">
                <div
                  role="group"
                  aria-label="Draw board layout mode"
                  className="inline-flex rounded-[6px] border border-[#dce1e8] dark:border-[#262B36] bg-[#f4f6f9] dark:bg-[#1E232D] p-0.5 text-[11px] font-medium"
                >
                  <button
                    type="button"
                    onClick={() => setDrawBoardView('SLIP')}
                    className={`km-label h-6 rounded-[4px] px-2 ${
                      drawBoardView === 'SLIP'
                        ? 'bg-[#0066cc] text-white dark:bg-[rgba(201,168,106,0.16)] dark:text-[#C9A86A]'
                        : 'text-[#4b5563] dark:text-[#8B93A1]'
                    }`}
                  >
                    {selectedSession === 'PM_1630'
                      ? bi('4:30PM Slip', 'ក្រដាស 4:30PM', lang)
                      : bi('6:30PM Slip', 'ក្រដាស 6:30PM', lang)}
                  </button>
                  <button
                    type="button"
                    onClick={() => setDrawBoardView('GRID')}
                    className={`km-label h-6 rounded-[4px] px-2 ${
                      drawBoardView === 'GRID'
                        ? 'bg-[#0066cc] text-white dark:bg-[rgba(201,168,106,0.16)] dark:text-[#C9A86A]'
                        : 'text-[#4b5563] dark:text-[#8B93A1]'
                    }`}
                  >
                    {bi('Tier Grid', 'តារាងរង្វាន់', lang)}
                  </button>
                </div>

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
                  <label htmlFor="s1-paste-textarea" className="km-label text-xs font-medium text-[#374151] dark:text-[#D1D5DB]">
                    {selectedSession === 'PM_1630'
                      ? bi('Paste 4:30 PM S1 sheet (G.8–G.1 & Special, or raw digits)', 'បិទភ្ជាប់លទ្ធផល ៤:៣០ (G.8–Special ឬលេខសុទ្ធ)', lang)
                      : bi('Paste 6:30 PM S1 sheet (G.7–G.ĐB, 19→1 sequence, or raw digits)', 'បិទភ្ជាប់លទ្ធផល ៦:៣០ (G.7–G.ĐB, 19→1 ឬលេខសុទ្ធ)', lang)}
                  </label>
                  <button
                    type="button"
                    onClick={() => {
                      setPasteText('');
                      setPasteFeedback(null);
                    }}
                    className="text-[11px] font-medium text-[#6b7280] dark:text-[#8B93A1] hover:text-[#111827] dark:hover:text-[#F3F4F6]"
                  >
                    {bi('Clear text', 'សម្អាត', lang)}
                  </button>
                </div>
                <textarea
                  id="s1-paste-textarea"
                  rows={4}
                  value={pasteText}
                  onChange={(e) => setPasteText(e.target.value)}
                  placeholder={
                    selectedSession === 'PM_1630'
                      ? 'G.8: 14\nG.7: 792\nG.6: 2342 0835 7903\nG.5: 6401\n...\nG.1: 47954\nSpecial: 067871'
                      : 'G.7: 99 79 92 62\nG.6: 303 630 854\n19) 77598\n...\n1) 9136\nG.ĐB: 90016'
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
                      <span>{bi('Supports labeled rows or space/newline digits', 'គាំទ្រជួរមានស្លាក ឬលេខដកឃ្លា', lang)}</span>
                    )}
                  </div>
                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() => setShowPasteDrawer(false)}
                      className="apple-btn-press h-7 rounded-[5px] border border-[#dce1e8] dark:border-[#262B36] bg-white dark:bg-[#1E232D] px-2.5 text-xs font-medium text-[#374151] dark:text-[#D1D5DB]"
                    >
                      {bi('Close', 'បិទ', lang)}
                    </button>
                    <button
                      type="button"
                      onClick={handleParsePastedSheet}
                      className="apple-btn-primary h-7 px-3 text-xs font-semibold"
                    >
                      {bi('Parse into S1', 'បំប្លែងចូល S1', lang)}
                    </button>
                  </div>
                </div>
              </div>
            )}

            {/* Printed Slip View (4:30 PM or 6:30 PM) vs Tier Grid */}
            {drawBoardView === 'SLIP' && selectedSession === 'PM_1630' ? (
              <div className="mt-3 mx-auto max-w-[440px]">
                <div className="overflow-hidden rounded-[4px] border border-[#374151] dark:border-[#3b4554] bg-white dark:bg-[#0F1115] text-[#111827] dark:text-[#F3F4F6]">
                  {/* Slip Header */}
                  <div className="flex items-center justify-between border-b border-[#374151] dark:border-[#3b4554] bg-[#fafbfc] dark:bg-[#161920] px-3 py-1.5">
                    <span className="font-mono-digits text-sm font-semibold tracking-wider">4:30PM</span>
                    <input
                      type="text"
                      value={regionsForm.S1?.name ?? defaultRegionNames.S1}
                      onChange={(e) => handleRegionNameChange('S1', e.target.value)}
                      aria-label="Station S1 name"
                      className="w-40 bg-transparent text-right text-xs font-medium text-[#4b5563] dark:text-[#9CA3AF] focus:outline-none"
                    />
                  </div>

                  {/* A: G.8 (2D) & G.7 (3D) */}
                  <div className="grid grid-cols-12 border-b border-[#374151] dark:border-[#3b4554]">
                    <div className="col-span-4 flex items-center justify-center border-r border-[#374151] dark:border-[#3b4554] py-2 font-mono-digits text-2xl font-medium">
                      A
                    </div>
                    <div className="col-span-8 divide-y divide-[#cbd5e1] dark:divide-[#262B36]">
                      {(['tier8', 'tier7'] as const).map((tierKey) => {
                        const expected = tierKey === 'tier8' ? 2 : 3;
                        const val = regionsForm.S1?.tiers?.[tierKey]?.[0] ?? '';
                        const loMatched = isCellHighlighted(val);
                        const postMatched = activePostHighlight === 'A';
                        return (
                          <input
                            key={tierKey}
                            type="text"
                            inputMode="numeric"
                            maxLength={expected}
                            value={val}
                            onChange={(e) =>
                              handleRegionCellChange('S1', tierKey, 0, expected, e.target.value)
                            }
                            placeholder={'•'.repeat(expected)}
                            aria-label={`S1 ${tierKey === 'tier8' ? 'G.8 (2D)' : 'G.7 (3D)'}`}
                            className={`font-mono-digits h-9 w-full px-3 text-center text-xl font-medium tracking-wider focus:outline-none ${
                              loMatched
                                ? 'bg-[#1F8F7A]/20 text-[#1F8F7A] dark:text-[#34D399]'
                                : postMatched
                                ? 'bg-[#0066cc]/12 dark:bg-[rgba(201,168,106,0.2)] text-[#0066cc] dark:text-[#C9A86A]'
                                : 'bg-transparent focus:bg-[#eef5ff] dark:focus:bg-[#1E232D]'
                            }`}
                          />
                        );
                      })}
                    </div>
                  </div>

                  {/* Prize Rows matching printed 4:30PM slip: 200N (G.6[0..1]), 500N (G.6[2], G.5[0]), 1,5Tr (G.4), 5Tr (G.3), 8Tr (G.2), 12Tr (G.1) */}
                  {(
                    [
                      {
                        label: '200N',
                        slots: [
                          { tierKey: 'tier6' as const, idx: 0, digits: 4 },
                          { tierKey: 'tier6' as const, idx: 1, digits: 4 },
                        ],
                      },
                      {
                        label: '500N',
                        slots: [
                          { tierKey: 'tier6' as const, idx: 2, digits: 4 },
                          { tierKey: 'tier5' as const, idx: 0, digits: 4 },
                        ],
                      },
                      {
                        label: '1,5Tr',
                        slots: Array.from({ length: 7 }, (_, idx) => ({
                          tierKey: 'tier4' as const,
                          idx,
                          digits: 5,
                        })),
                      },
                      {
                        label: '5Tr',
                        slots: [
                          { tierKey: 'tier3' as const, idx: 0, digits: 5 },
                          { tierKey: 'tier3' as const, idx: 1, digits: 5 },
                        ],
                      },
                      {
                        label: '8Tr',
                        slots: [{ tierKey: 'tier2' as const, idx: 0, digits: 5 }],
                      },
                      {
                        label: '12Tr',
                        slots: [{ tierKey: 'tier1' as const, idx: 0, digits: 5 }],
                      },
                    ]
                  ).map((row) => (
                    <div
                      key={row.label}
                      className="grid grid-cols-12 border-b border-[#374151] dark:border-[#3b4554]"
                    >
                      <div className="col-span-4 flex items-center justify-center border-r border-[#374151] dark:border-[#3b4554] px-2 py-1 font-mono-digits text-xs font-semibold text-[#374151] dark:text-[#D1D5DB]">
                        {row.label}
                      </div>
                      <div className="col-span-8 divide-y divide-[#e2e8f0] dark:divide-[#262B36]">
                        {row.slots.map((slot) => {
                          const val = regionsForm.S1?.tiers?.[slot.tierKey]?.[slot.idx] ?? '';
                          const sourcePosts = getSourcePostsForCell(selectedSession, slot.tierKey, slot.idx, 'S1');
                          const loMatched = isCellHighlighted(val);
                          const postMatched =
                            activePostHighlight !== null && sourcePosts.includes(activePostHighlight);
                          return (
                            <input
                              key={`${slot.tierKey}_${slot.idx}`}
                              type="text"
                              inputMode="numeric"
                              maxLength={slot.digits}
                              value={val}
                              onChange={(e) =>
                                handleRegionCellChange(
                                  'S1',
                                  slot.tierKey,
                                  slot.idx,
                                  slot.digits,
                                  e.target.value
                                )
                              }
                              placeholder={'•'.repeat(slot.digits)}
                              aria-label={`S1 ${row.label} ${slot.tierKey} slot ${slot.idx + 1}`}
                              className={`font-mono-digits h-7 w-full px-3 text-right text-base font-medium tracking-wider focus:outline-none ${
                                loMatched
                                  ? 'bg-[#1F8F7A]/20 text-[#1F8F7A] dark:text-[#34D399]'
                                  : postMatched
                                  ? 'bg-[#0066cc]/12 dark:bg-[rgba(201,168,106,0.2)] text-[#0066cc] dark:text-[#C9A86A]'
                                  : 'bg-transparent focus:bg-[#eef5ff] dark:focus:bg-[#1E232D]'
                              }`}
                            />
                          );
                        })}
                      </div>
                    </div>
                  ))}

                  {/* Editable Special (2Tỷ) source row driving B, C, D */}
                  <div className="grid grid-cols-12 border-b border-[#374151] dark:border-[#3b4554] bg-[#f4f6f9] dark:bg-[#161920]">
                    <div className="col-span-4 flex items-center justify-center border-r border-[#374151] dark:border-[#3b4554] px-2 py-1 font-mono-digits text-xs font-semibold text-[#0066cc] dark:text-[#C9A86A]">
                      2Tỷ (ĐB)
                    </div>
                    <div className="col-span-8">
                      <input
                        type="text"
                        inputMode="numeric"
                        maxLength={6}
                        value={regionsForm.S1?.tiers?.primary?.[0] ?? ''}
                        onChange={(e) =>
                          handleRegionCellChange('S1', 'primary', 0, 6, e.target.value)
                        }
                        placeholder="••••••"
                        aria-label="S1 Special 2Ty (6 digits)"
                        className={`font-mono-digits h-8 w-full px-3 text-right text-base font-medium tracking-wider focus:outline-none ${
                          isCellHighlighted(regionsForm.S1?.tiers?.primary?.[0] ?? '')
                            ? 'bg-[#1F8F7A]/20 text-[#1F8F7A] dark:text-[#34D399]'
                            : activePostHighlight && ['B', 'C', 'D'].includes(activePostHighlight)
                            ? 'bg-[#0066cc]/12 dark:bg-[rgba(201,168,106,0.2)] text-[#0066cc] dark:text-[#C9A86A]'
                            : 'bg-transparent focus:bg-white dark:focus:bg-[#1E232D]'
                        }`}
                      />
                    </div>
                  </div>

                  {/* Bottom Derived Slip Rows: B, C, D, F, I, N (+ ហូ) */}
                  <div className="divide-y divide-[#374151] dark:divide-[#3b4554]">
                    {(['B', 'C', 'D', 'F', 'I', 'N', 'ហូ'] as PostId[]).map((post) => {
                      const code = effectivePosts[post];
                      const isActive = activePostHighlight === post;
                      return (
                        <div
                          key={post}
                          onMouseEnter={() => setHoveredPost(post)}
                          onMouseLeave={() => setHoveredPost((prev) => (prev === post ? null : prev))}
                          onClick={() => setSelectedPost((prev) => (prev === post ? null : post))}
                          className={`grid grid-cols-12 cursor-pointer transition-colors ${
                            isActive
                              ? 'bg-[#0066cc]/12 dark:bg-[rgba(201,168,106,0.18)]'
                              : post === 'ហូ'
                              ? 'bg-[#fafbfc] dark:bg-[#161920]'
                              : ''
                          }`}
                        >
                          <div className="col-span-4 flex items-center justify-center border-r border-[#374151] dark:border-[#3b4554] py-1 font-mono-digits text-lg font-medium">
                            {POST_LABELS[post].short}
                          </div>
                          <div className="col-span-8 flex items-center justify-center py-1 font-mono-digits text-xl font-medium tracking-wider">
                            {code.twoDigit || '••'}-{code.threeDigit || '•••'}
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </div>
              </div>
            ) : drawBoardView === 'SLIP' && selectedSession === 'EV_1830' ? (
              <div className="mt-3 mx-auto max-w-[440px]">
                <div className="overflow-hidden rounded-[4px] border border-[#374151] dark:border-[#3b4554] bg-white dark:bg-[#0F1115] text-[#111827] dark:text-[#F3F4F6]">
                  {/* Slip Header */}
                  <div className="flex items-center justify-between border-b border-[#374151] dark:border-[#3b4554] bg-[#fafbfc] dark:bg-[#161920] px-3 py-1.5">
                    <span className="font-mono-digits text-sm font-semibold tracking-wider">6:30PM</span>
                    <span className="font-mono-digits text-xs text-[#4b5563] dark:text-[#9CA3AF]">
                      {selectedDate} · XSMB S1
                    </span>
                  </div>

                  {/* Top Block A: 4x 2D (G.7) on left, 3x 3D (G.6) on right */}
                  <div className="grid grid-cols-12 border-b border-[#374151] dark:border-[#3b4554]">
                    <div className="col-span-3 flex items-center justify-center border-r border-[#374151] dark:border-[#3b4554] font-mono-digits text-2xl font-medium">
                      A
                    </div>
                    <div className="col-span-9 divide-y divide-[#cbd5e1] dark:divide-[#262B36]">
                      {[0, 1, 2, 3].map((rowIdx) => {
                        const val2 = regionsForm.S1?.tiers?.tier7?.[rowIdx] ?? '';
                        const val3 = rowIdx < 3 ? (regionsForm.S1?.tiers?.tier6?.[rowIdx] ?? '') : '';
                        return (
                          <div key={rowIdx} className="grid grid-cols-2 divide-x divide-[#cbd5e1] dark:divide-[#262B36]">
                            <input
                              type="text"
                              inputMode="numeric"
                              maxLength={2}
                              value={val2}
                              onChange={(e) =>
                                handleRegionCellChange('S1', 'tier7', rowIdx, 2, e.target.value)
                              }
                              placeholder="••"
                              aria-label={`S1 G.7 (2D) slot ${rowIdx + 1}`}
                              className={`font-mono-digits h-8 w-full px-2 text-center text-lg font-medium tracking-wider focus:outline-none ${
                                isCellHighlighted(val2)
                                  ? 'bg-[#1F8F7A]/20 text-[#1F8F7A] dark:text-[#34D399]'
                                  : activePostHighlight === 'A'
                                  ? 'bg-[#0066cc]/12 dark:bg-[rgba(201,168,106,0.2)] text-[#0066cc] dark:text-[#C9A86A]'
                                  : 'bg-transparent focus:bg-[#eef5ff] dark:focus:bg-[#1E232D]'
                              }`}
                            />
                            {rowIdx < 3 ? (
                              <input
                                type="text"
                                inputMode="numeric"
                                maxLength={3}
                                value={val3}
                                onChange={(e) =>
                                  handleRegionCellChange('S1', 'tier6', rowIdx, 3, e.target.value)
                                }
                                placeholder="•••"
                                aria-label={`S1 G.6 (3D) slot ${rowIdx + 1}`}
                                className={`font-mono-digits h-8 w-full px-2 text-center text-lg font-medium tracking-wider focus:outline-none ${
                                  isCellHighlighted(val3)
                                    ? 'bg-[#1F8F7A]/20 text-[#1F8F7A] dark:text-[#34D399]'
                                    : activePostHighlight === 'A'
                                    ? 'bg-[#0066cc]/12 dark:bg-[rgba(201,168,106,0.2)] text-[#0066cc] dark:text-[#C9A86A]'
                                    : 'bg-transparent focus:bg-[#eef5ff] dark:focus:bg-[#1E232D]'
                                }`}
                              />
                            ) : (
                              <div className="h-8 bg-[#fafbfc]/50 dark:bg-[#161920]/40" />
                            )}
                          </div>
                        );
                      })}
                    </div>
                  </div>

                  {/* Editable G.ĐB source bar + Derived B, C, D rows */}
                  <div className="grid grid-cols-12 border-b border-[#374151] dark:border-[#3b4554] bg-[#f4f6f9] dark:bg-[#161920]">
                    <div className="col-span-3 flex items-center justify-center border-r border-[#374151] dark:border-[#3b4554] py-1 font-mono-digits text-xs font-semibold text-[#0066cc] dark:text-[#C9A86A]">
                      G.ĐB
                    </div>
                    <div className="col-span-9">
                      <input
                        type="text"
                        inputMode="numeric"
                        maxLength={5}
                        value={regionsForm.S1?.tiers?.primary?.[0] ?? ''}
                        onChange={(e) =>
                          handleRegionCellChange('S1', 'primary', 0, 5, e.target.value)
                        }
                        placeholder="•••••"
                        aria-label="S1 G.ĐB (5 digits)"
                        className={`font-mono-digits h-8 w-full px-3 text-center text-base font-medium tracking-widest focus:outline-none ${
                          isCellHighlighted(regionsForm.S1?.tiers?.primary?.[0] ?? '')
                            ? 'bg-[#1F8F7A]/20 text-[#1F8F7A] dark:text-[#34D399]'
                            : activePostHighlight && ['B', 'C', 'D'].includes(activePostHighlight)
                            ? 'bg-[#0066cc]/12 dark:bg-[rgba(201,168,106,0.2)] text-[#0066cc] dark:text-[#C9A86A]'
                            : 'bg-transparent focus:bg-white dark:focus:bg-[#1E232D]'
                        }`}
                      />
                    </div>
                  </div>

                  <div className="divide-y divide-[#374151] dark:divide-[#3b4554] border-b border-[#374151] dark:border-[#3b4554]">
                    {(['B', 'C', 'D'] as PostId[]).map((post) => {
                      const code = effectivePosts[post];
                      const isActive = activePostHighlight === post;
                      return (
                        <div
                          key={post}
                          onMouseEnter={() => setHoveredPost(post)}
                          onMouseLeave={() => setHoveredPost((prev) => (prev === post ? null : prev))}
                          onClick={() => setSelectedPost((prev) => (prev === post ? null : post))}
                          className={`grid grid-cols-12 cursor-pointer transition-colors ${
                            isActive ? 'bg-[#0066cc]/12 dark:bg-[rgba(201,168,106,0.18)]' : ''
                          }`}
                        >
                          <div className="col-span-3 flex items-center justify-center border-r border-[#374151] dark:border-[#3b4554] py-1 font-mono-digits text-lg font-medium">
                            {post}
                          </div>
                          <div className="col-span-9 grid grid-cols-2 divide-x divide-[#cbd5e1] dark:divide-[#262B36] font-mono-digits text-lg font-medium tracking-wider">
                            <span className="py-1 text-center">{code.twoDigit || '••'}</span>
                            <span className="py-1 text-center">{code.threeDigit || '•••'}</span>
                          </div>
                        </div>
                      );
                    })}
                  </div>

                  {/* Descending 19 -> 1 Numbered Rows (19=G.1, 18..17=G.2, 16..11=G.3, 10..7=G.4, 6..1=G.5) */}
                  <div className="divide-y divide-[#cbd5e1] dark:divide-[#262B36]">
                    {EV_SEQUENCE_SLOTS.map((slot) => {
                      const val = regionsForm.S1?.tiers?.[slot.tierKey]?.[slot.slotIndex] ?? '';
                      const loMatched = isCellHighlighted(val);
                      return (
                        <div key={slot.sequenceNumber} className="grid grid-cols-12 items-center">
                          <div className="col-span-3 flex items-center justify-between border-r border-[#374151] dark:border-[#3b4554] px-2 py-0.5 text-[10px] text-[#6b7280] dark:text-[#8B93A1]">
                            <span>{slot.tierLabel}</span>
                            <span className="font-mono-digits text-xs font-medium text-[#111827] dark:text-[#F3F4F6]">
                              {slot.sequenceNumber}
                            </span>
                          </div>
                          <div className="col-span-9">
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
                              className={`font-mono-digits h-7 w-full px-3 text-right text-base font-medium tracking-wider focus:outline-none ${
                                loMatched
                                  ? 'bg-[#1F8F7A]/20 text-[#1F8F7A] dark:text-[#34D399]'
                                  : 'bg-transparent focus:bg-[#eef5ff] dark:focus:bg-[#1E232D]'
                              }`}
                            />
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </div>
              </div>
            ) : (
              /* Full S1 Tier Grid (G.8–Special or G.7–G.ĐB) */
              <div className="mt-3 overflow-x-auto">
                <table className="w-full min-w-[360px] border-collapse text-left text-xs">
                  <thead>
                    <tr className="border-b border-[#dce1e8] dark:border-[#262B36] text-[11px] font-semibold uppercase tracking-wider text-[#6b7280] dark:text-[#8B93A1]">
                      <th className="py-2 pr-2 w-32">{bi('Tier', 'កម្រិតរង្វាន់', lang)}</th>
                      <th className="py-2 px-1.5">
                        <input
                          type="text"
                          value={regionsForm.S1?.name ?? defaultRegionNames.S1}
                          onChange={(e) => handleRegionNameChange('S1', e.target.value)}
                          aria-label="Station S1 name"
                          className="w-full rounded-[5px] border border-transparent hover:border-[#cbd5e1] dark:hover:border-[#262B36] focus:border-[#0071e3] dark:focus:border-[#C9A86A] bg-transparent px-1.5 py-0.5 text-xs font-semibold text-[#111827] dark:text-[#F3F4F6] focus:outline-none"
                        />
                      </th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#edf0f5] dark:divide-[#262B36]">
                    {cycleTiers.map((tier) => {
                      const isPrimaryOrTop =
                        tier.key === 'primary' ||
                        tier.key === 'tier8' ||
                        (selectedSession === 'EV_1830' && tier.key === 'tier7');
                      const colVals = regionsForm.S1?.tiers?.[tier.key] ?? [];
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
                            <div className="flex items-center gap-1.5">
                              <span>{tier.label}</span>
                              {tier.prizeTag && (
                                <span className="rounded-[4px] border border-[#dce1e8] dark:border-[#262B36] bg-white dark:bg-[#161920] px-1.5 py-0.2 font-mono-digits text-[10px] font-medium text-[#0066cc] dark:text-[#C9A86A]">
                                  {tier.prizeTag}
                                </span>
                              )}
                            </div>
                            <div className="km-label text-[11px] font-normal text-[#6b7280] dark:text-[#8B93A1]">
                              {tier.kmLabel} · {tier.digits}D × {tier.count}
                            </div>
                          </td>
                          <td className="py-1.5 px-1.5 align-top">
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
                                const flatIdx = cellIndexLookup.get(`S1_${tier.key}_${slotIdx}`);
                                const sourcePosts = getSourcePostsForCell(selectedSession, tier.key, slotIdx, 'S1');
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
                                  <div key={slotIdx} className="relative">
                                    {evSeqNum !== null && (
                                      <span className="pointer-events-none absolute left-1 top-0.5 font-mono-digits text-[9px] font-medium text-[#6b7280] dark:text-[#8B93A1]">
                                        {evSeqNum}
                                      </span>
                                    )}
                                    <input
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
                                          'S1',
                                          tier.key,
                                          slotIdx,
                                          tier.digits,
                                          e.target.value
                                        )
                                      }
                                      placeholder={evSeqNum ? `#${evSeqNum}` : '•'.repeat(tier.digits)}
                                      title={evSeqNum ? `${tier.label} · #${evSeqNum}` : `${tier.label} slot ${slotIdx + 1}`}
                                      aria-label={`S1 ${tier.label} slot ${slotIdx + 1}`}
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
                                  </div>
                                );
                              })}
                            </div>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </div>

          {/* Dedicated F, I, N Station Result Tables (4:30 PM ONLY) */}
          {selectedSession === 'PM_1630' && (
            <div className="ledger-card rounded-[6px] border border-[#dce1e8] dark:border-[#262B36] bg-white dark:bg-[#161920] p-4 sm:p-5 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#edf0f5] dark:border-[#262B36] pb-3">
                <div>
                  <h3 className="apple-display km-label text-sm font-semibold text-[#111827] dark:text-[#F3F4F6]">
                    {bi('F · I · N Station Draw Tables (4:30 PM)', 'តារាងលទ្ធផលប៉ុស្តិ៍ F · I · N (ម៉ោង ៤:៣០)', lang)}
                  </h3>
                  <p className="km-label text-[11px] text-[#6b7280] dark:text-[#8B93A1]">
                    {bi(
                      'Dedicated provincial XSMN tables feeding Posts F, I, N.',
                      'តារាងលទ្ធផលតាមប៉ុស្តិ៍ខេត្តសម្រាប់ប៉ុស្តិ៍ F, I និង N។',
                      lang
                    )}
                  </p>
                </div>

                <div className="flex flex-wrap items-center gap-1.5">
                  <div
                    role="group"
                    aria-label="F I N derivation mode"
                    className="inline-flex rounded-[6px] border border-[#dce1e8] dark:border-[#262B36] bg-[#f4f6f9] dark:bg-[#1E232D] p-0.5 text-[11px] font-medium"
                  >
                    <button
                      type="button"
                      onClick={() => setFinMappingMode('STATION_G8_G7')}
                      className={`km-label h-6 rounded-[4px] px-2 ${
                        finMappingMode === 'STATION_G8_G7'
                          ? 'bg-[#0066cc] text-white dark:bg-[rgba(201,168,106,0.16)] dark:text-[#C9A86A]'
                          : 'text-[#4b5563] dark:text-[#8B93A1]'
                      }`}
                    >
                      {bi('G.8 / G.7', 'G.8 / G.7', lang)}
                    </button>
                    <button
                      type="button"
                      onClick={() => setFinMappingMode('SLIP_S2_MIRROR')}
                      className={`km-label h-6 rounded-[4px] px-2 ${
                        finMappingMode === 'SLIP_S2_MIRROR'
                          ? 'bg-[#0066cc] text-white dark:bg-[rgba(201,168,106,0.16)] dark:text-[#C9A86A]'
                          : 'text-[#4b5563] dark:text-[#8B93A1]'
                      }`}
                    >
                      {bi('S2 ĐB Mirror', 'ដូចក្រដាស S2', lang)}
                    </button>
                  </div>

                  <button
                    type="button"
                    onClick={() => setExpandedFinTiers((v) => !v)}
                    className="apple-btn-press h-7 rounded-[5px] border border-[#dce1e8] dark:border-[#262B36] bg-[#fafbfc] dark:bg-[#1E232D] px-2 text-[11px] font-medium text-[#374151] dark:text-[#D1D5DB]"
                  >
                    {expandedFinTiers
                      ? bi('Compact View', 'បង្រួមតារាង', lang)
                      : bi('All 18 Tiers', 'បង្ហាញ ១៨ រង្វាន់', lang)}
                  </button>
                </div>
              </div>

              <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                {FIN_REGION_IDS.map((rid) => {
                  const col = regionsForm[rid];
                  const isHighlighted = activePostHighlight === rid;
                  return (
                    <div
                      key={rid}
                      className={`rounded-[6px] border p-3 transition-colors ${
                        isHighlighted
                          ? 'border-[#0066cc] dark:border-[#C9A86A] bg-[#0066cc]/8 dark:bg-[rgba(201,168,106,0.1)]'
                          : 'border-[#dce1e8] dark:border-[#262B36] bg-[#fafbfc] dark:bg-[#0F1115]'
                      }`}
                    >
                      <div className="mb-2 flex items-center gap-1.5">
                        <span className="inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-[5px] bg-[#0066cc]/15 text-xs font-semibold text-[#0066cc] dark:bg-[rgba(201,168,106,0.16)] dark:text-[#C9A86A]">
                          {rid}
                        </span>
                        <input
                          type="text"
                          value={col?.name ?? defaultRegionNames[rid]}
                          onChange={(e) => handleRegionNameChange(rid, e.target.value)}
                          aria-label={`Station ${rid} name`}
                          className="min-w-0 flex-1 rounded-[4px] border border-transparent hover:border-[#cbd5e1] dark:hover:border-[#262B36] focus:border-[#0071e3] dark:focus:border-[#C9A86A] bg-transparent px-1.5 py-0.5 text-xs font-semibold text-[#111827] dark:text-[#F3F4F6] focus:outline-none"
                        />
                      </div>

                      <div className="space-y-2">
                        {(['tier8', 'tier7', 'primary'] as const).map((tierKey) => {
                          const label =
                            tierKey === 'tier8'
                              ? 'G.8 (2D)'
                              : tierKey === 'tier7'
                              ? 'G.7 (3D)'
                              : 'Special (ĐB)';
                          const digits = tierKey === 'tier8' ? 2 : tierKey === 'tier7' ? 3 : 6;
                          const val = col?.tiers?.[tierKey]?.[0] ?? '';
                          return (
                            <div key={tierKey} className="flex items-center justify-between gap-2">
                              <span className="font-mono-digits text-[11px] font-medium text-[#6b7280] dark:text-[#8B93A1]">
                                {label}
                              </span>
                              <input
                                type="text"
                                inputMode="numeric"
                                maxLength={digits}
                                value={val}
                                onChange={(e) =>
                                  handleRegionCellChange(rid, tierKey, 0, digits, e.target.value)
                                }
                                placeholder={'•'.repeat(digits)}
                                aria-label={`${rid} ${label}`}
                                className="font-mono-digits h-8 w-24 rounded-[5px] border border-[#dce1e8] dark:border-[#262B36] bg-white dark:bg-[#161920] px-2 text-center text-sm font-medium tracking-wider text-[#111827] dark:text-[#F3F4F6] focus:border-[#0071e3] dark:focus:border-[#C9A86A] focus:outline-none"
                              />
                            </div>
                          );
                        })}
                      </div>

                      {expandedFinTiers && (
                        <div className="mt-2.5 space-y-1.5 border-t border-[#dce1e8] dark:border-[#262B36] pt-2">
                          {cycleTiers
                            .filter((t) => !['tier8', 'tier7', 'primary'].includes(t.key))
                            .map((tier) => {
                              const vals = col?.tiers?.[tier.key] ?? [];
                              return (
                                <div key={tier.key} className="space-y-1">
                                  <div className="font-mono-digits text-[10px] font-medium text-[#6b7280] dark:text-[#8B93A1]">
                                    {tier.label} ({tier.prizeTag})
                                  </div>
                                  <div className="grid grid-cols-2 gap-1">
                                    {Array.from({ length: tier.count }, (_, idx) => (
                                      <input
                                        key={idx}
                                        type="text"
                                        inputMode="numeric"
                                        maxLength={tier.digits}
                                        value={vals[idx] ?? ''}
                                        onChange={(e) =>
                                          handleRegionCellChange(
                                            rid,
                                            tier.key,
                                            idx,
                                            tier.digits,
                                            e.target.value
                                          )
                                        }
                                        placeholder={'•'.repeat(tier.digits)}
                                        aria-label={`${rid} ${tier.label} slot ${idx + 1}`}
                                        className="font-mono-digits h-7 w-full rounded-[4px] border border-[#dce1e8] dark:border-[#262B36] bg-white dark:bg-[#161920] px-1 text-center text-xs font-medium text-[#111827] dark:text-[#F3F4F6] focus:border-[#0071e3] dark:focus:border-[#C9A86A] focus:outline-none"
                                      />
                                    ))}
                                  </div>
                                </div>
                              );
                            })}
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            </div>
          )}
        </section>

        {/* Right: Derived Session Posts + Configurable Lo (ឡូ) Pool Inspector */}
        <div
          className={`md:col-span-5 space-y-4 ${
            mobileTab === 'POSTS' ? 'block' : 'hidden md:block'
          }`}
        >
          <section className="ledger-card rounded-[6px] border border-[#dce1e8] dark:border-[#262B36] bg-white dark:bg-[#161920] p-4 sm:p-5">
            <div className="border-b border-[#edf0f5] dark:border-[#262B36] pb-3">
              <h3 className="apple-display km-label text-sm font-semibold text-[#111827] dark:text-[#F3F4F6]">
                {selectedSession === 'PM_1630'
                  ? bi('Derived Posts (ហូ, A, B, C, D, F, I, N)', 'ប៉ុស្តិ៍ទាញចេញ (ហូ, A, B, C, D, F, I, N)', lang)
                  : bi('Derived Posts (A, B, C, D · No ហូ/F/I/N)', 'ប៉ុស្តិ៍ទាញចេញ (A, B, C, D · គ្មាន ហូ/F/I/N)', lang)}
              </h3>
              <p className="km-label text-[11px] text-[#6b7280] dark:text-[#8B93A1]">
                {bi(
                  'Hover or click a post to highlight its source cells · Edit any input to override',
                  'ចង្អុល ឬចុចលើប៉ុស្តិ៍ដើម្បីបង្ហាញប្រភពលេខ · អាចកែដោយដៃបាន',
                  lang
                )}
              </p>
            </div>

            <div className="mt-3 space-y-2">
              {sessionPosts.map((post) => {
                const isOverridden = Boolean(postOverrides[post]);
                const isPostActive = activePostHighlight === post;
                const nums = effectivePosts[post];
                const isMultiPostA = selectedSession === 'EV_1830' && post === 'A';
                const display2D =
                  postOverrides[post]?.twoDigit ??
                  (isMultiPostA && nums.twoDigits?.length ? nums.twoDigits.join(' ') : nums.twoDigit);
                const display3D =
                  postOverrides[post]?.threeDigit ??
                  (isMultiPostA && nums.threeDigits?.length
                    ? nums.threeDigits.join(' ')
                    : nums.threeDigit);
                const pairPreview2D =
                  isMultiPostA && nums.twoDigits?.length
                    ? nums.twoDigits.join(',')
                    : nums.twoDigit || '••';
                const pairPreview3D =
                  isMultiPostA && nums.threeDigits?.length
                    ? nums.threeDigits.join(',')
                    : nums.threeDigit || '•••';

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
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-2">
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
                          {lang === 'KM' ? POST_LABELS[post].km : POST_LABELS[post].en}
                        </span>
                        <span
                          aria-label={`Post ${POST_LABELS[post].short} 2D-3D pair`}
                          className="font-mono-digits text-xs font-medium text-[#0066cc] dark:text-[#C9A86A]"
                        >
                          {pairPreview2D} / {pairPreview3D}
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
                          inputMode={isMultiPostA ? 'text' : 'numeric'}
                          maxLength={isMultiPostA ? 24 : 2}
                          value={display2D}
                          onChange={(e) => handlePostOverrideChange(post, 'twoDigit', e.target.value)}
                          placeholder={isMultiPostA ? '41 42 43 44' : '00'}
                          className={`font-mono-digits h-9 rounded-[5px] border border-[#cbd5e1] dark:border-[#262B36] bg-white dark:bg-[#0F1115] text-center font-medium text-[#111827] dark:text-[#F3F4F6] focus:border-[#0071e3] dark:focus:border-[#C9A86A] focus:outline-none ${
                            isMultiPostA ? 'w-24 text-xs px-1.5' : 'w-12 text-base tracking-wider'
                          }`}
                        />
                      </div>
                      <div className="flex items-center gap-1">
                        <span className="text-[11px] font-medium text-[#6b7280] dark:text-[#8B93A1]">
                          3D
                        </span>
                        <input
                          id={`res-${post}-3d`}
                          type="text"
                          inputMode={isMultiPostA ? 'text' : 'numeric'}
                          maxLength={isMultiPostA ? 24 : 3}
                          value={display3D}
                          onChange={(e) =>
                            handlePostOverrideChange(post, 'threeDigit', e.target.value)
                          }
                          placeholder={isMultiPostA ? '101 202 303' : '000'}
                          className={`font-mono-digits h-9 rounded-[5px] border border-[#cbd5e1] dark:border-[#262B36] bg-white dark:bg-[#0F1115] text-center font-medium text-[#111827] dark:text-[#F3F4F6] focus:border-[#0071e3] dark:focus:border-[#C9A86A] focus:outline-none ${
                            isMultiPostA ? 'w-24 text-xs px-1.5' : 'w-14 text-base tracking-wider'
                          }`}
                        />
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          </section>

          {/* Lo (ឡូ) Pool Inspector + Configurable Lo Rule Mapping */}
          <section className="ledger-card rounded-[6px] border border-[#dce1e8] dark:border-[#262B36] bg-white dark:bg-[#161920] p-4 sm:p-5">
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#edf0f5] dark:border-[#262B36] pb-3">
              <div>
                <h3 className="apple-display km-label text-sm font-semibold text-[#111827] dark:text-[#F3F4F6]">
                  {bi('Lo (ឡូ) Multi-Hit Pool', 'បញ្ជីឡូ (Lo) និងចំនួនផ្ទួន', lang)}
                </h3>
                <p className="km-label text-[11px] text-[#6b7280] dark:text-[#8B93A1]">
                  {activeLoRuleConfig.billingMode === 'FLAT_UNIT'
                    ? bi('Flat Unit Billing (1× per line)', 'គិតប្រាក់ថេរ (1× ក្នុង ១ ជួរ)', lang)
                    : `${loSlot2D}× 2D / ${loSlot3D}× 3D · ${activeLoRuleConfig.channelLabel || bi('S1 draws', 'លទ្ធផល S1', lang)}`}
                </p>
              </div>
              <div className="flex items-center gap-2">
                {onUpdateSettings && (
                  <button
                    type="button"
                    onClick={() => setShowLoRuleConfig((v) => !v)}
                    aria-expanded={showLoRuleConfig}
                    className={`apple-btn-press inline-flex h-7 items-center gap-1 rounded-[5px] border px-2 text-xs font-medium ${
                      showLoRuleConfig
                        ? 'border-[#0066cc] dark:border-[#C9A86A] bg-[#0066cc]/10 text-[#0066cc] dark:text-[#C9A86A]'
                        : 'border-[#dce1e8] dark:border-[#262B36] bg-[#fafbfc] dark:bg-[#1E232D] text-[#374151] dark:text-[#D1D5DB]'
                    }`}
                  >
                    <SlidersHorizontal className="h-3 w-3" />
                    <span>{bi('Lo Rule', 'កំណត់ឡូ', lang)}</span>
                  </button>
                )}
                <span className="font-mono-digits text-xs font-medium text-[#1F8F7A] dark:text-[#34D399]">
                  {loPool.length}
                </span>
              </div>
            </div>

            {showLoRuleConfig && onUpdateSettings && (
              <div className="mt-3 rounded-[6px] border border-[#dce1e8] dark:border-[#262B36] bg-[#fafbfc] dark:bg-[#0F1115] p-3 space-y-2.5 text-xs">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="km-label font-semibold text-[#111827] dark:text-[#F3F4F6]">
                    {selectedSession === 'PM_1630'
                      ? bi('4:30 PM Lo Rule (S1)', 'កំណត់ឡូ ៤:៣០ (S1)', lang)
                      : bi('6:30 PM Lo Rule (S1)', 'កំណត់ឡូ ៦:៣០ (S1)', lang)}
                  </span>
                  <div className="inline-flex rounded-[5px] border border-[#dce1e8] dark:border-[#262B36] bg-white dark:bg-[#161920] p-0.5">
                    {(
                      [
                        { id: 'ALL_TIERS', label: bi('All Tiers', 'គ្រប់រង្វាន់', lang) },
                        { id: 'TOP_PRIZES_ONLY', label: bi('Top Prizes', 'រង្វាន់ធំ', lang) },
                        { id: 'CUSTOM_TIERS', label: bi('Custom', 'ផ្ទាល់ខ្លួន', lang) },
                      ] as const
                    ).map((opt) => (
                      <button
                        key={opt.id}
                        type="button"
                        onClick={() => handleLoPresetChange(opt.id)}
                        className={`h-6 rounded-[4px] px-2 text-[11px] font-medium ${
                          activeLoRuleConfig.preset === opt.id
                            ? 'bg-[#0066cc] text-white dark:bg-[rgba(201,168,106,0.18)] dark:text-[#C9A86A]'
                            : 'text-[#4b5563] dark:text-[#8B93A1]'
                        }`}
                      >
                        {opt.label}
                      </button>
                    ))}
                  </div>
                </div>

                {/* Billing Mode Switch: PER_DRAW (18/17 PM vs 27/23 EV) vs FLAT_UNIT */}
                <div className="flex flex-wrap items-center justify-between gap-2 rounded-[5px] border border-[#dce1e8] dark:border-[#262B36] bg-white dark:bg-[#161920] px-2.5 py-1.5">
                  <span className="km-label text-[11px] font-medium text-[#374151] dark:text-[#D1D5DB]">
                    {bi('Stake Billing Mode', 'របៀបគិតប្រាក់ឡូ', lang)}
                  </span>
                  <div className="inline-flex rounded-[4px] border border-[#dce1e8] dark:border-[#262B36] bg-[#f4f6f9] dark:bg-[#0F1115] p-0.5">
                    {(
                      [
                        {
                          id: 'PER_DRAW' as LoBillingMode,
                          label: bi('Per Draw', 'គុណតាមចំនួនឡូ', lang),
                        },
                        {
                          id: 'FLAT_UNIT' as LoBillingMode,
                          label: bi('Flat (1×)', 'គិតថេរ (1×)', lang),
                        },
                      ]
                    ).map((bm) => {
                      const activeBilling = (activeLoRuleConfig.billingMode ?? 'PER_DRAW') === bm.id;
                      return (
                        <button
                          key={bm.id}
                          type="button"
                          onClick={() => updateLoRule({ billingMode: bm.id })}
                          className={`km-label h-6 rounded-[3px] px-2 text-[11px] font-medium ${
                            activeBilling
                              ? 'bg-[#1F8F7A] text-white'
                              : 'text-[#4b5563] dark:text-[#8B93A1]'
                          }`}
                        >
                          {bm.label}
                        </button>
                      );
                    })}
                  </div>
                </div>

                <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                  <input
                    type="text"
                    value={activeLoRuleConfig.channelLabel ?? ''}
                    onChange={(e) => updateLoRule({ channelLabel: e.target.value })}
                    placeholder={bi('Book / Day Label (e.g. Saturday S1)', 'ឈ្មោះក្បាលសៀវភៅ / ថ្ងៃ', lang)}
                    aria-label={bi('Lo channel or day label', 'ឈ្មោះសម្គាល់ឡូ', lang)}
                    className="h-8 rounded-[5px] border border-[#dce1e8] dark:border-[#262B36] bg-white dark:bg-[#161920] px-2.5 text-xs text-[#111827] dark:text-[#F3F4F6] focus:border-[#0071e3] dark:focus:border-[#C9A86A] focus:outline-none"
                  />
                  <div className="flex items-center gap-2">
                    <label className="inline-flex items-center gap-1.5 rounded-[5px] border border-[#dce1e8] dark:border-[#262B36] bg-white dark:bg-[#161920] px-2.5 h-8 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={activeLoRuleConfig.allow2D}
                        onChange={(e) => updateLoRule({ allow2D: e.target.checked })}
                        className="h-3.5 w-3.5 accent-[#0066cc]"
                      />
                      <span className="font-mono-digits font-medium">2D</span>
                    </label>
                    <label className="inline-flex items-center gap-1.5 rounded-[5px] border border-[#dce1e8] dark:border-[#262B36] bg-white dark:bg-[#161920] px-2.5 h-8 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={activeLoRuleConfig.allow3D}
                        onChange={(e) => updateLoRule({ allow3D: e.target.checked })}
                        className="h-3.5 w-3.5 accent-[#0066cc]"
                      />
                      <span className="font-mono-digits font-medium">3D</span>
                    </label>
                  </div>
                </div>

                <div className="flex flex-wrap gap-1.5">
                  {cycleTiers.map((tier) => {
                    const checked = activeLoRuleConfig.includedTiers.includes(tier.key);
                    return (
                      <button
                        key={tier.key}
                        type="button"
                        onClick={() => handleToggleLoTier(tier.key)}
                        aria-pressed={checked}
                        className={`h-6 rounded-[4px] border px-2 font-mono-digits text-[11px] font-medium ${
                          checked
                            ? 'border-[#1F8F7A] bg-[#1F8F7A]/15 text-[#1F8F7A] dark:text-[#34D399]'
                            : 'border-[#dce1e8] dark:border-[#262B36] bg-white dark:bg-[#161920] text-[#6b7280] dark:text-[#8B93A1]'
                        }`}
                      >
                        {tier.label}
                        {tier.prizeTag ? ` (${tier.prizeTag})` : ''}
                      </button>
                    );
                  })}
                </div>
              </div>
            )}

            <div className="mt-3 flex flex-wrap items-center gap-2">
              <div className="relative flex-1 min-w-[130px]">
                <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-[#6b7280] dark:text-[#8B93A1]" />
                <input
                  type="text"
                  inputMode="numeric"
                  value={loSearch}
                  onChange={(e) => setLoSearch(e.target.value.replace(/\D/g, ''))}
                  placeholder={bi('Find 68 or 456...', 'ស្វែងរក 68 ឬ 456...', lang)}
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
              <div className="km-label py-6 text-center text-xs text-[#6b7280] dark:text-[#8B93A1]">
                {bi(
                  'Enter numbers in the S1 Draw table or click Fetch Official Results to inspect Lo hits.',
                  'បញ្ចូលលេខក្នុងតារាង S1 ឬចុច ទាញលទ្ធផលផ្លូវការ ដើម្បីពិនិត្យលេខឡូ។',
                  lang
                )}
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

      {/* Pre-Settlement Number Comparison + Buyer Pre-Settlement + Matched Tickets */}
      <div className={`space-y-4 ${mobileTab === 'SETTLE' ? 'block' : 'hidden md:block'}`}>
        {/* Entered Number Verification against S1 Results */}
        <section className="ledger-card rounded-[6px] border border-[#dce1e8] dark:border-[#262B36] bg-white dark:bg-[#161920] p-4 sm:p-5">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#edf0f5] dark:border-[#262B36] pb-3">
            <div>
              <h3 className="apple-display km-label text-sm font-semibold text-[#111827] dark:text-[#F3F4F6]">
                {bi('Entered Numbers Comparison vs. S1 Results', 'ផ្ទៀងផ្ទាត់លេខដែលបានកត់ត្រា ជាមួយលទ្ធផល S1', lang)}
              </h3>
              <p className="km-label text-[11px] text-[#6b7280] dark:text-[#8B93A1]">
                {bi(
                  'Compare every active ticket line against current session results before confirming settlement.',
                  'ពិនិត្យលេខសំបុត្រទាំងអស់ធៀបនឹងលទ្ធផល S1 មុនពេលបញ្ជាក់ការទូទាត់។',
                  lang
                )}
              </p>
            </div>
            <div className="relative min-w-[180px]">
              <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-[#6b7280] dark:text-[#8B93A1]" />
              <input
                type="text"
                value={compareSearch}
                onChange={(e) => setCompareSearch(e.target.value)}
                placeholder={bi('Filter ticket, buyer, number...', 'ស្វែងរកសំបុត្រ អតិថិជន ឬលេខ...', lang)}
                className="h-8 w-full rounded-[6px] border border-[#dce1e8] dark:border-[#262B36] bg-[#fafbfc] dark:bg-[#1E232D] pl-8 pr-2.5 text-xs text-[#111827] dark:text-[#F3F4F6] focus:border-[#0071e3] dark:focus:border-[#C9A86A] focus:outline-none"
              />
            </div>
          </div>

          {comparisonRows.length === 0 ? (
            <div className="km-label py-6 text-center text-xs text-[#6b7280] dark:text-[#8B93A1]">
              {bi('No active ticket lines to compare.', 'មិនមានលេខសំបុត្រសកម្មសម្រាប់ផ្ទៀងផ្ទាត់ទេ។', lang)}
            </div>
          ) : (
            <div className="mt-3 max-h-72 overflow-auto">
              <table className="w-full min-w-[660px] text-left text-xs">
                <thead>
                  <tr className="border-b border-[#dce1e8] dark:border-[#262B36] text-[11px] font-semibold uppercase tracking-wider text-[#6b7280] dark:text-[#8B93A1]">
                    <th className="py-2 pr-2">{bi('Ticket', 'សំបុត្រ', lang)}</th>
                    <th className="py-2 pr-2">{bi('Buyer', 'អតិថិជន', lang)}</th>
                    <th className="py-2 pr-2">{bi('Entered Code', 'លេខកត់ត្រា', lang)}</th>
                    <th className="py-2 pr-2">{bi('Target Posts', 'ប៉ុស្តិ៍', lang)}</th>
                    <th className="py-2 pr-2 text-right">{bi('Unit Bet', 'ទឹកប្រាក់', lang)}</th>
                    <th className="py-2 pr-2">{bi('Comparison', 'លទ្ធផលផ្ទៀងផ្ទាត់', lang)}</th>
                    <th className="py-2 text-right">{bi('Payout', 'ប្រាក់ត្រូវ', lang)}</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#edf0f5] dark:divide-[#262B36]">
                  {comparisonRows.slice(0, 60).map((row) => (
                    <tr
                      key={row.id}
                      className={
                        row.status === 'MATCH'
                          ? 'bg-[#1F8F7A]/8'
                          : 'hover:bg-[#f4f6f9] dark:hover:bg-[#1E232D]/50'
                      }
                    >
                      <td className="py-1.5 pr-2 font-mono-digits font-semibold text-[#111827] dark:text-[#F3F4F6]">
                        #{row.orderId}
                      </td>
                      <td className="py-1.5 pr-2 text-[#374151] dark:text-[#D1D5DB]">{row.buyerName}</td>
                      <td className="py-1.5 pr-2 font-mono-digits text-sm font-medium text-[#111827] dark:text-[#F3F4F6]">
                        {row.rawCode}
                        {row.numbers.length > 1 && (
                          <span className="ml-1 text-[11px] text-[#6b7280] dark:text-[#8B93A1]">
                            ({row.numbers.length})
                          </span>
                        )}
                      </td>
                      <td className="py-1.5 pr-2 km-label font-medium text-[#374151] dark:text-[#D1D5DB]">
                        {row.modeLabel}
                      </td>
                      <td className="py-1.5 pr-2 text-right font-mono-digits text-[#374151] dark:text-[#D1D5DB]">
                        {formatKHR(row.unitRateKHR)}
                      </td>
                      <td className="py-1.5 pr-2">
                        {row.status === 'MATCH' ? (
                          <span className="inline-flex items-center gap-1 rounded-[4px] border border-[#1F8F7A]/40 bg-[#1F8F7A]/12 px-1.5 py-0.5 font-mono-digits text-[11px] font-semibold text-[#1F8F7A] dark:text-[#34D399]">
                            {row.matchedNumbers.join(' · ')}
                          </span>
                        ) : row.status === 'NEAR' ? (
                          <span className="km-label inline-flex items-center gap-1 rounded-[4px] border border-[#D97706]/40 bg-[#D97706]/12 px-1.5 py-0.5 font-mono-digits text-[11px] font-medium text-[#b45309] dark:text-[#F59E0B]">
                            {bi('Near', 'ជិតត្រូវ', lang)}: {row.nearHits.join(' · ')}
                          </span>
                        ) : row.status === 'PENDING' ? (
                          <span className="text-[11px] text-[#6b7280] dark:text-[#8B93A1]">
                            {bi('Awaiting results', 'រង់ចាំលទ្ធផល', lang)}
                          </span>
                        ) : (
                          <span className="text-[11px] text-[#6b7280] dark:text-[#8B93A1]">
                            {bi('No hit', 'មិនត្រូវ', lang)}
                          </span>
                        )}
                      </td>
                      <td className="py-1.5 text-right font-mono-digits font-semibold text-[#1F8F7A] dark:text-[#34D399]">
                        {row.payoutKHR > 0 ? formatKHR(row.payoutKHR) : '—'}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>

        <section className="ledger-card rounded-[6px] border border-[#dce1e8] dark:border-[#262B36] bg-white dark:bg-[#161920] p-4 sm:p-5">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#edf0f5] dark:border-[#262B36] pb-3">
            <div className="flex items-center gap-2">
              <Users className="h-4 w-4 text-[#0066cc] dark:text-[#C9A86A]" />
              <h3 className="apple-display km-label text-sm font-semibold text-[#111827] dark:text-[#F3F4F6]">
                {bi('Buyer & Agent Pre-Settlement Summary', 'សង្ខេបទូទាត់តាមអតិថិជន និងភ្នាក់ងារ', lang)}
              </h3>
            </div>
            <span className="km-label text-[11px] font-medium text-[#6b7280] dark:text-[#8B93A1]">
              {isConfirmed
                ? bi('Committed Official Ledger', 'បានរក្សាទុកក្នុងបញ្ជីផ្លូវការ', lang)
                : bi('Live Preview Before Commit', 'ការគណនាប៉ាន់ស្មានមុនបញ្ជាក់', lang)}
            </span>
          </div>

          {customerPreviews.length === 0 ? (
            <div className="km-label py-6 text-center text-xs text-[#6b7280] dark:text-[#8B93A1]">
              {bi('No active tickets in this session yet.', 'មិនទាន់មានសំបុត្រសកម្មក្នុងវគ្គនេះទេ។', lang)}
            </div>
          ) : (
            <div className="mt-3 overflow-x-auto overscroll-x-contain focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#0066cc] dark:focus-visible:outline-[#C9A86A]" role="region" aria-label="Buyer and agent settlement preview table" tabIndex={0}>
              <table className="w-full min-w-[740px] text-left text-[13px]">
                <caption className="pb-2 text-left text-[10px] font-medium normal-case tracking-normal text-[#6b7280] dark:text-[#8B93A1] md:hidden">Swipe horizontally to view all columns</caption>
                <thead>
                  <tr className="border-b border-[#dce1e8] dark:border-[#262B36] text-[11px] font-semibold uppercase tracking-wider text-[#6b7280] dark:text-[#8B93A1]">
                    <th className="py-2 pr-3">{bi('Buyer / Agent', 'អតិថិជន / ភ្នាក់ងារ', lang)}</th>
                    <th className="py-2 pr-3 text-right">{bi('Net Billed', 'លក់សុទ្ធ', lang)}</th>
                    <th className="py-2 pr-3 text-right">{bi('Unpaid Credit', 'ជំពាក់មិនទាន់បង់', lang)}</th>
                    <th className="py-2 pr-3 text-right">{bi('Post Payout', 'រង្វាន់ប៉ុស្តិ៍', lang)}</th>
                    <th className="py-2 pr-3 text-right">{bi('Lo (ឡូ) Payout', 'រង្វាន់ឡូ', lang)}</th>
                    <th className="py-2 text-right">{bi('Net Payable / Receivable', 'សមតុល្យសុទ្ធ', lang)}</th>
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
                            {bi('Pay', 'សង', lang)} {formatKHR(bp.netSettlementToBuyerKHR)}
                          </span>
                        ) : bp.netSettlementToBuyerKHR < 0 ? (
                          <span className="text-[#D97706] dark:text-[#F59E0B]">
                            {bi('Collect', 'ទារ', lang)} {formatKHR(Math.abs(bp.netSettlementToBuyerKHR))}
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
            <div className="km-label py-8 text-center text-xs text-[#6b7280] dark:text-[#8B93A1]">
              {bi(
                'Enter S1 draw results above or click Fetch Official Results to scan all Post & Lo tickets for hits.',
                'បញ្ចូលលទ្ធផល S1 ខាងលើ ឬចុច ទាញលទ្ធផលផ្លូវការ ដើម្បីស្វែងរកសំបុត្រត្រូវលេខ។',
                lang
              )}
            </div>
          ) : settlementSummary.matchedOrders.length === 0 ? (
            <div className="km-label py-8 text-center text-xs font-semibold text-[#1F8F7A] dark:text-[#34D399]">
              {bi(
                `No winning numbers found across ${activeOrders.length} active tickets.`,
                `មិនមានលេខត្រូវក្នុងសំបុត្រសកម្មទាំង ${activeOrders.length} ទេ។`,
                lang
              )}
            </div>
          ) : (
            <div className="mt-3 overflow-x-auto overscroll-x-contain focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#0066cc] dark:focus-visible:outline-[#C9A86A]" role="region" aria-label="Matched tickets and payouts table" tabIndex={0}>
              <table className="w-full min-w-[780px] text-left text-[13px]">
                <caption className="pb-2 text-left text-[10px] font-medium normal-case tracking-normal text-[#6b7280] dark:text-[#8B93A1] md:hidden">Swipe horizontally to view all columns</caption>
                <thead>
                  <tr className="border-b border-[#dce1e8] dark:border-[#262B36] text-[11px] font-semibold uppercase tracking-wider text-[#6b7280] dark:text-[#8B93A1]">
                    <th className="py-2 pr-3">{bi('Ticket #', 'លេខសំបុត្រ', lang)}</th>
                    <th className="py-2 pr-3">{bi('Buyer', 'អតិថិជន', lang)}</th>
                    <th className="py-2 pr-3">{bi('Winning Hits', 'លេខត្រូវរង្វាន់', lang)}</th>
                    <th className="py-2 pr-3 text-right">{bi('Total Payout', 'រង្វាន់សរុប', lang)}</th>
                    <th className="py-2 pr-3 text-right">{bi('Unpaid Ticket', 'សំបុត្រជំពាក់', lang)}</th>
                    <th className="py-2 pr-3 text-right">{bi('Net Payout Due', 'ត្រូវសងសុទ្ធ', lang)}</th>
                    <th className="py-2 text-right">{bi('Actions', 'សកម្មភាព', lang)}</th>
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
                                  : (m.matchMultiplierCount ?? 1) > 1
                                  ? `(${m.matchMultiplierCount}×${m.unitRateKHR.toLocaleString()}×${m.rateFactor})`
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
                              {bi('Settled', 'បានទូទាត់', lang)}
                            </span>
                          ) : (
                            <button
                              type="button"
                              onClick={() => onMarkSettlementCleared(os.order.id)}
                              className="apple-btn-press km-label h-8 min-h-[44px] rounded-[5px] border border-[#dce1e8] dark:border-[#262B36] bg-[#fafbfc] dark:bg-[#1E232D] px-2.5 text-xs font-semibold text-[#111827] dark:text-[#D1D5DB] hover:border-[#0066cc] dark:hover:border-[#C9A86A]"
                            >
                              {bi('Mark Settled', 'ទូទាត់រួច', lang)}
                            </button>
                          )}

                          {selectedSession === 'PM_1630' && os.netSettlementDueKHR > 0 && (
                            <button
                              type="button"
                              onClick={() => onRolloverToEvening(os)}
                              className="apple-btn-primary km-label h-8 min-h-[44px] inline-flex items-center gap-1 px-2.5 text-xs font-semibold"
                            >
                              <span>{bi('Roll Over to 6:30 PM', 'បង្វិលទៅវគ្គ ៦:៣០', lang)}</span>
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
            <h3 id="settlement-reset-title" className="km-label text-sm font-semibold text-[#DC2626] dark:text-[#F87171]">
              {bi('Clear draw results?', 'សម្អាតលទ្ធផលឆ្នោត?', lang)}
            </h3>
            <p id="settlement-reset-description" className="km-label mt-2 text-sm text-[#374151] dark:text-[#D1D5DB]">
              {bi(
                "This resets the current session's S1 draw results and changes its status to Unentered. It does not delete tickets or payment records.",
                'សកម្មភាពនេះនឹងសម្អាតលទ្ធផល S1 សម្រាប់វគ្គនេះ ដោយមិនលុបសំបុត្រ ឬការទូទាត់ឡើយ។',
                lang
              )}
            </p>
            <div className="mt-4 flex justify-end gap-2">
              <button
                type="button"
                autoFocus
                onClick={() => setShowResetConfirm(false)}
                className="apple-btn-press km-label h-9 min-h-[44px] rounded-[6px] border border-[#dce1e8] bg-[#fafbfc] px-3 text-xs font-semibold text-[#374151] dark:border-[#262B36] dark:bg-[#1E232D] dark:text-[#D1D5DB]"
              >
                {bi('Keep data', 'រក្សាទុក', lang)}
              </button>
              <button
                type="button"
                onClick={() => {
                  handleResetToUnentered();
                  setShowResetConfirm(false);
                }}
                className="apple-btn-press km-label h-9 min-h-[44px] rounded-[6px] bg-[#DC2626] px-3 text-xs font-semibold text-white hover:bg-[#b91c1c]"
              >
                {bi('Clear draw results', 'សម្អាតលទ្ធផល', lang)}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
