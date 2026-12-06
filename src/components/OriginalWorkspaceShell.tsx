import { useEffect, useState } from 'react';
import {
  Activity, BarChart3, CheckSquare, Contrast, Eye, Grid, Menu, Moon,
  PanelLeftClose, PanelLeftOpen, Receipt, Settings, Sun, X,
} from 'lucide-react';

type ModuleId = 'pos' | 'allocation' | 'scenario' | 'reconcile' | 'cashflow' | 'settings';
type LanguageMode = 'EN' | 'KM' | 'BILINGUAL';
type DisplayScale = '100' | '125' | '150' | '175';

const navItems: Array<{
  id: ModuleId;
  labelEn: string;
  labelKm: string;
  icon: typeof Receipt;
}> = [
  { id: 'pos', labelEn: 'POS & Orders', labelKm: 'ការលក់ និងវិក្កយបត្រ', icon: Receipt },
  { id: 'allocation', labelEn: 'Allocation Monitor', labelKm: 'តាមដានការបែងចែក', icon: Grid },
  { id: 'scenario', labelEn: 'Margin & Scenario Simulator', labelKm: 'វិភាគប្រាក់ចំណេញ និងសេណារីយ៉ូ', icon: Activity },
  { id: 'reconcile', labelEn: 'Reconcile & Settle', labelKm: 'ផ្ទៀងផ្ទាត់ និងទូទាត់', icon: CheckSquare },
  { id: 'cashflow', labelEn: 'Cashflow & Ledger', labelKm: 'ហិរញ្ញវត្ថុ និងជំពាក់', icon: BarChart3 },
  { id: 'settings', labelEn: 'Customers & Settings', labelKm: 'អតិថិជន និងកំណត់', icon: Settings },
];

