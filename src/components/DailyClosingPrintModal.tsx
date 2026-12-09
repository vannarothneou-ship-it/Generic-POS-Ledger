import React, { useMemo } from 'react';
import { Printer, X } from 'lucide-react';
import { AccessibleModal } from './AccessibleModal';
import type {
  AppSettings,
  BatchOrder,
  BuyerProfile,
  LedgerPayment,
  WindowReferenceRecord,
} from '../types/pos';
import { bi, formatKHR, formatUSD } from '../utils/formatters';
import { selectDailyClosingReport, type CashflowScope } from '../utils/ledgerSelectors';

interface DailyClosingPrintModalProps {
  isOpen: boolean;
  onClose: () => void;
  selectedDate: string;
  scope: CashflowScope;
  orders: BatchOrder[];
  windowResults: Record<string, WindowReferenceRecord>;
  buyers: BuyerProfile[];
  payments: LedgerPayment[];
  settings: AppSettings;
}

export function DailyClosingPrintModal({
  isOpen,
  onClose,
  selectedDate,
  scope,
  orders,
  windowResults,
  buyers,
  payments,
  settings,
}: DailyClosingPrintModalProps) {
  const lang = settings.languageMode;
  const rate = settings.exchangeRateKHRPerUSD;

  const report = useMemo(() => {
    if (!isOpen) return null;
    return selectDailyClosingReport({
      selectedDate,
      scope,
      orders,
      windowResults,
      buyers,
      payments,
      loRuleInput: settings.loRuleBySession ?? settings.loRuleConfig,
    });
  }, [isOpen, selectedDate, scope, orders, windowResults, buyers, payments, settings]);

  const scopeLabel =
    scope === 'PM_1630'
      ? bi('4:30 PM session', 'វគ្គ ៤:៣០ រសៀល', lang)
      : scope === 'EV_1830'
        ? bi('6:30 PM session', 'វគ្គ ៦:៣០ ល្ងាច', lang)
        : bi('Both sessions', 'ទាំងពីរវគ្គ', lang);

  const m = report?.activeMetrics;
  const rows: Array<{ label: string; value: number; strong?: boolean }> = m
    ? [
        { label: bi('Gross sales', 'ការលក់សរុប', lang), value: m.grossSalesKHR },
        { label: bi('Discounts', 'បញ្ចុះតម្លៃ', lang), value: -m.discountTotalKHR },
        { label: bi('Net sales', 'ការលក់សុទ្ធ', lang), value: m.netCollectedKHR, strong: true },
        { label: bi('Cash collected', 'សាច់ប្រាក់ទទួល', lang), value: m.cashCollectedKHR },
        { label: bi('Credit issued', 'ជំពាក់ថ្មី', lang), value: m.creditIssuedKHR },
        {
          label: bi('Credit collected today', 'ប្រមូលបំណុលថ្ងៃនេះ', lang),
          value: report?.creditCollectedOnDateKHR ?? 0,
        },
        { label: bi('Prize settlement due', 'ត្រូវទូទាត់រង្វាន់', lang), value: -m.totalSettlementKHR },
        {
          label: bi('Settlement paid today', 'ទូទាត់រង្វាន់ថ្ងៃនេះ', lang),
          value: -(report?.settlementPaidOnDateKHR ?? 0),
        },
        { label: bi('Net margin', 'ចំណេញសុទ្ធ', lang), value: m.netProfitKHR, strong: true },
      ]
    : [];

  const handlePrint = () => {
    const prevTarget = document.body.dataset.printTarget;
    document.body.dataset.printTarget = 'closing';
    const cleanup = () => {
      if (prevTarget) {
        document.body.dataset.printTarget = prevTarget;
      } else {
        delete document.body.dataset.printTarget;
      }
      window.removeEventListener('afterprint', cleanup);
    };
    window.addEventListener('afterprint', cleanup);
    window.print();
    window.setTimeout(cleanup, 1500);
  };

  return (
    <AccessibleModal
      isOpen={isOpen}
      onClose={onClose}
      labelledBy="daily-closing-title"
      maxWidthClass="max-w-lg"
    >
      <div id="printable-closing-report" className="p-5">
        <div className="flex items-start justify-between gap-3 border-b border-[var(--border-hairline)] pb-3">
          <div>
            <h2 id="daily-closing-title" className="apple-display km-label text-base font-semibold">
              {bi('Daily Closing & Session P&L Report', 'របាយការណ៍បិទបញ្ជី និងចំណេញខាតតាមវគ្គ', lang)}
            </h2>
            <p className="km-label text-xs text-[var(--text-muted)] tabular-nums">
              {selectedDate} · {scopeLabel}
            </p>
            {m && (
              <p className="text-xs text-[var(--text-muted)] tabular-nums">
                {m.activeOrderCount} {bi('active tickets', 'សំបុត្រសកម្ម', lang)} · {m.voidedOrderCount}{' '}
                {bi('voided', 'បានលុប', lang)} ·{' '}
                {m.isSettled
                  ? bi('Results confirmed', 'លទ្ធផលបានបញ្ជាក់', lang)
                  : bi('Results pending', 'រង់ចាំលទ្ធផល', lang)}
              </p>
            )}
          </div>
          <button
            type="button"
            data-autofocus="true"
            onClick={onClose}
            aria-label={bi('Close daily closing report', 'បិទរបាយការណ៍បិទបញ្ជីប្រចាំថ្ងៃ', lang)}
            className="apple-btn-press no-print inline-flex min-h-[44px] min-w-[44px] items-center justify-center rounded-[6px] border border-[var(--border-hairline)] bg-[var(--bg-subtle)]"
          >
            <X className="h-4 w-4" aria-hidden="true" />
          </button>
        </div>

        <table className="mt-3 w-full text-[13px]">
          <caption className="sr-only">{bi('Closing totals', 'សរុបបិទបញ្ជី', lang)}</caption>
          <tbody className="divide-y divide-[var(--border-hairline)]">
            {rows.map((row) => (
              <tr key={row.label}>
                <th
                  scope="row"
                  className={`km-label py-1.5 pr-3 text-left ${row.strong ? 'font-semibold' : 'font-normal text-[var(--text-secondary)]'}`}
                >
                  {row.label}
                </th>
                <td className="font-mono-digits py-1.5 text-right tabular-nums">
                  <span className={row.strong ? 'font-semibold' : ''}>{formatKHR(row.value)}</span>
                  <span className="ml-2 text-[11px] text-[var(--text-muted)]">{formatUSD(row.value, rate)}</span>
                </td>
              </tr>
            ))}
          </tbody>
        </table>

        <div className="no-print mt-4 flex justify-end">
          <button
            type="button"
            onClick={handlePrint}
            className="apple-btn-primary km-label inline-flex min-h-[44px] items-center gap-1.5 px-4 py-2 text-sm font-semibold"
          >
            <Printer className="h-4 w-4" aria-hidden="true" />
            {bi('Print / Save PDF', 'បោះពុម្ព / រក្សាទុក PDF', lang)}
          </button>
        </div>
      </div>
    </AccessibleModal>
  );
}
