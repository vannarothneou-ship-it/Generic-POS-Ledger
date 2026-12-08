import React, { lazy, Suspense, useEffect, useRef, useState } from 'react';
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
  X,
} from 'lucide-react';
import { AppErrorBoundary } from './components/AppErrorBoundary';
import { DashboardSummary } from './components/DashboardSummary';
import { SaveStatusBadge } from './components/SaveStatusBadge';
import { SessionHeaderBar } from './components/SessionHeaderBar';
import { useLedgerWorkspace } from './hooks/useLedgerWorkspace';
import { DisplayScale, LanguageMode } from './types/pos';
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

type NavModule = 'pos' | 'exposure' | 'simulator' | 'settlement' | 'cashflow' | 'settings';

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

  const [activeModule, setActiveModule] = useState<NavModule>('pos');
  const [mobileNavOpen, setMobileNavOpen] = useState<boolean>(false);
  const mobileNavPanelRef = useRef<HTMLElement | null>(null);
  const mobileNavCloseButtonRef = useRef<HTMLButtonElement | null>(null);
  const [sidebarCollapsed, setSidebarCollapsed] = useState<boolean>(() => {
    try {
      return window.localStorage.getItem('pos_ledger_sidebar_collapsed') === '1' ||
        window.localStorage.getItem('generic_pos_pro_sidebar_collapsed') === '1';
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

  const navItems: Array<{
    id: NavModule;
    labelEn: string;
    labelKm: string;
    icon: React.ComponentType<{ className?: string }>;
  }> = [
    { id: 'pos', labelEn: 'POS & Orders', labelKm: 'ការលក់ និងវិក្កយបត្រ', icon: Receipt },
    { id: 'settlement', labelEn: 'Results & Settle', labelKm: 'លទ្ធផល និងទូទាត់', icon: CheckSquare },
    { id: 'exposure', labelEn: 'Allocation Monitor', labelKm: 'តាមដានការបែងចែក', icon: Grid },
    {
      id: 'simulator',
      labelEn: 'Margin & Scenario Simulator',
      labelKm: 'វិភាគប្រាក់ចំណេញ និងសេណារីយ៉ូ',
      icon: Activity,
    },
    { id: 'cashflow', labelEn: 'Cashflow & Ledger', labelKm: 'ហិរញ្ញវត្ថុ និងជំពាក់', icon: BarChart3 },
    { id: 'settings', labelEn: 'Customers & Settings', labelKm: 'អតិថិជន និងកំណត់', icon: Settings },
  ];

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
      {/* Desktop & Tablet Collapsible Sidebar */}
      {!sidebarCollapsed && (
        <aside className="hidden md:flex md:w-60 lg:w-64 md:shrink-0 md:flex-col border-r border-[var(--border-hairline)] bg-[var(--bg-surface)]">
          <div className="flex items-start justify-between gap-2 border-b border-[var(--border-hairline)] px-4 lg:px-5 py-4">
            <div className="min-w-0">
              <div className="apple-display km-label text-sm lg:text-base font-semibold tracking-tight text-[var(--text-primary)]">
                {brandTitle}
              </div>
              <div className="mt-0.5 text-[11px] text-[var(--text-muted)] break-words">
                {settings.hostName}
              </div>
            </div>
            <button
              type="button"
              onClick={() => setSidebarCollapsed(true)}
              aria-label={bi('Hide left panel', 'លាក់ម៉ឺនុយខាងឆ្វេង', lang)}
              title={bi('Hide left panel', 'លាក់ម៉ឺនុយខាងឆ្វេង', lang)}
              className="apple-btn-press min-h-[44px] min-w-[44px] shrink-0 inline-flex items-center justify-center rounded-[6px] border border-[var(--border-hairline)] bg-[var(--bg-subtle)] text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
            >
              <PanelLeftClose className="h-4 w-4" aria-hidden="true" />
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
                      ? 'nav-item-active'
                      : 'border border-transparent text-[var(--text-secondary)] hover:bg-[var(--bg-subtle)] hover:text-[var(--text-primary)]'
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
                            : 'mt-0.5 text-[11px] font-normal'
                        } ${
                          active
                            ? 'text-[var(--accent-primary)]'
                            : 'text-[var(--text-muted)]'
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

          <div className="border-t border-[var(--border-hairline)] px-4 py-3 text-xs text-[var(--text-muted)] space-y-0.5">
            <div className="km-label text-[11px] font-medium uppercase tracking-wider text-[var(--text-muted)]">
              {bi('FX Reference', 'អត្រាប្តូរប្រាក់', lang)}
            </div>
            <div className="font-mono-digits text-[13px] font-semibold text-[var(--text-primary)]">
              1 USD = {formatWholeNumber(settings.exchangeRateKHRPerUSD)} KHR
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
            className="relative z-10 flex w-72 max-w-[85vw] flex-col bg-[var(--bg-surface)] border-r border-[var(--border-hairline)]"
          >
            <div className="flex items-center justify-between border-b border-[var(--border-hairline)] px-4 py-3.5">
              <h2
                id="mobile-nav-title"
                className="apple-display km-label text-base font-semibold text-[var(--text-primary)]"
              >
                {brandTitle}
              </h2>
              <button
                ref={mobileNavCloseButtonRef}
                type="button"
                onClick={() => setMobileNavOpen(false)}
                aria-label="Close navigation menu"
                className="apple-btn-press min-h-[44px] min-w-[44px] inline-flex items-center justify-center rounded-[6px] border border-[var(--border-hairline)] bg-[var(--bg-subtle)] text-[var(--text-primary)]"
              >
                <X className="h-4 w-4" aria-hidden="true" />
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
                          } ${active ? 'text-white/95 dark:text-[#C9A86A]' : 'text-[var(--text-muted)]'}`}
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
        <header className="app-top-bar glass-bar md:sticky md:top-0 z-30 px-4 pb-2 sm:px-6 no-print">
          <div className="mx-auto flex max-w-[1440px] flex-wrap items-center justify-between gap-2.5">
            <div className="flex items-center gap-2.5 min-w-0">
              <button
                type="button"
                onClick={() => setMobileNavOpen(true)}
                aria-label="Open navigation menu"
                aria-expanded={mobileNavOpen}
                aria-controls="mobile-nav-dialog"
                className="apple-btn-press md:hidden min-h-[44px] min-w-[44px] inline-flex items-center justify-center rounded-[6px] border border-[var(--border-hairline)] bg-[var(--bg-surface)] text-[var(--text-primary)]"
              >
                <Menu className="h-4 w-4" aria-hidden="true" />
              </button>
              <button
                type="button"
                onClick={() => setSidebarCollapsed((c) => !c)}
                aria-label={sidebarCollapsed ? 'Show left panel' : 'Hide left panel'}
                title={sidebarCollapsed ? 'Show left panel' : 'Hide left panel'}
                aria-pressed={!sidebarCollapsed}
                className="apple-btn-press hidden md:inline-flex min-h-[44px] items-center justify-center gap-1.5 rounded-[6px] border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-2.5 text-xs font-medium text-[var(--text-secondary)] hover:bg-[var(--bg-subtle)]"
              >
                {sidebarCollapsed ? (
                  <>
                    <PanelLeftOpen className="h-4 w-4 text-[var(--accent-primary)]" aria-hidden="true" />
                    <span className="km-label hidden lg:inline">{bi('Panel', 'បើកម៉ឺនុយ', lang)}</span>
                  </>
                ) : (
                  <>
                    <PanelLeftClose className="h-4 w-4" aria-hidden="true" />
                    <span className="km-label hidden lg:inline">{bi('Hide', 'លាក់ម៉ឺនុយ', lang)}</span>
                  </>
                )}
              </button>
              <div className="min-w-0">
                <h1 className="apple-display km-label text-base sm:text-lg font-semibold text-[var(--text-primary)]">
                  {lang === 'KM' ? activeNav?.labelKm : activeNav?.labelEn}
                </h1>
                {lang === 'BILINGUAL' && activeNav && (
                  <div className="km-label text-[11px] font-normal text-[var(--text-muted)]">
                    {activeNav.labelKm}
                  </div>
                )}
              </div>
            </div>

            {/* Global Controls: Save Status, Language, Theme, Scale, Contrast */}
            <div className="flex flex-wrap items-center gap-2">
              <SaveStatusBadge
                sync={syncSnapshot}
                languageMode={lang}
                onRetry={handleRetrySync}
              />

              <div
                role="group"
                aria-label="Language Display Toggle"
                className="inline-flex items-center gap-0.5 rounded-[6px] border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-0.5"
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
                      className={`apple-btn-press min-h-[36px] rounded-[5px] px-2.5 py-0.5 text-[11px] font-semibold whitespace-nowrap ${
                        active
                          ? 'bg-[#0066cc] text-white dark:bg-[rgba(201,168,106,0.14)] dark:text-[#C9A86A] dark:border dark:border-[#C9A86A]/45'
                          : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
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
                className="apple-btn-press min-h-[40px] min-w-[40px] inline-flex items-center justify-center rounded-[6px] border border-[var(--border-hairline)] bg-[var(--bg-surface)] text-[var(--text-primary)] dark:text-[#C9A86A] hover:bg-[var(--bg-subtle)] shrink-0"
              >
                {isDark ? <Sun className="h-4 w-4" aria-hidden="true" /> : <Moon className="h-4 w-4" aria-hidden="true" />}
              </button>

              <div
                role="group"
                aria-label="Display Size Switcher"
                className="inline-flex items-center gap-0.5 rounded-[6px] border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-0.5"
              >
                <Eye
                  className="ml-1.5 mr-0.5 h-3.5 w-3.5 text-[var(--text-muted)] hidden sm:block"
                  aria-hidden="true"
                />
                {(['100', '125', '150', '175'] as DisplayScale[]).map((sc) => (
                  <button
                    key={sc}
                    type="button"
                    onClick={() => updateSettings({ displayScale: sc })}
                    aria-pressed={settings.displayScale === sc}
                    className={`apple-btn-press min-h-[36px] rounded-[5px] px-2 py-0.5 text-[11px] font-semibold tabular-nums whitespace-nowrap ${
                      settings.displayScale === sc
                        ? 'bg-[#0066cc] text-white dark:bg-[rgba(201,168,106,0.14)] dark:text-[#C9A86A] dark:border dark:border-[#C9A86A]/45'
                        : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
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
                className={`apple-btn-press min-h-[40px] inline-flex items-center gap-1.5 rounded-[6px] border px-2.5 py-1 text-[11px] font-semibold whitespace-nowrap ${
                  settings.highContrast
                    ? 'border-[var(--text-primary)] bg-[var(--text-primary)] text-[var(--bg-surface)]'
                    : 'border-[var(--border-hairline)] bg-[var(--bg-surface)] text-[var(--text-secondary)] hover:bg-[var(--bg-subtle)]'
                }`}
              >
                <Contrast className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                <span className="km-label hidden sm:inline">
                  {bi('Contrast', 'កម្រិតច្បាស់', lang)}
                </span>
              </button>
            </div>
          </div>
        </header>

        {/* Main Viewport */}
        <main className="app-main-pad mx-auto w-full max-w-[1440px] flex-1 space-y-4 px-4 pt-4 sm:px-6 sm:pt-5">
          <AppErrorBoundary key={activeModule}>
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
                  languageMode={lang}
                />
              )}

              {(activeModule === 'pos' || activeModule === 'settlement') && (
                <DashboardSummary
                  orders={orders}
                  windowResults={windowResults}
                  selectedDate={selectedDate}
                  selectedSession={selectedSession}
                  settings={settings}
                />
              )}

              {activeModule === 'cashflow' && (
                <div className="ledger-card flex flex-wrap items-center gap-3 rounded-[6px] border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-4 py-2.5 no-print">
                  <label
                    htmlFor="cashflow-date-picker"
                    className="km-label text-[13px] font-medium text-[var(--text-secondary)]"
                  >
                    {bi('Ledger Date', 'កាលបរិច្ឆេទរបាយការណ៍', lang)}
                  </label>
                  <input
                    id="cashflow-date-picker"
                    type="date"
                    value={selectedDate}
                    onChange={(e) => e.target.value && setSelectedDate(e.target.value)}
                    className="min-h-[40px] rounded-[6px] border border-[var(--border-hairline)] bg-[var(--bg-subtle)] px-3 py-1 text-[13px] font-medium text-[var(--text-primary)] tabular-nums focus:border-[var(--focus-ring)] focus:outline-none"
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
                  onRolloverToEvening={(os) => {
                    handleRolloverToEvening(os);
                    setActiveModule('pos');
                  }}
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
          </AppErrorBoundary>
        </main>

        {/* Phone tab bar: top-level destinations only, always labelled, never hidden. */}
        <nav aria-label={bi('Quick navigation', 'ម៉ឺនុយរហ័ស', lang)} className="tab-bar glass-bar md:hidden no-print">
          {(
            [
              { id: 'pos', icon: Receipt, en: 'POS', km: 'លក់' },
              { id: 'settlement', icon: CheckSquare, en: 'Results', km: 'លទ្ធផល' },
              { id: 'exposure', icon: Grid, en: 'Allocation', km: 'បែងចែក' },
              { id: 'cashflow', icon: BarChart3, en: 'Cashflow', km: 'បញ្ជី' },
            ] as const
          ).map((tab) => {
            const Icon = tab.icon;
            const active = activeModule === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                aria-current={active ? 'page' : undefined}
                onClick={() => setActiveModule(tab.id)}
                className="tab-bar__item"
              >
                <Icon className="h-[22px] w-[22px]" aria-hidden="true" />
                <span className="km-label">{bi(tab.en, tab.km, lang)}</span>
              </button>
            );
          })}
          <button
            type="button"
            aria-current={activeModule === 'simulator' || activeModule === 'settings' ? 'page' : undefined}
            aria-haspopup="dialog"
            aria-controls="mobile-nav-dialog"
            onClick={() => setMobileNavOpen(true)}
            className="tab-bar__item"
          >
            <Menu className="h-[22px] w-[22px]" aria-hidden="true" />
            <span className="km-label">{bi('More', 'ផ្សេងៗ', lang)}</span>
          </button>
        </nav>
      </div>

      {/* Invoice / Thermal Receipt Modal */}
      {invoiceOrder && (
        <Suspense fallback={null}>
          <InvoiceModal
            order={invoiceOrder}
            hostName={settings.hostName}
            exchangeRate={settings.exchangeRateKHRPerUSD}
            currencyDisplay={settings.currencyDisplay}
            languageMode={lang}
            onClose={() => {
              setInvoiceOrder(null);
              if (activeModule === 'pos') {
                window.requestAnimationFrame(() => {
                  const el = document.getElementById('shorthand-batch-input');
                  if (el instanceof HTMLTextAreaElement) {
                    el.focus();
                  }
                });
              }
            }}
          />
        </Suspense>
      )}
    </div>
  );
}
