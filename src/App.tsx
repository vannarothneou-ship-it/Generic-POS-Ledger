import React, { lazy, Suspense, useCallback, useEffect, useRef, useState } from 'react';
import {
  BarChart3,
  CheckSquare,
  ClipboardList,
  Cloud,
  Menu,
  PanelLeftClose,
  PanelLeftOpen,
  QrCode,
  Receipt,
  RefreshCw,
  Send,
  Settings,
  Sparkles,
  X,
  Zap,
} from 'lucide-react';
import { AccessibleModal } from './components/AccessibleModal';
import { AppErrorBoundary } from './components/AppErrorBoundary';
import { CommandPaletteModal } from './components/CommandPaletteModal';
import { DashboardSummary } from './components/DashboardSummary';
import { HeaderDisplayPopover } from './components/HeaderDisplayPopover';
import { ModuleSkeleton } from './components/ModuleSkeleton';
import { SaveStatusBadge } from './components/SaveStatusBadge';
import { SessionHeaderBar } from './components/SessionHeaderBar';
import { emitAppToast, ToastHost } from './components/ToastHost';
import { useLedgerWorkspace } from './hooks/useLedgerWorkspace';
import { useTelegramAutoPush } from './hooks/useTelegramAutoPush';
import { BatchOrder, getSessionGameMode, LanguageMode, SESSION_CONFIGS } from './types/pos';
import { getCurrentOrNextSession } from './utils/drawSchedule';
import { bi, formatWholeNumber, getTodayISO } from './utils/formatters';

const InvoiceModal = lazy(() =>
  import('./components/InvoiceModal').then((module) => ({ default: module.InvoiceModal }))
);
const QrVerifyModal = lazy(() =>
  import('./components/QrVerifyModal').then((module) => ({ default: module.QrVerifyModal }))
);
const TelegramKhqrMonitorDrawer = lazy(() =>
  import('./components/TelegramKhqrMonitorDrawer').then((module) => ({
    default: module.TelegramKhqrMonitorDrawer,
  }))
);
const PosModule = lazy(() =>
  import('./components/PosModule').then((module) => ({ default: module.PosModule }))
);
const AnalyticsHubModule = lazy(() =>
  import('./components/AnalyticsHubModule').then((module) => ({
    default: module.AnalyticsHubModule,
  }))
);
const SettlementModule = lazy(() =>
  import('./components/SettlementModule').then((module) => ({ default: module.SettlementModule }))
);
const ArchiveReportModule = lazy(() =>
  import('./components/ArchiveReportModule').then((module) => ({
    default: module.ArchiveReportModule,
  }))
);
const CashflowModule = lazy(() =>
  import('./components/CashflowModule').then((module) => ({ default: module.CashflowModule }))
);
const BuyersSettingsModule = lazy(() =>
  import('./components/BuyersSettingsModule').then((module) => ({
    default: module.BuyersSettingsModule,
  }))
);
const LedgerAccessPanel = lazy(() =>
  import('./components/LedgerAccessPanel').then((module) => ({
    default: module.LedgerAccessPanel,
  }))
);

const ledgerAccessUiEnabled =
  (import.meta as ImportMeta & { env?: Record<string, unknown> }).env
    ?.VITE_LEDGER_ACCESS_ENABLED === 'true';

type NavModule = 'pos' | 'archive' | 'exposure' | 'simulator' | 'intelligence' | 'settlement' | 'cashflow' | 'settings';

