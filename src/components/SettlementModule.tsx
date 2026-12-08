import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  ArrowRightCircle,
  CheckCircle2,
  CheckSquare,
  DownloadCloud,
  Printer,
  RefreshCw,
  RotateCcw,
  Search,
  SlidersHorizontal,
  Sparkles,
  Users,
} from 'lucide-react';
import { fetchOfficialDrawResults } from '../services/officialResultsClient';
import { isLiveDrawWindow } from '../utils/drawSchedule';
import {
  AppSettings,
  BatchOrder,
  BatchTierKey,
  ChannelMatrixMap,
  ChannelReferenceCodes,
  getSessionPosts,
  LoRuleConfig,
  OfficialSourceMeta,
  OrderSettlement,
  PM_STATION_REGIONS,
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
  derivePostsFromRegions,
  EV_SEQUENCE_SLOTS,
  getCycleTierSchema,
  getDefaultRegionIds,
  getDefaultRegionNames,
  getEveningSequenceNumber,
  getLoDrawSlotCount,
  getPostDerivationHint,
  getSessionLoRuleConfig,
  getSourcePostsForCell,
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
  onUpdateSettings?: (patch: Partial<AppSettings>) => void;
}

type MobileTab = 'GRID' | 'POSTS' | 'SETTLE';

const XSMN_DEFAULT_STATIONS_BY_DOW: Record<number, string[]> = {
  0: ['Tiền Giang', 'Kiên Giang', 'Đà Lạt'],
  1: ['TP. HCM', 'Đồng Tháp', 'Cà Mau'],
  2: ['Bến Tre', 'Vũng Tàu', 'Bạc Liêu'],
  3: ['Đồng Nai', 'Cần Thơ', 'Sóc Trăng'],
  4: ['Tây Ninh', 'An Giang', 'Bình Thuận'],
  5: ['Vĩnh Long', 'Bình Dương', 'Trà Vinh'],
  6: ['TP. HCM', 'Long An', 'Bình Phước', 'Hậu Giang'],
};

const VN_WEEKDAYS = [
  'Chủ nhật',
  'Thứ hai',
  'Thứ ba',
  'Thứ tư',
  'Thứ năm',
  'Thứ sáu',
  'Thứ bảy',
];

const OFFICIAL_PM_ROW_SPEC: Array<{
  tierKey: BatchTierKey;
  vnLabel: string;
  kmLabel: string;
  digits: number;
  count: number;
  colsPerRow?: number;
}> = [
  { tierKey: 'tier8', vnLabel: 'Giải tám', kmLabel: 'ទី៨', digits: 2, count: 1 },
  { tierKey: 'tier7', vnLabel: 'Giải bảy', kmLabel: 'ទី៧', digits: 3, count: 1 },
  { tierKey: 'tier6', vnLabel: 'Giải sáu', kmLabel: 'ទី៦', digits: 4, count: 3 },
  { tierKey: 'tier5', vnLabel: 'Giải năm', kmLabel: 'ទី៥', digits: 4, count: 1 },
  { tierKey: 'tier4', vnLabel: 'Giải tư', kmLabel: 'ទី៤', digits: 5, count: 7 },
  { tierKey: 'tier3', vnLabel: 'Giải ba', kmLabel: 'ទី៣', digits: 5, count: 2 },
  { tierKey: 'tier2', vnLabel: 'Giải nhì', kmLabel: 'ទី២', digits: 5, count: 1 },
  { tierKey: 'tier1', vnLabel: 'Giải nhất', kmLabel: 'ទី១', digits: 5, count: 1 },
  { tierKey: 'primary', vnLabel: 'Giải Đặc Biệt', kmLabel: 'ពិសេស', digits: 6, count: 1 },
];

const OFFICIAL_EV_ROW_SPEC: Array<{
  tierKey: BatchTierKey;
  vnLabel: string;
  kmLabel: string;
  digits: number;
  count: number;
  gridCols: string;
}> = [
  { tierKey: 'primary', vnLabel: 'Đặc biệt', kmLabel: 'ពិសេស', digits: 5, count: 1, gridCols: 'grid-cols-1' },
  { tierKey: 'tier1', vnLabel: 'Giải nhất', kmLabel: 'ទី១', digits: 5, count: 1, gridCols: 'grid-cols-1' },
  { tierKey: 'tier2', vnLabel: 'Giải nhì', kmLabel: 'ទី២', digits: 5, count: 2, gridCols: 'grid-cols-2' },
  { tierKey: 'tier3', vnLabel: 'Giải ba', kmLabel: 'ទី៣', digits: 5, count: 6, gridCols: 'grid-cols-3' },
  { tierKey: 'tier4', vnLabel: 'Giải tư', kmLabel: 'ទី៤', digits: 4, count: 4, gridCols: 'grid-cols-2 sm:grid-cols-4' },
  { tierKey: 'tier5', vnLabel: 'Giải năm', kmLabel: 'ទី៥', digits: 4, count: 6, gridCols: 'grid-cols-3' },
  { tierKey: 'tier6', vnLabel: 'Giải sáu', kmLabel: 'ទី៦', digits: 3, count: 3, gridCols: 'grid-cols-3' },
  { tierKey: 'tier7', vnLabel: 'Giải bảy', kmLabel: 'ទី៧', digits: 2, count: 4, gridCols: 'grid-cols-4' },
];

function formatDdMmYyyy(isoDate: string): string {
  const m = isoDate.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  return m ? `${m[3]}/${m[2]}/${m[1]}` : isoDate;
}

function getIsoDow(isoDate: string): number {
  const ts = Date.parse(`${isoDate}T12:00:00Z`);
  return Number.isFinite(ts) ? new Date(ts).getUTCDay() : 1;
}

