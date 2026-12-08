import React, { useState } from 'react';
import type { LanguageMode } from '../../types/pos';
import { bi, formatCompactKHR, formatKHR, formatUSD } from '../../utils/formatters';

interface MoneyFlowSankeyProps {
  grossSalesKHR: number;
  discountKHR: number;
  netSalesKHR: number;
  cashCollectedKHR: number;
  creditIssuedKHR: number;
  settlementKHR: number;
  netProfitKHR: number;
  isSettled: boolean;
  exchangeRate: number;
  languageMode: LanguageMode;
}

interface FlowLink {
  id: string;
  label: string;
  amountKHR: number;
  x1: number;
  y1: number;
  x2: number;
  y2: number;
  color: string;
  width: number;
}

/**
 * Zero-dependency SVG Sankey diagram illustrating how Cash & Credit sales flow
 * into Gross/Net volume and split into Prize Settlement vs. Operator Margin.
 */
export const MoneyFlowSankey: React.FC<MoneyFlowSankeyProps> = ({
  grossSalesKHR,
  discountKHR,
  netSalesKHR,
  cashCollectedKHR,
  creditIssuedKHR,
  settlementKHR,
  netProfitKHR,
  isSettled,
  exchangeRate,
  languageMode,
}) => {
  const [hoveredId, setHoveredId] = useState<string | null>(null);
  const lang = languageMode;

  const base = Math.max(1, grossSalesKHR, netSalesKHR + discountKHR, settlementKHR);
  const strokeFor = (amount: number): number =>
    amount <= 0 ? 2 : Math.max(4, Math.min(34, Math.round((amount / base) * 34)));

  const links: FlowLink[] = [
    {
      id: 'cash-to-net',
      label: bi('Cash Sales', 'បង់លុយសុទ្ធ', lang),
      amountKHR: cashCollectedKHR,
      x1: 158,
      y1: 58,
      x2: 332,
      y2: 96,
      color: '#1F8F7A',
      width: strokeFor(cashCollectedKHR),
    },
    {
      id: 'credit-to-net',
      label: bi('Credit Issued', 'ជំពាក់ថ្មី', lang),
      amountKHR: creditIssuedKHR,
      x1: 158,
      y1: 148,
      x2: 332,
      y2: 122,
      color: '#D97706',
      width: strokeFor(creditIssuedKHR),
    },
    {
      id: 'gross-to-discount',
      label: bi('Agent Discount', 'កាត់ទឹកភ្នាក់ងារ', lang),
      amountKHR: discountKHR,
      x1: 388,
      y1: 72,
      x2: 560,
      y2: 38,
      color: '#6366f1',
      width: strokeFor(discountKHR),
    },
    {
      id: 'net-to-settlement',
      label: bi('Prize Payouts', 'ទូទាត់រង្វាន់', lang),
      amountKHR: settlementKHR,
      x1: 388,
      y1: 108,
      x2: 560,
      y2: 106,
      color: '#D97706',
      width: strokeFor(settlementKHR),
    },
    {
      id: 'net-to-margin',
      label:
        netProfitKHR >= 0
          ? bi('Operator Surplus', 'ចំណេញសុទ្ធ', lang)
          : bi('Operator Deficit', 'ខាតសុទ្ធ', lang),
      amountKHR: Math.abs(netProfitKHR),
      x1: 388,
      y1: 136,
      x2: 560,
      y2: 176,
      color: netProfitKHR >= 0 ? '#1F8F7A' : '#DC2626',
      width: strokeFor(Math.abs(netProfitKHR)),
    },
  ];

  const activeLink = links.find((l) => l.id === hoveredId);
  const cashShare = netSalesKHR > 0 ? Math.round((cashCollectedKHR / netSalesKHR) * 100) : 0;
  const payoutShare = netSalesKHR > 0 ? Math.round((settlementKHR / netSalesKHR) * 100) : 0;

  return (
    <section
      aria-label={bi('Cashflow Sankey Diagram', 'ដ្យាក្រាមលំហូរសាច់ប្រាក់', lang)}
      className="ledger-card rounded-[6px] border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-4 sm:p-5"
    >
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--border-hairline)] pb-3">
        <div>
          <h3 className="apple-display km-label text-sm font-semibold text-[var(--text-primary)]">
            {bi('Money Flow & Margin Split (Sankey)', 'ដ្យាក្រាមលំហូរប្រាក់ និងចំណេញសុទ្ធ', lang)}
          </h3>
          <p className="km-label text-[11px] text-[var(--text-muted)]">
            {activeLink
              ? `${activeLink.label}: ${formatKHR(activeLink.amountKHR)} (${formatUSD(activeLink.amountKHR, exchangeRate)})`
              : bi(
                  `Cash ratio ${cashShare}% · Payout ratio ${isSettled ? `${payoutShare}%` : 'Pending'}`,
                  `សមាមាត្រលុយសុទ្ធ ${cashShare}% · អត្រាសងរង្វាន់ ${isSettled ? `${payoutShare}%` : 'រង់ចាំ'}`,
                  lang
                )}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-3 text-[11px] font-medium text-[var(--text-secondary)]">
          <span className="inline-flex items-center gap-1.5">
            <span className="h-2.5 w-2.5 rounded-full bg-[#1F8F7A]" />
            {bi('Cash / Surplus', 'លុយសុទ្ធ / ចំណេញ', lang)}
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className="h-2.5 w-2.5 rounded-full bg-[#D97706]" />
            {bi('Credit / Payout', 'ជំពាក់ / រង្វាន់', lang)}
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className="h-2.5 w-2.5 rounded-full bg-[#6366f1]" />
            {bi('Discount', 'កាត់ទឹក', lang)}
          </span>
        </div>
      </div>

      {/* Responsive SVG Sankey */}
      <div className="mt-3 overflow-x-auto">
        <svg
          viewBox="0 0 740 218"
          role="img"
          aria-label={bi('Money flow from sales to settlement and net margin', 'លំហូរប្រាក់ពីការលក់ទៅការទូទាត់ និងចំណេញសុទ្ធ', lang)}
          className="w-full min-w-[540px] h-auto select-none"
        >
          {/* Flow Ribbons */}
          {links.map((link) => {
            const cx = (link.x1 + link.x2) / 2;
            const path = `M ${link.x1} ${link.y1} C ${cx} ${link.y1}, ${cx} ${link.y2}, ${link.x2} ${link.y2}`;
            const isDim = hoveredId !== null && hoveredId !== link.id;
            return (
              <path
                key={link.id}
                d={path}
                fill="none"
                stroke={link.color}
                strokeWidth={link.width}
                strokeLinecap="round"
                opacity={isDim ? 0.16 : link.amountKHR > 0 ? 0.36 : 0.12}
                style={{ transition: 'opacity 180ms ease, stroke-width 280ms ease' }}
                onMouseEnter={() => setHoveredId(link.id)}
                onMouseLeave={() => setHoveredId(null)}
              />
            );
          })}

          {/* Left Column Nodes: Cash & Credit */}
          <g transform="translate(8, 30)">
            <rect width="150" height="56" rx="10" fill="var(--bg-subtle)" stroke="#1F8F7A" strokeWidth="1.5" />
            <text x="12" y="21" fill="var(--text-muted)" fontSize="11" fontWeight="600">
              {bi('Cash Paid', 'បង់លុយសុទ្ធ', lang)}
            </text>
            <text x="12" y="42" fill="var(--text-primary)" fontSize="14" fontWeight="700">
              {formatCompactKHR(cashCollectedKHR)}
            </text>
          </g>

          <g transform="translate(8, 118)">
            <rect width="150" height="56" rx="10" fill="var(--bg-subtle)" stroke="#D97706" strokeWidth="1.5" />
            <text x="12" y="21" fill="var(--text-muted)" fontSize="11" fontWeight="600">
              {bi('Credit Issued', 'ជំពាក់ថ្មី', lang)}
            </text>
            <text x="12" y="42" fill="var(--text-primary)" fontSize="14" fontWeight="700">
              {formatCompactKHR(creditIssuedKHR)}
            </text>
          </g>

          {/* Center Pool Node: Net & Gross */}
          <g transform="translate(314, 52)">
            <rect width="106" height="114" rx="12" fill="var(--accent-tint)" stroke="var(--accent-primary)" strokeWidth="1.5" />
            <text x="53" y="28" textAnchor="middle" fill="var(--text-muted)" fontSize="11" fontWeight="600">
              {bi('Net Pool', 'លក់សុទ្ធ', lang)}
            </text>
            <text x="53" y="54" textAnchor="middle" fill="var(--text-primary)" fontSize="15" fontWeight="700">
              {formatCompactKHR(netSalesKHR)}
            </text>
            <line x1="14" y1="68" x2="92" y2="68" stroke="var(--border-hairline)" strokeWidth="1" />
            <text x="53" y="85" textAnchor="middle" fill="var(--text-muted)" fontSize="10" fontWeight="500">
              {bi('Gross', 'លក់ដើម', lang)}
            </text>
            <text x="53" y="102" textAnchor="middle" fill="var(--text-secondary)" fontSize="12" fontWeight="600">
              {formatCompactKHR(grossSalesKHR)}
            </text>
          </g>

          {/* Right Column Nodes: Discount, Prize Settlement, Operator Margin */}
          <g transform="translate(560, 14)">
            <rect width="170" height="48" rx="10" fill="var(--bg-subtle)" stroke="#6366f1" strokeWidth="1.5" />
            <text x="12" y="19" fill="var(--text-muted)" fontSize="10.5" fontWeight="600">
              {bi('Discounts', 'កាត់ទឹក', lang)}
            </text>
            <text x="12" y="38" fill="var(--text-primary)" fontSize="13" fontWeight="700">
              {formatCompactKHR(discountKHR)}
            </text>
          </g>

          <g transform="translate(560, 78)">
            <rect width="170" height="56" rx="10" fill="var(--bg-subtle)" stroke="#D97706" strokeWidth="1.5" />
            <text x="12" y="21" fill="var(--text-muted)" fontSize="11" fontWeight="600">
              {bi('Prize Payouts', 'ទូទាត់រង្វាន់', lang)}
            </text>
            <text x="12" y="42" fill="var(--text-primary)" fontSize="14" fontWeight="700">
              {isSettled ? formatCompactKHR(settlementKHR) : bi('Pending', 'រង់ចាំ', lang)}
            </text>
          </g>

          <g transform="translate(560, 148)">
            <rect
              width="170"
              height="56"
              rx="10"
              fill={netProfitKHR >= 0 ? 'var(--status-success-bg)' : 'var(--status-danger-bg)'}
              stroke={netProfitKHR >= 0 ? '#1F8F7A' : '#DC2626'}
              strokeWidth="1.5"
            />
            <text
              x="12"
              y="21"
              fill={netProfitKHR >= 0 ? 'var(--status-success-fg)' : 'var(--status-danger-fg)'}
              fontSize="11"
              fontWeight="600"
            >
              {netProfitKHR >= 0 ? bi('Net Surplus', 'ចំណេញសុទ្ធ', lang) : bi('Net Deficit', 'ខាតសុទ្ធ', lang)}
            </text>
            <text
              x="12"
              y="42"
              fill={netProfitKHR >= 0 ? 'var(--status-success-fg)' : 'var(--status-danger-fg)'}
              fontSize="14"
              fontWeight="700"
            >
              {isSettled ? formatCompactKHR(netProfitKHR) : '—'}
            </text>
          </g>
        </svg>
      </div>
    </section>
  );
};
