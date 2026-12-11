import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { createSeedDataset, DEFAULT_SETTINGS } from '../data/seedData';
import {
  decryptBackupWithPassphrase,
  encryptBackupWithPassphrase,
  serializeVerifiedBackup,
  verifyAndParseBackup,
} from '../services/backup';
import {
  getActiveCloudEntityId,
  subscribeActiveCloudEntity,
} from '../services/cloudSyncBridge';
import { createOutboxMutation, indexedDbStore } from '../services/indexedDbStore';
import { ledgerDataApi, type PosDraftPrefill, type SaveOrderParams } from '../services/ledgerDataApi';
import {
  drainPersistentOutbox,
  mergeOrdersDeterministic,
  subscribeToEntityRealtime,
} from '../services/realtimeSync';
import {
  RepositoryStorageError,
  STORAGE_KEY,
  type AppStateSnapshot,
} from '../services/repository';
import { supabaseBrowserRuntime } from '../services/supabaseBrowser';
import { SupabasePosRepository } from '../services/supabaseRepository';
import { SyncQueueController, type SyncQueueSnapshot } from '../services/syncQueue';
import {
  getSessionGameMode,
  type AppSettings,
  type BatchOrder,
  type BuyerProfile,
  type OrderSettlement,
  type SessionId,
  type WindowReferenceRecord,
} from '../types/pos';
import { getCutoffStatus, getDisplayScalePx, getTodayISO } from '../utils/formatters';
import { getCurrentOrNextSession } from '../utils/drawSchedule';
import { getWindowKey } from '../utils/settlementEngine';
import { emitAppToast } from '../components/ToastHost';

/**
 * Owns all persisted ledger state (buyers, orders, results, payments, settings)
 * plus the session/date selection and the save-queue status. App.tsx stays a
 * thin shell around this hook.
 */
