import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Activity,
  BarChart3,
  Contrast,
  Eye,
  Grid,
  Menu,
  Moon,
  Receipt,
  Settings,
  Sun,
  Trophy,
  X,
} from 'lucide-react';
import { BuyersSettingsModule } from './components/BuyersSettingsModule';
import { CashflowModule } from './components/CashflowModule';
import { ExposureModule } from './components/ExposureModule';
import { InvoiceModal } from './components/InvoiceModal';
import { PosModule } from './components/PosModule';
import { RiskSimulatorModule } from './components/RiskSimulatorModule';
import { SessionHeaderBar } from './components/SessionHeaderBar';
import { SettlementModule } from './components/SettlementModule';
import { AppStateSnapshot, PersistenceIssue, repository } from './services/repository';
import {
  ABCD_POSTS,
  AppSettings,
  BuyerProfile,
  DisplayScale,
  DrawResultRecord,
  PaymentMode,
  PostId,
  SessionId,
  SESSION_CONFIGS,
  Ticket,
  TicketLine,
  TicketSettlement,
} from './types/lottery';
import { bi, getCutoffStatus, getDisplayScalePx, getTodayISO } from './utils/formatters';
import { getDrawKey } from './utils/settlementEngine';

type NavModule = 'pos' | 'exposure' | 'simulator' | 'settlement' | 'cashflow' | 'settings';