export default function OriginalWorkspaceShell() {
  const [activeModule, setActiveModule] = useState<ModuleId>('pos');
  const [sidebarCollapsed, setSidebarCollapsed] = useState(false);
  const [mobileNavOpen, setMobileNavOpen] = useState(false);
  const [languageMode, setLanguageMode] = useState<LanguageMode>('BILINGUAL');
  const [themeMode, setThemeMode] = useState<'light' | 'dark'>('light');
  const [displayScale, setDisplayScale] = useState<DisplayScale>('100');
  const [highContrast, setHighContrast] = useState(false);

  const activeNav = navItems.find((item) => item.id === activeModule) ?? navItems[0];
  const isDark = themeMode === 'dark';

  useEffect(() => {
    const root = document.documentElement;
    root.style.setProperty('--ui-scale-px', `${Number(displayScale) / 100 * 16}px`);
    root.classList.toggle('dark', isDark);
    root.classList.toggle('high-contrast', highContrast);
    return () => {
      root.style.removeProperty('--ui-scale-px');
      root.classList.remove('dark', 'high-contrast');
    };
  }, [displayScale, isDark, highContrast]);

  useEffect(() => {
    if (!mobileNavOpen) return;
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setMobileNavOpen(false);
    };
    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.body.style.overflow = previousOverflow;
      document.removeEventListener('keydown', onKeyDown);
    };
  }, [mobileNavOpen]);

  const chooseModule = (id: ModuleId) => {
    setActiveModule(id);
    setMobileNavOpen(false);
  };

  const navButton = (item: (typeof navItems)[number], mobile = false) => {
    const Icon = item.icon;
    const active = activeModule === item.id;
    return (
      <button
        key={item.id}
        type="button"
        aria-current={active ? 'page' : undefined}
        onClick={() => chooseModule(item.id)}
        className={`apple-btn-press min-h-[44px] w-full flex items-center gap-3 rounded-[6px] px-3 py-2 text-left transition-colors ${
          active
            ? 'bg-[#0066cc] text-white dark:bg-[rgba(201,168,106,0.14)] dark:text-[#C9A86A] dark:border dark:border-[#C9A86A]/45'
            : 'border border-transparent text-[#374151] dark:text-[#D1D5DB] hover:bg-[#f4f6f9] dark:hover:bg-[#1E232D] hover:text-[#111827] dark:hover:text-[#F3F4F6]'
        } ${mobile ? 'justify-center' : ''}`}
      >
        <Icon className="h-4 w-4 shrink-0" />
        {!mobile && (
          <div className="min-w-0 flex-1">
            {languageMode !== 'KM' && <div className="truncate text-[13px] font-medium leading-tight">{item.labelEn}</div>}
            {languageMode !== 'EN' && (
              <div className={`km-label truncate ${languageMode === 'KM' ? 'text-[13px] font-medium' : 'mt-0.5 text-[11px] font-normal'} ${active ? 'text-white/85 dark:text-[#C9A86A]/80' : 'text-[#6b7280] dark:text-[#7D8590]'}`}>
                {item.labelKm}
              </div>
            )}
          </div>
        )}
        {mobile && <span className="text-[11px]">{languageMode === 'KM' ? item.labelKm : item.labelEn}</span>}
      </button>
    );
  };

  return (
    <div className="min-h-screen bg-[#f4f6f9] text-[#111827] dark:bg-[#0F1115] dark:text-[#F3F4F6] flex flex-col md:flex-row">
      {!sidebarCollapsed && (
        <aside className="hidden md:flex md:w-56 lg:w-64 md:shrink-0 md:flex-col border-r border-[#dce1e8] dark:border-[#262B36] bg-white dark:bg-[#161920]">
          <div className="flex items-start justify-between gap-2 border-b border-[#edf0f5] dark:border-[#262B36] px-4 lg:px-5 py-4">
            <div className="min-w-0">
              <div className="apple-display text-sm lg:text-base font-semibold tracking-tight text-[#111827] dark:text-[#F3F4F6] truncate">Generic-POS-Ledger</div>
              <div className="mt-0.5 text-[11px] text-[#6b7280] dark:text-[#7D8590] truncate">Workspace</div>
            </div>
            <button type="button" onClick={() => setSidebarCollapsed(true)} aria-label="Hide left panel" title="Hide left panel" className="apple-btn-press min-h-[34px] min-w-[34px] shrink-0 inline-flex items-center justify-center rounded-[6px] border border-[#dce1e8] dark:border-[#262B36] bg-[#f4f6f9] dark:bg-[#1E232D] text-[#4b5563] dark:text-[#7D8590]">
              <PanelLeftClose className="h-4 w-4" />
            </button>
          </div>
          <nav aria-label="Primary Navigation" className="flex-1 space-y-1 p-2.5">
            {navItems.map((item) => navButton(item))}
          </nav>
          <div className="border-t border-[#edf0f5] dark:border-[#262B36] px-4 py-3 text-xs text-[#6b7280] dark:text-[#7D8590]">
            <div className="text-[11px] font-medium uppercase tracking-wider">Workspace</div>
            <div className="mt-1 text-[13px] font-semibold text-[#111827] dark:text-[#F3F4F6]">KHR / USD</div>
          </div>
        </aside>
      )}

      <div className="flex min-w-0 flex-1 flex-col">
        <header className="sticky top-0 z-30 border-b border-[#dce1e8] dark:border-[#262B36] bg-[#f4f6f9]/95 dark:bg-[#0F1115]/95 px-4 py-2.5 sm:px-6">
          <div className="mx-auto flex max-w-[1440px] flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-2.5 min-w-0">
              <button type="button" onClick={() => setMobileNavOpen(true)} aria-label="Open navigation menu" aria-expanded={mobileNavOpen} className="apple-btn-press md:hidden min-h-[36px] min-w-[36px] inline-flex items-center justify-center rounded-[6px] border border-[#dce1e8] dark:border-[#262B36] bg-white dark:bg-[#161920]">
                <Menu className="h-4 w-4" />
              </button>
              <button type="button" onClick={() => setSidebarCollapsed((value) => !value)} aria-label={sidebarCollapsed ? 'Show left panel' : 'Hide left panel'} aria-pressed={!sidebarCollapsed} className="apple-btn-press hidden md:inline-flex min-h-[36px] items-center justify-center gap-1.5 rounded-[6px] border border-[#dce1e8] dark:border-[#262B36] bg-white dark:bg-[#161920] px-2.5 text-xs font-medium text-[#374151] dark:text-[#D1D5DB]">
                {sidebarCollapsed ? <PanelLeftOpen className="h-4 w-4" /> : <PanelLeftClose className="h-4 w-4" />}
                <span className="hidden lg:inline">{sidebarCollapsed ? 'Panel' : 'Hide'}</span>
              </button>
              <div className="min-w-0">
                <h1 className="apple-display text-base sm:text-lg font-semibold text-[#111827] dark:text-[#F3F4F6] truncate">{languageMode === 'KM' ? activeNav.labelKm : activeNav.labelEn}</h1>
                {languageMode === 'BILINGUAL' && <div className="km-label text-[11px] text-[#6b7280] dark:text-[#7D8590] truncate">{activeNav.labelKm}</div>}
              </div>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <div role="group" aria-label="Language Display Toggle" className="inline-flex items-center gap-0.5 rounded-[6px] border border-[#dce1e8] dark:border-[#262B36] bg-white dark:bg-[#161920] p-0.5">
                {([{ id: 'EN', label: 'EN' }, { id: 'KM', label: 'ខ្មែរ' }, { id: 'BILINGUAL', label: 'BOTH' }] as const).map((mode) => (
                  <button key={mode.id} type="button" onClick={() => setLanguageMode(mode.id)} aria-pressed={languageMode === mode.id} className={`apple-btn-press min-h-[30px] rounded-[5px] px-2 py-0.5 text-[11px] font-semibold ${languageMode === mode.id ? 'bg-[#0066cc] text-white dark:bg-[rgba(201,168,106,0.14)] dark:text-[#C9A86A]' : 'text-[#374151] dark:text-[#7D8590]'}`}>{mode.label}</button>
                ))}
              </div>
              <button type="button" onClick={() => setThemeMode(isDark ? 'light' : 'dark')} aria-label={isDark ? 'Switch to Light Mode' : 'Switch to Dark Mode'} aria-pressed={isDark} className="apple-btn-press min-h-[36px] min-w-[36px] inline-flex items-center justify-center rounded-[6px] border border-[#dce1e8] dark:border-[#262B36] bg-white dark:bg-[#161920]">
                {isDark ? <Sun className="h-4 w-4" /> : <Moon className="h-4 w-4" />}
              </button>
              <div role="group" aria-label="Display Size Switcher" className="inline-flex items-center gap-0.5 rounded-[6px] border border-[#dce1e8] dark:border-[#262B36] bg-white dark:bg-[#161920] p-0.5">
                <Eye className="ml-1.5 mr-0.5 h-3.5 w-3.5 text-[#6b7280] dark:text-[#7D8590] hidden sm:block" aria-hidden="true" />
                {(['100', '125', '150', '175'] as const).map((scale) => (
                  <button key={scale} type="button" onClick={() => setDisplayScale(scale)} aria-pressed={displayScale === scale} className={`apple-btn-press min-h-[30px] rounded-[5px] px-2 py-0.5 text-[11px] font-semibold tabular-nums ${displayScale === scale ? 'bg-[#0066cc] text-white dark:bg-[rgba(201,168,106,0.14)] dark:text-[#C9A86A]' : 'text-[#374151] dark:text-[#7D8590]'}`}>{scale}%</button>
                ))}
              </div>
              <button type="button" onClick={() => setHighContrast((value) => !value)} aria-pressed={highContrast} className="apple-btn-press min-h-[36px] inline-flex items-center gap-1.5 rounded-[6px] border border-[#dce1e8] dark:border-[#262B36] bg-white dark:bg-[#161920] px-2.5 text-[11px] font-semibold text-[#374151] dark:text-[#D1D5DB]">
                <Contrast className="h-3.5 w-3.5" /><span className="hidden sm:inline">Contrast</span>
              </button>
            </div>
          </div>
        </header>

        <main className="mx-auto w-full max-w-[1440px] flex-1 space-y-4 p-4 sm:px-6 sm:py-5">
          {activeModule === 'settings' ? (
            <section className="ledger-card rounded-[6px] border bg-white dark:bg-[#161920] p-5 sm:p-6">
              <h2 className="apple-display text-base font-semibold">Display preferences</h2>
              <p className="mt-2 text-sm text-[#6b7280] dark:text-[#9aa3af]">Language, theme, display scale, and contrast are available in the header above.</p>
            </section>
          ) : (
            <section className="ledger-card rounded-[6px] border bg-white dark:bg-[#161920] p-5 sm:p-6" aria-labelledby="module-paused-title">
              <p className="text-[11px] font-semibold uppercase tracking-wider text-[#6b7280] dark:text-[#7D8590]">Workspace module</p>
              <h2 id="module-paused-title" className="mt-2 apple-display text-lg font-semibold">{activeNav.labelEn}</h2>
              <p className="mt-2 max-w-2xl text-sm leading-6 text-[#374151] dark:text-[#D1D5DB]">This module is currently unavailable. The original navigation and visual layout are restored, but transaction-processing features have not been re-enabled.</p>
              <div className="mt-4 border-t border-[#edf0f5] dark:border-[#262B36] pt-3 text-xs text-[#6b7280] dark:text-[#7D8590]">Existing browser records and backups are not read, changed, migrated, or deleted by this screen.</div>
            </section>
          )}
        </main>
      </div>

      {mobileNavOpen && (
        <div className="fixed inset-0 z-50 flex md:hidden">
          <button type="button" aria-label="Close navigation overlay" onClick={() => setMobileNavOpen(false)} className="fixed inset-0 bg-black/65" />
          <aside role="dialog" aria-modal="true" aria-label="Primary Navigation" className="relative z-10 flex w-72 max-w-[85vw] flex-col border-r border-[#dce1e8] dark:border-[#262B36] bg-white dark:bg-[#161920]">
            <div className="flex items-center justify-between border-b border-[#edf0f5] dark:border-[#262B36] px-4 py-3.5">
              <h2 className="apple-display text-base font-semibold">Generic-POS-Ledger</h2>
              <button type="button" onClick={() => setMobileNavOpen(false)} aria-label="Close navigation menu" className="apple-btn-press min-h-[38px] min-w-[38px] inline-flex items-center justify-center rounded-[6px] border border-[#dce1e8] dark:border-[#262B36]"><X className="h-4 w-4" /></button>
            </div>
            <nav aria-label="Mobile Primary Navigation" className="flex-1 space-y-1 p-2.5">{navItems.map((item) => navButton(item))}</nav>
          </aside>
        </div>
      )}
    </div>
  );
}