export default function App() {
  const {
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
    pullRemoteCloudUpdates,
  } = useLedgerWorkspace();

  useTelegramAutoPush();

  const [activeModule, setActiveModuleRaw] = useState<NavModule>(() => {
    try {
      const saved =
        typeof window !== 'undefined' ? window.localStorage.getItem('pos_active_module_v1') : null;
      if (
        saved === 'settlement' ||
        saved === 'pos' ||
        saved === 'archive' ||
        saved === 'intelligence' ||
        saved === 'cashflow' ||
        saved === 'settings'
      ) {
        return saved;
      }
    } catch {
      // ignore storage errors
    }
    return settings.defaultStartModule ?? 'settlement';
  });
  const [analyticsInitialTab, setAnalyticsInitialTab] = useState<'ai' | 'exposure' | 'simulator'>('ai');
  const [qrVerifyOpen, setQrVerifyOpen] = useState(false);
  const [khqrMonitorOpen, setKhqrMonitorOpen] = useState(false);
  const [cloudModalOpen, setCloudModalOpen] = useState(false);
  const [invoiceAutoPrint, setInvoiceAutoPrint] = useState(false);
  const [headerHidden, setHeaderHidden] = useState(false);

  useEffect(() => {
    if (typeof window === 'undefined') return;
    let lastY = window.scrollY;
    const onScroll = () => {
      const y = window.scrollY;
      if (y <= 28) {
        setHeaderHidden(false);
      } else if (y - lastY > 10 && y > 72) {
        setHeaderHidden(true);
      } else if (lastY - y > 6) {
        setHeaderHidden(false);
      }
      lastY = y;
    };
    window.addEventListener('scroll', onScroll, { passive: true });
    return () => window.removeEventListener('scroll', onScroll);
  }, []);

  // Pull-to-refresh state (drag down at top of viewport to snap to live/current session & refresh)
  const [pullDistance, setPullDistance] = useState(0);
  const [isRefreshingPull, setIsRefreshingPull] = useState(false);
  const pullStartYRef = useRef<number | null>(null);
  const pullActiveRef = useRef(false);
  const [rapidCounterMode, setRapidCounterMode] = useState<boolean>(() => {
    try {
      return typeof window !== 'undefined' && window.localStorage.getItem('pos_rapid_counter_mode_v1') === '1';
    } catch {
      return false;
    }
  });

  useEffect(() => {
    try {
      window.localStorage.setItem('pos_rapid_counter_mode_v1', rapidCounterMode ? '1' : '0');
    } catch {
      // ignore storage errors
    }
  }, [rapidCounterMode]);
  const setActiveModule = useCallback((next: NavModule) => {
    let resolved: NavModule = next;
    if (next === 'exposure') {
      setAnalyticsInitialTab('exposure');
      resolved = 'intelligence';
    } else if (next === 'simulator') {
      setAnalyticsInitialTab('simulator');
      resolved = 'intelligence';
    } else if (next === 'intelligence') {
      setAnalyticsInitialTab('ai');
    }
    try {
      if (typeof window !== 'undefined') {
        window.localStorage.setItem('pos_active_module_v1', resolved);
      }
    } catch {
      // ignore storage errors
    }
    const doc = document as Document & {
      startViewTransition?: (cb: () => void) => void;
    };
    const reduced =
      typeof window !== 'undefined' &&
      window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
    if (!reduced && typeof doc.startViewTransition === 'function') {
      doc.startViewTransition(() => setActiveModuleRaw(resolved));
    } else {
      setActiveModuleRaw(resolved);
    }
  }, []);

  const triggerLiveSessionRefresh = useCallback(() => {
    const gameMode = getSessionGameMode(selectedSession);
    const today = getTodayISO();
    const targetSession = getCurrentOrNextSession(gameMode);
    setSelectedDate(today);
    setSelectedSession(targetSession);
    void pullRemoteCloudUpdates();
    window.dispatchEvent(new CustomEvent('pos:force-refresh-results'));
    const cfg = SESSION_CONFIGS[targetSession];
    emitAppToast(
      bi(
        `Refreshed to current session: ${cfg.windowTimeLabel}`,
        `បានធ្វើបច្ចុប្បន្នភាពទៅម៉ោងបច្ចុប្បន្ន៖ ${cfg.windowTimeLabel}`,
        settings.languageMode
      ),
      'success'
    );
  }, [
    pullRemoteCloudUpdates,
    selectedSession,
    setSelectedDate,
    setSelectedSession,
    settings.languageMode,
  ]);

  const handleMainTouchStart = useCallback((e: React.TouchEvent<HTMLElement>) => {
    if (typeof window === 'undefined' || window.scrollY > 4 || isRefreshingPull) {
      pullStartYRef.current = null;
      pullActiveRef.current = false;
      return;
    }
    pullStartYRef.current = e.touches[0]?.clientY ?? null;
    pullActiveRef.current = true;
  }, [isRefreshingPull]);

  const handleMainTouchMove = useCallback((e: React.TouchEvent<HTMLElement>) => {
    if (!pullActiveRef.current || pullStartYRef.current === null) return;
    if (window.scrollY > 4) {
      pullActiveRef.current = false;
      setPullDistance(0);
      return;
    }
    const currentY = e.touches[0]?.clientY ?? pullStartYRef.current;
    const delta = currentY - pullStartYRef.current;
    if (delta > 8) {
      const damped = Math.min(92, Math.round((delta - 8) * 0.55));
      setPullDistance(damped);
    } else {
      setPullDistance(0);
    }
  }, []);

  const handleMainTouchEnd = useCallback(() => {
    if (!pullActiveRef.current) return;
    pullActiveRef.current = false;
    pullStartYRef.current = null;
    if (pullDistance >= 58) {
      setIsRefreshingPull(true);
      setPullDistance(44);
      triggerLiveSessionRefresh();
      window.setTimeout(() => {
        setIsRefreshingPull(false);
        setPullDistance(0);
      }, 650);
    } else {
      setPullDistance(0);
    }
  }, [pullDistance, triggerLiveSessionRefresh]);
  const [mobileNavOpen, setMobileNavOpen] = useState<boolean>(false);
  const [commandOpen, setCommandOpen] = useState<boolean>(false);
  const mobileNavPanelRef = useRef<HTMLElement | null>(null);
  const mobileNavCloseButtonRef = useRef<HTMLButtonElement | null>(null);
  const [sidebarCollapsed, setSidebarCollapsed] = useState<boolean>(() => {
    try {
      const saved =
        window.localStorage.getItem('pos_ledger_sidebar_collapsed') ??
        window.localStorage.getItem('generic_pos_pro_sidebar_collapsed');
      if (saved !== null) return saved === '1';
      // Default to compact 68px icon rail on iPad/tablet viewports (768px-1279px)
      return window.innerWidth >= 768 && window.innerWidth < 1280;
    } catch {
      return false;
    }
  });

  useEffect(() => {
    try {
      window.localStorage.setItem(
        'pos_ledger_sidebar_collapsed',
        sidebarCollapsed ? '1' : '0'
      );
    } catch {
      // Ignore storage failures
    }
  }, [sidebarCollapsed]);

  // Global Cmd+K / Ctrl+K command palette shortcut
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'k') {
        event.preventDefault();
        setCommandOpen((prev) => !prev);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);

  const handleJumpToNewTicket = useCallback(() => {
    setActiveModule('pos');
    window.requestAnimationFrame(() => {
      const el = document.getElementById('shorthand-batch-input') as HTMLTextAreaElement | null;
      if (el) {
        el.scrollIntoView({ behavior: 'smooth', block: 'center' });
        el.focus();
      }
    });
  }, []);

  const handleQuickMarkPaid = useCallback(
    (order: BatchOrder): string | null => {
      if (order.status !== 'ACTIVE' || order.paymentMode !== 'CREDIT') return null;
      const remaining = Math.max(0, order.netTotalKHR - order.paidAmountKHR);
      if (remaining <= 0) return null;
      const buyer = buyers.find((b) => b.id === order.buyerId);
      if (!buyer) return null;
      try {
        handleRecordPayment(
          buyer,
          remaining,
          'COLLECT_CREDIT',
          `Quick paid #${order.id}`,
          order.id
        );
        return null;
      } catch (error) {
        return error instanceof Error ? error.message : 'Unable to mark ticket as paid.';
      }
    },
    [buyers, handleRecordPayment]
  );

  // Keep keyboard focus inside the mobile navigation drawer and restore it on close.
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

  const lang = settings.languageMode;
  const isDark = settings.themeMode === 'dark';

  const navGroups: Array<{
    key: string;
    headingEn: string;
    headingKm: string;
    items: Array<{
      id: NavModule;
      labelEn: string;
      labelKm: string;
      icon: React.ComponentType<{ className?: string }>;
    }>;
  }> = [
    {
      key: 'desk',
      headingEn: 'Daily Desk',
      headingKm: 'ប្រតិបត្តិការប្រចាំថ្ងៃ',
      items: [
        { id: 'settlement', labelEn: 'Results & Settle', labelKm: 'លទ្ធផល និងទូទាត់', icon: CheckSquare },
        { id: 'pos', labelEn: 'POS & Orders', labelKm: 'ការលក់ និងវិក្កយបត្រ', icon: Receipt },
        { id: 'archive', labelEn: 'Master Archive & P&L', labelKm: 'បញ្ជីសរុប & ប្រវត្តិ', icon: ClipboardList },
      ],
    },
    {
      key: 'ledger',
      headingEn: 'Analytics & Ledger',
      headingKm: 'វិភាគ និងហិរញ្ញវត្ថុ',
      items: [
        {
          id: 'intelligence',
          labelEn: 'AI & Risk Hub',
          labelKm: 'វិភាគ AI & ហានិភ័យ',
          icon: Sparkles,
        },
        { id: 'cashflow', labelEn: 'Cashflow & Ledger', labelKm: 'ហិរញ្ញវត្ថុ និងជំពាក់', icon: BarChart3 },
      ],
    },
    {
      key: 'admin',
      headingEn: 'Directory',
      headingKm: 'ការគ្រប់គ្រង',
      items: [
        { id: 'settings', labelEn: 'Customers & Settings', labelKm: 'អតិថិជន និងកំណត់', icon: Settings },
      ],
    },
  ];

  const navItems = navGroups.flatMap((g) => g.items);
  const activeNav = navItems.find((n) => n.id === activeModule);
  const brandTitle = bi('POS & Lottery Ledger', 'ប្រព័ន្ធបញ្ជីលក់ និងទូទាត់', lang);

  if (blockingError) {
    return (
      <main
        role="alert"
        className="min-h-screen bg-[var(--bg-canvas)] text-[var(--text-primary)] flex items-center justify-center p-6"
      >
        <section className="ledger-card w-full max-w-xl rounded-[6px] border border-[var(--status-warning-border)] bg-[var(--bg-surface)] p-6">
          <h1 className="km-label text-xl font-semibold">
            {bi('Saved data needs attention', 'ទិន្នន័យរក្សាទុកត្រូវការការត្រួតពិនិត្យ', lang)}
          </h1>
          <p className="km-label mt-3 text-sm text-[var(--text-secondary)]">
            {bi(
              'The application could not safely load or sync its local data due to a conflict or invalid storage state. Existing data was preserved and writes are paused.',
              'កម្មវិធីមិនអាចផ្ទុក ឬរក្សាទុកទិន្នន័យដោយសុវត្ថិភាពបានទេ។ ទិន្នន័យចាស់ត្រូវបានរក្សាទុកដដែល។',
              lang
            )}
          </p>
          <p className="mt-3 rounded-[6px] border border-[var(--border-hairline)] bg-[var(--bg-subtle)] p-3 text-sm font-mono">
            {blockingError.message}
          </p>
          <p className="km-label mt-3 text-xs text-[var(--text-muted)]">
            {bi(
              'Reload to read the latest snapshot, or replace with demo data only if recovery is not needed.',
              'សូមផ្ទុកទំព័រឡើងវិញ ឬប្រើទិន្នន័យសាកល្បងថ្មី។',
              lang
            )}
          </p>
          <div className="mt-5 flex flex-wrap gap-2">
            <button
              type="button"
              onClick={() => window.location.reload()}
              className="apple-btn-press km-label min-h-[44px] rounded-[6px] border border-[var(--border-strong)] px-4 py-2 text-sm font-semibold text-[var(--text-primary)] hover:bg-[var(--bg-subtle)]"
            >
              {bi('Reload saved data', 'ផ្ទុកទិន្នន័យឡើងវិញ', lang)}
            </button>
            <button
              type="button"
              onClick={handleResetDemoData}
              className="apple-btn-primary km-label min-h-[44px] px-4 py-2 text-sm font-semibold"
            >
              {bi('Replace with demo data and continue', 'ជំនួសដោយទិន្នន័យសាកល្បង', lang)}
            </button>
          </div>
        </section>
      </main>
    );
  }

  return (
    <div className="min-h-screen bg-[var(--bg-canvas)] text-[var(--text-primary)] flex flex-col md:flex-row">
      {/* Desktop & Tablet Detached Floating Left Rail (68px icon rail <-> 216px/244px expanded) */}
      <aside
        className={`floating-rail glass-bar hidden md:flex md:shrink-0 md:flex-col md:sticky md:top-3 md:ml-2 lg:ml-3 md:my-3 md:h-[calc(100dvh-1.5rem)] rounded-2xl border border-[var(--glass-border)] shadow-lg shadow-slate-900/5 dark:shadow-black/30 overflow-hidden ${
          sidebarCollapsed ? 'md:w-[68px]' : 'md:w-[196px] lg:w-[244px]'
        }`}
      >
        <div
          className={`flex items-center border-b border-[var(--border-hairline)] py-3.5 ${
            sidebarCollapsed ? 'justify-center px-2' : 'justify-between gap-2 px-3.5'
          }`}
        >
          <button
            type="button"
            onClick={() => window.location.reload()}
            title={bi('Click PL logo to refresh page', 'ចុចលើ PL ដើម្បីផ្ទុកទំព័រឡើងវិញ', lang)}
            aria-label={bi('Refresh page', 'ផ្ទុកទំព័រឡើងវិញ', lang)}
            className="apple-btn-press flex items-center gap-2.5 min-w-0 text-left group"
          >
            <div
              aria-hidden="true"
              className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-[#0265DC] dark:bg-[#d4b170] text-white dark:text-[#0b0e14] font-mono-digits text-xs font-bold tracking-tight shadow-xs group-hover:scale-105 transition-transform"
            >
              PL
            </div>
            {!sidebarCollapsed && (
              <div className="min-w-0">
                <div className="apple-display km-label truncate text-[13.5px] font-semibold tracking-tight text-[var(--text-primary)] group-hover:text-[#0265DC] transition-colors">
                  {brandTitle}
                </div>
                <div className="truncate text-[11px] text-[var(--text-muted)]">
                  {settings.hostName}
                </div>
              </div>
            )}
          </button>
          {!sidebarCollapsed && (
            <button
              type="button"
              onClick={() => setSidebarCollapsed(true)}
              aria-label={bi('Collapse sidebar', 'បង្រួមម៉ឺនុយ', lang)}
              title={bi('Collapse sidebar', 'បង្រួមម៉ឺនុយ', lang)}
              className="apple-btn-press min-h-[34px] min-w-[34px] shrink-0 inline-flex items-center justify-center rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-subtle)] text-[var(--text-secondary)] hover:border-[var(--border-strong)] hover:text-[var(--text-primary)]"
            >
              <PanelLeftClose className="h-4 w-4" aria-hidden="true" />
            </button>
          )}
        </div>

        <nav
          aria-label={bi('Primary Navigation', 'ម៉ឺនុយចម្បង', lang)}
          className={`flex-1 overflow-y-auto py-3 space-y-4 ${sidebarCollapsed ? 'px-2' : 'px-2.5'}`}
        >
          {navGroups.map((group) => (
            <div key={group.key} className="space-y-1">
              {!sidebarCollapsed ? (
                <div className="km-label px-2.5 pb-0.5 text-[10px] font-semibold uppercase tracking-[0.08em] text-[var(--text-muted)]">
                  {bi(group.headingEn, group.headingKm, lang)}
                </div>
              ) : (
                <div className="mx-auto my-1 h-px w-6 bg-[var(--border-hairline)]" aria-hidden="true" />
              )}
              {group.items.map((item) => {
                const Icon = item.icon;
                const active = activeModule === item.id;
                const itemLabel = bi(item.labelEn, item.labelKm, lang);
                return (
                  <button
                    key={item.id}
                    type="button"
                    aria-current={active ? 'page' : undefined}
                    aria-label={sidebarCollapsed ? itemLabel : undefined}
                    title={sidebarCollapsed ? itemLabel : undefined}
                    onClick={() => setActiveModule(item.id)}
                    className={`apple-btn-press min-h-[42px] w-full flex items-center rounded-xl transition-all ${
                      sidebarCollapsed ? 'justify-center px-0' : 'gap-2.5 px-3 py-2 text-left'
                    } ${
                      active
                        ? 'nav-item-active shadow-xs'
                        : 'border border-transparent text-[var(--text-secondary)] hover:bg-[var(--bg-subtle)] hover:text-[var(--text-primary)]'
                    }`}
                  >
                    <Icon className="h-[18px] w-[18px] shrink-0" aria-hidden="true" />
                    {!sidebarCollapsed && (
                      <div className="min-w-0 flex-1">
                        {lang !== 'KM' && (
                          <div className="truncate text-[13px] font-medium leading-snug">{item.labelEn}</div>
                        )}
                        {lang !== 'EN' && (
                          <div
                            className={`km-label truncate ${
                              lang === 'KM'
                                ? 'text-[13px] font-medium'
                                : 'mt-0.5 text-[11px] font-normal'
                            } ${
                              active ? 'text-[var(--accent-primary)]' : 'text-[var(--text-muted)]'
                            }`}
                          >
                            {item.labelKm}
                          </div>
                        )}
                      </div>
                    )}
                  </button>
                );
              })}
            </div>
          ))}
        </nav>

        <div className="border-t border-[var(--border-hairline)] p-2.5 space-y-2">
          {sidebarCollapsed ? (
            <div className="flex flex-col items-center gap-1.5">
              <button
                type="button"
                aria-pressed={rapidCounterMode}
                onClick={() => setRapidCounterMode((prev) => !prev)}
                aria-label={bi('Rapid Counter Mode', 'របៀបលក់រហ័ស', lang)}
                title={bi(
                  'Rapid Counter Mode (skip invoice popup on save)',
                  'របៀបលក់រហ័ស (មិនបើកវិក្កយបត្រពេលរក្សាទុក)',
                  lang
                )}
                className={`apple-btn-press min-h-[38px] w-full inline-flex items-center justify-center rounded-xl border transition-colors ${
                  rapidCounterMode
                    ? 'border-[#0D9488] bg-teal-50 text-[#0D9488] dark:border-teal-700 dark:bg-teal-950/40 dark:text-teal-300'
                    : 'border-[var(--border-hairline)] bg-[var(--bg-subtle)] text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                }`}
              >
                <Zap className="h-4 w-4" aria-hidden="true" />
              </button>
              {ledgerAccessUiEnabled && (
                <button
                  type="button"
                  onClick={() => setCloudModalOpen(true)}
                  aria-label={bi('Cloud Account & Sync', 'គណនី Cloud & សមកាលកម្ម', lang)}
                  title={bi('Cloud Account & Sync', 'គណនី Cloud & សមកាលកម្ម', lang)}
                  className="apple-btn-press min-h-[38px] w-full inline-flex items-center justify-center rounded-xl border border-blue-200 bg-blue-50/70 text-[#0265DC] dark:border-blue-900/60 dark:bg-blue-950/40 dark:text-blue-300"
                >
                  <Cloud className="h-4 w-4" aria-hidden="true" />
                </button>
              )}
              <button
                type="button"
                onClick={() => setSidebarCollapsed(false)}
                aria-label={bi('Expand sidebar', 'ពង្រីកម៉ឺនុយ', lang)}
                title={bi('Expand sidebar', 'ពង្រីកម៉ឺនុយ', lang)}
                className="apple-btn-press min-h-[38px] w-full inline-flex items-center justify-center rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-subtle)] text-[var(--accent-primary)] hover:border-[var(--border-strong)]"
              >
                <PanelLeftOpen className="h-4 w-4" aria-hidden="true" />
              </button>
            </div>
          ) : (
            <>
              <button
                type="button"
                aria-pressed={rapidCounterMode}
                onClick={() => setRapidCounterMode((prev) => !prev)}
                title={bi(
                  'Skip opening the invoice popup after saving a ticket for faster counter entry',
                  'រក្សាទុកសំបុត្រដោយមិនបើកផ្ទាំងវិក្កយបត្រ ដើម្បីវាយបញ្ចូលបានលឿន',
                  lang
                )}
                className={`apple-btn-press km-label min-h-[38px] w-full flex items-center justify-between gap-2 rounded-xl border px-3 py-2 text-left text-[11.5px] font-semibold transition-colors ${
                  rapidCounterMode
                    ? 'border-[#0D9488] bg-teal-50/90 text-[#0D9488] dark:border-teal-700 dark:bg-teal-950/40 dark:text-teal-300'
                    : 'border-[var(--border-hairline)] bg-[var(--bg-subtle)] text-[var(--text-secondary)] hover:border-[var(--border-strong)] hover:text-[var(--text-primary)]'
                }`}
              >
                <span className="flex items-center gap-2 min-w-0">
                  <Zap className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                  <span className="truncate">{bi('Rapid Mode', 'លក់រហ័ស', lang)}</span>
                </span>
                <span className="lottery-digits text-[10px] font-bold">
                  {rapidCounterMode ? 'ON' : 'OFF'}
                </span>
              </button>

              {ledgerAccessUiEnabled && (
                <button
                  type="button"
                  onClick={() => setCloudModalOpen(true)}
                  className="apple-btn-press km-label min-h-[38px] w-full flex items-center justify-between gap-2 rounded-xl border border-blue-200/80 bg-blue-50/60 px-3 py-2 text-left text-[11.5px] font-semibold text-[#0265DC] hover:border-[#0265DC] dark:border-blue-900/60 dark:bg-blue-950/40 dark:text-blue-300"
                >
                  <span className="flex items-center gap-2 min-w-0">
                    <Cloud className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                    <span className="truncate">{bi('Cloud Sync', 'គណនី Cloud', lang)}</span>
                  </span>
                  <span className="h-2 w-2 rounded-full bg-emerald-500 shrink-0" aria-hidden="true" />
                </button>
              )}

              <div className="flex items-center justify-between gap-1.5">
                <SaveStatusBadge
                  sync={syncSnapshot}
                  languageMode={lang}
                  onRetry={handleRetrySync}
                />
              </div>

              <div className="rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-subtle)] px-3 py-2">
                <div className="km-label text-[10px] font-semibold uppercase tracking-[0.08em] text-[var(--text-muted)]">
                  {bi('FX Reference', 'អត្រាប្តូរប្រាក់', lang)}
                </div>
                <div className="mt-0.5 font-mono-digits text-[12px] font-semibold text-[var(--text-primary)]">
                  1 USD = {formatWholeNumber(settings.exchangeRateKHRPerUSD)} KHR
                </div>
              </div>
            </>
          )}
        </div>
      </aside>

      {/* Mobile Navigation Panel (< md) */}
      {mobileNavOpen && (
        <div className="fixed inset-0 z-50 flex md:hidden">
          <div
            aria-hidden="true"
            className="fixed inset-0 bg-slate-950/55 backdrop-blur-[2px] transition-opacity"
            onClick={() => setMobileNavOpen(false)}
          />
          <aside
            id="mobile-nav-dialog"
            ref={mobileNavPanelRef}
            role="dialog"
            aria-modal="true"
            aria-labelledby="mobile-nav-title"
            tabIndex={-1}
            className="drawer-slide-in relative z-10 flex w-72 max-w-[85vw] flex-col bg-[var(--bg-surface)] border-r border-[var(--border-hairline)] shadow-2xl"
          >
            <div className="flex items-center justify-between border-b border-[var(--border-hairline)] px-4 py-3.5">
              <button
                type="button"
                onClick={() => window.location.reload()}
                aria-label={bi('Refresh page', 'ផ្ទុកទំព័រឡើងវិញ', lang)}
                className="apple-btn-press flex items-center gap-2.5 min-w-0 text-left"
              >
                <div
                  aria-hidden="true"
                  className="flex h-8 w-8 shrink-0 items-center justify-center rounded-xl bg-[#0265DC] dark:bg-[#d4b170] text-white dark:text-[#0b0e14] font-mono-digits text-xs font-bold"
                >
                  PL
                </div>
                <h2
                  id="mobile-nav-title"
                  className="apple-display km-label truncate text-sm font-semibold text-[var(--text-primary)]"
                >
                  {brandTitle}
                </h2>
              </button>
              <button
                ref={mobileNavCloseButtonRef}
                type="button"
                onClick={() => setMobileNavOpen(false)}
                aria-label={bi('Close navigation menu', 'បិទម៉ឺនុយ', lang)}
                className="apple-btn-press min-h-[44px] min-w-[44px] inline-flex items-center justify-center rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-subtle)] text-[var(--text-primary)]"
              >
                <X className="h-4 w-4" aria-hidden="true" />
              </button>
            </div>
            <nav className="flex-1 overflow-y-auto px-3 py-3 space-y-4">
              {navGroups.map((group) => (
                <div key={group.key} className="space-y-1">
                  <div className="km-label px-2.5 pb-0.5 text-[10px] font-semibold uppercase tracking-[0.08em] text-[var(--text-muted)]">
                    {bi(group.headingEn, group.headingKm, lang)}
                  </div>
                  {group.items.map((item) => {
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
                        className={`apple-btn-press min-h-[44px] w-full flex items-center gap-3 rounded-xl px-3 py-2 text-left ${
                          active
                            ? 'nav-item-active'
                            : 'border border-transparent text-[var(--text-secondary)] hover:bg-[var(--bg-subtle)]'
                        }`}
                      >
                        <Icon className="h-4 w-4 shrink-0" aria-hidden="true" />
                        <div className="min-w-0 flex-1">
                          {lang !== 'KM' && (
                            <div className="text-[13px] font-medium leading-snug">{item.labelEn}</div>
                          )}
                          {lang !== 'EN' && (
                            <div
                              className={`km-label ${
                                lang === 'KM'
                                  ? 'text-[13px] font-medium'
                                  : 'text-[11px] font-normal'
                              } ${active ? 'text-[var(--accent-primary)]' : 'text-[var(--text-muted)]'}`}
                            >
                              {item.labelKm}
                            </div>
                          )}
                        </div>
                      </button>
                    );
                  })}
                </div>
              ))}
            </nav>
            <div className="border-t border-[var(--border-hairline)] p-3 space-y-2">
              <button
                type="button"
                aria-pressed={rapidCounterMode}
                onClick={() => setRapidCounterMode((prev) => !prev)}
                className={`apple-btn-press km-label min-h-[42px] w-full flex items-center justify-between gap-2 rounded-xl border px-3 py-2 text-left text-xs font-semibold transition-colors ${
                  rapidCounterMode
                    ? 'border-[#0D9488] bg-teal-50 text-[#0D9488] dark:border-teal-700 dark:bg-teal-950/40 dark:text-teal-300'
                    : 'border-[var(--border-hairline)] bg-[var(--bg-subtle)] text-[var(--text-secondary)]'
                }`}
              >
                <span className="flex items-center gap-2">
                  <Zap className="h-4 w-4 shrink-0" aria-hidden="true" />
                  <span>{bi('Rapid Counter Mode', 'លក់រហ័ស (មិនបើកវិក្កយបត្រ)', lang)}</span>
                </span>
                <span className="lottery-digits text-[11px] font-bold">
                  {rapidCounterMode ? 'ON' : 'OFF'}
                </span>
              </button>
              {ledgerAccessUiEnabled && (
                <button
                  type="button"
                  onClick={() => {
                    setMobileNavOpen(false);
                    setCloudModalOpen(true);
                  }}
                  className="apple-btn-press km-label min-h-[42px] w-full flex items-center justify-between gap-2 rounded-xl border border-blue-200 bg-blue-50/70 px-3 py-2 text-left text-xs font-semibold text-[#0265DC] dark:border-blue-900/60 dark:bg-blue-950/40 dark:text-blue-300"
                >
                  <span className="flex items-center gap-2">
                    <Cloud className="h-4 w-4 shrink-0" aria-hidden="true" />
                    <span>{bi('Cloud Sync & Login', 'គណនី Cloud & សមកាលកម្ម', lang)}</span>
                  </span>
                  <span className="h-2 w-2 rounded-full bg-emerald-500" aria-hidden="true" />
                </button>
              )}
              <div className="flex items-center justify-between gap-2">
                <SaveStatusBadge
                  sync={syncSnapshot}
                  languageMode={lang}
                  onRetry={handleRetrySync}
                />
              </div>
              <div className="rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-subtle)] px-3 py-2">
                <div className="km-label text-[10px] font-semibold uppercase tracking-[0.08em] text-[var(--text-muted)]">
                  {bi('FX Reference', 'អត្រាប្តូរប្រាក់', lang)}
                </div>
                <div className="mt-0.5 font-mono-digits text-[12px] font-semibold text-[var(--text-primary)]">
                  1 USD = {formatWholeNumber(settings.exchangeRateKHRPerUSD)} KHR
                </div>
              </div>
            </div>
          </aside>
        </div>
      )}

      {/* Main Content Area */}
      <div className="flex min-w-0 flex-1 flex-col">
        {/* Auto-Hiding 2-Row Command Bar: glides out on scroll down, reappears smoothly on scroll up */}
        <header
          className={`app-top-bar glass-bar sticky top-0 z-30 px-3 py-2 sm:px-5 sm:py-2.5 no-print transition-transform duration-200 ease-out will-change-transform ${
            headerHidden && !mobileNavOpen ? '-translate-y-full pointer-events-none' : 'translate-y-0'
          }`}
        >
          <div className="mx-auto max-w-[1440px] flex flex-col gap-2">
            {/* Row 1: Left [Menu + Title + Merged Date & VN/KH] | Right [QR + Display] */}
            <div className="flex items-center justify-between gap-2 min-w-0">
              <div className="flex items-center gap-2 min-w-0 flex-1 overflow-x-auto no-scrollbar">
                <button
                  type="button"
                  onClick={() => setMobileNavOpen(true)}
                  aria-label={bi('Open navigation menu', 'បើកម៉ឺនុយ', lang)}
                  aria-expanded={mobileNavOpen}
                  aria-controls="mobile-nav-dialog"
                  className="apple-btn-press md:hidden min-h-[36px] min-w-[36px] shrink-0 inline-flex items-center justify-center rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-surface)] text-[var(--text-primary)]"
                >
                  <Menu className="h-[17px] w-[17px]" aria-hidden="true" />
                </button>

                <div className="min-w-0 hidden lg:block shrink-0 pr-1">
                  <h1 className="apple-display km-label truncate text-[16px] font-semibold tracking-tight text-[var(--text-primary)]">
                    {lang === 'KM' ? activeNav?.labelKm : activeNav?.labelEn}
                  </h1>
                </div>

                {activeModule !== 'settings' ? (
                  <SessionHeaderBar
                    embedded
                    part="date-mode"
                    selectedDate={selectedDate}
                    onChangeDate={setSelectedDate}
                    selectedSession={selectedSession}
                    onChangeSession={setSelectedSession}
                    hostOverrideCutoff={settings.hostOverrideCutoff}
                    onToggleHostOverride={() =>
                      updateSettings({ hostOverrideCutoff: !settings.hostOverrideCutoff })
                    }
                    activeOrderCount={activeSessionOrderCount}
                    languageMode={lang}
                  />
                ) : (
                  <h1 className="apple-display km-label lg:hidden truncate text-[15px] font-semibold tracking-tight text-[var(--text-primary)]">
                    {lang === 'KM' ? activeNav?.labelKm : activeNav?.labelEn}
                  </h1>
                )}
              </div>

              {/* Clean Right Utility Cluster (Bot/KHQR + QR + Display) */}
              <div className="flex items-center gap-1.5 shrink-0">
                <button
                  type="button"
                  onClick={() => setKhqrMonitorOpen(true)}
                  title={bi('Telegram Intake & Bakong KHQR Monitor', 'ត្រួតពិនិត្យ Telegram & Bakong KHQR', lang)}
                  aria-label={bi('Telegram Intake & Bakong KHQR Monitor', 'ត្រួតពិនិត្យ Telegram & Bakong KHQR', lang)}
                  className="apple-btn-press km-label h-[34px] inline-flex items-center gap-1.5 rounded-[9px] border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-2 sm:px-2.5 text-[11px] font-semibold text-[var(--text-secondary)] hover:border-[#2563EB] hover:text-[#2563EB] whitespace-nowrap"
                >
                  <Send className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                  <span className="hidden sm:inline">KHQR</span>
                </button>
                <button
                  type="button"
                  onClick={() => setQrVerifyOpen(true)}
                  title={bi('Scan & verify invoice QR code', 'ស្កេនផ្ទៀងផ្ទាត់ QR វិក្កយបត្រ', lang)}
                  aria-label={bi('Scan & verify invoice QR code', 'ស្កេនផ្ទៀងផ្ទាត់ QR វិក្កយបត្រ', lang)}
                  className="apple-btn-press km-label h-[34px] inline-flex items-center gap-1.5 rounded-[9px] border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-2 sm:px-2.5 text-[11px] font-semibold text-[var(--text-secondary)] hover:border-[#2563EB] hover:text-[#2563EB] whitespace-nowrap"
                >
                  <QrCode className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                  <span className="hidden sm:inline">{bi('QR', 'ផ្ទៀង QR', lang)}</span>
                </button>

                <HeaderDisplayPopover
                  settings={settings}
                  onUpdateSettings={updateSettings}
                />
              </div>
            </div>

            {/* Row 2: Dedicated Full-Width Chronological Session Time Selector with ON-AIR Indicator */}
            {activeModule !== 'settings' && (
              <div className="flex items-center border-t border-[var(--border-hairline)]/60 pt-1.5 min-w-0">
                <SessionHeaderBar
                  embedded
                  part="times"
                  selectedDate={selectedDate}
                  onChangeDate={setSelectedDate}
                  selectedSession={selectedSession}
                  onChangeSession={setSelectedSession}
                  hostOverrideCutoff={settings.hostOverrideCutoff}
                  onToggleHostOverride={() =>
                    updateSettings({ hostOverrideCutoff: !settings.hostOverrideCutoff })
                  }
                  activeOrderCount={activeSessionOrderCount}
                  languageMode={lang}
                />
              </div>
            )}
          </div>
        </header>

        {/* Main Viewport with Pull-to-Refresh (snaps to today + current/next session) */}
        <main
          onTouchStart={handleMainTouchStart}
          onTouchMove={handleMainTouchMove}
          onTouchEnd={handleMainTouchEnd}
          className="app-main-pad relative mx-auto w-full max-w-[1440px] flex-1 space-y-4 px-4 pt-4 sm:px-6 sm:pt-5"
        >
          {(pullDistance > 0 || isRefreshingPull) && (
            <div
              aria-live="polite"
              style={{
                transform: `translateY(${Math.max(0, pullDistance - 36)}px)`,
                opacity: Math.min(1, pullDistance / 42),
              }}
              className="pointer-events-none flex items-center justify-center pb-1 transition-transform duration-150"
            >
              <div className="inline-flex items-center gap-2 rounded-full border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-3.5 py-1.5 text-[11px] font-semibold text-[#0265DC] shadow-sm">
                <RefreshCw
                  className={`h-3.5 w-3.5 ${isRefreshingPull ? 'animate-spin' : ''}`}
                  aria-hidden="true"
                />
                <span className="km-label">
                  {isRefreshingPull
                    ? bi('Refreshing to live session...', 'កំពុងផ្ទុកម៉ោងបច្ចុប្បន្ន...', lang)
                    : pullDistance >= 58
                      ? bi('Release to refresh live session', 'លែងដើម្បីផ្ទុកម៉ោងបច្ចុប្បន្ន', lang)
                      : bi('Pull down to refresh', 'ទាញចុះដើម្បីធ្វើបច្ចុប្បន្នភាព', lang)}
                </span>
              </div>
            </div>
          )}
          <AppErrorBoundary key={activeModule}>
            <div key={activeModule} className="motion-view-enter space-y-4">
            <Suspense fallback={<ModuleSkeleton />}>
              {activeModule === 'pos' && (
                <>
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
                    onRestoreVoidedOrder={handleRestoreVoidedOrder}
                    onUnmarkInvoiceClaimed={handleUnmarkInvoiceClaimed}
                    onQuickMarkPaid={handleQuickMarkPaid}
                    onViewInvoice={(order) => {
                      setInvoiceAutoPrint(false);
                      setInvoiceOrder(order);
                    }}
                    onSaveAndPrint={(order) => {
                      setInvoiceAutoPrint(true);
                      setInvoiceOrder(order);
                    }}
                    onSaveBuyer={handleSaveBuyer}
                    rapidCounterMode={rapidCounterMode}
                    windowResult={currentWindowResult}
                  />
                  <DashboardSummary
                    orders={orders}
                    windowResults={windowResults}
                    selectedDate={selectedDate}
                    selectedSession={selectedSession}
                    settings={settings}
                  />
                </>
              )}

              {(activeModule === 'intelligence' ||
                activeModule === 'exposure' ||
                activeModule === 'simulator') && (
                <AnalyticsHubModule
                  initialTab={analyticsInitialTab}
                  selectedDate={selectedDate}
                  selectedSession={selectedSession}
                  orders={orders}
                  sessionOrders={sessionOrders}
                  windowResults={windowResults}
                  payments={payments}
                  buyers={buyers}
                  settings={settings}
                  onUpdateThreshold={(thresholdKHR) =>
                    updateSettings({ riskAlertThresholdKHR: thresholdKHR })
                  }
                  onUpdateMaxLoss={(maxLossKHR) =>
                    updateSettings({ maxAcceptableSessionLossKHR: maxLossKHR })
                  }
                />
              )}

              {activeModule === 'settlement' && (
                <>
                  <SettlementModule
                    selectedDate={selectedDate}
                    selectedSession={selectedSession}
                    sessionOrders={sessionOrders}
                    windowResult={currentWindowResult}
                    settings={settings}
                    onSaveWindowResult={handleSaveWindowResult}
                    onMarkSettlementCleared={handleMarkSettlementCleared}
                    onUnmarkSettlementCleared={handleUnmarkInvoiceClaimed}
                    onRolloverToEvening={(os) => {
                      handleRolloverToEvening(os);
                      setActiveModule('pos');
                    }}
                    onViewInvoice={(order) => {
                      setInvoiceAutoPrint(false);
                      setInvoiceOrder(order);
                    }}
                    onUpdateSettings={updateSettings}
                    summarySlot={
                      <DashboardSummary
                        orders={orders}
                        windowResults={windowResults}
                        selectedDate={selectedDate}
                        selectedSession={selectedSession}
                        settings={settings}
                      />
                    }
                  />
                </>
              )}

              {activeModule === 'archive' && (
                <ArchiveReportModule
                  selectedDate={selectedDate}
                  selectedSession={selectedSession}
                  orders={orders}
                  windowResults={windowResults}
                  settings={settings}
                  onViewInvoice={setInvoiceOrder}
                  onMarkInvoiceClaimed={handleMarkInvoiceClaimed}
                />
              )}

              {activeModule === 'cashflow' && (
                <CashflowModule
                  selectedDate={selectedDate}
                  selectedSession={selectedSession}
                  buyers={buyers}
                  orders={orders}
                  windowResults={windowResults}
                  payments={payments}
                  settings={settings}
                  onRecordPayment={handleRecordPayment}
                  onReversePayment={handleReversePayment}
                  onNewEntry={handleJumpToNewTicket}
                />
              )}

              {activeModule === 'settings' && (
                <BuyersSettingsModule
                  buyers={buyers}
                  settings={settings}
                  onSaveBuyer={handleSaveBuyer}
                  onUpdateSettings={updateSettings}
                  onResetDemoData={handleResetDemoData}
                  onExportBackup={handleExportBackup}
                  onImportBackup={handleImportBackup}
                  cloudAccessPanel={
                    ledgerAccessUiEnabled ? (
                      <LedgerAccessPanel
                        languageMode={lang}
                        buyers={buyers}
                        orders={orders}
                        windowResults={windowResults}
                        payments={payments}
                        onPullCloudUpdates={pullRemoteCloudUpdates}
                      />
                    ) : undefined
                  }
                />
              )}
            </Suspense>
            </div>
          </AppErrorBoundary>
        </main>
      </div>

      {/* Quick Command Palette Modal (Cmd+K / Ctrl+K) */}
      <CommandPaletteModal
        isOpen={commandOpen}
        onClose={() => setCommandOpen(false)}
        lang={lang}
        isDark={isDark}
        selectedSession={selectedSession}
        onSelectModule={setActiveModule}
        onNewTicket={handleJumpToNewTicket}
        onSelectSession={setSelectedSession}
        onToggleTheme={() => updateSettings({ themeMode: isDark ? 'light' : 'dark' })}
        onCycleLanguage={() => {
          const order: LanguageMode[] = ['KM', 'EN', 'BILINGUAL'];
          const next = order[(order.indexOf(lang) + 1) % order.length];
          updateSettings({ languageMode: next });
        }}
      />

      {/* Cloud Account & Multi-Device Sync Modal (1-tap from Mobile, Tablet, or Desktop) */}
      {cloudModalOpen && ledgerAccessUiEnabled && (
        <AccessibleModal
          isOpen={cloudModalOpen}
          onClose={() => setCloudModalOpen(false)}
          labelledBy="cloud-sync-modal-title"
          maxWidthClass="max-w-xl"
        >
          <div className="p-4 sm:p-5 space-y-3">
            <div className="flex items-center justify-between gap-2 border-b border-[var(--border-hairline)] pb-3">
              <h2
                id="cloud-sync-modal-title"
                className="apple-display km-label flex items-center gap-2 text-base font-bold text-[var(--text-primary)]"
              >
                <Cloud className="h-4 w-4 text-[#0265DC]" aria-hidden="true" />
                <span>{bi('Cloud Account & Multi-Device Sync', 'គណនី Cloud និងសមកាលកម្មឧបករណ៍', lang)}</span>
              </h2>
              <button
                type="button"
                onClick={() => setCloudModalOpen(false)}
                aria-label={bi('Close', 'បិទ', lang)}
                className="apple-btn-press inline-flex h-9 w-9 items-center justify-center rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-subtle)] text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
              >
                <X className="h-4 w-4" aria-hidden="true" />
              </button>
            </div>
            <Suspense fallback={<ModuleSkeleton />}>
              <LedgerAccessPanel
                languageMode={lang}
                buyers={buyers}
                orders={orders}
                windowResults={windowResults}
                payments={payments}
                onPullCloudUpdates={pullRemoteCloudUpdates}
              />
            </Suspense>
          </div>
        </AccessibleModal>
      )}

      {/* Anti-Fraud Invoice QR Security Verification Modal */}
      {qrVerifyOpen && (
        <Suspense fallback={null}>
          <QrVerifyModal
            isOpen={qrVerifyOpen}
            onClose={() => setQrVerifyOpen(false)}
            orders={orders}
            exchangeRate={settings.exchangeRateKHRPerUSD}
            languageMode={lang}
            claimWindowHours={settings.claimWindowHours ?? 72}
            onOpenOrderInvoice={(order) => setInvoiceOrder(order)}
            onMarkInvoiceClaimed={handleMarkInvoiceClaimed}
            onUnmarkInvoiceClaimed={handleUnmarkInvoiceClaimed}
          />
        </Suspense>
      )}

      {/* Telegram Intake & Bakong KHQR Monitor Drawer */}
      {khqrMonitorOpen && (
        <Suspense fallback={null}>
          <TelegramKhqrMonitorDrawer
            isOpen={khqrMonitorOpen}
            onClose={() => setKhqrMonitorOpen(false)}
            selectedDate={selectedDate}
            selectedSession={selectedSession}
            windowResult={currentWindowResult}
            languageMode={lang}
          />
        </Suspense>
      )}

      {/* Invoice / Thermal Receipt Modal */}
      {invoiceOrder && (
        <Suspense fallback={null}>
          <InvoiceModal
            order={orders.find((o) => o.id === invoiceOrder.id) ?? invoiceOrder}
            hostName={settings.hostName}
            exchangeRate={settings.exchangeRateKHRPerUSD}
            currencyDisplay={settings.currencyDisplay}
            languageMode={lang}
            claimWindowHours={settings.claimWindowHours ?? 72}
            autoPrint={invoiceAutoPrint}
            onAutoPrintComplete={() => setInvoiceAutoPrint(false)}
            restoreFocusSelector={activeModule === 'pos' ? '#shorthand-batch-input' : undefined}
            onMarkInvoiceClaimed={handleMarkInvoiceClaimed}
            onUnmarkInvoiceClaimed={handleUnmarkInvoiceClaimed}
            onClose={() => {
              setInvoiceAutoPrint(false);
              setInvoiceOrder(null);
            }}
          />
        </Suspense>
      )}
      {/* Global Non-Blocking Toast Stack */}
      <ToastHost />
    </div>
  );
}
