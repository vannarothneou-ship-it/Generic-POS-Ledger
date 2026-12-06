import React, { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Activity,
  BarChart3,
  CheckSquare,
  Contrast,
  Eye,
  Grid,
  Menu,
  Moon,
  PanelLeftClose,
  PanelLeftOpen,
  Receipt,
  Settings,
  Sun,
  Upload,
  X,
} from 'lucide-react';
import { AppErrorBoundary } from './components/AppErrorBoundary';
import { SessionHeaderBar } from './components/SessionHeaderBar';

const InvoiceModal = lazy(() =>
  import('./components/InvoiceModal').then((module) => ({ default: module.InvoiceModal }))
);
const PosModule = lazy(() =>
  import('./components/PosModule').then((module) => ({ default: module.PosModule }))
);
const ExposureModule = lazy(() =>
  import('./components/ExposureModule').then((module) => ({ default: module.ExposureModule }))
);
const RiskSimulatorModule = lazy(() =>
  import('./components/RiskSimulatorModule').then((module) => ({ default: module.RiskSimulatorModule }))
);
const SettlementModule = lazy(() =>
  import('./components/SettlementModule').then((module) => ({ default: module.SettlementModule }))
);
const CashflowModule = lazy(() =>
  import('./components/CashflowModule').then((module) => ({ default: module.CashflowModule }))
);
const BuyersSettingsModule = lazy(() =>
  import('./components/BuyersSettingsModule').then((module) => ({ default: module.BuyersSettingsModule }))
);

const LedgerAccessPanel = lazy(() =>
  import('./components/LedgerAccessPanel').then((module) => ({ default: module.LedgerAccessPanel }))
);

const ledgerAccessUiEnabled =
  (import.meta as ImportMeta & { env?: Record<string, unknown> }).env?.VITE_LEDGER_ACCESS_ENABLED === 'true';
import { AppStateSnapshot, RepositoryStorageError, repository, STORAGE_KEY } from './services/repository';
import { serializeBackup } from './services/backup';
import { calculateDiscountKHR, sumKHR } from './utils/money';
import { allocateCreditPayment } from './utils/paymentAllocation';
import { reverseCreditCollection } from './utils/paymentReversal';
import { assertOrderCanBeEdited, assertOrderCanBeVoided } from './utils/orderFinancialGuards';
import { createSeedDataset, DEFAULT_SETTINGS } from './data/seedData';
import {
  ABCD_POSTS,
  AppSettings,
  BatchOrder,
  BuyerProfile,
  DisplayScale,
  LanguageMode,
  LedgerPayment,
  OrderLine,
  OrderSettlement,
  PaymentMode,
  PostId,
  SessionId,
  SESSION_CONFIGS,
  WindowReferenceRecord,
} from './types/pos';
import { bi, getCutoffStatus, getDisplayScalePx, getTodayISO } from './utils/formatters';
import {
  allocateSettlementPayout,
  computeOutstandingSettlementByOrder,
  getWindowKey,
} from './utils/settlementEngine';

type NavModule = 'pos' | 'exposure' | 'simulator' | 'settlement' | 'cashflow' | 'settings';