export function useLedgerWorkspace() {
  const [initialLoad] = useState(() => {
    try {
      const loaded = ledgerDataApi.loadState();
      const SEED_MIGRATION_KEY = 'pos_seed_dataset_v6_3mo_20261211';
      if (
        typeof window !== 'undefined' &&
        window.localStorage.getItem(SEED_MIGRATION_KEY) !== '1'
      ) {
        const fresh = createSeedDataset();
        const refreshed: AppStateSnapshot = {
          ...fresh,
          settings: loaded.settings ?? DEFAULT_SETTINGS,
        };
        void indexedDbStore.clearOutbox().catch(() => {});
        window.localStorage.setItem(SEED_MIGRATION_KEY, '1');
        return { snapshot: refreshed, error: null as Error | null, needsInitialPersist: true };
      }
      return { snapshot: loaded, error: null as Error | null, needsInitialPersist: false };
    } catch (error) {
      const seed = createSeedDataset();
      return {
        snapshot: { ...seed, settings: DEFAULT_SETTINGS } as AppStateSnapshot,
        error: error instanceof Error ? error : new Error('Unable to load saved application data.'),
        needsInitialPersist: false,
      };
    }
  });

  const [appState, setAppStateRaw] = useState<AppStateSnapshot>(initialLoad.snapshot);
  const appStateRef = useRef<AppStateSnapshot>(initialLoad.snapshot);
  const [loadError, setLoadError] = useState<Error | null>(initialLoad.error);
  const [selectedDate, setSelectedDate] = useState<string>(() => getTodayISO());
  const [selectedSession, setSelectedSessionRaw] = useState<SessionId>(() => {
    try {
      const savedMode =
        typeof window !== 'undefined' ? window.localStorage.getItem('pos_game_mode_v1') : null;
      return getCurrentOrNextSession(savedMode === 'KH' ? 'KH' : 'VN');
    } catch {
      return getCurrentOrNextSession('VN');
    }
  });
  const setSelectedSession = useCallback((next: SessionId) => {
    setSelectedSessionRaw(next);
    try {
      if (typeof window !== 'undefined') {
        window.localStorage.setItem('pos_game_mode_v1', getSessionGameMode(next));
      }
    } catch {
      // ignore storage errors
    }
  }, []);
  const [invoiceOrder, setInvoiceOrder] = useState<BatchOrder | null>(null);
  const [prefillDraft, setPrefillDraft] = useState<PosDraftPrefill | null>(null);

  const queueRef = useRef<SyncQueueController | null>(null);
  if (queueRef.current === null) queueRef.current = new SyncQueueController();
  const queue = queueRef.current;
  const [syncSnapshot, setSyncSnapshot] = useState<SyncQueueSnapshot>(queue.getSnapshot());
  const [activeCloudEntityId, setActiveCloudEntityIdState] = useState<string | null>(() =>
    getActiveCloudEntityId()
  );
  const skipFirstSave = useRef(!initialLoad.needsInitialPersist);
  const isPullingRemoteRef = useRef(false);

  /** Apply a new snapshot synchronously so handlers can chain safely. */
  const commit = useCallback((next: AppStateSnapshot) => {
    appStateRef.current = next;
    setAppStateRaw(next);
  }, []);

  useEffect(() => subscribeActiveCloudEntity(setActiveCloudEntityIdState), []);

  const flushCloudOutbox = useCallback(async () => {
    if (!supabaseBrowserRuntime.configured || !supabaseBrowserRuntime.client) return;
    if (!activeCloudEntityId) return;
    if (typeof navigator !== 'undefined' && navigator.onLine === false) return;
    const client = supabaseBrowserRuntime.client;
    await queue.enqueue('cloud-outbox', 'Sync changes to Cloud', async () => {
      await drainPersistentOutbox(client);
    });
  }, [activeCloudEntityId, queue]);

  const enqueueCloudMutation = useCallback(
    (
      operation:
        | 'SAVE_ORDER'
        | 'VOID_ORDER'
        | 'RECORD_COLLECTION'
        | 'UPSERT_BUYER'
        | 'MARK_CLAIMED'
        | 'SAVE_WINDOW_RESULT',
      payload: Record<string, unknown>
    ) => {
      if (!supabaseBrowserRuntime.configured || !activeCloudEntityId) return;
      const mutation = createOutboxMutation(activeCloudEntityId, operation, payload);
      void indexedDbStore
        .enqueueMutation(mutation)
        .then(() => flushCloudOutbox())
        .catch(() => {});
    },
    [activeCloudEntityId, flushCloudOutbox]
  );

  const pullRemoteCloudUpdates = useCallback(async () => {
    if (!supabaseBrowserRuntime.configured || !supabaseBrowserRuntime.client) return;
    if (!activeCloudEntityId || isPullingRemoteRef.current) return;
    isPullingRemoteRef.current = true;
    try {
      const repo = new SupabasePosRepository(supabaseBrowserRuntime.client);
      const [remoteOrders, remoteBuyers, remoteResults] = await Promise.all([
        repo.fetchEntityOrders(activeCloudEntityId, 1000),
        repo.fetchEntityBuyers(activeCloudEntityId),
        repo.fetchEntityWindowResults(activeCloudEntityId),
      ]);
      const current = appStateRef.current;
      const mergedOrders = mergeOrdersDeterministic(current.orders, remoteOrders);

      const buyerMap = new Map(current.buyers.map((b) => [b.id, b]));
      for (const rb of remoteBuyers) {
        buyerMap.set(rb.id, rb);
      }
      const mergedBuyers = Array.from(buyerMap.values());

      const mergedResults = { ...current.windowResults, ...remoteResults };

      commit({
        ...current,
        buyers: mergedBuyers,
        orders: mergedOrders,
        windowResults: mergedResults,
      });
    } catch {
      // Non-fatal; local offline state remains intact
    } finally {
      isPullingRemoteRef.current = false;
    }
  }, [activeCloudEntityId, commit]);

  // Subscribe to Supabase Realtime when signed in with an active cloud entity.
  useEffect(() => {
    if (!supabaseBrowserRuntime.configured || !supabaseBrowserRuntime.client) return;
    if (!activeCloudEntityId) return;
    const client = supabaseBrowserRuntime.client;
    let debounceTimer: number | null = null;
    const unsubscribe = subscribeToEntityRealtime(
      client,
      activeCloudEntityId,
      () => {
        if (debounceTimer !== null) window.clearTimeout(debounceTimer);
        debounceTimer = window.setTimeout(() => {
          void pullRemoteCloudUpdates();
        }, 450);
      }
    );
    void flushCloudOutbox();
    return () => {
      if (debounceTimer !== null) window.clearTimeout(debounceTimer);
      unsubscribe();
    };
  }, [activeCloudEntityId, flushCloudOutbox, pullRemoteCloudUpdates]);

  useEffect(() => queue.subscribe(setSyncSnapshot), [queue]);

  // Online / offline + mobile background-to-foreground resume resilience.
  useEffect(() => {
    const goOnline = () => {
      queue.setOnline(true);
      emitAppToast('Back online — syncing pending changes', 'success');
      void flushCloudOutbox().then(() => pullRemoteCloudUpdates());
    };
    const goOffline = () => {
      queue.setOnline(false);
      emitAppToast('Offline mode — changes are saved locally', 'warning');
    };
    const handleResume = () => {
      if (document.visibilityState !== 'visible') return;
      const nowOnline = typeof navigator === 'undefined' ? true : navigator.onLine !== false;
      queue.setOnline(nowOnline);
      if (nowOnline) {
        void queue.flush();
        void flushCloudOutbox().then(() => pullRemoteCloudUpdates());
      }
    };
    if (typeof navigator !== 'undefined' && navigator.onLine === false) queue.setOnline(false);
    window.addEventListener('online', goOnline);
    window.addEventListener('offline', goOffline);
    window.addEventListener('focus', handleResume);
    document.addEventListener('visibilitychange', handleResume);
    return () => {
      window.removeEventListener('online', goOnline);
      window.removeEventListener('offline', goOffline);
      window.removeEventListener('focus', handleResume);
      document.removeEventListener('visibilitychange', handleResume);
    };
  }, [flushCloudOutbox, pullRemoteCloudUpdates, queue]);

  // Persist every change through the queue (coalesced: latest snapshot wins).
  // If another tab or mobile PWA wake advanced the localStorage revision, merge
  // deterministically instead of locking the screen into a read-only error wall.
  useEffect(() => {
    if (loadError) return;
    if (skipFirstSave.current) {
      skipFirstSave.current = false;
      return;
    }
    const snapshotToSave = appState;
    void queue.enqueue('save-state', 'Save ledger state', async () => {
      try {
        await ledgerDataApi.saveState(snapshotToSave);
        void indexedDbStore.saveSnapshot(snapshotToSave).catch(() => {});
      } catch (err) {
        if (err instanceof RepositoryStorageError && err.operation === 'conflict') {
          const disk = ledgerDataApi.loadState();
          const mergedOrders = mergeOrdersDeterministic(disk.orders, snapshotToSave.orders);
          const buyerMap = new Map(disk.buyers.map((b) => [b.id, b]));
          for (const b of snapshotToSave.buyers) buyerMap.set(b.id, b);
          const paymentMap = new Map(disk.payments.map((p) => [p.id, p]));
          for (const p of snapshotToSave.payments) paymentMap.set(p.id, p);
          const merged: AppStateSnapshot = {
            buyers: Array.from(buyerMap.values()),
            orders: mergedOrders,
            windowResults: { ...disk.windowResults, ...snapshotToSave.windowResults },
            payments: Array.from(paymentMap.values()),
            settings: { ...disk.settings, ...snapshotToSave.settings },
          };
          await ledgerDataApi.saveState(merged);
          void indexedDbStore.saveSnapshot(merged).catch(() => {});
          skipFirstSave.current = true;
          commit(merged);
          setConflictError(null);
          return;
        }
        throw err;
      }
    });
  }, [appState, commit, loadError, queue]);

  // Another browser tab changed the snapshot: hot-reload the latest state seamlessly
  // instead of locking the user out of the app on mobile/tablet/multi-tab sessions.
  const [conflictError, setConflictError] = useState<Error | null>(null);
  useEffect(() => {
    const handleExternalStorageChange = (event: StorageEvent) => {
      if (event.key !== STORAGE_KEY && event.key !== null) return;
      if (event.key === STORAGE_KEY && event.newValue === event.oldValue) return;
      try {
        const latest = ledgerDataApi.loadState();
        skipFirstSave.current = true;
        commit(latest);
        setConflictError(null);
      } catch (err) {
        setConflictError(
          err instanceof Error
            ? err
            : new RepositoryStorageError(
                'conflict',
                'Another browser tab changed the saved application data. Reload to continue with the latest snapshot.'
              )
        );
      }
    };
    window.addEventListener('storage', handleExternalStorageChange);
    return () => window.removeEventListener('storage', handleExternalStorageChange);
  }, [commit]);

  const { buyers, orders, windowResults, payments, settings } = appState;

  const blockingError: Error | null =
    loadError ??
    conflictError ??
    (syncSnapshot.fatalBlockingError
      ? new Error(syncSnapshot.lastError ?? 'Saved data could not be written safely.')
      : null);

  // Keep <html lang>, display scale, theme and contrast aligned with settings.
  useEffect(() => {
    document.documentElement.lang = settings.languageMode === 'KM' ? 'km' : 'en';
  }, [settings.languageMode]);

  useEffect(() => {
    const root = document.documentElement;
    const validScale = ['75', '100', '150', '200'].includes(String(settings.displayScale))
      ? settings.displayScale
      : '100';
    root.setAttribute('data-display-scale', validScale);
    root.style.setProperty('--ui-scale-px', '16px');
    root.style.setProperty('--lottery-digit-weight', String(settings.lotteryDigitWeight ?? 500));
    root.classList.toggle('high-contrast', Boolean(settings.highContrast));
    const isDark = settings.themeMode === 'dark';
    root.classList.toggle('dark', isDark);
    const themeColorMeta = document.querySelector('meta[name="theme-color"]');
    if (themeColorMeta) {
      themeColorMeta.setAttribute('content', isDark ? '#0b0e14' : '#f8fafc');
    }
    try {
      window.localStorage.setItem(
        'pos_theme_v1',
        JSON.stringify({
          mode: settings.themeMode,
          highContrast: Boolean(settings.highContrast),
          displayScale: validScale,
        })
      );
    } catch {
      // Ignore storage quota / private-browsing errors
    }
  }, [settings.displayScale, settings.lotteryDigitWeight, settings.highContrast, settings.themeMode]);

  const sessionOrders = useMemo(
    () =>
      orders
        .filter((o) => o.date === selectedDate && o.session === selectedSession)
        .sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime()),
    [orders, selectedDate, selectedSession]
  );

  const activeSessionOrderCount = useMemo(
    () => sessionOrders.filter((o) => o.status === 'ACTIVE').length,
    [sessionOrders]
  );

  const [cutoffNow, setCutoffNow] = useState<Date>(() => new Date());
  useEffect(() => {
    const id = window.setInterval(() => setCutoffNow(new Date()), 15_000);
    return () => window.clearInterval(id);
  }, []);

  const cutoffInfo = useMemo(
    () => getCutoffStatus(selectedDate, selectedSession, cutoffNow),
    [selectedDate, selectedSession, cutoffNow]
  );
  const isPosLocked = cutoffInfo.isLocked && !settings.hostOverrideCutoff;

  const currentWindowResult: WindowReferenceRecord | undefined =
    windowResults[getWindowKey(selectedDate, selectedSession)];

  const updateSettings = useCallback(
    (patch: Partial<AppSettings>) => {
      commit(ledgerDataApi.updateSettings(appStateRef.current, patch));
    },
    [commit]
  );

  const handleExportBackup = useCallback(async (passphrase?: string): Promise<void> => {
    const trimmedPass = passphrase?.trim() ?? '';
    let content: string;
    let filename: string;
    if (trimmedPass.length > 0) {
      content = await encryptBackupWithPassphrase(appStateRef.current, trimmedPass);
      filename = `pos-lottery-ledger-backup-${getTodayISO()}.enc.json`;
    } else {
      content = await serializeVerifiedBackup(appStateRef.current);
      filename = `pos-lottery-ledger-backup-${getTodayISO()}.json`;
    }
    const blob = new Blob([content], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = filename;
    document.body.appendChild(link);
    link.click();
    link.remove();
    URL.revokeObjectURL(url);
  }, []);

  const handleImportBackup = useCallback(
    async (raw: string, passphrase?: string): Promise<void> => {
      let verifiedRaw = raw;
      if (raw.includes('"generic-pos-ledger-backup-encrypted"')) {
        const trimmedPass = passphrase?.trim() ?? '';
        if (!trimmedPass) {
          throw new TypeError(
            'This backup is encrypted. Enter the backup passphrase above before restoring.'
          );
        }
        const decrypted = await decryptBackupWithPassphrase(raw, trimmedPass);
        verifiedRaw = JSON.stringify(decrypted);
      } else {
        await verifyAndParseBackup(raw);
      }
      const restored = await ledgerDataApi.restoreBackup(verifiedRaw);
      skipFirstSave.current = true;
      commit(restored);
      setLoadError(null);
      setConflictError(null);
      setSelectedDate(getTodayISO());
      setSelectedSession('PM_1630');
      setInvoiceOrder(null);
    },
    [commit]
  );

  const handleResetDemoData = useCallback(async () => {
    try {
      const fresh = await ledgerDataApi.resetToDemo();
      skipFirstSave.current = true;
      commit(fresh);
      setLoadError(null);
      setConflictError(null);
      setSelectedDate(getTodayISO());
    } catch (error) {
      setLoadError(error instanceof Error ? error : new Error('Unable to reset application data.'));
    }
  }, [commit]);

  const handleRetrySync = useCallback(() => {
    void queue.enqueue('save-state', 'Save ledger state', () =>
      ledgerDataApi.saveState(appStateRef.current)
    );
    void queue.flush();
  }, [queue]);

  const handleSaveOrder = useCallback(
    (params: SaveOrderParams): BatchOrder => {
      const prev = appStateRef.current;
      const existingOrder = params.editingOrderId
        ? prev.orders.find((o) => o.id === params.editingOrderId)
        : undefined;
      const { nextState, savedOrder } = ledgerDataApi.saveOrder(
        prev,
        selectedDate,
        selectedSession,
        params
      );
      commit(nextState);
      if (activeCloudEntityId) {
        const buyer = nextState.buyers.find((b) => b.id === savedOrder.buyerId);
        if (buyer) {
          enqueueCloudMutation('UPSERT_BUYER', buyer as unknown as Record<string, unknown>);
        }
        enqueueCloudMutation('SAVE_ORDER', {
          entityId: activeCloudEntityId,
          orderId: savedOrder.id,
          windowDate: savedOrder.date,
          session: savedOrder.session,
          buyerId: savedOrder.buyerId,
          paymentMode: savedOrder.paymentMode,
          lines: savedOrder.lines,
          idempotencyKey: `save_${savedOrder.id}_v${savedOrder.version}_${Date.now()}`,
          expectedVersion: existingOrder ? existingOrder.version : null,
          editReason: params.editReason ?? null,
          rolloverFromOrderId: savedOrder.rolloverFromOrderId ?? null,
        });
      }
      return savedOrder;
    },
    [activeCloudEntityId, commit, enqueueCloudMutation, selectedDate, selectedSession]
  );

  const handleVoidOrder = useCallback(
    (orderId: string, reason: string) => {
      const existing = appStateRef.current.orders.find((o) => o.id === orderId);
      commit(ledgerDataApi.voidOrder(appStateRef.current, orderId, reason));
      if (activeCloudEntityId && existing) {
        enqueueCloudMutation('VOID_ORDER', {
          entityId: activeCloudEntityId,
          orderId,
          reason,
          expectedVersion: existing.version,
        });
      }
    },
    [activeCloudEntityId, commit, enqueueCloudMutation]
  );

  const handleRestoreVoidedOrder = useCallback(
    (orderId: string) => {
      const prev = appStateRef.current;
      const next = ledgerDataApi.restoreVoidedOrder(prev, orderId);
      if (next === prev) return;
      commit(next);
      emitAppToast(`#${orderId} restored to Active`, 'success');
    },
    [commit]
  );

  const handleSaveWindowResult = useCallback(
    (record: WindowReferenceRecord) => {
      commit(ledgerDataApi.saveWindowResult(appStateRef.current, record));
      if (activeCloudEntityId) {
        enqueueCloudMutation('SAVE_WINDOW_RESULT', record as unknown as Record<string, unknown>);
      }
    },
    [activeCloudEntityId, commit, enqueueCloudMutation]
  );

  const handleMarkSettlementCleared = useCallback(
    (orderId: string) => {
      const prev = appStateRef.current;
      const next = ledgerDataApi.markSettlementCleared(prev, orderId, selectedDate);
      commit(next);
      const updated = next.orders.find((o) => o.id === orderId);
      if (updated?.settlementCleared) {
        emitAppToast(`#${orderId} marked as Settled`, 'success');
        if (activeCloudEntityId) {
          enqueueCloudMutation('MARK_CLAIMED', {
            entityId: activeCloudEntityId,
            orderId,
            paymentDate: selectedDate,
            payoutKHR: 0,
            idempotencyKey: `settle_${orderId}`,
          });
        }
      }
    },
    [activeCloudEntityId, commit, enqueueCloudMutation, selectedDate]
  );

  const handleMarkInvoiceClaimed = useCallback(
    (orderId: string) => {
      commit(ledgerDataApi.markInvoiceClaimed(appStateRef.current, orderId, selectedDate));
      emitAppToast(`#${orderId} marked as Claimed / Paid`, 'success');
      if (activeCloudEntityId) {
        enqueueCloudMutation('MARK_CLAIMED', {
          entityId: activeCloudEntityId,
          orderId,
          paymentDate: selectedDate,
          payoutKHR: 0,
          idempotencyKey: `claim_${orderId}`,
        });
      }
    },
    [activeCloudEntityId, commit, enqueueCloudMutation, selectedDate]
  );

  const handleUnmarkInvoiceClaimed = useCallback(
    (orderId: string) => {
      const prev = appStateRef.current;
      const next = ledgerDataApi.unmarkSettlementCleared(prev, orderId);
      if (next === prev) return;
      commit(next);
      emitAppToast(`#${orderId} reverted to Unclaimed / Unpaid`, 'info');
    },
    [commit]
  );

  const handleRolloverToEvening = useCallback((os: OrderSettlement) => {
    setSelectedSession('EV_1830');
    setPrefillDraft(ledgerDataApi.buildRolloverDraft(os));
  }, []);

  const handleRecordPayment = useCallback(
    (
      buyer: BuyerProfile,
      amountKHR: number,
      direction: 'COLLECT_CREDIT' | 'PAY_SETTLEMENT',
      note: string,
      targetOrderId?: string
    ) => {
      // Throws synchronously so CashflowModule can show allocator errors inline.
      const next = ledgerDataApi.recordPayment(
        appStateRef.current,
        selectedDate,
        buyer,
        amountKHR,
        direction,
        note,
        new Date().toISOString(),
        targetOrderId
      );
      commit(next);
      const newestPayment = next.payments[0];
      if (activeCloudEntityId && direction === 'COLLECT_CREDIT' && newestPayment) {
        enqueueCloudMutation('UPSERT_BUYER', buyer as unknown as Record<string, unknown>);
        enqueueCloudMutation('RECORD_COLLECTION', {
          entityId: activeCloudEntityId,
          paymentId: newestPayment.id,
          paymentDate: selectedDate,
          buyerId: buyer.id,
          amountKHR,
          note,
          idempotencyKey: `pay_${newestPayment.id}`,
          targetOrderId: targetOrderId ?? null,
        });
      }
    },
    [activeCloudEntityId, commit, enqueueCloudMutation, selectedDate]
  );

  const handleReversePayment = useCallback(
    (paymentId: string, reason: string) => {
      commit(ledgerDataApi.reversePayment(appStateRef.current, paymentId, reason));
    },
    [commit]
  );

  const handleSaveBuyer = useCallback(
    (buyer: BuyerProfile) => {
      commit(ledgerDataApi.saveBuyer(appStateRef.current, buyer));
      if (activeCloudEntityId) {
        enqueueCloudMutation('UPSERT_BUYER', buyer as unknown as Record<string, unknown>);
      }
    },
    [activeCloudEntityId, commit, enqueueCloudMutation]
  );

  return {
    buyers,
    orders,
    windowResults,
    payments,
    settings,
    blockingError,
    syncSnapshot,
    selectedDate,
    setSelectedDate,
    selectedSession,
    setSelectedSession,
    invoiceOrder,
    setInvoiceOrder,
    prefillDraft,
    setPrefillDraft,
    sessionOrders,
    activeSessionOrderCount,
    isPosLocked,
    currentWindowResult,
    updateSettings,
    handleExportBackup,
    handleImportBackup,
    handleResetDemoData,
    handleRetrySync,
    handleSaveOrder,
    handleVoidOrder,
    handleRestoreVoidedOrder,
    handleSaveWindowResult,
    handleMarkSettlementCleared,
    handleMarkInvoiceClaimed,
    handleUnmarkInvoiceClaimed,
    handleRolloverToEvening,
    handleRecordPayment,
    handleReversePayment,
    handleSaveBuyer,
    activeCloudEntityId,
    pullRemoteCloudUpdates,
  };
}