export default function App() {
  const [initialLoad] = useState(() => repository.loadState());
  const [appState, setAppState] = useState<AppStateSnapshot>(initialLoad.state);
  const [persistenceIssue, setPersistenceIssue] = useState<PersistenceIssue | null>(
    initialLoad.issue
  );
  const [persistenceBlocked, setPersistenceBlocked] = useState(initialLoad.issue !== null);
  const [activeModule, setActiveModule] = useState<NavModule>('pos');
  const [selectedDate, setSelectedDate] = useState<string>(() => getTodayISO());
  const [selectedSession, setSelectedSession] = useState<SessionId>('PM_1630');
  const [invoiceTicket, setInvoiceTicket] = useState<Ticket | null>(null);
  const [mobileNavOpen, setMobileNavOpen] = useState<boolean>(false);
  const [prefillDraft, setPrefillDraft] = useState<{
    buyerId?: string;
    rawText?: string;
    posts?: PostId[];
    rolloverFromTicketId?: string;
    paymentMode?: PaymentMode;
  } | null>(null);

  const { buyers, tickets, drawResults, payments, settings } = appState;

  // Persist state only after a successful initial load. A failed load must never
  // cause fallback data to overwrite unreadable or temporarily inaccessible data.
  useEffect(() => {
    if (persistenceBlocked) return;

    const result = repository.saveState(appState);
    setPersistenceIssue(result.ok ? null : result.issue);
  }, [appState, persistenceBlocked]);

  const handleRetryStorageLoad = useCallback(() => {
    const result = repository.loadState();
    setAppState(result.state);
    setPersistenceIssue(result.issue);
    setPersistenceBlocked(result.issue !== null);
  }, []);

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

  // Session-isolated tickets
  const sessionTickets = useMemo(() => {
    return tickets
      .filter((t) => t.date === selectedDate && t.session === selectedSession)
      .sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());
  }, [tickets, selectedDate, selectedSession]);

  const activeSessionTicketCount = useMemo(
    () => sessionTickets.filter((t) => t.status === 'ACTIVE').length,
    [sessionTickets]
  );

  const cutoffInfo = useMemo(
    () => getCutoffStatus(selectedDate, selectedSession),
    [selectedDate, selectedSession]
  );
  const isPosLocked = cutoffInfo.isLocked && !settings.hostOverrideCutoff;

  const currentDrawKey = getDrawKey(selectedDate, selectedSession);
  const currentDrawResult = drawResults[currentDrawKey];

  const handleSaveTicket = useCallback(
    (params: {
      editingTicketId: string | null;
      buyer: BuyerProfile;
      paymentMode: PaymentMode;
      lines: TicketLine[];
      editReason?: string;
      rolloverFromTicketId?: string;
    }): Ticket => {
      const nowISO = new Date().toISOString();
      const totalExpandedEntries = params.lines.reduce(
        (s, l) => s + l.expandedNumbers.length * l.posts.length,
        0
      );
      const grossTotalKHR = params.lines.reduce((s, l) => s + l.lineGrossKHR, 0);
      const discountAmountKHR = Math.round(
        (grossTotalKHR * params.buyer.discountPercent) / 100
      );
      const netTotalKHR = grossTotalKHR - discountAmountKHR;
      const paidAmountKHR = params.paymentMode === 'CASH' ? netTotalKHR : 0;

      if (params.editingTicketId) {
        const existing = tickets.find((t) => t.id === params.editingTicketId);
        if (existing) {
          const updatedTicket: Ticket = {
            ...existing,
            buyerId: params.buyer.id,
            buyerName: params.buyer.name,
            discountPercent: params.buyer.discountPercent,
            multiplier2D: params.buyer.multiplier2D,
            multiplier3D: params.buyer.multiplier3D,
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
                reason: params.editReason || 'Updated ticket lines/stakes',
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
            tickets: prev.tickets.map((t) => (t.id === updatedTicket.id ? updatedTicket : t)),
          }));
          return updatedTicket;
        }
      }

      // Generate session-tagged ID (#PM-0001 or #EV-0001)
      const prefix = SESSION_CONFIGS[selectedSession].codePrefix;
      const existingNums = tickets
        .filter((t) => t.date === selectedDate && t.session === selectedSession)
        .map((t) => {
          const m = t.id.match(/(\d+)$/);
          return m ? Number.parseInt(m[1], 10) : 0;
        });
      const nextNum = (existingNums.length > 0 ? Math.max(...existingNums) : 0) + 1;
      const newId = `${prefix}-${String(nextNum).padStart(4, '0')}`;

      const newTicket: Ticket = {
        id: newId,
        date: selectedDate,
        session: selectedSession,
        buyerId: params.buyer.id,
        buyerName: params.buyer.name,
        discountPercent: params.buyer.discountPercent,
        multiplier2D: params.buyer.multiplier2D,
        multiplier3D: params.buyer.multiplier3D,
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
        rolloverFromTicketId: params.rolloverFromTicketId,
        payoutSettled: false,
        createdAt: nowISO,
        updatedAt: nowISO,
      };

      setAppState((prev) => ({
        ...prev,
        tickets: [newTicket, ...prev.tickets],
      }));
      return newTicket;
    },
    [selectedDate, selectedSession, tickets]
  );

  const handleVoidTicket = useCallback((ticketId: string, reason: string) => {
    const nowISO = new Date().toISOString();
    setAppState((prev) => ({
      ...prev,
      tickets: prev.tickets.map((t) =>
        t.id === ticketId
          ? {
              ...t,
              status: 'VOIDED',
              voidReason: reason,
              voidedAt: nowISO,
              updatedAt: nowISO,
            }
          : t
      ),
    }));
  }, []);

  const handleSaveDrawResult = useCallback((record: DrawResultRecord) => {
    setAppState((prev) => ({
      ...prev,
      drawResults: {
        ...prev.drawResults,
        [record.key]: record,
      },
    }));
  }, []);

  const handleMarkPayoutSettled = useCallback((ticketId: string) => {
    const nowISO = new Date().toISOString();
    setAppState((prev) => ({
      ...prev,
      tickets: prev.tickets.map((t) =>
        t.id === ticketId ? { ...t, payoutSettled: true, payoutSettledAt: nowISO } : t
      ),
    }));
  }, []);

  const handleRolloverToEvening = useCallback((ws: TicketSettlement) => {
    const suggestedUnit = Math.max(
      500,
      Math.min(5000, Math.floor(ws.netPayoutDueKHR / 16 / 100) * 100)
    );
    const winningSampleNum = ws.hits[0]?.matchedNumber ?? '68';
    const sampleShorthand =
      winningSampleNum.length === 2
        ? `${winningSampleNum}x ${suggestedUnit}\n34 ${suggestedUnit}`
        : `${winningSampleNum}x ${Math.max(200, Math.round(suggestedUnit / 2))}`;

    setSelectedSession('EV_1830');
    setPrefillDraft({
      buyerId: ws.ticket.buyerId,
      posts: [...ABCD_POSTS],
      rawText: sampleShorthand,
      rolloverFromTicketId: ws.ticket.id,
      paymentMode: 'CASH',
    });
    setActiveModule('pos');
  }, []);

  const handleRecordPayment = useCallback(
    (
      buyer: BuyerProfile,
      amountKHR: number,
      direction: 'COLLECT_CREDIT' | 'PAY_WINNINGS',
      note: string
    ) => {
      const payment = {
        id: `pay_${Date.now()}`,
        date: selectedDate,
        buyerId: buyer.id,
        buyerName: buyer.name,
        amountKHR: direction === 'PAY_WINNINGS' ? -Math.abs(amountKHR) : Math.abs(amountKHR),
        direction,
        note,
        createdAt: new Date().toISOString(),
      };
      setAppState((prev) => ({
        ...prev,
        payments: [payment, ...prev.payments],
      }));
    },
    [selectedDate]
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

  const handleResetDemoData = useCallback(() => {
    // Do not allow the demo reset to overwrite data when the initial read failed.
    if (persistenceBlocked) return;

    const fresh = repository.resetToDemo();
    setAppState(fresh);
    setSelectedDate(getTodayISO());
  }, [persistenceBlocked]);

  const navItems: Array<{
    id: NavModule;
    labelEn: string;
    labelKm: string;
    icon: React.ComponentType<{ className?: string }>;
  }> = [
    { id: 'pos', labelEn: 'POS & Tickets', labelKm: 'លក់ & វិក្កយបត្រ', icon: Receipt },
    { id: 'exposure', labelEn: 'Exposure Monitor', labelKm: 'កាន់លេខ / កាត់លេខ', icon: Grid },
    { id: 'simulator', labelEn: 'Risk Simulator', labelKm: 'វិភាគហានិភ័យ', icon: Activity },
    { id: 'settlement', labelEn: 'Results & Settle', labelKm: 'លទ្ធផល & ទូទាត់', icon: Trophy },
    { id: 'cashflow', labelEn: 'Cashflow & Ledger', labelKm: 'ហិរញ្ញវត្ថុ & ជំពាក់', icon: BarChart3 },
    { id: 'settings', labelEn: 'Buyers & Settings', labelKm: 'អតិថិជន & កំណត់', icon: Settings },
  ];

  const isDark = settings.themeMode === 'dark';

  return (
    <div className="min-h-screen bg-[#f5f5f7] dark:bg-[#1d1d1f] text-[#1d1d1f] dark:text-white flex flex-col lg:flex-row">
      {/* Desktop Sidebar */}
      <aside className="hidden lg:flex lg:w-64 lg:shrink-0 lg:flex-col border-r border-[#e0e0e0] dark:border-[#333336] bg-white dark:bg-[#000000]">
        <div className="border-b border-[#f0f0f0] dark:border-[#272729] px-5 py-5">
          <div className="apple-display text-lg font-semibold text-[#1d1d1f] dark:text-white">
            Chnaot POS &amp; Ledger Pro
          </div>
          <div className="mt-0.5 text-xs text-[#7a7a7a] dark:text-[#cccccc]">
            {settings.hostName}
          </div>
        </div>

        <nav aria-label="Primary Navigation" className="flex-1 space-y-1 p-3">
          {navItems.map((item) => {
            const Icon = item.icon;
            const active = activeModule === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => setActiveModule(item.id)}
                className={`apple-btn-press min-h-[48px] w-full flex items-center gap-3 rounded-[11px] px-3.5 py-2.5 text-left text-sm font-semibold transition-colors ${
                  active
                    ? 'bg-[#0066cc] text-white'
                    : 'text-[#333333] dark:text-[#cccccc] hover:bg-[#f5f5f7] dark:hover:bg-[#272729] hover:text-[#1d1d1f] dark:hover:text-white'
                }`}
              >
                <Icon className="h-4 w-4 shrink-0" />
                <div className="min-w-0 flex-1">
                  <div className="truncate">{item.labelEn}</div>
                  {settings.languageMode !== 'EN' && (
                    <div
                      className={`truncate text-[11px] font-normal ${
                        active ? 'text-white/85' : 'text-[#7a7a7a] dark:text-[#999999]'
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

        <div className="border-t border-[#f0f0f0] dark:border-[#272729] p-4 text-xs text-[#7a7a7a] dark:text-[#cccccc] space-y-1">
          <div className="font-semibold text-[#1d1d1f] dark:text-white">Exchange Rate</div>
          <div className="font-mono-digits">
            1 USD = {settings.exchangeRateKHRPerUSD.toLocaleString()} KHR
          </div>
        </div>
      </aside>

      {/* Mobile Navigation Drawer */}
      {mobileNavOpen && (
        <div className="fixed inset-0 z-50 flex lg:hidden">
          <div
            className="fixed inset-0 bg-black/50 backdrop-blur-xs"
            onClick={() => setMobileNavOpen(false)}
          />
          <aside className="relative z-10 flex w-72 max-w-[85vw] flex-col bg-white dark:bg-[#000000] border-r border-[#e0e0e0] dark:border-[#333336]">
            <div className="flex items-center justify-between border-b border-[#f0f0f0] dark:border-[#272729] px-4 py-4">
              <span className="apple-display text-base font-semibold text-[#1d1d1f] dark:text-white">
                Chnaot POS &amp; Ledger Pro
              </span>
              <button
                type="button"
                onClick={() => setMobileNavOpen(false)}
                aria-label="Close navigation menu"
                className="apple-btn-press min-h-[44px] min-w-[44px] inline-flex items-center justify-center rounded-full bg-[#f5f5f7] dark:bg-[#272729] text-[#1d1d1f] dark:text-white"
              >
                <X className="h-5 w-5" />
              </button>
            </div>
            <nav className="flex-1 space-y-1 p-3">
              {navItems.map((item) => {
                const Icon = item.icon;
                const active = activeModule === item.id;
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => {
                      setActiveModule(item.id);
                      setMobileNavOpen(false);
                    }}
                    className={`apple-btn-press min-h-[48px] w-full flex items-center gap-3 rounded-[11px] px-3.5 py-2.5 text-left text-sm font-semibold ${
                      active
                        ? 'bg-[#0066cc] text-white'
                        : 'text-[#333333] dark:text-[#cccccc] hover:bg-[#f5f5f7] dark:hover:bg-[#272729]'
                    }`}
                  >
                    <Icon className="h-4 w-4 shrink-0" />
                    <span>{bi(item.labelEn, item.labelKm, settings.languageMode)}</span>
                  </button>
                );
              })}
            </nav>
          </aside>
        </div>
      )}

      {/* Main Content Area */}
      <div className="flex min-w-0 flex-1 flex-col">
        {/* Frosted Apple Sub-Nav Utility Header */}
        <header className="sticky top-0 z-30 border-b border-[#e0e0e0] dark:border-[#38383c] bg-[#f5f5f7]/85 dark:bg-[#1d1d1f]/85 backdrop-blur-md px-4 py-3 sm:px-6">
          <div className="mx-auto flex max-w-[1400px] flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-3">
              <button
                type="button"
                onClick={() => setMobileNavOpen(true)}
                aria-label="Open navigation menu"
                className="apple-btn-press lg:hidden min-h-[44px] min-w-[44px] inline-flex items-center justify-center rounded-[8px] border border-[#e0e0e0] dark:border-[#3a3a3d] bg-white dark:bg-[#272729] text-[#1d1d1f] dark:text-white"
              >
                <Menu className="h-5 w-5" />
              </button>
              <div className="min-w-0">
                <h1 className="apple-display text-lg sm:text-xl font-semibold text-[#1d1d1f] dark:text-white truncate">
                  {navItems.find((n) => n.id === activeModule)?.labelEn}
                  {settings.languageMode !== 'EN' && (
                    <span className="ml-2 font-normal text-[#7a7a7a] dark:text-[#cccccc]">
                      · {navItems.find((n) => n.id === activeModule)?.labelKm}
                    </span>
                  )}
                </h1>
              </div>
            </div>

            {/* Global Light/Dark Toggle, Display Scale & High Contrast Switchers */}
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() => updateSettings({ themeMode: isDark ? 'light' : 'dark' })}
                aria-label={isDark ? 'Switch to Light Mode' : 'Switch to Dark Mode'}
                title={isDark ? 'Switch to Light Mode' : 'Switch to Dark Mode'}
                aria-pressed={isDark}
                className="apple-btn-press min-h-[44px] min-w-[44px] inline-flex items-center justify-center rounded-full border border-[#e0e0e0] dark:border-[#3a3a3d] bg-white dark:bg-[#272729] text-[#1d1d1f] dark:text-[#2997ff] hover:bg-[#fafafc] dark:hover:bg-[#2a2a2c] shrink-0"
              >
                {isDark ? <Sun className="h-5 w-5" /> : <Moon className="h-5 w-5" />}
              </button>

              <div
                role="group"
                aria-label="Display Size Switcher"
                className="inline-flex items-center gap-1 rounded-full border border-[#e0e0e0] dark:border-[#3a3a3d] bg-white dark:bg-[#272729] p-1"
              >
                <Eye
                  className="ml-2 mr-0.5 h-4 w-4 text-[#7a7a7a] dark:text-[#cccccc] hidden sm:block"
                  aria-hidden="true"
                />
                {(['100', '125', '150', '175'] as DisplayScale[]).map((sc) => (
                  <button
                    key={sc}
                    type="button"
                    onClick={() => updateSettings({ displayScale: sc })}
                    className={`apple-btn-press min-h-[36px] rounded-full px-2.5 py-1 text-xs font-semibold whitespace-nowrap ${
                      settings.displayScale === sc
                        ? 'bg-[#0066cc] text-white'
                        : 'text-[#333333] dark:text-[#cccccc] hover:bg-[#f5f5f7] dark:hover:bg-[#2a2a2c]'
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
                className={`apple-btn-press min-h-[44px] inline-flex items-center gap-1.5 rounded-full border px-3.5 py-1.5 text-xs font-semibold whitespace-nowrap ${
                  settings.highContrast
                    ? 'border-[#1d1d1f] dark:border-white bg-[#1d1d1f] dark:bg-white text-white dark:text-[#1d1d1f]'
                    : 'border-[#e0e0e0] dark:border-[#3a3a3d] bg-white dark:bg-[#272729] text-[#333333] dark:text-[#cccccc] hover:bg-[#fafafc] dark:hover:bg-[#2a2a2c]'
                }`}
              >
                <Contrast className="h-4 w-4 shrink-0" />
                <span>High Contrast</span>
              </button>
            </div>
          </div>
        </header>

        {/* Main Viewport */}
        <main className="mx-auto w-full max-w-[1400px] flex-1 space-y-6 p-4 sm:p-6">
          {persistenceIssue && (
            <div
              role="alert"
              aria-live="assertive"
              className="flex flex-wrap items-center justify-between gap-3 rounded-[12px] border border-amber-500/50 bg-amber-50 px-4 py-3 text-sm text-amber-950 dark:bg-amber-950/30 dark:text-amber-100"
            >
              <div className="min-w-0 flex-1">
                <div className="font-semibold">
                  {bi('Storage warning', 'ការព្រមានអំពីការផ្ទុកទិន្នន័យ', settings.languageMode)}
                </div>
                <p className="mt-0.5">
                  {settings.languageMode === 'KM'
                    ? persistenceIssue.messageKm
                    : settings.languageMode === 'EN'
                      ? persistenceIssue.message
                      : `${persistenceIssue.message} · ${persistenceIssue.messageKm}`}
                </p>
              </div>
              {persistenceBlocked && (
                <button
                  type="button"
                  onClick={handleRetryStorageLoad}
                  className="min-h-[40px] shrink-0 rounded-[9px] border border-amber-700/40 px-3 py-2 text-xs font-semibold hover:bg-amber-100 dark:hover:bg-amber-900/40"
                >
                  {bi('Retry reading saved data', 'ព្យាយាមអានទិន្នន័យម្ដងទៀត', settings.languageMode)}
                </button>
              )}
            </div>
          )}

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
              activeTicketCount={activeSessionTicketCount}
              languageMode={settings.languageMode}
            />
          )}

          {activeModule === 'cashflow' && (
            <div className="ledger-card flex flex-wrap items-center gap-3 rounded-[18px] border border-[#e0e0e0] dark:border-[#3a3a3d] bg-white dark:bg-[#272729] p-4">
              <label
                htmlFor="cashflow-date-picker"
                className="text-sm font-semibold text-[#333333] dark:text-[#cccccc]"
              >
                {bi('Ledger Date', 'កាលបរិច្ឆេទរបាយការណ៍', settings.languageMode)}
              </label>
              <input
                id="cashflow-date-picker"
                type="date"
                value={selectedDate}
                onChange={(e) => e.target.value && setSelectedDate(e.target.value)}
                className="min-h-[44px] rounded-[11px] border border-[#e0e0e0] dark:border-[#3a3a3d] bg-[#fafafc] dark:bg-[#2a2a2c] px-3 py-2 text-sm font-semibold text-[#1d1d1f] dark:text-white tabular-nums focus:border-[#0071e3] focus:outline-none"
              />
            </div>
          )}

          {activeModule === 'pos' && (
            <PosModule
              selectedDate={selectedDate}
              selectedSession={selectedSession}
              isLocked={isPosLocked}
              buyers={buyers}
              sessionTickets={sessionTickets}
              settings={settings}
              prefillDraft={prefillDraft}
              onClearPrefill={() => setPrefillDraft(null)}
              onSaveTicket={handleSaveTicket}
              onVoidTicket={handleVoidTicket}
              onViewInvoice={setInvoiceTicket}
              onSaveBuyer={handleSaveBuyer}
            />
          )}

          {activeModule === 'exposure' && (
            <ExposureModule
              sessionTickets={sessionTickets}
              settings={settings}
              onUpdateThreshold={(thresholdKHR) =>
                updateSettings({ riskAlertThresholdKHR: thresholdKHR })
              }
            />
          )}

          {activeModule === 'simulator' && (
            <RiskSimulatorModule
              sessionTickets={sessionTickets}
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
              sessionTickets={sessionTickets}
              drawResult={currentDrawResult}
              settings={settings}
              onSaveDrawResult={handleSaveDrawResult}
              onMarkPayoutSettled={handleMarkPayoutSettled}
              onRolloverToEvening={handleRolloverToEvening}
            />
          )}

          {activeModule === 'cashflow' && (
            <CashflowModule
              selectedDate={selectedDate}
              buyers={buyers}
              tickets={tickets}
              drawResults={drawResults}
              payments={payments}
              settings={settings}
              onRecordPayment={handleRecordPayment}
            />
          )}

          {activeModule === 'settings' && (
            <BuyersSettingsModule
              buyers={buyers}
              settings={settings}
              onSaveBuyer={handleSaveBuyer}
              onUpdateSettings={updateSettings}
              onResetDemoData={handleResetDemoData}
            />
          )}
        </main>
      </div>

      {/* Invoice / Thermal Receipt Modal */}
      <InvoiceModal
        ticket={invoiceTicket}
        hostName={settings.hostName}
        exchangeRate={settings.exchangeRateKHRPerUSD}
        currencyDisplay={settings.currencyDisplay}
        onClose={() => setInvoiceTicket(null)}
      />
    </div>
  );
}