export default function App() {
  const [initialLoad] = useState(() => {
    try {
      return { snapshot: repository.loadState(), error: null as Error | null };
    } catch (error) {
      const seed = createSeedDataset();
      return {
        snapshot: { ...seed, settings: DEFAULT_SETTINGS } as AppStateSnapshot,
        error: error instanceof Error ? error : new Error('Unable to load saved application data.'),
      };
    }
  });
  const [appState, setAppState] = useState<AppStateSnapshot>(initialLoad.snapshot);
  const [storageError, setStorageError] = useState<Error | null>(initialLoad.error);
  const [activeModule, setActiveModule] = useState<NavModule>('pos');
  const [selectedDate, setSelectedDate] = useState<string>(() => getTodayISO());
  const [selectedSession, setSelectedSession] = useState<SessionId>('PM_1630');
  const [invoiceOrder, setInvoiceOrder] = useState<BatchOrder | null>(null);
  const [mobileNavOpen, setMobileNavOpen] = useState<boolean>(false);
  const mobileNavPanelRef = useRef<HTMLElement | null>(null);
  const mobileNavCloseButtonRef = useRef<HTMLButtonElement | null>(null);
  const [sidebarCollapsed, setSidebarCollapsed] = useState<boolean>(() => {
    try {
      return window.localStorage.getItem('generic_pos_pro_sidebar_collapsed') === '1';
    } catch {
      return false;
    }
  });
  const [prefillDraft, setPrefillDraft] = useState<{
    buyerId?: string;
    rawText?: string;
    posts?: PostId[];
    rolloverFromOrderId?: string;
    paymentMode?: PaymentMode;
  } | null>(null);

  const { buyers, orders, windowResults, payments, settings } = appState;

  // Keep assistive technology and browser language tools aligned with the
  // operator's current language preference (BILINGUAL uses English as primary).
  useEffect(() => {
    document.documentElement.lang = settings.languageMode === 'KM' ? 'km' : 'en';
  }, [settings.languageMode]);

  // Persist all state changes
  useEffect(() => {
    if (storageError) return;
    void repository.saveState(appState).catch((error: unknown) => {
      setStorageError(
        error instanceof Error ? error : new Error('Unable to save application data.')
      );
    });
  }, [appState, storageError]);

  // A different tab changing or clearing the main snapshot makes this tab
  // stale. Pause writes immediately instead of waiting for the next mutation.
  useEffect(() => {
    const handleExternalStorageChange = (event: StorageEvent) => {
      if (event.key !== STORAGE_KEY && event.key !== null) return;
      if (event.key === STORAGE_KEY && event.newValue === event.oldValue) return;
      setStorageError(new RepositoryStorageError(
        'conflict',
        'Another browser tab changed the saved application data. This tab is paused to prevent overwriting newer transactions. Reload to continue with the latest snapshot.'
      ));
    };
    window.addEventListener('storage', handleExternalStorageChange);
    return () => window.removeEventListener('storage', handleExternalStorageChange);
  }, []);

  useEffect(() => {
    try {
      window.localStorage.setItem(
        'generic_pos_pro_sidebar_collapsed',
        sidebarCollapsed ? '1' : '0'
      );
    } catch {
      // Ignore storage failures
    }
  }, [sidebarCollapsed]);

  // Keep keyboard focus inside the mobile navigation panel and return it to
  // the opener when the panel closes.
  useEffect(() => {
    if (!mobileNavOpen) return;

    const navPanel = mobileNavPanelRef.current;
    const previouslyFocused =
      document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const previousBodyOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    mobileNavCloseButtonRef.current?.focus();

    const getFocusableElements = (): HTMLElement[] => {
      if (!navPanel) return [];
      return Array.from(
        navPanel.querySelectorAll<HTMLElement>(
          'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])'
        )
      ).filter((element) => element.getAttribute('aria-hidden') !== 'true');
    };

    const handleKeyDown = (event: KeyboardEvent): void => {
      if (event.key === 'Escape') {
        event.preventDefault();
        setMobileNavOpen(false);
        return;
      }

      if (event.key !== 'Tab') return;
      const focusable = getFocusableElements();
      if (focusable.length === 0) {
        event.preventDefault();
        navPanel?.focus();
        return;
      }

      const first = focusable[0];
      const last = focusable[focusable.length - 1];
      if (!navPanel?.contains(document.activeElement)) {
        event.preventDefault();
        first.focus();
      } else if (event.shiftKey && document.activeElement === first) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault();
        first.focus();
      }
    };

    document.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('keydown', handleKeyDown);
      document.body.style.overflow = previousBodyOverflow;
      if (previouslyFocused?.isConnected) previouslyFocused.focus();
    };
  }, [mobileNavOpen]);

  // Apply Display Scale, Theme Mode (Light/Dark), and High Contrast on <html>
  useEffect(() => {
    const root = document.documentElement;
    root.style.setProperty('--ui-scale-px', getDisplayScalePx(settings.displayScale));
    if (settings.highContrast) {
      root.classList.add('high-contrast');
    } else {
      root.classList.remove('high-contrast');
    }
    if (settings.themeMode === 'dark') {
      root.classList.add('dark');
    } else {
      root.classList.remove('dark');
    }
  }, [settings.displayScale, settings.highContrast, settings.themeMode]);

  const updateSettings = useCallback((patch: Partial<AppSettings>) => {
    setAppState((prev) => ({
      ...prev,
      settings: { ...prev.settings, ...patch },
    }));
  }, []);

  const handleExportBackup = useCallback(() => {
    const backup = serializeBackup(appState);
    const blob = new Blob([backup], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `generic-pos-ledger-backup-${getTodayISO()}.json`;
    document.body.appendChild(link);
    link.click();
    link.remove();
    URL.revokeObjectURL(url);
  }, [appState]);

  const handleImportBackup = useCallback(async (raw: string): Promise<void> => {
    const restored = await repository.restoreBackup(raw);
    setAppState(restored);
    setStorageError(null);
    setSelectedDate(getTodayISO());
    setSelectedSession('PM_1630');
    setInvoiceOrder(null);
  }, []);

  // Session-isolated orders
  const sessionOrders = useMemo(() => {
    return orders
      .filter((o) => o.date === selectedDate && o.session === selectedSession)
      .sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());
  }, [orders, selectedDate, selectedSession]);

  const activeSessionOrderCount = useMemo(
    () => sessionOrders.filter((o) => o.status === 'ACTIVE').length,
    [sessionOrders]
  );

  const cutoffInfo = useMemo(
    () => getCutoffStatus(selectedDate, selectedSession),
    [selectedDate, selectedSession]
  );
  const isPosLocked = cutoffInfo.isLocked && !settings.hostOverrideCutoff;

  const currentWindowKey = getWindowKey(selectedDate, selectedSession);
  const currentWindowResult = windowResults[currentWindowKey];

  const handleSaveOrder = useCallback(
    (params: {
      editingOrderId: string | null;
      buyer: BuyerProfile;
      paymentMode: PaymentMode;
      lines: OrderLine[];
      editReason?: string;
      rolloverFromOrderId?: string;
    }): BatchOrder => {
      const nowISO = new Date().toISOString();
      const totalExpandedEntries = params.lines.reduce(
        (s, l) =>
          s +
          l.expandedNumbers.length *
            (l.allocationMode === 'LO'
              ? (l.loSlotCount ?? Math.max(1, l.loRegions?.length ?? 1))
              : l.posts.length),
        0
      );
      const grossTotalKHR = sumKHR(params.lines.map((line) => line.lineGrossKHR));
      const discountAmountKHR = calculateDiscountKHR(
        grossTotalKHR,
        params.buyer.discountPercent
      );
      const netTotalKHR = grossTotalKHR - discountAmountKHR;
      const paidAmountKHR = params.paymentMode === 'CASH' ? netTotalKHR : 0;

      if (params.editingOrderId) {
        const existing = orders.find((o) => o.id === params.editingOrderId);
        if (!existing) {
          throw new Error('The order being edited could not be found. No new order was created.');
        }
        assertOrderCanBeEdited(existing, payments, params.buyer.id);
        if (existing) {
          const updatedOrder: BatchOrder = {
            ...existing,
            buyerId: params.buyer.id,
            buyerName: params.buyer.name,
            discountPercent: params.buyer.discountPercent,
            rateFactorT2: params.buyer.rateFactorT2,
            rateFactorT3: params.buyer.rateFactorT3,
            paymentMode: params.paymentMode,
            lines: params.lines,
            totalExpandedEntries,
            grossTotalKHR,
            discountAmountKHR,
            netTotalKHR,
            paidAmountKHR,
            version: existing.version + 1,
            revisions: [
              ...existing.revisions,
              {
                version: existing.version,
                editedAt: nowISO,
                reason: params.editReason || 'Updated order lines/rates',
                previousGrossKHR: existing.grossTotalKHR,
                newGrossKHR: grossTotalKHR,
                previousNetKHR: existing.netTotalKHR,
                newNetKHR: netTotalKHR,
              },
            ],
            updatedAt: nowISO,
          };
          setAppState((prev) => ({
            ...prev,
            orders: prev.orders.map((o) => (o.id === updatedOrder.id ? updatedOrder : o)),
          }));
          return updatedOrder;
        }
      }

      // Generate session-tagged ID (#PM-0001 or #EV-0001)
      const prefix = SESSION_CONFIGS[selectedSession].codePrefix;
      const existingNums = orders
        .filter((o) => o.date === selectedDate && o.session === selectedSession)
        .map((o) => {
          const m = o.id.match(/(\d+)$/);
          return m ? Number.parseInt(m[1], 10) : 0;
        });
      const nextNum = (existingNums.length > 0 ? Math.max(...existingNums) : 0) + 1;
      const newId = `${prefix}-${String(nextNum).padStart(4, '0')}`;

      const newOrder: BatchOrder = {
        id: newId,
        date: selectedDate,
        session: selectedSession,
        buyerId: params.buyer.id,
        buyerName: params.buyer.name,
        discountPercent: params.buyer.discountPercent,
        rateFactorT2: params.buyer.rateFactorT2,
        rateFactorT3: params.buyer.rateFactorT3,
        paymentMode: params.paymentMode,
        lines: params.lines,
        totalExpandedEntries,
        grossTotalKHR,
        discountAmountKHR,
        netTotalKHR,
        paidAmountKHR,
        status: 'ACTIVE',
        version: 1,
        revisions: [],
        rolloverFromOrderId: params.rolloverFromOrderId,
        settlementCleared: false,
        createdAt: nowISO,
        updatedAt: nowISO,
      };

      setAppState((prev) => ({
        ...prev,
        orders: [newOrder, ...prev.orders],
      }));
      return newOrder;
    },
    [selectedDate, selectedSession, orders]
  );

  const handleVoidOrder = useCallback((orderId: string, reason: string) => {
    const existing = orders.find((order) => order.id === orderId);
    if (!existing) throw new Error('The selected order could not be found.');
    assertOrderCanBeVoided(existing, payments, reason);
    const nowISO = new Date().toISOString();
    setAppState((prev) => ({
      ...prev,
      orders: prev.orders.map((o) =>
        o.id === orderId
          ? {
              ...o,
              status: 'VOIDED',
              voidReason: reason.trim(),
              voidedAt: nowISO,
              updatedAt: nowISO,
            }
          : o
      ),
    }));
  }, [orders, payments]);

  const handleSaveWindowResult = useCallback((record: WindowReferenceRecord) => {
    setAppState((prev) => ({
      ...prev,
      windowResults: {
        ...prev.windowResults,
        [record.key]: record,
      },
    }));
  }, []);

  const handleMarkSettlementCleared = useCallback((orderId: string) => {
    const order = appState.orders.find((candidate) => candidate.id === orderId);
    if (!order || order.status !== 'ACTIVE' || order.settlementCleared) return;
    if (appState.payments.some((payment) => payment.id === `settlement_${orderId}`)) return;

    const outstanding = computeOutstandingSettlementByOrder(
      appState.orders,
      appState.windowResults,
      appState.payments,
      appState.settings.loRuleBySession ?? appState.settings.loRuleConfig
    ).get(orderId) ?? 0;
    const hasLinkedPayout = appState.payments.some(
      (payment) =>
        payment.direction === 'PAY_SETTLEMENT' &&
        payment.allocations?.some((allocation) => allocation.orderId === orderId)
    );
    // Do not clear a rebate merely because another order's credit offsets it.
    if (outstanding <= 0 && !hasLinkedPayout) return;

    const nowISO = new Date().toISOString();
    const payment: LedgerPayment | null = outstanding > 0
      ? {
          id: `settlement_${orderId}`,
          date: selectedDate,
          buyerId: order.buyerId,
          buyerName: order.buyerName,
          amountKHR: -outstanding,
          direction: 'PAY_SETTLEMENT',
          allocations: [{ orderId, amountKHR: outstanding }],
          note: 'Settlement marked paid',
          createdAt: nowISO,
        }
      : null;

    setAppState({
      ...appState,
      orders: appState.orders.map((candidate) =>
        candidate.id === orderId
          ? { ...candidate, settlementCleared: true, settlementClearedAt: nowISO, updatedAt: nowISO }
          : candidate
      ),
      payments: payment ? [payment, ...appState.payments] : appState.payments,
    });
  }, [appState, selectedDate]);

  const handleRolloverToEvening = useCallback((os: OrderSettlement) => {
    const suggestedUnit = Math.max(
      500,
      Math.min(5000, Math.floor(os.netSettlementDueKHR / 16 / 100) * 100)
    );
    const matchedSampleCode = os.matches[0]?.matchedNumber ?? '68';
    const sampleShorthand =
      matchedSampleCode.length === 2
        ? `${matchedSampleCode}x ${suggestedUnit}\n34 ${suggestedUnit}`
        : `${matchedSampleCode}x ${Math.max(200, Math.round(suggestedUnit / 2))}`;

    setSelectedSession('EV_1830');
    setPrefillDraft({
      buyerId: os.order.buyerId,
      posts: [...ABCD_POSTS],
      rawText: sampleShorthand,
      rolloverFromOrderId: os.order.id,
      paymentMode: 'CASH',
    });
    setActiveModule('pos');
  }, []);

  const handleRecordPayment = useCallback(
    (
      buyer: BuyerProfile,
      amountKHR: number,
      direction: 'COLLECT_CREDIT' | 'PAY_SETTLEMENT',
      note: string
    ) => {
      // Validate and allocate synchronously so the CashflowModule can display
      // allocator errors inline instead of throwing from a deferred state updater.
      if (!buyer?.id?.trim()) {
        throw new Error('A valid customer is required.');
      }
      if (!Number.isSafeInteger(amountKHR) || amountKHR <= 0) {
        throw new Error('Payment amount must be a positive whole-riel amount.');
      }
      const nowISO = new Date().toISOString();
      const isCollection = direction === 'COLLECT_CREDIT';
      const priorUnallocatedCollectionsKHR = appState.payments
        .filter(
          (payment) =>
            payment.buyerId === buyer.id &&
            payment.direction === 'COLLECT_CREDIT' &&
            (!payment.allocations || payment.allocations.length === 0)
        )
        .reduce((sum, payment) => sum + payment.amountKHR, 0);
      const allocationResult = isCollection
        ? allocateCreditPayment(
            appState.orders,
            buyer.id,
            amountKHR,
            priorUnallocatedCollectionsKHR
          )
        : null;
      const settlementAllocation = direction === 'PAY_SETTLEMENT'
        ? allocateSettlementPayout(
            appState.orders,
            appState.windowResults,
            appState.payments,
            buyer.id,
            amountKHR,
            appState.settings.loRuleBySession ?? appState.settings.loRuleConfig
          )
        : null;
      const paymentId =
        typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
          ? `pay_${crypto.randomUUID()}`
          : `pay_${Date.now()}_${Math.random().toString(36).slice(2)}`;
      const payment = {
        id: paymentId,
        date: selectedDate,
        buyerId: buyer.id,
        buyerName: buyer.name,
        amountKHR: isCollection ? amountKHR : -amountKHR,
        direction,
        ...(allocationResult ? { allocations: allocationResult.allocations } : {}),
        ...(settlementAllocation ? { allocations: settlementAllocation.allocations } : {}),
        note: (typeof note === 'string' ? note.trim() : '') || 'Cash settlement',
        createdAt: nowISO,
      };
      setAppState({
        ...appState,
        orders: allocationResult ? allocationResult.orders : appState.orders,
        payments: [payment, ...appState.payments],
      });
    },
    [selectedDate, appState]
  );

  const handleReversePayment = useCallback(
    (paymentId: string, reason: string) => {
      const result = reverseCreditCollection(appState.payments, appState.orders, paymentId, reason);
      setAppState({
        ...appState,
        payments: result.payments,
        orders: result.orders,
      });
    },
    [appState]
  );

  const handleSaveBuyer = useCallback((buyer: BuyerProfile) => {
    setAppState((prev) => {
      const exists = prev.buyers.some((b) => b.id === buyer.id);
      const nextBuyers = exists
        ? prev.buyers.map((b) => (b.id === buyer.id ? buyer : b))
        : [...prev.buyers, buyer];
      return { ...prev, buyers: nextBuyers };
    });
  }, []);

  const handleResetDemoData = useCallback(async () => {
    try {
      const fresh = await repository.resetToDemo();
      setAppState(fresh);
      setStorageError(null);
      setSelectedDate(getTodayISO());
    } catch (error) {
      setStorageError(
        error instanceof Error ? error : new Error('Unable to reset application data.')
      );
    }
  }, []);

  const navItems: Array<{
    id: NavModule;
    labelEn: string;
    labelKm: string;
    icon: React.ComponentType<{ className?: string }>;
  }> = [
    { id: 'pos', labelEn: 'POS & Orders', labelKm: 'ការលក់ និងវិក្កយបត្រ', icon: Receipt },
    { id: 'exposure', labelEn: 'Allocation Monitor', labelKm: 'តាមដានការបែងចែក', icon: Grid },
    {
      id: 'simulator',
      labelEn: 'Margin & Scenario Simulator',
      labelKm: 'វិភាគប្រាក់ចំណេញ និងសេណារីយ៉ូ',
      icon: Activity,
    },
    { id: 'settlement', labelEn: 'Results & Settle', labelKm: 'លទ្ធផល និងទូទាត់', icon: CheckSquare },
    { id: 'cashflow', labelEn: 'Cashflow & Ledger', labelKm: 'ហិរញ្ញវត្ថុ និងជំពាក់', icon: BarChart3 },
    { id: 'settings', labelEn: 'Customers & Settings', labelKm: 'អតិថិជន និងកំណត់', icon: Settings },
  ];

  const isDark = settings.themeMode === 'dark';
  const activeNav = navItems.find((n) => n.id === activeModule);

  if (storageError) {
    return (
      <main
        role="alert"
        className="min-h-screen bg-[#f4f6f9] dark:bg-[#0F1115] text-[#111827] dark:text-[#F3F4F6] flex items-center justify-center p-6"
      >
        <section className="w-full max-w-xl rounded-[6px] border border-amber-300 dark:border-[#D97706] bg-white dark:bg-[#161920] p-6">
          <h1 className="text-xl font-semibold">Saved data needs attention</h1>
          <p className="mt-3 text-sm text-[#4b5563] dark:text-[#D1D5DB]">
            The application could not safely load or save its local data. Your existing
            saved value has not been automatically replaced. The application is paused
            to prevent new changes from being mistaken for saved transactions.
          </p>
          <p className="mt-3 rounded-[6px] bg-[#f4f6f9] dark:bg-[#1E232D] border border-[#dce1e8] dark:border-[#262B36] p-3 text-sm font-mono">
            {storageError.message}
          </p>
          <p className="mt-3 text-xs text-[#6b7280] dark:text-[#7D8590]">
            If you choose to continue with demo data, the current local application data
            will be replaced. Do not choose this if you need to recover existing records.
          </p>
          <button
            type="button"
            onClick={() => window.location.reload()}
            className="mt-5 mr-2 min-h-[40px] rounded-[6px] border border-[#cbd5e1] px-4 py-2 text-sm font-semibold text-[#111827] hover:bg-[#f4f6f9] dark:border-[#3b4554] dark:text-[#F3F4F6]"
          >
            Reload saved data
          </button>
          <button
            type="button"
            onClick={handleResetDemoData}
            className="mt-5 min-h-[40px] rounded-[6px] bg-[#111827] px-4 py-2 text-sm font-semibold text-white hover:bg-[#263244] dark:bg-[#C9A86A] dark:text-[#0F1115]"
          >
            Replace with demo data and continue
          </button>
        </section>
      </main>
    );
  }

  return (
    <div className="min-h-screen bg-[#f4f6f9] dark:bg-[#0F1115] text-[#111827] dark:text-[#F3F4F6] flex flex-col md:flex-row">
      {/* Desktop & Tablet Collapsible Sidebar */}
      {!sidebarCollapsed && (
        <aside className="hidden md:flex md:w-56 lg:w-64 md:shrink-0 md:flex-col border-r border-[#dce1e8] dark:border-[#262B36] bg-white dark:bg-[#161920]">
          <div className="flex items-start justify-between gap-2 border-b border-[#edf0f5] dark:border-[#262B36] px-4 lg:px-5 py-4">
            <div className="min-w-0">
              <div className="apple-display text-sm lg:text-base font-semibold tracking-tight text-[#111827] dark:text-[#F3F4F6] truncate">
                Generic-POS-Ledger
              </div>
              <div className="mt-0.5 text-[11px] text-[#6b7280] dark:text-[#7D8590] truncate">
                {settings.hostName}
              </div>
            </div>
            <button
              type="button"
              onClick={() => setSidebarCollapsed(true)}
              aria-label="Hide left panel"
              title="Hide left panel"
              className="apple-btn-press min-h-[34px] min-w-[34px] shrink-0 inline-flex items-center justify-center rounded-[6px] border border-[#dce1e8] dark:border-[#262B36] bg-[#f4f6f9] dark:bg-[#1E232D] text-[#4b5563] dark:text-[#7D8590] hover:text-[#111827] dark:hover:text-[#F3F4F6]"
            >
              <PanelLeftClose className="h-4 w-4" />
            </button>
          </div>

          <nav aria-label="Primary Navigation" className="flex-1 space-y-1 p-2.5">
            {navItems.map((item) => {
              const Icon = item.icon;
              const active = activeModule === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  aria-current={active ? 'page' : undefined}
                  onClick={() => setActiveModule(item.id)}
                  className={`apple-btn-press min-h-[44px] w-full flex items-center gap-3 rounded-[6px] px-3 py-2 text-left transition-colors ${
                    active
                      ? 'bg-[#0066cc] text-white dark:bg-[rgba(201,168,106,0.14)] dark:text-[#C9A86A] dark:border dark:border-[#C9A86A]/45'
                      : 'border border-transparent text-[#374151] dark:text-[#D1D5DB] hover:bg-[#f4f6f9] dark:hover:bg-[#1E232D] hover:text-[#111827] dark:hover:text-[#F3F4F6]'
                  }`}
                >
                  <Icon className="h-4 w-4 shrink-0" />
                  <div className="min-w-0 flex-1">
                    {settings.languageMode !== 'KM' && (
                      <div className="truncate text-[13px] font-medium leading-tight">
                        {item.labelEn}
                      </div>
                    )}
                    {settings.languageMode !== 'EN' && (
                      <div
                        className={`km-label truncate ${
                          settings.languageMode === 'KM'
                            ? 'text-[13px] font-medium'
                            : 'mt-0.5 text-[11px] font-normal'
                        } ${
                          active
                            ? 'text-white/85 dark:text-[#C9A86A]/80'
                            : 'text-[#6b7280] dark:text-[#7D8590]'
                        }`}
                      >
                        {item.labelKm}
                      </div>
                    )}
                  </div>
                </button>
              );
            })}
          </nav>

          <div className="border-t border-[#edf0f5] dark:border-[#262B36] px-4 py-3 text-xs text-[#6b7280] dark:text-[#7D8590] space-y-0.5">
            <div className="km-label text-[11px] font-medium uppercase tracking-wider text-[#6b7280] dark:text-[#7D8590]">
              {bi('FX Reference', 'អត្រាប្តូរប្រាក់', settings.languageMode)}
            </div>
            <div className="font-mono-digits text-[13px] font-semibold text-[#111827] dark:text-[#F3F4F6]">
              1 USD = {settings.exchangeRateKHRPerUSD.toLocaleString()} KHR
            </div>
          </div>
        </aside>
      )}

      {/* Mobile Navigation Panel (< md) */}
      {mobileNavOpen && (
        <div className="fixed inset-0 z-50 flex md:hidden">
          <div
            aria-hidden="true"
            className="fixed inset-0 bg-black/65"
            onClick={() => setMobileNavOpen(false)}
          />
          <aside
            id="mobile-nav-dialog"
            ref={mobileNavPanelRef}
            role="dialog"
            aria-modal="true"
            aria-labelledby="mobile-nav-title"
            tabIndex={-1}
            className="relative z-10 flex w-72 max-w-[85vw] flex-col bg-white dark:bg-[#161920] border-r border-[#dce1e8] dark:border-[#262B36]"
          >
            <div className="flex items-center justify-between border-b border-[#edf0f5] dark:border-[#262B36] px-4 py-3.5">
              <h2
                id="mobile-nav-title"
                className="apple-display text-base font-semibold text-[#111827] dark:text-[#F3F4F6]"
              >
                Generic-POS-Ledger
              </h2>
              <button
                ref={mobileNavCloseButtonRef}
                type="button"
                onClick={() => setMobileNavOpen(false)}
                aria-label="Close navigation menu"
                className="apple-btn-press min-h-[38px] min-w-[38px] inline-flex items-center justify-center rounded-[6px] border border-[#dce1e8] dark:border-[#262B36] bg-[#f4f6f9] dark:bg-[#1E232D] text-[#111827] dark:text-[#F3F4F6]"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <nav className="flex-1 space-y-1 p-2.5">
              {navItems.map((item) => {
                const Icon = item.icon;
                const active = activeModule === item.id;
                return (
                  <button
                    key={item.id}
                    type="button"
                    aria-current={active ? 'page' : undefined}
                    onClick={() => {
                      setActiveModule(item.id);
                      setMobileNavOpen(false);
                    }}
                    className={`apple-btn-press min-h-[44px] w-full flex items-center gap-3 rounded-[6px] px-3 py-2 text-left ${
                      active
                        ? 'bg-[#0066cc] text-white dark:bg-[rgba(201,168,106,0.14)] dark:text-[#C9A86A] dark:border dark:border-[#C9A86A]/45'
                        : 'border border-transparent text-[#374151] dark:text-[#D1D5DB] hover:bg-[#f4f6f9] dark:hover:bg-[#1E232D]'
                    }`}
                  >
                    <Icon className="h-4 w-4 shrink-0" />
                    <div className="min-w-0 flex-1">
                      {settings.languageMode !== 'KM' && (
                        <div className="truncate text-[13px] font-medium">{item.labelEn}</div>
                      )}
                      {settings.languageMode !== 'EN' && (
                        <div
                          className={`km-label truncate ${
                            settings.languageMode === 'KM'
                              ? 'text-[13px] font-medium'
                              : 'text-[11px] font-normal'
                          } ${active ? 'text-white/85 dark:text-[#C9A86A]/80' : 'text-[#6b7280] dark:text-[#7D8590]'}`}
                        >
                          {item.labelKm}
                        </div>
                      )}
                    </div>
                  </button>
                );
              })}
            </nav>
          </aside>
        </div>
      )}

      {/* Main Content Area */}
      <div className="flex min-w-0 flex-1 flex-col">
        {/* Compact Institutional Utility Header */}
        <header className="sticky top-0 z-30 border-b border-[#dce1e8] dark:border-[#262B36] bg-[#f4f6f9]/95 dark:bg-[#0F1115]/95 px-4 py-2.5 sm:px-6">
          <div className="mx-auto flex max-w-[1440px] flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-2.5 min-w-0">
              <button
                type="button"
                onClick={() => setMobileNavOpen(true)}
                aria-label="Open navigation menu"
                aria-expanded={mobileNavOpen}
                aria-controls="mobile-nav-dialog"
                className="apple-btn-press md:hidden min-h-[36px] min-w-[36px] inline-flex items-center justify-center rounded-[6px] border border-[#dce1e8] dark:border-[#262B36] bg-white dark:bg-[#161920] text-[#111827] dark:text-[#F3F4F6]"
              >
                <Menu className="h-4 w-4" />
              </button>
              <button
                type="button"
                onClick={() => setSidebarCollapsed((c) => !c)}
                aria-label={sidebarCollapsed ? 'Show left panel' : 'Hide left panel'}
                title={sidebarCollapsed ? 'Show left panel' : 'Hide left panel'}
                aria-pressed={!sidebarCollapsed}
                className="apple-btn-press hidden md:inline-flex min-h-[36px] items-center justify-center gap-1.5 rounded-[6px] border border-[#dce1e8] dark:border-[#262B36] bg-white dark:bg-[#161920] px-2.5 text-xs font-medium text-[#374151] dark:text-[#D1D5DB] hover:bg-[#fafbfc] dark:hover:bg-[#1E232D]"
              >
                {sidebarCollapsed ? (
                  <>
                    <PanelLeftOpen className="h-4 w-4 text-[#0066cc] dark:text-[#C9A86A]" />
                    <span className="km-label hidden lg:inline">{bi('Panel', 'បើកម៉ឺនុយ', settings.languageMode)}</span>
                  </>
                ) : (
                  <>
                    <PanelLeftClose className="h-4 w-4" />
                    <span className="km-label hidden lg:inline">{bi('Hide', 'លាក់ម៉ឺនុយ', settings.languageMode)}</span>
                  </>
                )}
              </button>
              <div className="min-w-0">
                <h1 className="apple-display text-base sm:text-lg font-semibold text-[#111827] dark:text-[#F3F4F6] truncate">
                  {settings.languageMode === 'KM' ? activeNav?.labelKm : activeNav?.labelEn}
                </h1>
                {settings.languageMode === 'BILINGUAL' && activeNav && (
                  <div className="km-label text-[11px] font-normal text-[#6b7280] dark:text-[#7D8590] truncate">
                    {activeNav.labelKm}
                  </div>
                )}
              </div>
            </div>

            {/* Global Language Switcher (ខ្មែរ | EN | BOTH), Light/Dark, Scale, High Contrast */}
            <div className="flex flex-wrap items-center gap-2">
              <div
                role="group"
                aria-label="Language Display Toggle"
                className="inline-flex items-center gap-0.5 rounded-[6px] border border-[#dce1e8] dark:border-[#262B36] bg-white dark:bg-[#161920] p-0.5"
              >
                {(
                  [
                    { id: 'KM', label: 'ខ្មែរ' },
                    { id: 'EN', label: 'EN' },
                    { id: 'BILINGUAL', label: 'BOTH' },
                  ] as Array<{ id: LanguageMode; label: string }>
                ).map((mode) => {
                  const active = settings.languageMode === mode.id;
                  return (
                    <button
                      key={mode.id}
                      type="button"
                      onClick={() => updateSettings({ languageMode: mode.id })}
                      aria-pressed={active}
                      className={`apple-btn-press min-h-[30px] rounded-[5px] px-2 py-0.5 text-[11px] font-semibold whitespace-nowrap ${
                        active
                          ? 'bg-[#0066cc] text-white dark:bg-[rgba(201,168,106,0.14)] dark:text-[#C9A86A] dark:border dark:border-[#C9A86A]/45'
                          : 'text-[#374151] dark:text-[#7D8590] hover:text-[#111827] dark:hover:text-[#F3F4F6]'
                      }`}
                    >
                      {mode.label}
                    </button>
                  );
                })}
              </div>

              <button
                type="button"
                onClick={() => updateSettings({ themeMode: isDark ? 'light' : 'dark' })}
                aria-label={isDark ? 'Switch to Light Mode' : 'Switch to Dark Mode'}
                title={isDark ? 'Switch to Light Mode' : 'Switch to Dark Mode'}
                aria-pressed={isDark}
                className="apple-btn-press min-h-[36px] min-w-[36px] inline-flex items-center justify-center rounded-[6px] border border-[#dce1e8] dark:border-[#262B36] bg-white dark:bg-[#161920] text-[#111827] dark:text-[#C9A86A] hover:bg-[#fafbfc] dark:hover:bg-[#1E232D] shrink-0"
              >
                {isDark ? <Sun className="h-4 w-4" /> : <Moon className="h-4 w-4" />}
              </button>

              <div
                role="group"
                aria-label="Display Size Switcher"
                className="inline-flex items-center gap-0.5 rounded-[6px] border border-[#dce1e8] dark:border-[#262B36] bg-white dark:bg-[#161920] p-0.5"
              >
                <Eye
                  className="ml-1.5 mr-0.5 h-3.5 w-3.5 text-[#6b7280] dark:text-[#7D8590] hidden sm:block"
                  aria-hidden="true"
                />
                {(['100', '125', '150', '175'] as DisplayScale[]).map((sc) => (
                  <button
                    key={sc}
                    type="button"
                    onClick={() => updateSettings({ displayScale: sc })}
                    aria-pressed={settings.displayScale === sc}
                    className={`apple-btn-press min-h-[30px] rounded-[5px] px-2 py-0.5 text-[11px] font-semibold tabular-nums whitespace-nowrap ${
                      settings.displayScale === sc
                        ? 'bg-[#0066cc] text-white dark:bg-[rgba(201,168,106,0.14)] dark:text-[#C9A86A] dark:border dark:border-[#C9A86A]/45'
                        : 'text-[#374151] dark:text-[#7D8590] hover:text-[#111827] dark:hover:text-[#F3F4F6]'
                    }`}
                  >
                    {sc}%
                  </button>
                ))}
              </div>

              <button
                type="button"
                onClick={() => updateSettings({ highContrast: !settings.highContrast })}
                aria-pressed={settings.highContrast}
                className={`apple-btn-press min-h-[36px] inline-flex items-center gap-1.5 rounded-[6px] border px-2.5 py-1 text-[11px] font-semibold whitespace-nowrap ${
                  settings.highContrast
                    ? 'border-[#111827] dark:border-[#F3F4F6] bg-[#111827] dark:bg-[#F3F4F6] text-white dark:text-[#0F1115]'
                    : 'border-[#dce1e8] dark:border-[#262B36] bg-white dark:bg-[#161920] text-[#374151] dark:text-[#D1D5DB] hover:bg-[#fafbfc] dark:hover:bg-[#1E232D]'
                }`}
              >
                <Contrast className="h-3.5 w-3.5 shrink-0" />
                <span className="km-label hidden sm:inline">{bi('Contrast', 'កម្រិតច្បាស់', settings.languageMode)}</span>
              </button>
            </div>
          </div>
        </header>

        {/* Main Viewport */}
        <main className="mx-auto w-full max-w-[1440px] flex-1 space-y-4 p-4 sm:px-6 sm:py-5">
          <AppErrorBoundary key={activeModule}>
            <Suspense
              fallback={
                <div
                  role="status"
                  aria-live="polite"
                  className="ledger-card km-label rounded-[6px] border border-[#dce1e8] bg-white p-6 text-sm text-[#6b7280] dark:border-[#262B36] dark:bg-[#161920] dark:text-[#A1A1AA]"
                >
                  {bi('Loading module…', 'កំពុងផ្ទុកទំព័រ…', settings.languageMode)}
                </div>
              }
            >
            {activeModule !== 'settings' && activeModule !== 'cashflow' && (
              <SessionHeaderBar
                selectedDate={selectedDate}
                onChangeDate={setSelectedDate}
                selectedSession={selectedSession}
                onChangeSession={setSelectedSession}
                hostOverrideCutoff={settings.hostOverrideCutoff}
                onToggleHostOverride={() =>
                  updateSettings({ hostOverrideCutoff: !settings.hostOverrideCutoff })
                }
                activeOrderCount={activeSessionOrderCount}
                languageMode={settings.languageMode}
              />
            )}

            {activeModule === 'cashflow' && (
              <div className="ledger-card flex flex-wrap items-center gap-3 rounded-[6px] border border-[#dce1e8] dark:border-[#262B36] bg-white dark:bg-[#161920] px-4 py-2.5">
                <label
                  htmlFor="cashflow-date-picker"
                  className="km-label text-[13px] font-medium text-[#374151] dark:text-[#D1D5DB]"
                >
                  {bi('Ledger Date', 'កាលបរិច្ឆេទរបាយការណ៍', settings.languageMode)}
                </label>
                <input
                  id="cashflow-date-picker"
                  type="date"
                  value={selectedDate}
                  onChange={(e) => e.target.value && setSelectedDate(e.target.value)}
                  className="min-h-[36px] rounded-[6px] border border-[#dce1e8] dark:border-[#262B36] bg-[#fafbfc] dark:bg-[#1E232D] px-3 py-1 text-[13px] font-medium text-[#111827] dark:text-[#F3F4F6] tabular-nums focus:border-[#0071e3] dark:focus:border-[#C9A86A] focus:outline-none"
                />
              </div>
            )}

            {activeModule === 'pos' && (
              <PosModule
                selectedDate={selectedDate}
                selectedSession={selectedSession}
                isLocked={isPosLocked}
                buyers={buyers}
                sessionOrders={sessionOrders}
                settings={settings}
                prefillDraft={prefillDraft}
                onClearPrefill={() => setPrefillDraft(null)}
                onSaveOrder={handleSaveOrder}
                onVoidOrder={handleVoidOrder}
                onViewInvoice={setInvoiceOrder}
                onSaveBuyer={handleSaveBuyer}
              />
            )}

            {activeModule === 'exposure' && (
              <ExposureModule
                selectedSession={selectedSession}
                sessionOrders={sessionOrders}
                settings={settings}
                onUpdateThreshold={(thresholdKHR) =>
                  updateSettings({ riskAlertThresholdKHR: thresholdKHR })
                }
              />
            )}

            {activeModule === 'simulator' && (
              <RiskSimulatorModule
                selectedSession={selectedSession}
                sessionOrders={sessionOrders}
                settings={settings}
                onUpdateMaxLoss={(maxLossKHR) =>
                  updateSettings({ maxAcceptableSessionLossKHR: maxLossKHR })
                }
              />
            )}

            {activeModule === 'settlement' && (
              <SettlementModule
                selectedDate={selectedDate}
                selectedSession={selectedSession}
                sessionOrders={sessionOrders}
                windowResult={currentWindowResult}
                settings={settings}
                onSaveWindowResult={handleSaveWindowResult}
                onMarkSettlementCleared={handleMarkSettlementCleared}
                onRolloverToEvening={handleRolloverToEvening}
                onUpdateSettings={updateSettings}
              />
            )}

            {activeModule === 'cashflow' && (
              <CashflowModule
                selectedDate={selectedDate}
                buyers={buyers}
                orders={orders}
                windowResults={windowResults}
                payments={payments}
                settings={settings}
                onRecordPayment={handleRecordPayment}
                onReversePayment={handleReversePayment}
              />
            )}

            {activeModule === 'settings' && (
              <>
                {ledgerAccessUiEnabled && (
                  <LedgerAccessPanel languageMode={settings.languageMode} orders={orders} payments={payments} />
                )}
                <BuyersSettingsModule
                buyers={buyers}
                settings={settings}
                onSaveBuyer={handleSaveBuyer}
                onUpdateSettings={updateSettings}
                onResetDemoData={handleResetDemoData}
                onExportBackup={handleExportBackup}
                onImportBackup={handleImportBackup}
                />
              </>
            )}
            </Suspense>
          </AppErrorBoundary>
        </main>
      </div>

      {/* Invoice / Thermal Receipt Modal */}
      {invoiceOrder && (
        <Suspense fallback={null}>
          <InvoiceModal
            order={invoiceOrder}
            hostName={settings.hostName}
            exchangeRate={settings.exchangeRateKHRPerUSD}
            currencyDisplay={settings.currencyDisplay}
            onClose={() => setInvoiceOrder(null)}
          />
        </Suspense>
      )}
    </div>
  );
}
