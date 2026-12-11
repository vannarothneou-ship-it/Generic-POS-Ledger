import React, { useEffect, useState } from 'react';
import { Activity, ShieldAlert, Sparkles } from 'lucide-react';
import {
  AppSettings,
  BatchOrder,
  BuyerProfile,
  LedgerPayment,
  SessionId,
  WindowReferenceRecord,
} from '../types/pos';
import { bi } from '../utils/formatters';
import { AiIntelligenceModule } from './AiIntelligenceModule';
import { ExposureModule } from './ExposureModule';
import { RiskSimulatorModule } from './RiskSimulatorModule';

export type AnalyticsSubTab = 'ai' | 'exposure' | 'simulator';

interface AnalyticsHubModuleProps {
  initialTab?: AnalyticsSubTab;
  selectedDate: string;
  selectedSession: SessionId;
  orders: BatchOrder[];
  sessionOrders: BatchOrder[];
  windowResults: Record<string, WindowReferenceRecord>;
  payments: LedgerPayment[];
  buyers: BuyerProfile[];
  settings: AppSettings;
  onUpdateThreshold: (thresholdKHR: number) => void;
  onUpdateMaxLoss: (maxLossKHR: number) => void;
}

export const AnalyticsHubModule: React.FC<AnalyticsHubModuleProps> = ({
  initialTab = 'ai',
  selectedDate,
  selectedSession,
  orders,
  sessionOrders,
  windowResults,
  payments,
  buyers,
  settings,
  onUpdateThreshold,
  onUpdateMaxLoss,
}) => {
  const [activeTab, setActiveTab] = useState<AnalyticsSubTab>(initialTab);
  const lang = settings.languageMode;

  useEffect(() => {
    setActiveTab(initialTab);
  }, [initialTab]);

  const tabs: Array<{
    id: AnalyticsSubTab;
    labelEn: string;
    labelKm: string;
    icon: React.ComponentType<{ className?: string }>;
  }> = [
    {
      id: 'ai',
      labelEn: 'AI & Statistics',
      labelKm: 'វិភាគ AI & ស្ថិតិ',
      icon: Sparkles,
    },
    {
      id: 'exposure',
      labelEn: 'Limits & Split',
      labelKm: 'ដែនកំណត់ & បែងចែក',
      icon: ShieldAlert,
    },
    {
      id: 'simulator',
      labelEn: 'Margin Simulator',
      labelKm: 'វិភាគប្រាក់ចំណេញ',
      icon: Activity,
    },
  ];

  return (
    <div className="space-y-4">
      {/* Clean Unified Sub-Navigation Bar */}
      <div
        role="tablist"
        aria-label={bi('Analytics & Risk Sections', 'ផ្នែកវិភាគ និងហានិភ័យ', lang)}
        className="ledger-card flex flex-wrap items-center gap-1.5 rounded-2xl border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-1.5"
      >
        {tabs.map((tab) => {
          const Icon = tab.icon;
          const active = activeTab === tab.id;
          return (
            <button
              key={tab.id}
              type="button"
              role="tab"
              aria-selected={active}
              onClick={() => setActiveTab(tab.id)}
              className={`apple-btn-press km-label flex-1 min-w-[120px] min-h-[40px] inline-flex items-center justify-center gap-2 rounded-xl px-3.5 py-2 text-xs sm:text-[13px] font-semibold transition-all ${
                active
                  ? 'bg-[#0265DC] text-white shadow-xs dark:bg-[#d4b170] dark:text-[#0b0e14]'
                  : 'text-[var(--text-secondary)] hover:bg-[var(--bg-subtle)] hover:text-[var(--text-primary)]'
              }`}
            >
              <Icon className="h-4 w-4 shrink-0" aria-hidden="true" />
              <span>{bi(tab.labelEn, tab.labelKm, lang)}</span>
            </button>
          );
        })}
      </div>

      <div key={activeTab} className="motion-view-enter">
        {activeTab === 'ai' && (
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

        {activeTab === 'exposure' && (
          <ExposureModule
            selectedSession={selectedSession}
            sessionOrders={sessionOrders}
            settings={settings}
            onUpdateThreshold={onUpdateThreshold}
          />
        )}

        {activeTab === 'simulator' && (
          <RiskSimulatorModule
            selectedSession={selectedSession}
            sessionOrders={sessionOrders}
            settings={settings}
            onUpdateMaxLoss={onUpdateMaxLoss}
          />
        )}
      </div>
    </div>
  );
};
