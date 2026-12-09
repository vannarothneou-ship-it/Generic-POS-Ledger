import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { createSeedDataset, DEFAULT_SETTINGS } from '../data/seedData';
import { indexedDbStore } from '../services/indexedDbStore';
import { ledgerDataApi, type PosDraftPrefill, type SaveOrderParams } from '../services/ledgerDataApi';
import {
  RepositoryStorageError,
  STORAGE_KEY,
  type AppStateSnapshot,
} from '../services/repository';
import { SyncQueueController, type SyncQueueSnapshot } from '../services/syncQueue';
import type {
  AppSettings,
  BatchOrder,
  BuyerProfile,
  OrderSettlement,
  SessionId,
  WindowReferenceRecord,
} from '../types/pos';
import { getCutoffStatus, getDisplayScalePx, getTodayISO } from '../utils/formatters';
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
      return { snapshot: ledgerDataApi.loadState(), error: null as Error | null };
    } catch (error) {
      const seed = createSeedDataset();
      return {
        snapshot: { ...seed, settings: DEFAULT_SETTINGS } as AppStateSnapshot,
        error: error instanceof Error ? error : new Error('Unable to load saved application data.'),
      };
    }
  });

  const [appState, setAppStateRaw] = useState<AppStateSnapshot>(initialLoad.snapshot);
  const appStateRef = useRef<AppStateSnapshot>(initialLoad.snapshot);
  const [loadError, setLoadError] = useState<Error | null>(initialLoad.error);
  const [selectedDate, setSelectedDate] = useState<string>(() => getTodayISO());
  const [selectedSession, setSelectedSession] = useState<SessionId>('PM_1630');
  const [invoiceOrder, setInvoiceOrder] = useState<BatchOrder | null>(null);
  const [prefillDraft, setPrefillDraft] = useState<PosDraftPrefill | null>(null);

  const queueRef = useRef<SyncQueueController | null>(null);
  if (queueRef.current === null) queueRef.current = new SyncQueueController();
  const queue = queueRef.current;
  const [syncSnapshot, setSyncSnapshot] = useState<SyncQueueSnapshot>(queue.getSnapshot());
  const skipFirstSave = useRef(true);

  /** Apply a new snapshot synchronously so handlers can chain safely. */
  const commit = useCallback((next: AppStateSnapshot) => {
    appStateRef.current = next;
    setAppStateRaw(next);
  }, []);

  useEffect(() => queue.subscribe(setSyncSnapshot), [queue]);

  // Online / offline + mobile background-to-foreground resume resilience.
  useEffect(() => {
    const goOnline = () => {
      queue.setOnline(true);
      emitAppToast('Back online — syncing pending changes', 'success');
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
  }, [queue]);

  // Persist every change through the queue (coalesced: latest snapshot wins).
  useEffect(() => {
    if (loadError) return;
    if (skipFirstSave.current) {
      skipFirstSave.current = false;
      return;
    }
    void queue.enqueue('save-state', 'Save ledger state', async () => {
      await ledgerDataApi.saveState(appState);
      void indexedDbStore.saveSnapshot(appState).catch(() => {});
    });
  }, [appState, loadError, queue]);

  // Another browser tab changed the snapshot: pause writes to avoid overwriting newer data.
  const [conflictError, setConflictError] = useState<Error | null>(null);
  useEffect(() => {
    const handleExternalStorageChange = (event: StorageEvent) => {
      if (event.key !== STORAGE_KEY && event.key !== null) return;
      if (event.key === STORAGE_KEY && event.newValue === event.oldValue) return;
      setConflictError(
        new RepositoryStorageError(
          'conflict',
          'Another browser tab changed the saved application data. This tab is paused to prevent overwriting newer transactions. Reload to continue with the latest snapshot.'
        )
      );
    };
    window.addEventListener('storage', handleExternalStorageChange);
    return () => window.removeEventListener('storage', handleExternalStorageChange);
  }, []);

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
    root.style.setProperty('--ui-scale-px', getDisplayScalePx(settings.displayScale));
    root.style.setProperty('--lottery-digit-weight', String(settings.lotteryDigitWeight ?? 500));
    root.classList.toggle('high-contrast', Boolean(settings.highContrast));
    root.classList.toggle('dark', settings.themeMode === 'dark');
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

  const handleExportBackup = useCallback(() => {
    const { filename, content } = ledgerDataApi.createBackupPayload(appStateRef.current);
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
    async (raw: string): Promise<void> => {
      const restored = await ledgerDataApi.restoreBackup(raw);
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
      const { nextState, savedOrder } = ledgerDataApi.saveOrder(
        appStateRef.current,
        selectedDate,
        selectedSession,
        params
      );
      commit(nextState);
      return savedOrder;
    },
    [commit, selectedDate, selectedSession]
  );

  const handleVoidOrder = useCallback(
    (orderId: string, reason: string) => {
      commit(ledgerDataApi.voidOrder(appStateRef.current, orderId, reason));
    },
    [commit]
  );

  const handleSaveWindowResult = useCallback(
    (record: WindowReferenceRecord) => {
      commit(ledgerDataApi.saveWindowResult(appStateRef.current, record));
    },
    [commit]
  );

  const handleMarkSettlementCleared = useCallback(
    (orderId: string) => {
      const prev = appStateRef.current;
      const next = ledgerDataApi.markSettlementCleared(prev, orderId, selectedDate);
      commit(next);
      const updated = next.orders.find((o) => o.id === orderId);
      if (updated?.settlementCleared) {
        emitAppToast(`#${orderId} marked as Settled`, 'success');
      }
    },
    [commit, selectedDate]
  );

  const handleMarkInvoiceClaimed = useCallback(
    (orderId: string) => {
      commit(ledgerDataApi.markInvoiceClaimed(appStateRef.current, orderId, selectedDate));
      emitAppToast(`#${orderId} marked as Claimed / Paid`, 'success');
    },
    [commit, selectedDate]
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
      commit(
        ledgerDataApi.recordPayment(
          appStateRef.current,
          selectedDate,
          buyer,
          amountKHR,
          direction,
          note,
          new Date().toISOString(),
          targetOrderId
        )
      );
    },
    [commit, selectedDate]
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
    },
    [commit]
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
    handleSaveWindowResult,
    handleMarkSettlementCleared,
    handleMarkInvoiceClaimed,
    handleRolloverToEvening,
    handleRecordPayment,
    handleReversePayment,
    handleSaveBuyer,
  };
}
