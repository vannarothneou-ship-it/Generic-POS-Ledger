import React, { useMemo } from 'react';
import type { AppSettings, BatchOrder, SessionId, WindowReferenceRecord } from '../types/pos';
import { bi, formatKHR, formatUSD } from '../utils/formatters';
import { computeSessionMetrics, getWindowKey, settleSession } from '../utils/settlementEngine';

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
  barPct?: number;
  barTone?: 'success' | 'warning' | 'danger' | 'accent';
}

/**
 * At-a-glance session Bento summary. Derived from the same selector as the
 * Cashflow tab, so the two can never disagree.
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

  const windowRecord = windowResults[getWindowKey(selectedDate, selectedSession)];

  const metrics = useMemo(() => {
    try {
      return computeSessionMetrics(
        selectedDate,
        selectedSession,
        orders,
        windowRecord,
        settings.loRuleBySession ?? settings.loRuleConfig
      );
    } catch {
      return null; // malformed data is surfaced by the owning module; never crash the shell
    }
  }, [orders, windowRecord, selectedDate, selectedSession, settings.loRuleBySession, settings.loRuleConfig]);

  // Live preview settlement when draft/live draw digits exist before final confirmation
  const livePreview = useMemo(() => {
    if (!metrics || metrics.isSettled || !windowRecord) return null;
    const hasPostDigits = Object.values(windowRecord.posts ?? {}).some(
      (p) => Boolean(p?.twoDigit?.trim()) || Boolean(p?.threeDigit?.trim())
    );
    const hasRegionDigits = Object.values(windowRecord.regions ?? {}).some((col) =>
      Object.values(col?.tiers ?? {}).some((arr) =>
        (arr ?? []).some((v) => v && v.replace(/\D/g, '').length > 0)
      )
    );
    if (!hasPostDigits && !hasRegionDigits) return null;
    try {
      const sessionOrders = orders.filter(
        (o) => o.date === selectedDate && o.session === selectedSession
      );
      const summary = settleSession(
        sessionOrders,
        windowRecord,
        settings.loRuleBySession ?? settings.loRuleConfig
      );
      return {
        totalSettlementKHR: summary.totalSettlementKHR,
        netProfitKHR: metrics.netCollectedKHR - summary.totalSettlementKHR,
      };
    } catch {
      return null;
    }
  }, [metrics, windowRecord, orders, selectedDate, selectedSession, settings.loRuleBySession, settings.loRuleConfig]);

  if (!metrics) return null;

  const settled = metrics.isSettled;
  const hasSettlementNumbers = settled || livePreview !== null;
  const displaySettlementKHR = settled
    ? metrics.totalSettlementKHR
    : (livePreview?.totalSettlementKHR ?? 0);
  const displayProfitKHR = settled
    ? metrics.netProfitKHR
    : (livePreview?.netProfitKHR ?? 0);
  const netBase = Math.max(1, metrics.netCollectedKHR);
  const cashPct = metrics.netCollectedKHR > 0 ? Math.round((metrics.cashCollectedKHR / netBase) * 100) : 0;
  const creditPct = metrics.netCollectedKHR > 0 ? Math.max(0, 100 - cashPct) : 0;
  const settlePct =
    hasSettlementNumbers && metrics.netCollectedKHR > 0
      ? Math.min(100, Math.round((displaySettlementKHR / netBase) * 100))
      : 0;
  const marginPct =
    hasSettlementNumbers && metrics.netCollectedKHR > 0
      ? Math.min(100, Math.max(0, Math.round((Math.abs(displayProfitKHR) / netBase) * 100)))
      : 0;
  const previewSuffix = !settled && livePreview ? ` · ${bi('Live', 'បណ្ដោះអាសន្ន', lang)}` : '';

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
      sub: `${formatUSD(metrics.cashCollectedKHR, rate)} · ${cashPct}%`,
      barPct: cashPct,
      barTone: 'success',
    },
    {
      id: 'credit',
      label: bi('Credit issued', 'ជំពាក់ថ្មី', lang),
      value: formatKHR(metrics.creditIssuedKHR),
      sub: `${formatUSD(metrics.creditIssuedKHR, rate)} · ${creditPct}%`,
      barPct: creditPct,
      barTone: 'warning',
    },
    {
      id: 'settle',
      label: bi('Prize settlement', 'ទូទាត់រង្វាន់', lang),
      value: hasSettlementNumbers ? formatKHR(displaySettlementKHR) : bi('Pending', 'រង់ចាំ', lang),
      sub: hasSettlementNumbers
        ? `${formatUSD(displaySettlementKHR, rate)} · ${settlePct}%${previewSuffix}`
        : bi('Waiting for draw results', 'កំពុងរង់ចាំលទ្ធផល', lang),
      barPct: hasSettlementNumbers ? settlePct : 0,
      barTone: 'warning',
    },
    {
      id: 'margin',
      label: bi('Net margin', 'ចំណេញសុទ្ធ', lang),
      value: hasSettlementNumbers ? formatKHR(displayProfitKHR) : '—',
      sub: hasSettlementNumbers
        ? `${formatUSD(displayProfitKHR, rate)} · ${marginPct}%${previewSuffix}`
        : bi('After results', 'បន្ទាប់ពីលទ្ធផល', lang),
      tone: hasSettlementNumbers ? (displayProfitKHR >= 0 ? 'positive' : 'negative') : undefined,
      barPct: hasSettlementNumbers ? marginPct : 0,
      barTone: hasSettlementNumbers && displayProfitKHR < 0 ? 'danger' : 'success',
    },
  ];

  const barColor = (tone?: Kpi['barTone']) => {
    if (tone === 'success') return 'bg-[#1F8F7A]';
    if (tone === 'warning') return 'bg-[#D97706]';
    if (tone === 'danger') return 'bg-[#DC2626]';
    return 'bg-[var(--accent-primary)]';
  };

  return (
    <section aria-label={bi('Session summary', 'សង្ខេបវគ្គ', lang)} className="no-print">
      <dl className="kpi-rail">
        {kpis.map((kpi) => (
          <div key={kpi.id} className={`kpi-card flex flex-col justify-between ${kpi.hero ? 'kpi-card--hero' : 'kpi-card--bento'}`}>
            <dt className="km-label text-[12px] font-medium text-[var(--text-secondary)]">{kpi.label}</dt>
            <dd className="m-0 flex flex-1 flex-col justify-between">
              <div>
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
              </div>

              {kpi.hero ? (
                <div className="mt-2.5">
                  <div className="flex h-2 w-full overflow-hidden rounded-full bg-[var(--surface-inset)]" aria-hidden="true">
                    <div
                      className="bg-[#1F8F7A] transition-all duration-300"
                      style={{ width: `${cashPct}%` }}
                    />
                    <div
                      className="bg-[#D97706] transition-all duration-300"
                      style={{ width: `${creditPct}%` }}
                    />
                  </div>
                  <div className="km-label mt-1 flex items-center justify-between text-[10px] font-medium text-[var(--text-muted)] tabular-nums">
                    <span>{bi('Cash', 'លុយសុទ្ធ', lang)} {cashPct}%</span>
                    <span>{bi('Credit', 'ជំពាក់', lang)} {creditPct}%</span>
                  </div>
                </div>
              ) : (
                kpi.barPct !== undefined && (
                  <div className="mt-2.5 h-1.5 w-full overflow-hidden rounded-full bg-[var(--surface-inset)]" aria-hidden="true">
                    <div
                      className={`h-full rounded-full transition-all duration-300 ${barColor(kpi.barTone)}`}
                      style={{ width: `${kpi.barPct}%` }}
                    />
                  </div>
                )
              )}
            </dd>
          </div>
        ))}
      </dl>
    </section>
  );
}
