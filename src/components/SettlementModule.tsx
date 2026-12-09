import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  CheckCircle2,
  DownloadCloud,
  Radio,
  RefreshCw,
  RotateCcw,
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
  PostId,
  RegionCycleColumn,
  RegionId,
  SessionId,
  SESSION_CONFIGS,
  WindowReferenceRecord,
} from '../types/pos';
import {
  bi,
  formatKHR,
  formatMoney,
  formatPostBadge,
  formatTimeShort,
  formatUSD,
} from '../utils/formatters';
import { hasRegionReferenceData, resolveEffectivePosts } from '../utils/settlementSelectors';
import {
  computeCustomerSettlementPreviews,
  createEmptyRegions,
  derivePostsFromRegions,
  getDefaultRegionIds,
  getDefaultRegionNames,
  getLoDrawSlotCount,
  getSessionLoRuleConfig,
  getWindowKey,
  settleSession,
} from '../utils/settlementEngine';
import { ExtractedResultSlip, LiveProgressMeta } from './settlement/ExtractedResultSlip';
import { OfficialDrawBoard } from './settlement/OfficialDrawBoard';
import {
  ComparisonRow,
  SettlementComparisonSection,
} from './settlement/SettlementComparisonSection';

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

function getIsoDow(isoDate: string): number {
  const ts = Date.parse(`${isoDate}T12:00:00Z`);
  return Number.isFinite(ts) ? new Date(ts).getUTCDay() : 1;
}

function snapshotSlipValues(
  regions: Partial<Record<RegionId, RegionCycleColumn>>,
  posts: ChannelMatrixMap,
  mainRegion: RegionId,
  sessionPosts: PostId[]
): Map<string, string> {
  const map = new Map<string, string>();
  for (const [rid, col] of Object.entries(regions) as Array<[RegionId, RegionCycleColumn | undefined]>) {
    if (!col) continue;
    for (const [tierKey, arr] of Object.entries(col.tiers)) {
      (arr ?? []).forEach((val, idx) => {
        const clean = val?.trim();
        if (clean) {
          map.set(`region:${rid}:${tierKey}:${idx}`, clean);
          if (rid === mainRegion) {
            map.set(`tier:${tierKey}:${idx}`, clean);
          }
        }
      });
    }
  }
  for (const p of sessionPosts) {
    const code = posts[p];
    if (code?.twoDigit?.trim()) map.set(`post:${p}:2d`, code.twoDigit.trim());
    if (code?.threeDigit?.trim()) map.set(`post:${p}:3d`, code.threeDigit.trim());
  }
  return map;
}

function formatRevealLabel(key: string, value: string): string {
  if (key.startsWith('post:')) {
    const [, post, dim] = key.split(':');
    return `${post} (${dim.toUpperCase()}): ${value}`;
  }
  if (key.startsWith('region:')) {
    const [, rid, tierKey] = key.split(':');
    const label = tierKey === 'primary' ? 'ĐB' : `G.${tierKey.replace('tier', '')}`;
    return `${rid} ${label}: ${value}`;
  }
  if (key.startsWith('tier:')) {
    const [, tierKey] = key.split(':');
    const label = tierKey === 'primary' ? 'ĐB' : `G.${tierKey.replace('tier', '')}`;
    return `${label}: ${value}`;
  }
  return value;
}

