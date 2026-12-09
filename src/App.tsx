import React, { lazy, Suspense, useCallback, useEffect, useRef, useState } from 'react';
import {
  Activity,
  BarChart3,
  CheckSquare,
  Contrast,
  Eye,
  Menu,
  Moon,
  PanelLeftClose,
  PanelLeftOpen,
  Plus,
  Receipt,
  Search,
  Settings,
  ShieldAlert,
  Sparkles,
  Sun,
  X,
} from 'lucide-react';
import { AppErrorBoundary } from './components/AppErrorBoundary';
import { CommandPaletteModal } from './components/CommandPaletteModal';
import { DashboardSummary } from './components/DashboardSummary';
import { HeaderDisplayPopover } from './components/HeaderDisplayPopover';
import { SaveStatusBadge } from './components/SaveStatusBadge';
import { SessionHeaderBar } from './components/SessionHeaderBar';
import { useLedgerWorkspace } from './hooks/useLedgerWorkspace';
import { BatchOrder, DisplayScale, LanguageMode } from './types/pos';
import { bi, formatWholeNumber } from './utils/formatters';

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
  import('./components/RiskSimulatorModule').then((module) => ({
    default: module.RiskSimulatorModule,
  }))
);
const AiIntelligenceModule = lazy(() =>
  import('./components/AiIntelligenceModule').then((module) => ({
    default: module.AiIntelligenceModule,
  }))
);
const SettlementModule = lazy(() =>
  import('./components/SettlementModule').then((module) => ({ default: module.SettlementModule }))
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

type NavModule = 'pos' | 'exposure' | 'simulator' | 'intelligence' | 'settlement' | 'cashflow' | 'settings';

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
    handleSaveWindowResult,
    handleMarkSettlementCleared,
    handleRolloverToEvening,
    handleRecordPayment,
    handleReversePayment,
    handleSaveBuyer,
  } = useLedgerWorkspace();

  const [activeModule, setActiveModuleRaw] = useState<NavModule>('pos');
  const setActiveModule = useCallback((next: NavModule) => {
    const doc = document as Document & {
      startViewTransition?: (cb: () => void) => void;
    };
    const reduced =
      typeof window !== 'undefined' &&
      window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
    if (!reduced && typeof doc.startViewTransition === 'function') {
      doc.startViewTransition(() => setActiveModuleRaw(next));
    } else {
      setActiveModuleRaw(next);
    }
  }, []);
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
      ],
    },
    {
      key: 'ledger',
      headingEn: 'Risk & Ledger',
      headingKm: 'ហានិភ័យ និងហិរញ្ញវត្ថុ',
      items: [
        { id: 'exposure', labelEn: 'Limits & Split', labelKm: 'ដែនកំណត់ & បែងចែក', icon: ShieldAlert },
        {
          id: 'simulator',
          labelEn: 'Margin Simulator',
          labelKm: 'វិភាគប្រាក់ចំណេញ',
          icon: Activity,
        },
        {
          id: 'intelligence',
          labelEn: 'AI Intelligence',
          labelKm: 'មជ្ឈមណ្ឌលវិភាគ AI',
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
        className={`floating-rail glass-bar hidden md:flex md:shrink-0 md:flex-col md:sticky md:top-3 md:ml-2 lg:ml-3 md:my-3 md:h-[calc(100vh-1.5rem)] rounded-2xl border border-[var(--glass-border)] shadow-lg shadow-slate-900/5 dark:shadow-black/30 overflow-hidden ${
          sidebarCollapsed ? 'md:w-[68px]' : 'md:w-[196px] lg:w-[244px]'
        }`}
      >
        <div
          className={`flex items-center border-b border-[var(--border-hairline)] py-3.5 ${
            sidebarCollapsed ? 'justify-center px-2' : 'justify-between gap-2 px-3.5'
          }`}
        >
          <div className="flex items-center gap-2.5 min-w-0">
            <div
              aria-hidden="true"
              className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-[#0265DC] dark:bg-[#d4b170] text-white dark:text-[#0b0e14] font-mono-digits text-xs font-bold tracking-tight shadow-xs"
            >
              PL
            </div>
            {!sidebarCollapsed && (
              <div className="min-w-0">
                <div className="apple-display km-label truncate text-[13.5px] font-semibold tracking-tight text-[var(--text-primary)]">
                  {brandTitle}
                </div>
                <div className="truncate text-[11px] text-[var(--text-muted)]">
                  {settings.hostName}
                </div>
              </div>
            )}
          </div>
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

        <div className="border-t border-[var(--border-hairline)] p-2.5">
          {sidebarCollapsed ? (
            <button
              type="button"
              onClick={() => setSidebarCollapsed(false)}
              aria-label={bi('Expand sidebar', 'ពង្រីកម៉ឺនុយ', lang)}
              title={bi('Expand sidebar', 'ពង្រីកម៉ឺនុយ', lang)}
              className="apple-btn-press min-h-[40px] w-full inline-flex items-center justify-center rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-subtle)] text-[var(--accent-primary)] hover:border-[var(--border-strong)]"
            >
              <PanelLeftOpen className="h-4 w-4" aria-hidden="true" />
            </button>
          ) : (
            <div className="rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-subtle)] px-3 py-2">
              <div className="km-label text-[10px] font-semibold uppercase tracking-[0.08em] text-[var(--text-muted)]">
                {bi('FX Reference', 'អត្រាប្តូរប្រាក់', lang)}
              </div>
              <div className="mt-0.5 font-mono-digits text-[12.5px] font-semibold text-[var(--text-primary)]">
                1 USD = {formatWholeNumber(settings.exchangeRateKHRPerUSD)} KHR
              </div>
            </div>
          )}
        </div>
      </aside>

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
            className="relative z-10 flex w-72 max-w-[85vw] flex-col bg-[var(--bg-surface)] border-r border-[var(--border-hairline)]"
          >
            <div className="flex items-center justify-between border-b border-[var(--border-hairline)] px-4 py-3.5">
              <div className="flex items-center gap-2.5 min-w-0">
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
              </div>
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
          </aside>
        </div>
      )}

      {/* Main Content Area */}
      <div className="flex min-w-0 flex-1 flex-col">
        {/* Institutional Utility Header + Quick Command Bar + Session Controls */}
        <header className="app-top-bar glass-bar md:sticky md:top-0 z-30 px-[16px] pb-[10px] sm:px-[24px] no-print">
          <div className="mx-auto max-w-[1440px]">
            <div className="flex flex-wrap items-center justify-between gap-[10px]">
              <div className="flex items-center gap-[10px] min-w-0">
                <button
                  type="button"
                  onClick={() => setMobileNavOpen(true)}
                  aria-label={bi('Open navigation menu', 'បើកម៉ឺនុយ', lang)}
                  aria-expanded={mobileNavOpen}
                  aria-controls="mobile-nav-dialog"
                  className="apple-btn-press md:hidden min-h-[44px] min-w-[44px] inline-flex items-center justify-center rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-surface)] text-[var(--text-primary)]"
                >
                  <Menu className="h-[16px] w-[16px]" aria-hidden="true" />
                </button>
                <div className="min-w-0">
                  <h1 className="apple-display km-label text-[16px] sm:text-[18px] font-semibold tracking-tight text-[var(--text-primary)]">
                    {lang === 'KM' ? activeNav?.labelKm : activeNav?.labelEn}
                  </h1>
                  {lang === 'BILINGUAL' && activeNav && (
                    <div className="km-label text-[11px] font-normal text-[var(--text-muted)]">
                      {activeNav.labelKm}
                    </div>
                  )}
                </div>
              </div>

              {/* Cohesive Utility Controls + Quick Command Bar */}
              <div className="flex flex-wrap items-center gap-[8px]">
                <button
                  type="button"
                  onClick={() => setCommandOpen(true)}
                  title={bi('Quick jump (Ctrl+K)', 'ស្វែងរករហ័ស (Ctrl+K)', lang)}
                  className="apple-btn-press hidden sm:inline-flex min-h-[34px] items-center gap-2 rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-2.5 text-[12px] font-medium text-[var(--text-secondary)] hover:border-[var(--border-strong)] hover:text-[var(--text-primary)]"
                >
                  <Search className="h-3.5 w-3.5 text-[var(--text-muted)]" aria-hidden="true" />
                  <span className="km-label hidden lg:inline">
                    {bi('Quick jump...', 'ស្វែងរករហ័ស...', lang)}
                  </span>
                  <span className="sr-only lg:hidden">
                    {bi('Quick jump', 'ស្វែងរករហ័ស', lang)}
                  </span>
                  <kbd className="rounded-md border border-[var(--border-hairline)] bg-[var(--bg-subtle)] px-1.5 py-0.5 font-mono text-[10px] font-semibold text-[var(--text-muted)]">
                    ⌘K
                  </kbd>
                </button>

                <SaveStatusBadge
                  sync={syncSnapshot}
                  languageMode={lang}
                  onRetry={handleRetrySync}
                />

                <HeaderDisplayPopover
                  settings={settings}
                  onUpdateSettings={updateSettings}
                />

                <div
                  role="group"
                  aria-label={bi('Language Display Toggle', 'ប្តូរភាសា', lang)}
                  className="hidden xl:inline-flex items-center gap-[2px] rounded-[9px] border border-[var(--border-hairline)] bg-[var(--surface-inset)] p-[2px]"
                >
                  {(
                    [
                      { id: 'KM', label: 'ខ្មែរ' },
                      { id: 'EN', label: 'EN' },
                      { id: 'BILINGUAL', label: 'BOTH' },
                    ] as Array<{ id: LanguageMode; label: string }>
                  ).map((mode) => {
                    const active = lang === mode.id;
                    return (
                      <button
                        key={mode.id}
                        type="button"
                        onClick={() => updateSettings({ languageMode: mode.id })}
                        aria-pressed={active}
                        className={`apple-btn-press min-h-[30px] rounded-[7px] px-[10px] py-[2px] text-[11px] font-semibold whitespace-nowrap ${
                          active
                            ? 'bg-[var(--bg-surface)] text-[var(--accent-primary)] shadow-xs ring-1 ring-[var(--border-hairline)] dark:bg-[rgba(212,177,112,0.16)] dark:text-[#d4b170] dark:ring-[#d4b170]/40'
                            : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                        }`}
                      >
                        {mode.label}
                      </button>
                    );
                  })}
                </div>

                <div
                  role="group"
                  aria-label={bi('Display Size Switcher', 'ទំហំអេក្រង់', lang)}
                  className="hidden xl:inline-flex items-center gap-[2px] rounded-[9px] border border-[var(--border-hairline)] bg-[var(--surface-inset)] p-[2px]"
                >
                  <Eye
                    className="ml-[6px] mr-[2px] h-[13px] w-[13px] text-[var(--text-muted)] hidden sm:block"
                    aria-hidden="true"
                  />
                  {(['75', '100', '125', '150', '175'] as DisplayScale[]).map((sc) => (
                    <button
                      key={sc}
                      type="button"
                      onClick={() => updateSettings({ displayScale: sc })}
                      aria-pressed={settings.displayScale === sc}
                      className={`apple-btn-press min-h-[30px] rounded-[7px] px-[8px] py-[2px] text-[11px] font-semibold tabular-nums whitespace-nowrap ${
                        settings.displayScale === sc
                          ? 'bg-[var(--bg-surface)] text-[var(--accent-primary)] shadow-xs ring-1 ring-[var(--border-hairline)] dark:bg-[rgba(212,177,112,0.16)] dark:text-[#d4b170] dark:ring-[#d4b170]/40'
                          : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                      }`}
                    >
                      {sc}%
                    </button>
                  ))}
                </div>

                <div className="hidden xl:inline-flex items-center gap-[4px]">
                  <button
                    type="button"
                    onClick={() => updateSettings({ themeMode: isDark ? 'light' : 'dark' })}
                    aria-label={
                      isDark
                        ? bi('Switch to Light Mode', 'ប្តូរទៅផ្ទៃភ្លឺ', lang)
                        : bi('Switch to Dark Mode', 'ប្តូរទៅផ្ទៃងងឹត', lang)
                    }
                    title={
                      isDark
                        ? bi('Switch to Light Mode', 'ប្តូរទៅផ្ទៃភ្លឺ', lang)
                        : bi('Switch to Dark Mode', 'ប្តូរទៅផ្ទៃងងឹត', lang)
                    }
                    aria-pressed={isDark}
                    className="apple-btn-press min-h-[34px] min-w-[34px] inline-flex items-center justify-center rounded-[9px] border border-[var(--border-hairline)] bg-[var(--bg-surface)] text-[var(--text-primary)] dark:text-[#d4b170] hover:border-[var(--border-strong)] shrink-0"
                  >
                    {isDark ? (
                      <Sun className="h-[15px] w-[15px]" aria-hidden="true" />
                    ) : (
                      <Moon className="h-[15px] w-[15px]" aria-hidden="true" />
                    )}
                  </button>

                  <button
                    type="button"
                    onClick={() => updateSettings({ highContrast: !settings.highContrast })}
                    aria-pressed={settings.highContrast}
                    className={`apple-btn-press min-h-[34px] inline-flex items-center gap-[6px] rounded-[9px] border px-[10px] py-[4px] text-[11px] font-semibold whitespace-nowrap ${
                      settings.highContrast
                        ? 'border-[var(--text-primary)] bg-[var(--text-primary)] text-[var(--bg-surface)]'
                        : 'border-[var(--border-hairline)] bg-[var(--bg-surface)] text-[var(--text-secondary)] hover:border-[var(--border-strong)] hover:text-[var(--text-primary)]'
                    }`}
                  >
                    <Contrast className="h-[14px] w-[14px] shrink-0" aria-hidden="true" />
                    <span className="km-label hidden sm:inline">
                      {bi('Contrast', 'កម្រិតច្បាស់', lang)}
                    </span>
                  </button>
                </div>
              </div>
            </div>

            {activeModule !== 'settings' && (
              <SessionHeaderBar
                embedded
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
            )}
          </div>
        </header>

        {/* Main Viewport */}
        <main className="app-main-pad mx-auto w-full max-w-[1440px] flex-1 space-y-4 px-4 pt-4 sm:px-6 sm:pt-5">
          <AppErrorBoundary key={activeModule}>
            <div key={activeModule} className="module-enter space-y-4">
            <Suspense
              fallback={
                <div
                  role="status"
                  aria-live="polite"
                  className="ledger-card km-label rounded-[6px] border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-6 text-sm text-[var(--text-muted)]"
                >
                  {bi('Loading module…', 'កំពុងផ្ទុកទំព័រ…', lang)}
                </div>
              }
            >
              {activeModule === 'pos' && (
                <DashboardSummary
                  orders={orders}
                  windowResults={windowResults}
                  selectedDate={selectedDate}
                  selectedSession={selectedSession}
                  settings={settings}
                />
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
                  onQuickMarkPaid={handleQuickMarkPaid}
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

              {activeModule === 'intelligence' && (
                <AiIntelligenceModule
                  selectedDate={selectedDate}
                  selectedSession={selectedSession}
                  orders={orders}
                  sessionOrders={sessionOrders}
                  windowResults={windowResults}
                  payments={payments}
                  buyers={buyers}
                  settings={settings}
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
                    onRolloverToEvening={(os) => {
                      handleRolloverToEvening(os);
                      setActiveModule('pos');
                    }}
                    onUpdateSettings={updateSettings}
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
                  onNewEntry={handleJumpToNewTicket}
                />
              )}

              {activeModule === 'settings' && (
                <>
                  {ledgerAccessUiEnabled && (
                    <LedgerAccessPanel
                      languageMode={lang}
                      orders={orders}
                      payments={payments}
                    />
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
            </div>
          </AppErrorBoundary>
        </main>

        {/* Mobile Floating Bottom Pill Dock with Centered Elevated Quick-Add Action */}
        <nav
          aria-label={bi('Quick navigation', 'ម៉ឺនុយរហ័ស', lang)}
          className="tab-bar glass-bar md:hidden no-print"
        >
          <button
            type="button"
            aria-current={activeModule === 'settlement' ? 'page' : undefined}
            onClick={() => setActiveModule('settlement')}
            className="tab-bar__item"
          >
            <CheckSquare className="h-[19px] w-[19px]" aria-hidden="true" />
            <span className="km-label">{bi('Results', 'លទ្ធផល', lang)}</span>
          </button>

          <button
            type="button"
            aria-current={activeModule === 'pos' ? 'page' : undefined}
            onClick={() => setActiveModule('pos')}
            className="tab-bar__item"
          >
            <Receipt className="h-[19px] w-[19px]" aria-hidden="true" />
            <span className="km-label">{bi('POS', 'លក់', lang)}</span>
          </button>

          <button
            type="button"
            onClick={handleJumpToNewTicket}
            aria-label={bi('New ticket entry', 'បញ្ចូលសំបុត្រថ្មី', lang)}
            className="tab-bar__fab"
          >
            <Plus className="h-[22px] w-[22px]" aria-hidden="true" />
          </button>

          <button
            type="button"
            aria-current={activeModule === 'exposure' ? 'page' : undefined}
            onClick={() => setActiveModule('exposure')}
            className="tab-bar__item"
          >
            <ShieldAlert className="h-[19px] w-[19px]" aria-hidden="true" />
            <span className="km-label">{bi('Limits', 'ដែនកំណត់', lang)}</span>
          </button>

          <button
            type="button"
            aria-current={activeModule === 'cashflow' ? 'page' : undefined}
            onClick={() => setActiveModule('cashflow')}
            className="tab-bar__item"
          >
            <BarChart3 className="h-[19px] w-[19px]" aria-hidden="true" />
            <span className="km-label">{bi('Ledger', 'ហិរញ្ញវត្ថុ', lang)}</span>
          </button>
        </nav>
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

      {/* Invoice / Thermal Receipt Modal */}
      {invoiceOrder && (
        <Suspense fallback={null}>
          <InvoiceModal
            order={invoiceOrder}
            hostName={settings.hostName}
            exchangeRate={settings.exchangeRateKHRPerUSD}
            currencyDisplay={settings.currencyDisplay}
            languageMode={lang}
            restoreFocusSelector={activeModule === 'pos' ? '#shorthand-batch-input' : undefined}
            onClose={() => {
              setInvoiceOrder(null);
            }}
          />
        </Suspense>
      )}
    </div>
  );
}
