import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Activity,
  BarChart3,
  Contrast,
  Eye,
  Grid,
  Menu,
  Receipt,
  Settings,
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
import { AppStateSnapshot, repository } from './services/repository';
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
  const [appState, setAppState] = useState<AppStateSnapshot>(() => repository.loadState());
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

  // Persist all state changes
  useEffect(() => {
    repository.saveState(appState);
  }, [appState]);

  // Apply Display Scale & High Contrast on <html>
  useEffect(() => {
    const root = document.documentElement;
    root.style.setProperty('--ui-scale-px', getDisplayScalePx(settings.displayScale));
    if (settings.highContrast) {
      root.classList.add('high-contrast');
    } else {
      root.classList.remove('high-contrast');
    }
  }, [settings.displayScale, settings.highContrast]);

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
    // Prepare a clean evening bet prefill sized near a fraction of afternoon winnings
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
    const fresh = repository.resetToDemo();
    setAppState(fresh);
    setSelectedDate(getTodayISO());
  }, []);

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

  return (
    <div className="min-h-screen bg-[var(--bg-canvas)] text-[var(--text-primary)] flex flex-col lg:flex-row">
      {/* Desktop Sidebar */}
      <aside className="hidden lg:flex lg:w-64 lg:shrink-0 lg:flex-col border-r border-slate-200 bg-white">
        <div className="border-b border-slate-200 px-5 py-5">
          <div className="text-lg font-bold tracking-tight text-slate-900">
            Chnaot POS &amp; Ledger Pro
          </div>
          <div className="mt-0.5 text-xs font-medium text-slate-500">
            {settings.hostName}
          </div>
        </div>

        <nav aria-label="Primary Navigation" className="flex-1 space-y-1.5 p-3">
          {navItems.map((item) => {
            const Icon = item.icon;
            const active = activeModule === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => setActiveModule(item.id)}
                className={`min-h-[48px] w-full flex items-center gap-3 rounded-lg px-3.5 py-2.5 text-left text-sm font-semibold transition-colors ${
                  active
                    ? 'bg-slate-900 text-white'
                    : 'text-slate-700 hover:bg-slate-100 hover:text-slate-900'
                }`}
              >
                <Icon className="h-4 w-4 shrink-0" />
                <div className="min-w-0 flex-1">
                  <div className="truncate">{item.labelEn}</div>
                  {settings.languageMode !== 'EN' && (
                    <div
                      className={`truncate text-[11px] ${
                        active ? 'text-slate-300' : 'text-slate-500'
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

        <div className="border-t border-slate-200 p-4 text-xs text-slate-600 space-y-1">
          <div className="font-semibold text-slate-800">Exchange Rate</div>
          <div className="font-mono-digits">
            1 USD = {settings.exchangeRateKHRPerUSD.toLocaleString()} KHR
          </div>
        </div>
      </aside>

      {/* Mobile Navigation Drawer */}
      {mobileNavOpen && (
        <div className="fixed inset-0 z-50 flex lg:hidden">
          <div
            className="fixed inset-0 bg-slate-950/50"
            onClick={() => setMobileNavOpen(false)}
          />
          <aside className="relative z-10 flex w-72 max-w-[85vw] flex-col bg-white shadow-xl">
            <div className="flex items-center justify-between border-b border-slate-200 px-4 py-4">
              <span className="text-base font-bold text-slate-900">
                Chnaot POS &amp; Ledger Pro
              </span>
              <button
                type="button"
                onClick={() => setMobileNavOpen(false)}
                aria-label="Close navigation menu"
                className="min-h-[44px] min-w-[44px] inline-flex items-center justify-center rounded-lg text-slate-600"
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
                    className={`min-h-[48px] w-full flex items-center gap-3 rounded-lg px-3.5 py-2.5 text-left text-sm font-semibold ${
                      active ? 'bg-slate-900 text-white' : 'text-slate-700 hover:bg-slate-100'
                    }`}
                  >
                    <Icon className="h-4 w-4 shrink-0" />
                    <span>
                      {bi(item.labelEn, item.labelKm, settings.languageMode)}
                    </span>
                  </button>
                );
              })}
            </nav>
          </aside>
        </div>
      )}

      {/* Main Content Area */}
      <div className="flex min-w-0 flex-1 flex-col">
        {/* Top Utility Header with Display Size & High-Contrast Controls */}
        <header className="border-b border-slate-200 bg-white px-4 py-3 sm:px-6">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-3">
              <button
                type="button"
                onClick={() => setMobileNavOpen(true)}
                aria-label="Open navigation menu"
                className="lg:hidden min-h-[44px] min-w-[44px] inline-flex items-center justify-center rounded-lg border border-slate-300 bg-white text-slate-800"
              >
                <Menu className="h-5 w-5" />
              </button>
              <div className="min-w-0">
                <h1 className="text-base sm:text-lg font-bold tracking-tight text-slate-900 truncate">
                  {navItems.find((n) => n.id === activeModule)?.labelEn}
                  {settings.languageMode !== 'EN' && (
                    <span className="ml-2 font-normal text-slate-500">
                      · {navItems.find((n) => n.id === activeModule)?.labelKm}
                    </span>
                  )}
                </h1>
              </div>
            </div>

            {/* Global Senior Display Scale & High Contrast Switchers */}
            <div className="flex flex-wrap items-center gap-2">
              <div
                role="group"
                aria-label="Display Size Switcher"
                className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-slate-100 p-1"
              >
                <Eye className="ml-1.5 mr-0.5 h-4 w-4 text-slate-600 hidden sm:block" aria-hidden="true" />
                {(['100', '125', '150', '175'] as DisplayScale[]).map((sc) => (
                  <button
                    key={sc}
                    type="button"
                    onClick={() => updateSettings({ displayScale: sc })}
                    className={`min-h-[38px] rounded-md px-2.5 py-1 text-xs font-bold transition-colors whitespace-nowrap ${
                      settings.displayScale === sc
                        ? 'bg-slate-900 text-white'
                        : 'text-slate-700 hover:bg-white'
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
                className={`min-h-[44px] inline-flex items-center gap-1.5 rounded-lg border px-3 py-1.5 text-xs font-bold transition-colors whitespace-nowrap ${
                  settings.highContrast
                    ? 'border-black bg-black text-white'
                    : 'border-slate-300 bg-white text-slate-800 hover:bg-slate-50'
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
          {/* Show Session & Cutoff Header Bar on operational modules */}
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
            <div className="flex flex-wrap items-center gap-3 rounded-xl border border-slate-200 bg-white p-4">
              <label
                htmlFor="cashflow-date-picker"
                className="text-sm font-semibold text-slate-700"
              >
                {bi('Ledger Date', 'កាលបរិច្ឆេទរបាយការណ៍', settings.languageMode)}
              </label>
              <input
                id="cashflow-date-picker"
                type="date"
                value={selectedDate}
                onChange={(e) => e.target.value && setSelectedDate(e.target.value)}
                className="min-h-[44px] rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm font-semibold text-slate-900 tabular-nums"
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