const LIVE_POLL_INTERVAL_MS = 4000;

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
  const [liveWatchManual, setLiveWatchManual] = useState(false);
  const [liveStatus, setLiveStatus] = useState<LiveProgressMeta>({
    phase: 'idle',
    filled: 0,
    total: 0,
    updatedAt: null,
    latestLabel: null,
  });
  const [recentlyRevealedKeys, setRecentlyRevealedKeys] = useState<Set<string>>(() => new Set());

  const [showPostOverrides, setShowPostOverrides] = useState(false);
  const [hoveredPost, setHoveredPost] = useState<PostId | null>(null);
  const [selectedPost, setSelectedPost] = useState<PostId | null>(null);
  const [mobileTab, setMobileTab] = useState<MobileTab>('POSTS');
  const [showResetConfirm, setShowResetConfirm] = useState(false);
  const [compareSearch, setCompareSearch] = useState('');

  const activePostHighlight = hoveredPost ?? selectedPost;
  const prevSlipSnapshotRef = useRef<Map<string, string>>(new Map());
  const revealClearTimerRef = useRef<number | undefined>(undefined);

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

  // Reset reveal tracking when switching date or session
  useEffect(() => {
    prevSlipSnapshotRef.current = new Map();
    setRecentlyRevealedKeys(new Set());
    setLiveWatchManual(false);
  }, [selectedDate, selectedSession]);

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

  // Detect newly revealed numbers for smooth one-by-one live visual feedback
  useEffect(() => {
    const nextSnap = snapshotSlipValues(
      regionsForm,
      effectivePosts,
      resolvedMainRegionId,
      sessionPosts
    );
    const prevSnap = prevSlipSnapshotRef.current;

    if (prevSnap.size > 0) {
      const newlyRevealed = new Set<string>();
      let latest: string | null = null;
      for (const [k, val] of nextSnap.entries()) {
        if (prevSnap.get(k) !== val) {
          newlyRevealed.add(k);
          latest = formatRevealLabel(k, val);
        }
      }
      if (newlyRevealed.size > 0) {
        setRecentlyRevealedKeys(newlyRevealed);
        if (latest) {
          setLiveStatus((prev) => ({ ...prev, latestLabel: latest }));
        }
        if (revealClearTimerRef.current !== undefined) {
          window.clearTimeout(revealClearTimerRef.current);
        }
        revealClearTimerRef.current = window.setTimeout(() => {
          setRecentlyRevealedKeys(new Set());
        }, 4500);
      }
    }
    prevSlipSnapshotRef.current = nextSnap;
  }, [regionsForm, effectivePosts, resolvedMainRegionId, sessionPosts]);

  useEffect(() => {
    return () => {
      if (revealClearTimerRef.current !== undefined) {
        window.clearTimeout(revealClearTimerRef.current);
      }
    };
  }, []);

  // Fast 4-second live draw polling during draw windows OR when Live Watch is toggled ON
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
    if (windowConfirmed && !liveWatchManual) {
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
      const inDrawWindow = isLiveDrawWindow(selectedDate, selectedSession);
      if (!inDrawWindow && !liveWatchManual) {
        setLiveStatus((prev) => (prev.phase === 'idle' ? prev : { ...prev, phase: 'idle' }));
        timer = window.setTimeout(() => void tick(), 30_000);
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
            status: ctx.windowResult?.status === 'CONFIRMED' ? 'CONFIRMED' : 'DRAFT',
            confirmedAt: ctx.windowResult?.confirmedAt,
          });
        }
        if (res.complete) {
          setLiveStatus((prev) => ({
            ...prev,
            phase: 'complete',
            filled,
            total,
            updatedAt: now,
          }));
          setLiveWatchManual(false);
          return;
        }
        setLiveStatus((prev) => ({
          ...prev,
          phase: 'live',
          filled,
          total,
          updatedAt: now,
        }));
      } else {
        setLiveStatus((prev) => ({
          ...prev,
          phase: prev.filled > 0 ? 'live' : 'waiting',
          updatedAt: now,
        }));
      }

      timer = window.setTimeout(() => void tick(), LIVE_POLL_INTERVAL_MS);
    };

    void tick();
    return () => {
      cancelled = true;
      if (timer !== undefined) window.clearTimeout(timer);
    };
  }, [selectedDate, selectedSession, windowConfirmed, liveWatchManual]);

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
        if (typeof res.parsedCount === 'number' && typeof res.totalSlots === 'number') {
          setLiveStatus((prev) => ({
            ...prev,
            phase: res.complete ? 'complete' : 'live',
            filled: res.parsedCount ?? prev.filled,
            total: res.totalSlots ?? prev.total,
            updatedAt: res.fetchedAt,
          }));
        }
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
              'Official feed unavailable for this date yet. Turn on Live Watch or edit posts manually.',
              'មិនទាន់មានលទ្ធផលផ្លូវការសម្រាប់ថ្ងៃនេះទេ។ សូមបើក Live Watch ឬកែលេខដោយដៃ។',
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
    setLiveStatus({ phase: 'idle', filled: 0, total: 0, updatedAt: null, latestLabel: null });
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

  const comparisonRows = useMemo(() => {
    const matchByLineAndPost = new Map<string, { payoutKHR: number; multiplier: number }>();
    for (const os of settlementSummary.settlements) {
      for (const m of os.matches) {
        const key = `${os.order.id}:${m.lineId}:${m.allocationMode ?? 'CHANNEL'}:${m.post}:${m.matchedNumber}`;
        const prev = matchByLineAndPost.get(key);
        matchByLineAndPost.set(key, {
          payoutKHR: (prev?.payoutKHR ?? 0) + m.settlementKHR,
          multiplier: m.rateFactor,
        });
      }
    }

    const q = compareSearch.trim().toLowerCase();
    const rows: ComparisonRow[] = [];

    for (const order of activeOrders) {
      for (const line of order.lines) {
        const matchedNums: string[] = [];
        let payoutKHR = 0;
        const nearHits: string[] = [];

        for (const num of line.expandedNumbers) {
          if (line.allocationMode === 'LO') {
            const loKey = `${order.id}:${line.id}:LO:LO:${num}`;
            const hit = matchByLineAndPost.get(loKey);
            if (hit) {
              matchedNums.push(num);
              payoutKHR += hit.payoutKHR;
            }
            continue;
          }

          let lineNumMatched = false;
          for (const p of line.posts) {
            if (!sessionPosts.includes(p)) continue;
            const k = `${order.id}:${line.id}:CHANNEL:${p}:${num}`;
            const hit = matchByLineAndPost.get(k);
            if (hit) {
              lineNumMatched = true;
              matchedNums.push(`${num}@${formatPostBadge(p)}`);
              payoutKHR += hit.payoutKHR;
            }
          }

          if (!lineNumMatched && hasAnyDigitsEntered) {
            for (const otherPost of sessionPosts) {
              const ref = effectivePosts[otherPost];
              const targets =
                line.skuTier === 'TIER_3'
                  ? ref.threeDigits && ref.threeDigits.length > 0
                    ? ref.threeDigits
                    : ref.threeDigit
                      ? [ref.threeDigit]
                      : []
                  : ref.twoDigits && ref.twoDigits.length > 0
                    ? ref.twoDigits
                    : ref.twoDigit
                      ? [ref.twoDigit]
                      : [];
              if (!line.posts.includes(otherPost) && targets.includes(num)) {
                nearHits.push(`${bi('Wrong post', 'ខុសប៉ុស្តិ៍', lang)} ${formatPostBadge(otherPost)}:${num}`);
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
  }, [
    activeOrders,
    settlementSummary.settlements,
    sessionPosts,
    effectivePosts,
    hasAnyDigitsEntered,
    compareSearch,
    loSlot2D,
    loSlot3D,
    lang,
  ]);

  const feedStatus = sourceMeta?.feedStatus ?? (hasAnyDigitsEntered ? 'MANUAL' : 'UNAVAILABLE');
  const feedBadgeLabel =
    feedStatus === 'LIVE'
      ? bi('Live Official', 'ផ្សាយផ្ទាល់ផ្លូវការ', lang)
      : feedStatus === 'CACHED'
        ? bi('Official Verified', 'ផ្លូវការ (រក្សាទុក)', lang)
        : feedStatus === 'MANUAL'
          ? bi('Manual Entry', 'បញ្ចូលដោយដៃ', lang)
          : bi('Waiting Official Feed', 'កំពុងរង់ចាំលទ្ធផល', lang);

  const mainStationLabel = getStationDisplayName(
    resolvedMainRegionId,
    Math.max(0, activePmStationIds.indexOf(resolvedMainRegionId))
  );

  const isLiveWatching = liveWatchManual || liveStatus.phase === 'live' || liveStatus.phase === 'waiting';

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

  return (
    <div className="space-y-4">
      {/* Top Toolbar & Status Header */}
      <section className="ledger-card rounded-[6px] border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-4 sm:p-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <h2 className="apple-display km-label text-base font-semibold text-[var(--text-primary)]">
                {bi('Results & Settle', 'លទ្ធផល និងទូទាត់', lang)}
              </h2>
              <span
                className={`status-badge ${
                  isConfirmed
                    ? 'status-badge--success'
                    : isDraft || hasAnyDigitsEntered
                      ? 'status-badge--warning'
                      : ''
                }`}
              >
                {isConfirmed
                  ? bi('Official Verified', 'ផ្លូវការ / បានបញ្ជាក់', lang)
                  : isDraft || hasAnyDigitsEntered
                    ? bi('Live / Draft Preview', 'កំពុងផ្ទៀងផ្ទាត់', lang)
                    : bi('Waiting', 'កំពុងរង់ចាំ', lang)}
              </span>

              <span className="km-label text-[11px] font-medium text-[var(--text-muted)]">
                · {feedBadgeLabel}
              </span>
            </div>
            <p className="mt-1 km-label text-xs text-[var(--text-muted)]">
              {selectedDate} · {lang === 'KM' ? cfg.kmName : cfg.enName} ({cfg.sourceName})
              {windowResult?.fetchedAt ? ` · ${formatTimeShort(windowResult.fetchedAt, lang)}` : ''}
              {windowResult?.sourceLabel ? ` · ${windowResult.sourceLabel}` : ''}
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => setLiveWatchManual((v) => !v)}
              aria-pressed={isLiveWatching}
              title={bi(
                'Auto-check live draw feed every 4 seconds so numbers appear one by one',
                'ពិនិត្យលទ្ធផលផ្សាយផ្ទាល់រៀងរាល់ ៤ វិនាទី ដើម្បីបង្ហាញលេខម្តងមួយៗ',
                lang
              )}
              className={`apple-btn-press km-label h-9 inline-flex items-center gap-1.5 rounded-[8px] border px-3 text-xs font-semibold ${
                isLiveWatching
                  ? 'border-[var(--status-success-border)] bg-[var(--status-success-bg)] text-[var(--status-success-fg)]'
                  : 'border-[var(--border-hairline)] bg-[var(--bg-subtle)] text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
              }`}
            >
              <Radio
                className={`h-3.5 w-3.5 ${isLiveWatching ? 'animate-pulse' : ''}`}
                aria-hidden="true"
              />
              <span>
                {isLiveWatching
                  ? bi('Live Watch: ON (4s)', 'តាមដានផ្ទាល់៖ បើក (៤វិ)', lang)
                  : bi('Live Watch', 'តាមដានផ្ទាល់', lang)}
              </span>
            </button>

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
              <DownloadCloud className="h-3.5 w-3.5" aria-hidden="true" />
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
              title={bi('Force refresh official results', 'ទាញលទ្ធផលថ្មីឡើងវិញ', lang)}
              className="apple-btn-press h-9 inline-flex items-center gap-1 rounded-[8px] border border-[var(--border-hairline)] bg-[var(--bg-subtle)] px-2.5 text-xs font-semibold text-[var(--text-secondary)] hover:text-[var(--text-primary)] disabled:opacity-60"
            >
              <RefreshCw
                className={`h-3.5 w-3.5 ${isFetchingOfficial ? 'animate-spin' : ''}`}
                aria-hidden="true"
              />
              <span className="sr-only sm:not-sr-only">{bi('Refresh', 'ផ្ទុកឡើងវិញ', lang)}</span>
            </button>

            <button
              type="button"
              disabled={!hasAnyDigitsEntered}
              onClick={handleConfirmAndSettle}
              className="apple-btn-primary km-label h-9 inline-flex items-center gap-1.5 px-3.5 text-xs font-semibold disabled:bg-[var(--surface-inset)] disabled:text-[var(--text-muted)]"
            >
              <CheckCircle2 className="h-3.5 w-3.5" aria-hidden="true" />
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
                className="apple-btn-press km-label h-9 inline-flex items-center gap-1 rounded-[8px] border border-[var(--border-hairline)] bg-[var(--bg-subtle)] px-3 text-xs font-semibold text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
              >
                <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
                <span>{bi('Clear', 'សម្អាត', lang)}</span>
              </button>
            )}
          </div>
        </div>

        {fetchErrorWarning && (
          <div
            role="status"
            className="mt-3 flex items-start gap-2 rounded-[8px] border border-[var(--status-warning-border)] bg-[var(--status-warning-bg)] px-3 py-2 text-xs text-[var(--status-warning-fg)]"
          >
            <AlertCircle className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden="true" />
            <span className="km-label">{fetchErrorWarning}</span>
          </div>
        )}

        {/* Mobile Tab Switcher (< md): Official Board | Result Slip | Winners & Settle */}
        <div className="mt-3 grid grid-cols-3 gap-1 rounded-[10px] border border-[var(--border-hairline)] bg-[var(--surface-inset)] p-1 md:hidden">
          {(
            [
              { id: 'GRID', label: bi('Official Board', 'តារាងផ្លូវការ', lang) },
              { id: 'POSTS', label: bi('Result Slip', 'ក្រដាសលទ្ធផល', lang) },
              { id: 'SETTLE', label: bi('Settle', 'ទូទាត់', lang) },
            ] as const
          ).map((tab) => (
            <button
              key={tab.id}
              type="button"
              onClick={() => setMobileTab(tab.id)}
              className={`km-label min-h-[38px] rounded-[7px] px-2 text-xs font-semibold transition-colors ${
                mobileTab === tab.id
                  ? 'bg-[var(--bg-surface)] text-[var(--accent-primary)] shadow-xs'
                  : 'text-[var(--text-secondary)]'
              }`}
            >
              {tab.label}
            </button>
          ))}
        </div>
      </section>

      {/* Settlement KPI Summary Strip */}
      <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
        <div className="ledger-card rounded-[6px] border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-4">
          <div className="km-label text-[11px] font-semibold uppercase tracking-wider text-[var(--text-muted)]">
            {bi('Net Billed Sales', 'សរុបលក់សុទ្ធ', lang)}
          </div>
          <div className="mt-1.5 font-mono-digits text-2xl font-semibold text-[var(--text-primary)]">
            {formatKHR(totalNetCollectedKHR)}
          </div>
          <div className="mt-0.5 font-mono-digits text-xs text-[var(--text-muted)]">
            {formatUSD(totalNetCollectedKHR, rate)}
          </div>
        </div>

        <div className="ledger-card rounded-[6px] border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-4">
          <div className="km-label text-[11px] font-semibold uppercase tracking-wider text-[var(--text-muted)]">
            {bi('Matched Bets (Posts + Lo)', 'លេខត្រូវ (ប៉ុស្តិ៍ + ឡូ)', lang)}
          </div>
          <div className="mt-1.5 font-mono-digits text-2xl font-semibold text-[var(--text-primary)]">
            {settlementSummary.totalMatches} · {settlementSummary.matchedOrders.length}{' '}
            <span className="km-label text-base font-medium">{bi('tkt', 'សំបុត្រ', lang)}</span>
          </div>
          <div className="mt-0.5 km-label text-xs text-[var(--text-muted)] tabular-nums">
            {bi(`Across ${activeOrders.length} active tickets`, `ក្នុងសំបុត្រសកម្ម ${activeOrders.length}`, lang)}
          </div>
        </div>

        <div className="ledger-card rounded-[6px] border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-4">
          <div className="km-label text-[11px] font-semibold uppercase tracking-wider text-[var(--text-muted)]">
            {bi('Total Payout Due', 'សរុបត្រូវសងរង្វាន់', lang)}
          </div>
          <div className="mt-1.5 font-mono-digits text-2xl font-semibold text-[var(--status-warning-fg)]">
            {formatKHR(settlementSummary.totalSettlementKHR)}
          </div>
          <div className="mt-0.5 font-mono-digits text-xs text-[var(--text-muted)]">
            {formatUSD(settlementSummary.totalSettlementKHR, rate)}
          </div>
        </div>

        <div
          className={`ledger-card status-panel rounded-[6px] border p-4 ${
            netMarginKHR >= 0 ? 'status-panel--positive' : 'status-panel--negative'
          }`}
        >
          <div className="km-label text-[11px] font-semibold uppercase tracking-wider text-[var(--text-secondary)]">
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
          <div className="mt-0.5 km-label text-xs font-medium text-[var(--text-muted)]">
            {isConfirmed
              ? bi('Official Ledger', 'បញ្ជីផ្លូវការ', lang)
              : bi('Pre-Settle Preview', 'ការប៉ាន់ស្មានមុនទូទាត់', lang)}
          </div>
        </div>
      </div>

      {/* Official Multi-Province Draw Board (តារាងលទ្ធផលផ្លូវការ) */}
      <div className={mobileTab === 'GRID' ? 'block' : 'hidden md:block'}>
        <OfficialDrawBoard
          lang={lang}
          selectedDate={selectedDate}
          selectedSession={selectedSession}
          weekdayStationCount={weekdayStationNames.length}
          resolvedMainRegionId={resolvedMainRegionId}
          mainStationLabel={mainStationLabel}
          getStationDisplayName={getStationDisplayName}
          regionsForm={regionsForm}
          onSetActiveMainRegion={setActiveMainRegionId}
          onRegionCellChange={handleRegionCellChange}
          onRegionNameChange={handleRegionNameChange}
          loSlot2D={loSlot2D}
          loSlot3D={loSlot3D}
          recentlyRevealedKeys={recentlyRevealedKeys}
        />
      </div>

      {/* Focused Live Workspace: Extracted Result Slip (Left) | Winners & Settlement (Right) */}
      <div className="grid grid-cols-1 items-start gap-4 md:grid-cols-12">
        <div
          className={`md:col-span-5 xl:col-span-4 space-y-4 md:sticky md:top-28 ${
            mobileTab === 'POSTS' ? 'block' : 'hidden md:block'
          }`}
        >
          <ExtractedResultSlip
            lang={lang}
            selectedDate={selectedDate}
            selectedSession={selectedSession}
            sessionPosts={sessionPosts}
            weekdayStationCount={weekdayStationNames.length}
            resolvedMainRegionId={resolvedMainRegionId}
            mainStationLabel={mainStationLabel}
            getStationDisplayName={getStationDisplayName}
            onSetActiveMainRegion={setActiveMainRegionId}
            onRegionCellChange={handleRegionCellChange}
            onRegionNameChange={handleRegionNameChange}
            regionsForm={regionsForm}
            effectivePosts={effectivePosts}
            postOverrides={postOverrides}
            showPostOverrides={showPostOverrides}
            onTogglePostOverrides={() => setShowPostOverrides((v) => !v)}
            activePostHighlight={activePostHighlight}
            selectedPost={selectedPost}
            onHoverPost={setHoveredPost}
            onToggleSelectPost={(post) => setSelectedPost((prev) => (prev === post ? null : post))}
            onPrintSlip3Up={handlePrintSlip3Up}
            onPostOverrideChange={handlePostOverrideChange}
            onClearPostOverride={handleClearPostOverride}
            liveProgress={liveStatus}
            recentlyRevealedKeys={recentlyRevealedKeys}
          />
        </div>

        <div className="md:col-span-7 xl:col-span-8">
          <SettlementComparisonSection
            lang={lang}
            rate={rate}
            selectedSession={selectedSession}
            mobileVisible={mobileTab === 'SETTLE'}
            isConfirmed={isConfirmed}
            hasAnyDigitsEntered={hasAnyDigitsEntered}
            activeOrderCount={activeOrders.length}
            compareSearch={compareSearch}
            onChangeCompareSearch={setCompareSearch}
            comparisonRows={comparisonRows}
            customerPreviews={customerPreviews}
            matchedOrders={settlementSummary.matchedOrders}
            onMarkSettlementCleared={onMarkSettlementCleared}
            onRolloverToEvening={onRolloverToEvening}
          />
        </div>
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
          <div className="w-full max-w-md rounded-[12px] border border-[var(--status-danger-border)] bg-[var(--bg-surface)] p-5 shadow-xl">
            <h3 id="settlement-reset-title" className="km-label text-sm font-semibold text-[var(--status-danger-fg)]">
              {bi('Clear draw results?', 'សម្អាតលទ្ធផលឆ្នោត?', lang)}
            </h3>
            <p id="settlement-reset-description" className="km-label mt-2 text-sm text-[var(--text-secondary)]">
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
                className="apple-btn-press km-label h-9 min-h-[44px] rounded-[8px] border border-[var(--border-hairline)] bg-[var(--bg-subtle)] px-3.5 text-xs font-semibold text-[var(--text-secondary)]"
              >
                {bi('Keep data', 'រក្សាទុក', lang)}
              </button>
              <button
                type="button"
                onClick={() => {
                  handleResetToUnentered();
                  setShowResetConfirm(false);
                }}
                className="apple-btn-press km-label h-9 min-h-[44px] rounded-[8px] bg-[#DC2626] px-3.5 text-xs font-semibold text-white hover:bg-[#b91c1c]"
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