export const SettlementModule: React.FC<SettlementModuleProps> = ({
  selectedDate,
  selectedSession,
  sessionOrders,
  windowResult,
  settings,
  onSaveWindowResult,
  onMarkSettlementCleared,
  onRolloverToEvening,
  onUpdateSettings: _onUpdateSettings,
}) => {
  const lang = settings.languageMode;
  const rate = settings.exchangeRateKHRPerUSD;
  const cfg = SESSION_CONFIGS[selectedSession];
  const sessionPosts = useMemo(() => getSessionPosts(selectedSession), [selectedSession]);

  const cycleTiers = useMemo(() => getCycleTierSchema(selectedSession), [selectedSession]);
  const regionIds = useMemo(() => getDefaultRegionIds(selectedSession), [selectedSession]);
  const defaultRegionNames = useMemo(() => getDefaultRegionNames(selectedSession), [selectedSession]);
  const drawDow = useMemo(() => getIsoDow(selectedDate), [selectedDate]);
  const weekdayStationNames = useMemo(
    () => XSMN_DEFAULT_STATIONS_BY_DOW[drawDow] ?? ['S1', 'S2', 'S3'],
    [drawDow]
  );

  const loRuleInput = useMemo(
    () => settings.loRuleBySession ?? settings.loRuleConfig,
    [settings.loRuleBySession, settings.loRuleConfig]
  );

  const activeLoRuleConfig: LoRuleConfig = useMemo(
    () => getSessionLoRuleConfig(loRuleInput, selectedSession),
    [loRuleInput, selectedSession]
  );

  const [regionsForm, setRegionsForm] = useState<Partial<Record<RegionId, RegionCycleColumn>>>(
    () => windowResult?.regions ?? createEmptyRegions(selectedSession)
  );
  const [activeMainRegionId, setActiveMainRegionId] = useState<RegionId>(
    () => windowResult?.activeMainRegionId ?? 'S1'
  );
  const [postOverrides, setPostOverrides] = useState<Partial<Record<PostId, ChannelReferenceCodes>>>(
    () => windowResult?.postOverrides ?? {}
  );
  const [legacyPostsFallback, setLegacyPostsFallback] = useState<ChannelMatrixMap | null>(
    () => (!windowResult?.regions && windowResult?.posts ? windowResult.posts : null)
  );
  const [sourceMeta, setSourceMeta] = useState<OfficialSourceMeta | undefined>(
    () => windowResult?.officialSourceMeta
  );
  const [isFetchingOfficial, setIsFetchingOfficial] = useState(false);
  const [fetchErrorWarning, setFetchErrorWarning] = useState<string | null>(null);
  const [liveStatus, setLiveStatus] = useState<{
    phase: 'idle' | 'waiting' | 'live' | 'complete';
    filled: number;
    total: number;
    updatedAt: string | null;
  }>({ phase: 'idle', filled: 0, total: 0, updatedAt: null });

  const [showPostOverrides, setShowPostOverrides] = useState(false);
  const [hoveredPost, setHoveredPost] = useState<PostId | null>(null);
  const [selectedPost, setSelectedPost] = useState<PostId | null>(null);
  const [mobileTab, setMobileTab] = useState<MobileTab>('GRID');
  const [showResetConfirm, setShowResetConfirm] = useState(false);
  const [drawBoardView, setDrawBoardView] = useState<'OFFICIAL' | 'GRID'>('OFFICIAL');
  const [compareSearch, setCompareSearch] = useState('');

  const activePostHighlight = hoveredPost ?? selectedPost;
  const cellRefs = useRef<Array<HTMLInputElement | null>>([]);

  useEffect(() => {
    setRegionsForm(windowResult?.regions ?? createEmptyRegions(selectedSession));
    setActiveMainRegionId(windowResult?.activeMainRegionId ?? 'S1');
    setPostOverrides(windowResult?.postOverrides ?? {});
    setLegacyPostsFallback(!windowResult?.regions && windowResult?.posts ? windowResult.posts : null);
    setSourceMeta(windowResult?.officialSourceMeta);
    setFetchErrorWarning(windowResult?.officialSourceMeta?.warning ?? null);
    setHoveredPost(null);
    setSelectedPost(null);
  }, [windowResult, selectedDate, selectedSession]);

  const activePmStationIds: RegionId[] = useMemo(() => {
    if (selectedSession !== 'PM_1630') return ['S1'];
    return [...PM_STATION_REGIONS];
  }, [selectedSession]);

  const populatedPmStationCount: number = useMemo(() => {
    if (selectedSession !== 'PM_1630') return 1;
    const expectedCount = weekdayStationNames.length;
    return PM_STATION_REGIONS.filter((rid, idx) => {
      if (idx < expectedCount) return true;
      const col = regionsForm[rid];
      if (!col) return false;
      return Object.values(col.tiers).some((arr) =>
        arr?.some((v) => v.replace(/\D/g, '').length > 0)
      );
    }).length;
  }, [selectedSession, weekdayStationNames.length, regionsForm]);

  const resolvedMainRegionId: RegionId = useMemo(() => {
    if (selectedSession !== 'PM_1630') return 'S1';
    return activePmStationIds.includes(activeMainRegionId) ? activeMainRegionId : 'S1';
  }, [selectedSession, activePmStationIds, activeMainRegionId]);

  // ---- Live draw polling -------------------------------------------------
  // During the 4:30 PM (XSMN) and 6:30 PM (XSMB) broadcasts the numbers appear one by
  // one. Poll the results API every 20s while the draw window is open, merge only
  // when new numbers arrived, and stop once the board is complete or confirmed.
  const regionsFormRef = useRef(regionsForm);
  regionsFormRef.current = regionsForm;
  const liveCtxRef = useRef({ windowResult, mainRegion: 'S1' as RegionId, onSaveWindowResult });
  liveCtxRef.current = {
    windowResult,
    mainRegion: selectedSession === 'PM_1630' ? resolvedMainRegionId : 'S1',
    onSaveWindowResult,
  };
  const windowConfirmed = windowResult?.status === 'CONFIRMED';

  useEffect(() => {
    if (windowConfirmed) {
      setLiveStatus((prev) => (prev.phase === 'idle' ? prev : { ...prev, phase: 'idle' }));
      return;
    }
    let cancelled = false;
    let timer: number | undefined;

    const countFilled = (regions: Partial<Record<RegionId, RegionCycleColumn>> | undefined): number =>
      Object.values(regions ?? {}).reduce(
        (sum, col) =>
          sum +
          Object.values(col?.tiers ?? {}).reduce(
            (n, arr) => n + (arr ?? []).filter((v) => v && v.replace(/\D/g, '').length > 0).length,
            0
          ),
        0
      );

    const tick = async (): Promise<void> => {
      if (cancelled) return;
      if (!isLiveDrawWindow(selectedDate, selectedSession)) {
        setLiveStatus((prev) => (prev.phase === 'idle' ? prev : { ...prev, phase: 'idle' }));
        timer = window.setTimeout(() => void tick(), 30_000); // cheap local check, no network
        return;
      }
      const res = await fetchOfficialDrawResults(selectedDate, selectedSession);
      if (cancelled) return;
      const now = new Date().toISOString();
      if (res.record && res.status !== 'UNAVAILABLE') {
        const filled = countFilled(res.record.regions);
        const total = res.totalSlots ?? filled;
        if (filled > countFilled(regionsFormRef.current)) {
          const ctx = liveCtxRef.current;
          ctx.onSaveWindowResult({
            ...res.record,
            activeMainRegionId: ctx.mainRegion,
            status: 'DRAFT',
          });
        }
        if (res.complete) {
          setLiveStatus({ phase: 'complete', filled, total, updatedAt: now });
          return; // done: no further polling
        }
        setLiveStatus({ phase: 'live', filled, total, updatedAt: now });
      } else {
        setLiveStatus((prev) => ({ ...prev, phase: prev.filled > 0 ? 'live' : 'waiting', updatedAt: now }));
      }
      timer = window.setTimeout(() => void tick(), 20_000);
    };

    void tick();
    return () => {
      cancelled = true;
      if (timer !== undefined) window.clearTimeout(timer);
    };
  }, [selectedDate, selectedSession, windowConfirmed]);

  const effectiveLoStationCount = useMemo(() => {
    if (selectedSession !== 'PM_1630') return 1;
    return activeLoRuleConfig.stationScope === 'ALL_ACTIVE'
      ? Math.max(1, populatedPmStationCount)
      : 1;
  }, [selectedSession, activeLoRuleConfig.stationScope, populatedPmStationCount]);

  const loSlot2D = useMemo(
    () => getLoDrawSlotCount(selectedSession, 'TIER_2', activeLoRuleConfig, effectiveLoStationCount),
    [selectedSession, activeLoRuleConfig, effectiveLoStationCount]
  );
  const loSlot3D = useMemo(
    () => getLoDrawSlotCount(selectedSession, 'TIER_3', activeLoRuleConfig, effectiveLoStationCount),
    [selectedSession, activeLoRuleConfig, effectiveLoStationCount]
  );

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
        resolvedMainRegionId
      ),
    [hasAnyRegionData, regionsForm, selectedSession, postOverrides, legacyPostsFallback, resolvedMainRegionId]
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
      activeMainRegionId: selectedSession === 'PM_1630' ? resolvedMainRegionId : 'S1',
      status: windowResult?.status === 'UNENTERED' || !windowResult ? 'DRAFT' : windowResult.status,
      sourceLabel: windowResult?.sourceLabel ?? bi('Manual Draw Entry', 'បញ្ចូលលទ្ធផលដោយដៃ', lang),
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
      resolvedMainRegionId,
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

  const totalNetCollectedKHR = activeOrders.reduce((s, o) => s + o.netTotalKHR, 0);
  const netMarginKHR = totalNetCollectedKHR - settlementSummary.totalSettlementKHR;

  const cellIndexLookup = useMemo(() => {
    const map = new Map<string, number>();
    let idx = 0;
    const cols = selectedSession === 'PM_1630' ? activePmStationIds : (['S1'] as RegionId[]);
    for (const rid of cols) {
      for (const tier of cycleTiers) {
        for (let i = 0; i < tier.count; i++) {
          map.set(`${rid}_${tier.key}_${i}`, idx++);
        }
      }
    }
    return map;
  }, [cycleTiers, selectedSession, activePmStationIds]);

  const getStationDisplayName = (rid: RegionId, idx: number): string => {
    const stored = regionsForm[rid]?.name?.trim();
    if (
      stored &&
      stored !== rid &&
      !stored.startsWith('XSMN · S') &&
      !stored.startsWith('XSMB · S')
    ) {
      return stored;
    }
    if (selectedSession === 'PM_1630') {
      return weekdayStationNames[idx] ?? defaultRegionNames[rid];
    }
    return defaultRegionNames[rid];
  };

  const handleRegionCellChange = (
    regionId: RegionId,
    tierKey: BatchTierKey,
    slotIndex: number,
    expectedDigits: number,
    rawVal: string
  ) => {
    const digitsOnly = rawVal.replace(/\D/g, '').slice(0, expectedDigits);
    setLegacyPostsFallback(null);
    setSourceMeta({ provider: 'Manual Draw Entry', feedStatus: 'MANUAL' });
    setFetchErrorWarning(null);
    setRegionsForm((prev) => {
      const col = prev[regionId] ?? {
        id: regionId,
        name: getStationDisplayName(regionId, PM_STATION_REGIONS.indexOf(regionId)),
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
        const nextMainRegion = res.record.activeMainRegionId ?? 'S1';
        setRegionsForm(nextRegions);
        setActiveMainRegionId(nextMainRegion);
        setPostOverrides({});
        setLegacyPostsFallback(null);
        setSourceMeta(res.record.officialSourceMeta);
        setFetchErrorWarning(res.warning ?? null);
        onSaveWindowResult({
          ...res.record,
          activeMainRegionId: selectedSession === 'PM_1630' ? nextMainRegion : 'S1',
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
              'Official feed unavailable for this date. Edit draw cells directly on the board.',
              'មិនទាន់មានលទ្ធផលផ្លូវការសម្រាប់ថ្ងៃនេះទេ។ សូមបញ្ចូលលេខដោយផ្ទាល់ក្នុងតារាង។',
              lang
            )
        );
      }
    } finally {
      setIsFetchingOfficial(false);
    }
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
      activeMainRegionId: selectedSession === 'PM_1630' ? resolvedMainRegionId : 'S1',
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
    setActiveMainRegionId('S1');
    setPostOverrides({});
    setLegacyPostsFallback(null);
    setSourceMeta(undefined);
    setFetchErrorWarning(null);
    onSaveWindowResult({
      key: getWindowKey(selectedDate, selectedSession),
      date: selectedDate,
      session: selectedSession,
      posts: derivePostsFromRegions(emptyRegions, selectedSession, {}, 'S1'),
      regions: emptyRegions,
      postOverrides: {},
      activeMainRegionId: 'S1',
      status: 'UNENTERED',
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
            ? `Lo ${line.skuTier === 'TIER_3' ? '3D' : '2D'}×${line.loSlotCount ?? (line.skuTier === 'TIER_3' ? loSlot3D : loSlot2D)}`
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
      ? bi('Manual Entry', 'បញ្ចូលដោយដៃ', lang)
      : bi('Waiting Official Feed', 'កំពុងរង់ចាំលទ្ធផល', lang);

  const slipBottomPosts: PostId[] = selectedSession === 'PM_1630' ? ['B', 'C', 'D', 'F', 'I', 'N'] : ['B', 'C', 'D'];
  const mainStationLabel = getStationDisplayName(
    resolvedMainRegionId,
    Math.max(0, activePmStationIds.indexOf(resolvedMainRegionId))
  );

  const handlePrintSlip3Up = () => {
    const prevTarget = document.body.dataset.printTarget;
    document.body.dataset.printTarget = 'slip-3up';
    const cleanup = () => {
      if (prevTarget) {
        document.body.dataset.printTarget = prevTarget;
      } else {
        delete document.body.dataset.printTarget;
      }
      window.removeEventListener('afterprint', cleanup);
    };
    window.addEventListener('afterprint', cleanup);
    window.print();
    window.setTimeout(cleanup, 1500);
  };

  const renderExtractedSlipBody = (compactPrint: boolean = false) => {
    const headerPad = compactPrint ? 'px-2 py-1 text-xs' : 'px-3 py-1.5';
    const rowPad = compactPrint ? 'py-[1px] text-[12px]' : 'py-0.5 text-base';
    const postBadgeSize = compactPrint ? 'text-base py-0.5' : 'text-xl py-1';
    const postAValSize = compactPrint ? 'text-base py-0.5' : 'text-2xl py-1';

    return (
      <div
        className={`overflow-hidden rounded-[4px] border border-[#374151] dark:border-[#3b4554] bg-white dark:bg-[#0F1115] text-[#111827] dark:text-[#F3F4F6] ${
          compactPrint ? 'border-dashed' : ''
        }`}
      >
        {selectedSession === 'PM_1630' ? (
          <>
            <div className={`flex items-center justify-between border-b border-[#374151] dark:border-[#3b4554] bg-[#fafbfc] dark:bg-[#161920] ${headerPad}`}>
              <span className="font-mono-digits font-bold tracking-wider">4:30PM</span>
              <span className="font-mono-digits text-[11px] font-medium text-[#4b5563] dark:text-[#9CA3AF]">
                {mainStationLabel} · {formatDdMmYyyy(selectedDate)}
              </span>
            </div>

            {/* Post A */}
            <div
              onMouseEnter={() => !compactPrint && setHoveredPost('A')}
              onMouseLeave={() => !compactPrint && setHoveredPost((prev) => (prev === 'A' ? null : prev))}
              onClick={() => !compactPrint && setSelectedPost((prev) => (prev === 'A' ? null : 'A'))}
              className={`grid grid-cols-12 border-b border-[#374151] dark:border-[#3b4554] ${
                !compactPrint ? 'cursor-pointer' : ''
              } ${
                !compactPrint && activePostHighlight === 'A'
                  ? 'bg-[#0066cc]/12 dark:bg-[rgba(201,168,106,0.18)]'
                  : ''
              }`}
            >
              <div className={`col-span-4 flex items-center justify-center border-r border-[#374151] dark:border-[#3b4554] font-mono-digits font-bold ${compactPrint ? 'py-1 text-lg' : 'py-2 text-2xl'}`}>
                A
              </div>
              <div className="col-span-8 divide-y divide-[#cbd5e1] dark:divide-[#262B36] text-center font-mono-digits">
                <div className={`font-bold tracking-wider ${postAValSize}`}>
                  {effectivePosts.A.twoDigit || '••'}
                </div>
                <div className={`font-bold tracking-wider ${postAValSize}`}>
                  {effectivePosts.A.threeDigit || '•••'}
                </div>
              </div>
            </div>

            {/* Prize Rows: 200N, 500N, 1,5Tr, 5Tr, 8Tr, 12Tr */}
            {(
              [
                {
                  label: '200N',
                  vals: [
                    regionsForm[resolvedMainRegionId]?.tiers?.tier6?.[0] ?? '',
                    regionsForm[resolvedMainRegionId]?.tiers?.tier6?.[1] ?? '',
                  ],
                  placeholder: '••••',
                },
                {
                  label: '500N',
                  vals: [
                    regionsForm[resolvedMainRegionId]?.tiers?.tier6?.[2] ?? '',
                    regionsForm[resolvedMainRegionId]?.tiers?.tier5?.[0] ?? '',
                  ],
                  placeholder: '••••',
                },
                {
                  label: '1,5Tr',
                  vals: Array.from(
                    { length: 7 },
                    (_, i) => regionsForm[resolvedMainRegionId]?.tiers?.tier4?.[i] ?? ''
                  ),
                  placeholder: '•••••',
                },
                {
                  label: '5Tr',
                  vals: [
                    regionsForm[resolvedMainRegionId]?.tiers?.tier3?.[0] ?? '',
                    regionsForm[resolvedMainRegionId]?.tiers?.tier3?.[1] ?? '',
                  ],
                  placeholder: '•••••',
                },
                {
                  label: '8Tr',
                  vals: [regionsForm[resolvedMainRegionId]?.tiers?.tier2?.[0] ?? ''],
                  placeholder: '•••••',
                },
                {
                  label: '12Tr',
                  vals: [regionsForm[resolvedMainRegionId]?.tiers?.tier1?.[0] ?? ''],
                  placeholder: '•••••',
                },
              ] as const
            ).map((row) => (
              <div
                key={row.label}
                className="grid grid-cols-12 border-b border-[#374151] dark:border-[#3b4554]"
              >
                <div className="col-span-4 flex items-center justify-center border-r border-[#374151] dark:border-[#3b4554] px-2 py-0.5 font-mono-digits text-[11px] font-semibold text-[#374151] dark:text-[#D1D5DB]">
                  {row.label}
                </div>
                <div className="col-span-8 divide-y divide-[#e2e8f0] dark:divide-[#262B36]">
                  {row.vals.map((val, idx) => (
                    <div
                      key={idx}
                      className={`px-2 text-center font-mono-digits font-semibold tracking-wider ${rowPad}`}
                    >
                      {val || row.placeholder}
                    </div>
                  ))}
                </div>
              </div>
            ))}

            {/* Bottom Derived Slip Rows: B, C, D, F, I, N */}
            <div className="divide-y divide-[#374151] dark:divide-[#3b4554]">
              {slipBottomPosts.map((post) => {
                const code = effectivePosts[post];
                const isActive = !compactPrint && activePostHighlight === post;
                const isFin = post === 'F' || post === 'I' || post === 'N';
                const finOrder = post === 'F' ? 1 : post === 'I' ? 2 : post === 'N' ? 3 : 0;
                const hasS4Digits = (regionsForm.S4?.tiers?.tier8?.[0] ?? '').trim().length > 0 ||
                  (regionsForm.S4?.tiers?.tier7?.[0] ?? '').trim().length > 0;
                const noStation =
                  isFin && finOrder >= weekdayStationNames.length && !(finOrder === 3 && hasS4Digits);
                return (
                  <div
                    key={post}
                    onMouseEnter={() => !compactPrint && setHoveredPost(post)}
                    onMouseLeave={() => !compactPrint && setHoveredPost((prev) => (prev === post ? null : prev))}
                    onClick={() => !compactPrint && setSelectedPost((prev) => (prev === post ? null : post))}
                    className={`grid grid-cols-12 transition-colors ${!compactPrint ? 'cursor-pointer' : ''} ${
                      isActive
                        ? 'bg-[#0066cc]/12 dark:bg-[rgba(201,168,106,0.18)]'
                        : isFin
                        ? 'bg-[#fafbfc] dark:bg-[#161920]'
                        : ''
                    }`}
                  >
                    <div className={`col-span-4 flex items-center justify-center border-r border-[#374151] dark:border-[#3b4554] font-mono-digits font-bold ${postBadgeSize}`}>
                      {POST_LABELS[post].short}
                    </div>
                    {noStation ? (
                      <div className="col-span-8 flex flex-col items-center justify-center py-0.5 text-[var(--text-muted)]">
                        <span className={`font-mono-digits font-bold leading-none ${compactPrint ? 'text-sm' : 'text-lg'}`}>
                          {code.twoDigit || '••'}-{code.threeDigit || '•••'}
                        </span>
                        {!compactPrint && (
                          <span className="km-label text-[10px] font-medium leading-tight">
                            {bi('Optional S4 (Col 4)', 'ប៉ុស្តិ៍ទី ៤ បន្ថែម', lang)}
                          </span>
                        )}
                      </div>
                    ) : (
                      <div className={`col-span-8 flex items-center justify-center font-mono-digits font-bold tracking-wider ${postBadgeSize}`}>
                        {code.twoDigit || '••'}-{code.threeDigit || '•••'}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          </>
        ) : (
          /* 6:30 PM Printed Slip Layout (Full 19 -> 1 results, zero scroll) */
          <>
            <div className={`flex items-center justify-between border-b border-[#374151] dark:border-[#3b4554] bg-[#fafbfc] dark:bg-[#161920] ${headerPad}`}>
              <span className="font-mono-digits font-bold tracking-wider">6:30PM</span>
              <span className="font-mono-digits text-[11px] text-[#4b5563] dark:text-[#9CA3AF]">
                XSMB · {formatDdMmYyyy(selectedDate)}
              </span>
            </div>

            {/* Top Block A: 4x 2D (G.7) on left, 3x 3D (G.6) on right */}
            <div
              onMouseEnter={() => !compactPrint && setHoveredPost('A')}
              onMouseLeave={() => !compactPrint && setHoveredPost((prev) => (prev === 'A' ? null : prev))}
              onClick={() => !compactPrint && setSelectedPost((prev) => (prev === 'A' ? null : 'A'))}
              className={`grid grid-cols-12 border-b border-[#374151] dark:border-[#3b4554] ${
                !compactPrint ? 'cursor-pointer' : ''
              } ${
                !compactPrint && activePostHighlight === 'A'
                  ? 'bg-[#0066cc]/12 dark:bg-[rgba(201,168,106,0.18)]'
                  : ''
              }`}
            >
              <div className={`col-span-3 flex items-center justify-center border-r border-[#374151] dark:border-[#3b4554] font-mono-digits font-bold ${compactPrint ? 'text-lg' : 'text-2xl'}`}>
                A
              </div>
              <div className="col-span-9 divide-y divide-[#cbd5e1] dark:divide-[#262B36]">
                {[0, 1, 2, 3].map((rowIdx) => {
                  const val2 = effectivePosts.A.twoDigits?.[rowIdx] ?? (rowIdx === 0 ? effectivePosts.A.twoDigit : '') ?? '';
                  const val3 = rowIdx < 3 ? (effectivePosts.A.threeDigits?.[rowIdx] ?? (rowIdx === 0 ? effectivePosts.A.threeDigit : '') ?? '') : '';
                  return (
                    <div
                      key={rowIdx}
                      className={`grid grid-cols-2 divide-x divide-[#cbd5e1] dark:divide-[#262B36] font-mono-digits font-bold ${
                        compactPrint ? 'text-sm' : 'text-lg'
                      }`}
                    >
                      <div className="py-0.5 text-center">{val2 || '••'}</div>
                      <div className="py-0.5 text-center">{rowIdx < 3 ? (val3 || '•••') : ''}</div>
                    </div>
                  );
                })}
              </div>
            </div>

            {/* B, C, D rows */}
            <div className="divide-y divide-[#374151] dark:divide-[#3b4554] border-b border-[#374151] dark:border-[#3b4554]">
              {slipBottomPosts.map((post) => {
                const code = effectivePosts[post];
                const isActive = !compactPrint && activePostHighlight === post;
                return (
                  <div
                    key={post}
                    onMouseEnter={() => !compactPrint && setHoveredPost(post)}
                    onMouseLeave={() => !compactPrint && setHoveredPost((prev) => (prev === post ? null : prev))}
                    onClick={() => !compactPrint && setSelectedPost((prev) => (prev === post ? null : post))}
                    className={`grid grid-cols-12 transition-colors ${!compactPrint ? 'cursor-pointer' : ''} ${
                      isActive ? 'bg-[#0066cc]/12 dark:bg-[rgba(201,168,106,0.18)]' : ''
                    }`}
                  >
                    <div className={`col-span-3 flex items-center justify-center border-r border-[#374151] dark:border-[#3b4554] font-mono-digits font-bold ${compactPrint ? 'py-0.5 text-base' : 'py-0.5 text-xl'}`}>
                      {post}
                    </div>
                    <div className={`col-span-9 grid grid-cols-2 divide-x divide-[#cbd5e1] dark:divide-[#262B36] font-mono-digits font-bold tracking-wider ${compactPrint ? 'text-sm' : 'text-lg'}`}>
                      <span className="py-0.5 text-center">{code.twoDigit || '••'}</span>
                      <span className="py-0.5 text-center">{code.threeDigit || '•••'}</span>
                    </div>
                  </div>
                );
              })}
            </div>

            {/* Descending 19 -> 1 sequence rows (all rows visible, no scrollbox) */}
            <div className="divide-y divide-[#cbd5e1] dark:divide-[#262B36]">
              {EV_SEQUENCE_SLOTS.map((slot) => {
                const val = regionsForm.S1?.tiers?.[slot.tierKey]?.[slot.slotIndex] ?? '';
                return (
                  <div key={slot.sequenceNumber} className={`grid grid-cols-12 items-center ${compactPrint ? 'text-[11px]' : 'text-sm'}`}>
                    <div className="col-span-3 flex items-center justify-between border-r border-[#374151] dark:border-[#3b4554] px-1.5 py-[1px] text-[10px] text-[#6b7280] dark:text-[#8B93A1]">
                      <span>{slot.tierLabel}</span>
                      <span className="font-mono-digits font-semibold text-[#111827] dark:text-[#F3F4F6]">
                        {slot.sequenceNumber}
                      </span>
                    </div>
                    <div className={`col-span-9 px-2 text-center font-mono-digits font-semibold tracking-wider ${compactPrint ? 'py-[1px] text-xs' : 'py-0.5 text-base'}`}>
                      {val || '•'.repeat(slot.digits)}
                    </div>
                  </div>
                );
              })}
            </div>
          </>
        )}
      </div>
    );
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
              {windowResult?.fetchedAt ? ` · ${formatTimeShort(windowResult.fetchedAt, lang)}` : ''}
              {windowResult?.sourceLabel ? ` · ${windowResult.sourceLabel}` : ''}
            </p>
            {liveStatus.phase !== 'idle' && (
              <p
                role="status"
                aria-live="polite"
                className="km-label mt-1.5 inline-flex flex-wrap items-center gap-2 rounded-[6px] border border-[#1F8F7A]/35 bg-[#1F8F7A]/10 px-2.5 py-1 text-xs font-semibold text-[#1F8F7A] dark:text-[#34D399]"
              >
                <span
                  aria-hidden="true"
                  className={`h-2 w-2 rounded-full bg-current ${liveStatus.phase === 'complete' ? '' : 'animate-pulse'}`}
                />
                {liveStatus.phase === 'complete'
                  ? bi('Draw complete — review, then Confirm & Settle', 'ការចាប់ឆ្នោតចប់ហើយ — ពិនិត្យ រួចបញ្ជាក់', lang)
                  : liveStatus.phase === 'waiting'
                    ? bi('LIVE · waiting for the first numbers…', 'ផ្សាយផ្ទាល់ · កំពុងរង់ចាំលេខដំបូង…', lang)
                    : bi(
                        `LIVE · ${liveStatus.filled}/${liveStatus.total} numbers · updates every 20s`,
                        `ផ្សាយផ្ទាល់ · ${liveStatus.filled}/${liveStatus.total} លេខ · ធ្វើបច្ចុប្បន្នភាពរៀងរាល់ ២០វិ`,
                        lang
                      )}
                {liveStatus.updatedAt ? (
                  <span className="font-mono-digits font-normal opacity-80">
                    {formatTimeShort(liveStatus.updatedAt, lang)}
                  </span>
                ) : null}
              </p>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              disabled={isFetchingOfficial}
              onClick={() => void handleFetchOfficialResults(false)}
              title={bi(
                'Fetch live official XSMN (4:30 PM) / XSMB (6:30 PM) results',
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
              {
                id: 'GRID',
                label: selectedSession === 'PM_1630'
                  ? bi('Official XSMN', 'តារាង XSMN', lang)
                  : bi('Official XSMB', 'តារាង XSMB', lang),
              },
              { id: 'POSTS', label: bi('Result Slip', 'ក្រដាសលទ្ធផល', lang) },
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

      {/* Split Workspace: Left Official Draw Table (3-4 Station XSMN / XSMB) | Right Printed Slip + Lo Pool */}
      <div className="grid grid-cols-1 gap-4 md:grid-cols-12">
        <section
          className={`md:col-span-7 space-y-4 ${
            mobileTab === 'GRID' ? 'block' : 'hidden md:block'
          }`}
        >
          <div className="ledger-card rounded-[6px] border border-[#dce1e8] dark:border-[#262B36] bg-white dark:bg-[#161920] p-4 sm:p-5">
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#edf0f5] dark:border-[#262B36] pb-3">
              <div>
                <h3 className="apple-display km-label text-sm font-semibold text-[#111827] dark:text-[#F3F4F6]">
                  {selectedSession === 'PM_1630'
                    ? bi('Official XSMN Multi-Province Board (4:30 PM)', 'តារាងលទ្ធផលផ្លូវការ XSMN (ម៉ោង ៤:៣០)', lang)
                    : bi('Official XSMB Draw Board (6:30 PM)', 'តារាងលទ្ធផលផ្លូវការ XSMB (ម៉ោង ៦:៣០)', lang)}
                </h3>
                <p className="km-label text-[11px] text-[#6b7280] dark:text-[#8B93A1]">
                  {selectedSession === 'PM_1630'
                    ? bi(
                        `Posts A, B, C, D, F, I, N · Lo (${loSlot2D}× 2D / ${loSlot3D}× 3D) · Main: ${mainStationLabel}`,
                        `ប៉ុស្តិ៍ A, B, C, D, F, I, N · ឡូ (${loSlot2D}× 2D / ${loSlot3D}× 3D) · ប៉ុស្តិ៍មេ៖ ${mainStationLabel}`,
                        lang
                      )
                    : bi(
                        `Posts A, B, C, D only (No F/I/N) · Lo S1 (${loSlot2D}× 2D / ${loSlot3D}× 3D)`,
                        `ប៉ុស្តិ៍ A, B, C, D ប៉ុណ្ណោះ (គ្មាន F/I/N) · ឡូ S1 (${loSlot2D}× 2D / ${loSlot3D}× 3D)`,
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
                    onClick={() => setDrawBoardView('OFFICIAL')}
                    className={`km-label h-7 rounded-[4px] px-2.5 ${
                      drawBoardView === 'OFFICIAL'
                        ? 'bg-[#b91c1c] text-white dark:bg-[rgba(201,168,106,0.16)] dark:text-[#C9A86A]'
                        : 'text-[#4b5563] dark:text-[#8B93A1]'
                    }`}
                  >
                    {selectedSession === 'PM_1630'
                      ? bi('XSMN Table', 'តារាង ៣–៤ ខេត្ត', lang)
                      : bi('XSMB Table', 'តារាង XSMB', lang)}
                  </button>
                  <button
                    type="button"
                    onClick={() => setDrawBoardView('GRID')}
                    className={`km-label h-7 rounded-[4px] px-2.5 ${
                      drawBoardView === 'GRID'
                        ? 'bg-[#0066cc] text-white dark:bg-[rgba(201,168,106,0.16)] dark:text-[#C9A86A]'
                        : 'text-[#4b5563] dark:text-[#8B93A1]'
                    }`}
                  >
                    {bi('S1 Sequence', 'តារាងតាមលំដាប់', lang)}
                  </button>
                </div>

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
              </div>
            </div>

            {drawBoardView === 'OFFICIAL' && selectedSession === 'PM_1630' ? (
              /* Official Red-Bordered Multi-Column XSMN Table (3 or 4 provinces) */
              <div className="mt-3 overflow-x-auto">
                <div className="min-w-[540px] overflow-hidden rounded-[6px] border-2 border-[#b91c1c] dark:border-[#991b1b] bg-white dark:bg-[#0F1115]">
                  <div className="flex flex-wrap items-center justify-between gap-2 bg-[#b91c1c] px-3 py-2 text-white">
                    <span className="font-semibold tracking-wide text-sm uppercase">
                      KẾT QUẢ XỔ SỐ MIỀN NAM — {formatDdMmYyyy(selectedDate)}
                    </span>
                    <span className="font-mono-digits text-xs opacity-90">
                      {VN_WEEKDAYS[drawDow]} · {activePmStationIds.length}{' '}
                      {bi('Stations', 'ប៉ុស្តិ៍ខេត្ត', lang)}
                    </span>
                  </div>

                  <table className="w-full border-collapse text-center">
                    <thead>
                      <tr className="border-b border-[#fca5a5] dark:border-[#4b2323] bg-[#fef2f2] dark:bg-[#191519]">
                        <th className="w-28 border-r border-[#fca5a5] dark:border-[#4b2323] px-2 py-2 text-xs font-semibold text-[#991b1b] dark:text-[#fca5a5]">
                          {VN_WEEKDAYS[drawDow]}
                          <div className="font-mono-digits text-[10px] font-normal opacity-80">
                            {formatDdMmYyyy(selectedDate)}
                          </div>
                        </th>
                        {activePmStationIds.map((rid, colIdx) => {
                          const stationName = getStationDisplayName(rid, colIdx);
                          const isMain = rid === resolvedMainRegionId;
                          return (
                            <th
                              key={rid}
                              className={`border-r last:border-r-0 border-[#fca5a5] dark:border-[#4b2323] px-2 py-1.5 ${
                                isMain ? 'bg-[#fee2e2]/70 dark:bg-[#2a1719]' : ''
                              }`}
                            >
                              <div className="flex flex-col items-center gap-1">
                                <input
                                  type="text"
                                  value={stationName}
                                  onChange={(e) => handleRegionNameChange(rid, e.target.value)}
                                  aria-label={`Station ${rid} name`}
                                  className="w-full bg-transparent text-center text-sm font-semibold text-[#111827] dark:text-[#F3F4F6] focus:outline-none"
                                />
                                <button
                                  type="button"
                                  onClick={() => setActiveMainRegionId(rid)}
                                  className={`rounded-[4px] px-1.5 py-0.5 font-mono-digits text-[10px] font-semibold transition-colors ${
                                    isMain
                                      ? 'bg-[#b91c1c] text-white'
                                      : 'border border-[#fca5a5] dark:border-[#4b2323] text-[#7f1d1d] dark:text-[#fca5a5] hover:bg-[#b91c1c]/10'
                                  }`}
                                >
                                  {isMain
                                    ? `${rid} · ${bi('Main (A–D)', 'មេ (A–D)', lang)}`
                                    : `${rid} · ${bi('Set Main', 'ដាក់ជាមេ', lang)}`}
                                </button>
                              </div>
                            </th>
                          );
                        })}
                      </tr>
                    </thead>

                    <tbody className="divide-y divide-[#e5e7eb] dark:divide-[#262B36]">
                      {OFFICIAL_PM_ROW_SPEC.map((row) => {
                        const isTopOrSpecial =
                          row.tierKey === 'tier8' || row.tierKey === 'primary';
                        return (
                          <tr
                            key={row.tierKey}
                            className={
                              isTopOrSpecial
                                ? 'bg-[#fff7f7] dark:bg-[#1a161a]'
                                : 'bg-white dark:bg-[#0F1115]'
                            }
                          >
                            <td className="border-r border-[#fca5a5] dark:border-[#4b2323] px-2 py-1.5 text-left align-middle">
                              <div className="text-xs font-semibold text-[#374151] dark:text-[#E5E7EB]">
                                {row.vnLabel}
                              </div>
                              <div className="km-label text-[10px] text-[#6b7280] dark:text-[#9CA3AF]">
                                {row.kmLabel} · {row.digits}D
                              </div>
                            </td>

                            {activePmStationIds.map((rid) => {
                              const vals = regionsForm[rid]?.tiers?.[row.tierKey] ?? [];
                              const isMainCol = rid === resolvedMainRegionId;
                              return (
                                <td
                                  key={`${rid}_${row.tierKey}`}
                                  className={`border-r last:border-r-0 border-[#e5e7eb] dark:border-[#262B36] px-1.5 py-1 align-middle ${
                                    isMainCol ? 'bg-[#fef2f2]/40 dark:bg-[#1c1619]/40' : ''
                                  }`}
                                >
                                  <div className="flex flex-col items-center gap-0.5">
                                    {Array.from({ length: row.count }, (_, slotIdx) => {
                                      const val = vals[slotIdx] ?? '';
                                      const flatIdx = cellIndexLookup.get(`${rid}_${row.tierKey}_${slotIdx}`);
                                      const sourcePosts = getSourcePostsForCell(
                                        selectedSession,
                                        row.tierKey,
                                        slotIdx,
                                        rid,
                                        resolvedMainRegionId
                                      );
                                      const postMatched =
                                        activePostHighlight !== null &&
                                        sourcePosts.includes(activePostHighlight);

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
                                          maxLength={row.digits}
                                          value={val}
                                          onChange={(e) =>
                                            handleRegionCellChange(
                                              rid,
                                              row.tierKey,
                                              slotIdx,
                                              row.digits,
                                              e.target.value
                                            )
                                          }
                                          placeholder={'•'.repeat(row.digits)}
                                          aria-label={`${rid} ${row.vnLabel} slot ${slotIdx + 1}`}
                                          className={`font-mono-digits w-full rounded-[4px] px-1 text-center tracking-wider focus:outline-none ${
                                            isTopOrSpecial
                                              ? 'h-9 text-2xl font-bold text-[#b91c1c] dark:text-[#f87171]'
                                              : 'h-6 text-base font-semibold text-[#111827] dark:text-[#F3F4F6]'
                                          } ${
                                            postMatched
                                              ? 'bg-[#0066cc]/15 ring-1 ring-[#0066cc] dark:bg-[rgba(201,168,106,0.22)] dark:ring-[#C9A86A]'
                                              : 'bg-transparent focus:bg-[#eef5ff] dark:focus:bg-[#1E232D]'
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
              </div>
            ) : drawBoardView === 'OFFICIAL' && selectedSession === 'EV_1830' ? (
              /* Official Red-Bordered XSMB Northern Board (6:30 PM) */
              <div className="mt-3 overflow-x-auto">
                <div className="min-w-[460px] overflow-hidden rounded-[6px] border-2 border-[#b91c1c] dark:border-[#991b1b] bg-white dark:bg-[#0F1115]">
                  <div className="flex flex-wrap items-center justify-between gap-2 bg-[#b91c1c] px-3 py-2 text-white">
                    <span className="font-semibold tracking-wide text-sm uppercase">
                      KẾT QUẢ XỔ SỐ MIỀN BẮC — {formatDdMmYyyy(selectedDate)}
                    </span>
                    <span className="font-mono-digits text-xs opacity-90">
                      {VN_WEEKDAYS[drawDow]} · S1 (27× 2D / 23× 3D)
                    </span>
                  </div>

                  <table className="w-full border-collapse text-center">
                    <tbody className="divide-y divide-[#e5e7eb] dark:divide-[#262B36]">
                      {OFFICIAL_EV_ROW_SPEC.map((row) => {
                        const vals = regionsForm.S1?.tiers?.[row.tierKey] ?? [];
                        const isSpecial = row.tierKey === 'primary';
                        return (
                          <tr
                            key={row.tierKey}
                            className={
                              isSpecial || row.tierKey === 'tier7'
                                ? 'bg-[#fff7f7] dark:bg-[#1a161a]'
                                : 'bg-white dark:bg-[#0F1115]'
                            }
                          >
                            <td className="w-28 border-r border-[#fca5a5] dark:border-[#4b2323] px-2 py-1.5 text-left align-middle">
                              <div className="text-xs font-semibold text-[#374151] dark:text-[#E5E7EB]">
                                {row.vnLabel}
                              </div>
                              <div className="km-label text-[10px] text-[#6b7280] dark:text-[#9CA3AF]">
                                {row.kmLabel} · {row.digits}D×{row.count}
                              </div>
                            </td>
                            <td className="px-2 py-1.5">
                              <div className={`grid gap-1.5 ${row.gridCols}`}>
                                {Array.from({ length: row.count }, (_, slotIdx) => {
                                  const val = vals[slotIdx] ?? '';
                                  const flatIdx = cellIndexLookup.get(`S1_${row.tierKey}_${slotIdx}`);
                                  const sourcePosts = getSourcePostsForCell(
                                    selectedSession,
                                    row.tierKey,
                                    slotIdx,
                                    'S1',
                                    'S1'
                                  );
                                  const postMatched =
                                    activePostHighlight !== null &&
                                    sourcePosts.includes(activePostHighlight);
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
                                      maxLength={row.digits}
                                      value={val}
                                      onChange={(e) =>
                                        handleRegionCellChange(
                                          'S1',
                                          row.tierKey,
                                          slotIdx,
                                          row.digits,
                                          e.target.value
                                        )
                                      }
                                      placeholder={'•'.repeat(row.digits)}
                                      aria-label={`S1 ${row.vnLabel} slot ${slotIdx + 1}`}
                                      className={`font-mono-digits w-full rounded-[4px] border px-1.5 text-center tracking-wider focus:outline-none ${
                                        isSpecial
                                          ? 'h-9 text-2xl font-bold text-[#b91c1c] dark:text-[#f87171]'
                                          : row.tierKey === 'tier7'
                                          ? 'h-8 text-xl font-bold text-[#b91c1c] dark:text-[#f87171]'
                                          : 'h-8 text-base font-semibold text-[#111827] dark:text-[#F3F4F6]'
                                      } ${
                                        postMatched
                                          ? 'border-[#0066cc] bg-[#0066cc]/15 dark:border-[#C9A86A] dark:bg-[rgba(201,168,106,0.22)]'
                                          : 'border-[#e5e7eb] dark:border-[#262B36] bg-[#fafbfc] dark:bg-[#161920] focus:border-[#0071e3] dark:focus:border-[#C9A86A]'
                                      }`}
                                    />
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
              </div>
            ) : (
              /* Main Station Flat Tier Sequence Grid */
              <div className="mt-3 overflow-x-auto">
                <table className="w-full min-w-[360px] border-collapse text-left text-xs">
                  <thead>
                    <tr className="border-b border-[#dce1e8] dark:border-[#262B36] text-[11px] font-semibold uppercase tracking-wider text-[#6b7280] dark:text-[#8B93A1]">
                      <th className="py-2 pr-2 w-32">{bi('Tier', 'កម្រិតរង្វាន់', lang)}</th>
                      <th className="py-2 px-1.5">
                        {getStationDisplayName(
                          resolvedMainRegionId,
                          Math.max(0, activePmStationIds.indexOf(resolvedMainRegionId))
                        )}{' '}
                        ({resolvedMainRegionId})
                      </th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#edf0f5] dark:divide-[#262B36]">
                    {cycleTiers.map((tier) => {
                      const isPrimaryOrTop =
                        tier.key === 'primary' ||
                        tier.key === 'tier8' ||
                        (selectedSession === 'EV_1830' && tier.key === 'tier7');
                      const colVals = regionsForm[resolvedMainRegionId]?.tiers?.[tier.key] ?? [];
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
                                const sourcePosts = getSourcePostsForCell(
                                  selectedSession,
                                  tier.key,
                                  slotIdx,
                                  resolvedMainRegionId,
                                  resolvedMainRegionId
                                );
                                const postMatched =
                                  activePostHighlight !== null &&
                                  sourcePosts.includes(activePostHighlight);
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
                                      type="text"
                                      inputMode="numeric"
                                      maxLength={tier.digits}
                                      value={val}
                                      onChange={(e) =>
                                        handleRegionCellChange(
                                          resolvedMainRegionId,
                                          tier.key,
                                          slotIdx,
                                          tier.digits,
                                          e.target.value
                                        )
                                      }
                                      placeholder={evSeqNum ? `#${evSeqNum}` : '•'.repeat(tier.digits)}
                                      aria-label={`${resolvedMainRegionId} ${tier.label} slot ${slotIdx + 1}`}
                                      className={`font-mono-digits h-9 w-full rounded-[5px] border px-1.5 text-center text-base font-medium tracking-wider transition-colors focus:outline-none ${
                                        postMatched
                                          ? 'border-[#0066cc] dark:border-[#C9A86A] bg-[#0066cc]/15 dark:bg-[rgba(201,168,106,0.22)] text-[#0066cc] dark:text-[#F3F4F6]'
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
        </section>

        {/* Right Column: Compact Printed Slip Extracted from Official Results + Overrides + Lo Pool */}
        <div
          className={`md:col-span-5 space-y-4 ${
            mobileTab === 'POSTS' ? 'block' : 'hidden md:block'
          }`}
        >
          {/* Extracted Slip Card (Top of Right Column: A-D + F, I, N on 4:30 PM) */}
          <section className="ledger-card rounded-[6px] border border-[#dce1e8] dark:border-[#262B36] bg-white dark:bg-[#161920] p-4 sm:p-5">
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#edf0f5] dark:border-[#262B36] pb-3">
              <div>
                <h3 className="apple-display km-label text-sm font-semibold text-[#111827] dark:text-[#F3F4F6]">
                  {bi('Extracted Result Slip', 'ក្រដាសលទ្ធផលដកស្រង់ពីផ្លូវការ', lang)}
                </h3>
                <p className="km-label text-[11px] text-[#6b7280] dark:text-[#8B93A1]">
                  {selectedSession === 'PM_1630'
                    ? bi(
                        `Posts A, B, C, D, F, I, N · Main: ${mainStationLabel}`,
                        `ប៉ុស្តិ៍ A, B, C, D, F, I, N · មេ៖ ${mainStationLabel}`,
                        lang
                      )
                    : bi(
                        '6:30 PM (XSMB): Posts A, B, C, D only (No F/I/N)',
                        'ម៉ោង ៦:៣០ (XSMB)៖ ប៉ុស្តិ៍ A, B, C, D ប៉ុណ្ណោះ (គ្មាន F/I/N)',
                        lang
                      )}
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-1.5">
                <button
                  type="button"
                  onClick={handlePrintSlip3Up}
                  title={bi('Print 3 slips on 1 A4 page', 'បោះពុម្ពក្រដាសលទ្ធផល ៣ សន្លឹកលើក្រដាស A4 មួយ', lang)}
                  className="apple-btn-press inline-flex h-7 items-center gap-1 rounded-[5px] border border-[#dce1e8] dark:border-[#262B36] bg-[#fafbfc] dark:bg-[#1E232D] px-2 text-xs font-medium text-[#374151] dark:text-[#D1D5DB] hover:border-[#0066cc] dark:hover:border-[#C9A86A]"
                >
                  <Printer className="h-3 w-3" />
                  <span>{bi('3-Up A4', 'ព្រីន ៣/A4', lang)}</span>
                </button>
                <button
                  type="button"
                  onClick={() => setShowPostOverrides((v) => !v)}
                  aria-expanded={showPostOverrides}
                  className={`apple-btn-press inline-flex h-7 items-center gap-1 rounded-[5px] border px-2 text-xs font-medium ${
                    showPostOverrides || Object.keys(postOverrides).length > 0
                      ? 'border-[#0066cc] dark:border-[#C9A86A] bg-[#0066cc]/10 text-[#0066cc] dark:text-[#C9A86A]'
                      : 'border-[#dce1e8] dark:border-[#262B36] bg-[#fafbfc] dark:bg-[#1E232D] text-[#374151] dark:text-[#D1D5DB]'
                  }`}
                >
                  <SlidersHorizontal className="h-3 w-3" />
                  <span>{bi('Override Posts', 'កែប៉ុស្តិ៍ដោយដៃ', lang)}</span>
                </button>
              </div>
            </div>

            {/* Printed Slip Layout (4:30PM or 6:30PM) */}
            <div className="mt-3">
              {renderExtractedSlipBody(false)}
            </div>

            {/* Hidden 3-Up A4 Print Container (renders 3 identical slips side-by-side on A4) */}
            <div id="printable-slip-3up" className="hidden" aria-hidden="true">
              {[0, 1, 2].map((copyIdx) => (
                <div key={copyIdx} className="break-inside-avoid">
                  {renderExtractedSlipBody(true)}
                </div>
              ))}
            </div>

            {/* Inline Post Override Controls (when toggled or overridden) */}
            {(showPostOverrides || Object.keys(postOverrides).length > 0) && (
              <div className="mt-3 space-y-2 border-t border-[#edf0f5] dark:border-[#262B36] pt-3">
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

                  return (
                    <div
                      key={post}
                      onMouseEnter={() => setHoveredPost(post)}
                      onMouseLeave={() => setHoveredPost((prev) => (prev === post ? null : prev))}
                      className={`flex flex-wrap items-center justify-between gap-2 rounded-[6px] border px-2.5 py-1.5 transition-colors ${
                        isPostActive
                          ? 'border-[#0066cc] dark:border-[#C9A86A] bg-[#0066cc]/8 dark:bg-[rgba(201,168,106,0.1)]'
                          : 'border-[#dce1e8] dark:border-[#262B36] bg-[#f4f6f9] dark:bg-[#1E232D]'
                      }`}
                    >
                      <div className="min-w-0 flex-1">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <button
                            type="button"
                            onClick={() => setSelectedPost((prev) => (prev === post ? null : post))}
                            aria-pressed={selectedPost === post}
                            className={`km-label inline-flex h-6 min-w-[1.5rem] px-1.5 items-center justify-center rounded-[4px] text-xs font-medium ${
                              isPostActive
                                ? 'bg-[#0066cc] text-white dark:bg-[#C9A86A] dark:text-[#0F1115]'
                                : 'bg-[#0066cc]/15 text-[#0066cc] dark:bg-[rgba(201,168,106,0.16)] dark:text-[#C9A86A]'
                            }`}
                          >
                            {POST_LABELS[post].short}
                          </button>
                          <span className="text-[11px] text-[#6b7280] dark:text-[#8B93A1]">
                            {getPostDerivationHint(selectedSession, post)}
                          </span>
                          {isOverridden && (
                            <button
                              type="button"
                              onClick={() => handleClearPostOverride(post)}
                              className="rounded-[4px] border border-[#D97706]/50 bg-[#D97706]/15 px-1.5 py-0.5 text-[10px] font-semibold text-[#D97706]"
                            >
                              Reset ×
                            </button>
                          )}
                        </div>
                      </div>

                      <div className="flex items-center gap-1.5">
                        <label htmlFor={`res-${post}-2d`} className="text-[11px] font-medium text-[#6b7280] dark:text-[#8B93A1]">
                          2D
                        </label>
                        <input
                          id={`res-${post}-2d`}
                          type="text"
                          inputMode={isMultiPostA ? 'text' : 'numeric'}
                          maxLength={isMultiPostA ? 24 : 2}
                          value={display2D}
                          onChange={(e) => handlePostOverrideChange(post, 'twoDigit', e.target.value)}
                          placeholder={isMultiPostA ? '41 42 43 44' : '00'}
                          className={`font-mono-digits h-8 rounded-[5px] border border-[#cbd5e1] dark:border-[#262B36] bg-white dark:bg-[#0F1115] text-center font-medium text-[#111827] dark:text-[#F3F4F6] focus:border-[#0071e3] dark:focus:border-[#C9A86A] focus:outline-none ${
                            isMultiPostA ? 'w-24 text-xs px-1.5' : 'w-11 text-sm'
                          }`}
                        />
                        <label htmlFor={`res-${post}-3d`} className="text-[11px] font-medium text-[#6b7280] dark:text-[#8B93A1]">
                          3D
                        </label>
                        <input
                          id={`res-${post}-3d`}
                          type="text"
                          inputMode={isMultiPostA ? 'text' : 'numeric'}
                          maxLength={isMultiPostA ? 24 : 3}
                          value={display3D}
                          onChange={(e) => handlePostOverrideChange(post, 'threeDigit', e.target.value)}
                          placeholder={isMultiPostA ? '101 202 303' : '000'}
                          className={`font-mono-digits h-8 rounded-[5px] border border-[#cbd5e1] dark:border-[#262B36] bg-white dark:bg-[#0F1115] text-center font-medium text-[#111827] dark:text-[#F3F4F6] focus:border-[#0071e3] dark:focus:border-[#C9A86A] focus:outline-none ${
                            isMultiPostA ? 'w-24 text-xs px-1.5' : 'w-13 text-sm'
                          }`}
                        />
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </section>
        </div>
      </div>

      {/* Pre-Settlement Number Comparison + Buyer Pre-Settlement + Matched Tickets */}
      <div className={`space-y-4 ${mobileTab === 'SETTLE' ? 'block' : 'hidden md:block'}`}>
        <section className="ledger-card rounded-[6px] border border-[#dce1e8] dark:border-[#262B36] bg-white dark:bg-[#161920] p-4 sm:p-5">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#edf0f5] dark:border-[#262B36] pb-3">
            <div>
              <h3 className="apple-display km-label text-sm font-semibold text-[#111827] dark:text-[#F3F4F6]">
                {bi('Entered Numbers Comparison vs. Results', 'ផ្ទៀងផ្ទាត់លេខដែលបានកត់ត្រា ជាមួយលទ្ធផល', lang)}
              </h3>
              <p className="km-label text-[11px] text-[#6b7280] dark:text-[#8B93A1]">
                {bi(
                  'Compare every active ticket line against current session results before confirming settlement.',
                  'ពិនិត្យលេខសំបុត្រទាំងអស់ធៀបនឹងលទ្ធផលបច្ចុប្បន្ន មុនពេលបញ្ជាក់ការទូទាត់។',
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
                'Enter official draw results above or click Fetch Official Results to scan all Post & Lo tickets for hits.',
                'បញ្ចូលលទ្ធផលផ្លូវការខាងលើ ឬចុច ទាញលទ្ធផលផ្លូវការ ដើម្បីស្វែងរកសំបុត្រត្រូវលេខ។',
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
                                  ? `Lo ${m.skuTier === 'TIER_3' ? '3D' : '2D'}${m.regionId ? `(${m.regionId})` : ''}:${m.matchedNumber}`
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
                "This resets the current session's draw results and changes its status to Unentered. It does not delete tickets or payment records.",
                'សកម្មភាពនេះនឹងសម្អាតលទ្ធផលសម្រាប់វគ្គនេះ ដោយមិនលុបសំបុត្រ ឬការទូទាត់ឡើយ។',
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
