import React, { useMemo } from 'react';
import type { AppSettings, BatchOrder, SessionId, WindowReferenceRecord } from '../types/pos';
import { bi, formatKHR, formatUSD } from '../utils/formatters';
import { selectCashflowSummary } from '../utils/ledgerSelectors';

interface DashboardSummaryProps {
  orders: BatchOrder[];
  windowResults: Record<string, WindowReferenceRecord>;
  selectedDate: string;
  selectedSession: SessionId;
  settings: AppSettings;
}

interface Kpi {
  id: string;
  label: string;
  value: string;
  sub?: string;
  hero?: boolean;
  tone?: 'positive' | 'negative';
}

/**
 * At-a-glance session numbers. Derived from the same selector as the Cashflow tab,
 * so the two can never disagree. One hero figure (net sales); the rest stay quiet.
 */
export function DashboardSummary({
  orders,
  windowResults,
  selectedDate,
  selectedSession,
  settings,
}: DashboardSummaryProps) {
  const lang = settings.languageMode;
  const rate = settings.exchangeRateKHRPerUSD;

  const metrics = useMemo(() => {
    try {
      return selectCashflowSummary(
        orders,
        windowResults,
        selectedDate,
        selectedSession,
        settings.loRuleBySession ?? settings.loRuleConfig
      ).activeMetrics;
    } catch {
      return null; // malformed data is surfaced by the owning module; never crash the shell
    }
  }, [orders, windowResults, selectedDate, selectedSession, settings.loRuleBySession, settings.loRuleConfig]);

  if (!metrics) return null;

  const settled = metrics.isSettled;
  const kpis: Kpi[] = [
    {
      id: 'net',
      label: bi('Net sales', 'ការលក់សុទ្ធ', lang),
      value: formatKHR(metrics.netCollectedKHR),
      sub: `${formatUSD(metrics.netCollectedKHR, rate)} · ${metrics.activeOrderCount} ${bi('tickets', 'សំបុត្រ', lang)}`,
      hero: true,
    },
    {
      id: 'cash',
      label: bi('Cash collected', 'សាច់ប្រាក់ទទួល', lang),
      value: formatKHR(metrics.cashCollectedKHR),
      sub: formatUSD(metrics.cashCollectedKHR, rate),
    },
    {
      id: 'credit',
      label: bi('Credit issued', 'ជំពាក់ថ្មី', lang),
      value: formatKHR(metrics.creditIssuedKHR),
      sub: formatUSD(metrics.creditIssuedKHR, rate),
    },
    {
      id: 'settle',
      label: bi('Prize settlement', 'ទូទាត់រង្វាន់', lang),
      value: settled ? formatKHR(metrics.totalSettlementKHR) : bi('Pending', 'រង់ចាំ', lang),
      sub: settled
        ? formatUSD(metrics.totalSettlementKHR, rate)
        : bi('Results not confirmed', 'លទ្ធផលមិនទាន់បញ្ជាក់', lang),
    },
    {
      id: 'margin',
      label: bi('Net margin', 'ចំណេញសុទ្ធ', lang),
      value: settled ? formatKHR(metrics.netProfitKHR) : '—',
      sub: settled ? formatUSD(metrics.netProfitKHR, rate) : bi('After results', 'បន្ទាប់ពីលទ្ធផល', lang),
      tone: settled ? (metrics.netProfitKHR >= 0 ? 'positive' : 'negative') : undefined,
    },
  ];

  return (
    <section aria-label={bi('Session summary', 'សង្ខេបវគ្គ', lang)} className="no-print">
      <dl className="kpi-rail">
        {kpis.map((kpi) => (
          <div key={kpi.id} className={`kpi-card ${kpi.hero ? 'kpi-card--hero' : ''}`}>
            <dt className="km-label text-[12px] font-medium text-[var(--text-secondary)]">{kpi.label}</dt>
            <dd className="m-0">
              <div
                className={`kpi-value mt-1 ${kpi.hero ? 'text-[26px]' : 'text-[18px]'} ${
                  kpi.tone === 'positive'
                    ? 'text-[var(--status-success-fg)]'
                    : kpi.tone === 'negative'
                      ? 'text-[var(--status-danger-fg)]'
                      : 'text-[var(--text-primary)]'
                }`}
              >
                {kpi.value}
              </div>
              {kpi.sub && (
                <div className="km-label mt-0.5 text-[11px] tabular-nums text-[var(--text-muted)]">{kpi.sub}</div>
              )}
            </dd>
          </div>
        ))}
      </dl>
    </section>
  );
}
