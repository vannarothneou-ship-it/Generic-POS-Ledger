import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Activity,
  BarChart3,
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
  Trophy,
  X,
} from 'lucide-react';
import { AppErrorBoundary } from './components/AppErrorBoundary';
import { BuyersSettingsModule } from './components/BuyersSettingsModule';
import { CashflowModule } from './components/CashflowModule';
import { ExposureModule } from './components/ExposureModule';
import { InvoiceModal } from './components/InvoiceModal';
import { PosModule } from './components/PosModule';
import { RiskSimulatorModule } from './components/RiskSimulatorModule';
import { SessionHeaderBar } from './components/SessionHeaderBar';
import { SettlementModule } from './components/SettlementModule';
import { AppStateSnapshot, repository } from './services/repository';
import { calculateDiscountKHR, sumKHR } from './utils/money';
import { allocateCreditPayment } from './utils/paymentAllocation';
import { reverseCreditCollection } from './utils/paymentReversal';
import { createSeedDataset, DEFAULT_SETTINGS } from './data/seedData';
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
  const [invoiceTicket, setInvoiceTicket] = useState<Ticket | null>(null);
  const [mobileNavOpen, setMobileNavOpen] = useState<boolean>(false);
  const mobileNavRef = useRef<HTMLElement | null>(null);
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
    rolloverFromTicketId?: string;
    paymentMode?: PaymentMode;
  } | null>(null);

  const { buyers, tickets, drawResults, payments, settings } = appState;

  // Persist all state changes
  useEffect(() => {
    if (storageError) return;
    try {
      repository.saveState(appState);
    } catch (error) {
      setStorageError(
        error instanceof Error ? error : new Error('Unable to save application data.')
      );
    }
  }, [appState, storageError]);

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

  // Keep keyboard focus inside the mobile navigation drawer and return it to
  // the opener when the drawer closes. No transaction state is touched.
  useEffect(() => {
    if (!mobileNavOpen) return;

    const drawer = mobileNavRef.current;
    const previouslyFocused =
      document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const previousBodyOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    mobileNavCloseButtonRef.current?.focus();

    const getFocusableElements = (): HTMLElement[] => {
      if (!drawer) return [];
      return Array.from(
        drawer.querySelectorAll<HTMLElement>(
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
        drawer?.focus();
        return;
      }

      const first = focusable[0];
      const last = focusable[focusable.length - 1];
      if (!drawer?.contains(document.activeElement)) {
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
        (s, l) =>
          s +
          l.expandedNumbers.length *
            (l.betMode === 'LO' ? Math.max(1, l.loStations?.length ?? 1) : l.posts.length),
        0
      );
      const grossTotalKHR = sumKHR(params.lines.map((line) => line.lineGrossKHR));
      const discountAmountKHR = calculateDiscountKHR(
        grossTotalKHR,
        params.buyer.discountPercent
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
      setAppState((prev) => {
        const nowISO = new Date().toISOString();
        const isCollection = direction === 'COLLECT_CREDIT';
        const priorUnallocatedCollectionsKHR = prev.payments
          .filter(
            (payment) =>
              payment.buyerId === buyer.id &&
              payment.direction === 'COLLECT_CREDIT' &&
              (!payment.allocations || payment.allocations.length === 0)
          )
          .reduce((sum, payment) => sum + payment.amountKHR, 0);
        const allocationResult = isCollection
          ? allocateCreditPayment(
              prev.tickets,
              buyer.id,
              amountKHR,
              priorUnallocatedCollectionsKHR
            )
          : null;
        const payment = {
          id: `pay_${Date.now()}_${prev.payments.length}`,
          date: selectedDate,
          buyerId: buyer.id,
          buyerName: buyer.name,
          amountKHR: isCollection ? amountKHR : -amountKHR,
          direction,
          ...(allocationResult ? { allocations: allocationResult.allocations } : {}),
          note,
          createdAt: nowISO,
        };
        return {
          ...prev,
          tickets: allocationResult ? allocationResult.tickets : prev.tickets,
          payments: [payment, ...prev.payments],
        };
      });
    },
    [selectedDate]
  );

  const handleReversePayment = useCallback((paymentId: string, reason: string) => {
    const result = reverseCreditCollection(appState.payments, appState.tickets, paymentId, reason);
    setAppState({
      ...appState,
      payments: result.payments,
      tickets: result.tickets,
    });
  }, [appState]);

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
    try {
      const fresh = repository.resetToDemo();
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
    { id: 'pos', labelEn: 'POS & Orders', labelKm: 'លក់ & វិក្កយបត្រ', icon: Receipt },
    { id: 'exposure', labelEn: 'Exposure Monitor', labelKm: 'កាន់លេខ / កាត់លេខ', icon: Grid },
    { id: 'simulator', labelEn: 'Risk Simulator', labelKm: 'វិភាគហានិភ័យ', icon: Activity },
    { id: 'settlement', labelEn: 'Results & Settle', labelKm: 'លទ្ធផល & ទូទាត់', icon: Trophy },
    { id: 'cashflow', labelEn: 'Cashflow & Ledger', labelKm: 'ហិរញ្ញវត្ថុ & ជំពាក់', icon: BarChart3 },
    { id: 'settings', labelEn: 'Customers & Settings', labelKm: 'អតិថិជន & កំណត់', icon: Settings },
  ];

  const isDark = settings.themeMode === 'dark';

  if (storageError) {
    return (
      <main
        role="alert"
        className="min-h-screen bg-[#f4f6f9] dark:bg-[#111620] text-[#111827] dark:text-white flex items-center justify-center p-6"
      >
        <section className="w-full max-w-xl rounded-2xl border border-amber-300 dark:border-amber-700 bg-white dark:bg-[#181e29] p-6 shadow-sm">
          <h1 className="text-xl font-semibold">Saved data needs attention</h1>
          <p className="mt-3 text-sm text-[#4b5563] dark:text-[#cbd5e1]">
            The application could not safely load or save its local data. Your existing
            saved value has not been automatically replaced. The application is paused
            to prevent new changes from being mistaken for saved transactions.
          </p>
          <p className="mt-3 rounded-lg bg-[#f4f6f9] dark:bg-[#111620] p-3 text-sm">
            {storageError.message}
          </p>
          <p className="mt-3 text-xs text-[#6b7280] dark:text-[#94a3b8]">
            If you choose to continue with demo data, the current local application data
            will be replaced. Do not choose this if you need to recover existing records.
          </p>
          <button
            type="button"
            onClick={handleResetDemoData}
            className="mt-5 min-h-11 rounded-lg bg-[#111827] px-4 py-2 text-sm font-semibold text-white hover:bg-[#263244] dark:bg-white dark:text-[#111827]"
          >
            Replace with demo data and continue
          </button>
        </section>
      </main>
    );
  }

  return (
    <div className="min-h-screen bg-[#f4f6f9] dark:bg-[#111620] text-[#111827] dark:text-[#f8fafc] flex flex-col md:flex-row">
      {/* Desktop & Tablet Collapsible Sidebar */}
      {!sidebarCollapsed && (
        <aside className="hidden md:flex md:w-56 lg:w-64 md:shrink-0 md:flex-col border-r border-[#dce1e8] dark:border-[#2A303C] bg-white dark:bg-[#0d111a]">
          <div className="flex items-start justify-between gap-2 border-b border-[#edf0f5] dark:border-[#2A303C] px-4 lg:px-5 py-4 lg:py-5">
            <div className="min-w-0">
              <div className="apple-display text-base lg:text-lg font-semibold text-[#111827] dark:text-white truncate">
                Generic-POS-Pro
              </div>
              <div className="mt-0.5 text-xs text-[#6b7280] dark:text-[#94a3b8] truncate">
                {settings.hostName}
              </div>
            </div>
            <button
              type="button"
              onClick={() => setSidebarCollapsed(true)}
              aria-label="Hide left panel"
              title="Hide left panel"
              className="apple-btn-press min-h-[38px] min-w-[38px] shrink-0 inline-flex items-center justify-center rounded-[9px] border border-[#dce1e8] dark:border-[#2A303C] bg-[#f4f6f9] dark:bg-[#181e29] text-[#4b5563] dark:text-[#94a3b8] hover:text-[#111827] dark:hover:text-white"
            >
              <PanelLeftClose className="h-4 w-4" />
            </button>
          </div>

        <nav aria-label="Primary Navigation" className="flex-1 space-y-1 p-3">
          {navItems.map((item) => {
            const Icon = item.icon;
            const active = activeModule === item.id;
            return (
              <button
                key={item.id}
                type="button"
                aria-current={active ? 'page' : undefined}
                onClick={() => setActiveModule(item.id)}
                className={`apple-btn-press min-h-[48px] w-full flex items-center gap-3 rounded-[11px] px-3.5 py-2.5 text-left text-sm font-semibold transition-colors ${
                  active
                    ? 'bg-[#0066cc] text-white'
                    : 'text-[#374151] dark:text-[#e2e8f0] hover:bg-[#f4f6f9] dark:hover:bg-[#181e29] hover:text-[#111827] dark:hover:text-white'
                }`}
              >
                <Icon className="h-4 w-4 shrink-0" />
                <div className="min-w-0 flex-1">
                  <div className="truncate">{item.labelEn}</div>
                  {settings.languageMode !== 'EN' && (
                    <div
                      className={`km-label truncate text-[11px] font-normal ${
                        active ? 'text-white/85' : 'text-[#6b7280] dark:text-[#94a3b8]'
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

        <div className="border-t border-[#edf0f5] dark:border-[#2A303C] p-4 text-xs text-[#6b7280] dark:text-[#94a3b8] space-y-1">
          <div className="font-semibold text-[#111827] dark:text-white">Exchange Rate</div>
          <div className="font-mono-digits">
            1 USD = {settings.exchangeRateKHRPerUSD.toLocaleString()} KHR
          </div>
        </div>
        </aside>
      )}

      {/* Mobile Navigation Drawer (< md) */}
      {mobileNavOpen && (
        <div className="fixed inset-0 z-50 flex md:hidden">
          <div
            aria-hidden="true"
            className="fixed inset-0 bg-black/55 backdrop-blur-xs"
            onClick={() => setMobileNavOpen(false)}
          />
          <aside
            id="mobile-nav-dialog"
            ref={mobileNavRef}
            role="dialog"
            aria-modal="true"
            aria-labelledby="mobile-nav-title"
            tabIndex={-1}
            className="relative z-10 flex w-72 max-w-[85vw] flex-col bg-white dark:bg-[#0d111a] border-r border-[#dce1e8] dark:border-[#2A303C]"
          >
            <div className="flex items-center justify-between border-b border-[#edf0f5] dark:border-[#2A303C] px-4 py-4">
              <h2 id="mobile-nav-title" className="apple-display text-base font-semibold text-[#111827] dark:text-white">
                Generic-POS-Pro
              </h2>
              <button
                ref={mobileNavCloseButtonRef}
                type="button"
                onClick={() => setMobileNavOpen(false)}
                aria-label="Close navigation menu"
                className="apple-btn-press min-h-[44px] min-w-[44px] inline-flex items-center justify-center rounded-full bg-[#f4f6f9] dark:bg-[#181e29] text-[#111827] dark:text-white"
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
                    aria-current={active ? 'page' : undefined}
                    onClick={() => {
                      setActiveModule(item.id);
                      setMobileNavOpen(false);
                    }}
                    className={`apple-btn-press min-h-[48px] w-full flex items-center gap-3 rounded-[11px] px-3.5 py-2.5 text-left text-sm font-semibold ${
                      active
                        ? 'bg-[#0066cc] text-white'
                        : 'text-[#374151] dark:text-[#e2e8f0] hover:bg-[#f4f6f9] dark:hover:bg-[#181e29]'
                    }`}
                  >
                    <Icon className="h-4 w-4 shrink-0" />
                    <span className="km-label">{bi(item.labelEn, item.labelKm, settings.languageMode)}</span>
                  </button>
                );
              })}
            </nav>
          </aside>
        </div>
      )}

      {/* Main Content Area */}
      <div className="flex min-w-0 flex-1 flex-col">
        {/* Utility Header */}
        <header className="sticky top-0 z-30 border-b border-[#dce1e8] dark:border-[#2A303C] bg-[#f4f6f9]/90 dark:bg-[#111620]/90 backdrop-blur-md px-4 py-3 sm:px-6">
          <div className="mx-auto flex max-w-[1400px] flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-3">
              <button
                type="button"
                onClick={() => setMobileNavOpen(true)}
                aria-label="Open navigation menu"
                aria-expanded={mobileNavOpen}
                aria-controls="mobile-nav-dialog"
                className="apple-btn-press md:hidden min-h-[44px] min-w-[44px] inline-flex items-center justify-center rounded-[8px] border border-[#dce1e8] dark:border-[#374151] bg-white dark:bg-[#181e29] text-[#111827] dark:text-white"
              >
                <Menu className="h-5 w-5" />
              </button>
              <button
                type="button"
                onClick={() => setSidebarCollapsed((c) => !c)}
                aria-label={sidebarCollapsed ? 'Show left panel' : 'Hide left panel'}
                title={sidebarCollapsed ? 'Show left panel' : 'Hide left panel'}
                aria-pressed={!sidebarCollapsed}
                className="apple-btn-press hidden md:inline-flex min-h-[44px] items-center justify-center gap-1.5 rounded-[10px] border border-[#dce1e8] dark:border-[#374151] bg-white dark:bg-[#181e29] px-3 text-xs font-semibold text-[#374151] dark:text-[#e2e8f0] hover:bg-[#fafbfc] dark:hover:bg-[#1f2634]"
              >
                {sidebarCollapsed ? (
                  <>
                    <PanelLeftOpen className="h-4 w-4 text-[#0066cc] dark:text-[#2997ff]" />
                    <span className="hidden lg:inline">Show Panel</span>
                  </>
                ) : (
                  <>
                    <PanelLeftClose className="h-4 w-4" />
                    <span className="hidden lg:inline">Hide Panel</span>
                  </>
                )}
              </button>
              <div className="min-w-0">
                <h1 className="apple-display text-lg sm:text-xl font-semibold text-[#111827] dark:text-white truncate">
                  {navItems.find((n) => n.id === activeModule)?.labelEn}
                  {settings.languageMode !== 'EN' && (
                    <span className="km-label ml-2 font-normal text-[#6b7280] dark:text-[#94a3b8]">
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
                className="apple-btn-press min-h-[44px] min-w-[44px] inline-flex items-center justify-center rounded-full border border-[#dce1e8] dark:border-[#374151] bg-white dark:bg-[#181e29] text-[#111827] dark:text-[#2997ff] hover:bg-[#fafbfc] dark:hover:bg-[#1f2634] shrink-0"
              >
                {isDark ? <Sun className="h-5 w-5" /> : <Moon className="h-5 w-5" />}
              </button>

              <div
                role="group"
                aria-label="Display Size Switcher"
                className="inline-flex items-center gap-1 rounded-full border border-[#dce1e8] dark:border-[#374151] bg-white dark:bg-[#181e29] p-1"
              >
                <Eye
                  className="ml-2 mr-0.5 h-4 w-4 text-[#6b7280] dark:text-[#94a3b8] hidden sm:block"
                  aria-hidden="true"
                />
                {(['100', '125', '150', '175'] as DisplayScale[]).map((sc) => (
                  <button
                    key={sc}
                    type="button"
                    onClick={() => updateSettings({ displayScale: sc })}
                    aria-pressed={settings.displayScale === sc}
                    className={`apple-btn-press min-h-[36px] rounded-full px-2.5 py-1 text-xs font-semibold tabular-nums whitespace-nowrap ${
                      settings.displayScale === sc
                        ? 'bg-[#0066cc] text-white'
                        : 'text-[#374151] dark:text-[#e2e8f0] hover:bg-[#f4f6f9] dark:hover:bg-[#1f2634]'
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
                    ? 'border-[#111827] dark:border-white bg-[#111827] dark:bg-white text-white dark:text-[#111827]'
                    : 'border-[#dce1e8] dark:border-[#374151] bg-white dark:bg-[#181e29] text-[#374151] dark:text-[#e2e8f0] hover:bg-[#fafbfc] dark:hover:bg-[#1f2634]'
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
          <AppErrorBoundary key={activeModule}>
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
            <div className="ledger-card flex flex-wrap items-center gap-3 rounded-[18px] border border-[#dce1e8] dark:border-[#2A303C] bg-white dark:bg-[#181e29] p-4">
              <label
                htmlFor="cashflow-date-picker"
                className="km-label text-sm font-semibold text-[#374151] dark:text-[#e2e8f0]"
              >
                {bi('Ledger Date', 'កាលបរិច្ឆេទរបាយការណ៍', settings.languageMode)}
              </label>
              <input
                id="cashflow-date-picker"
                type="date"
                value={selectedDate}
                onChange={(e) => e.target.value && setSelectedDate(e.target.value)}
                className="min-h-[44px] rounded-[11px] border border-[#dce1e8] dark:border-[#374151] bg-[#fafbfc] dark:bg-[#1f2634] px-3 py-2 text-sm font-semibold text-[#111827] dark:text-white tabular-nums focus:border-[#0071e3] focus:outline-none"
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
              onReversePayment={handleReversePayment}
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
          </AppErrorBoundary>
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
