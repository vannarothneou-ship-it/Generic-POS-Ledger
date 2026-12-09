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
    amount <= 0 ? 2 : Math.max(4, Math.min(28, Math.round((amount / base) * 28)));

  // Exact node edge coordinates so ribbons connect flush to card borders with zero text overlap:
  // Left cards:   x=8..174   (width 166)
  // Center card:  x=304..436 (width 132)
  // Right cards:  x=564..732 (width 168)
  const links: FlowLink[] = [
    {
      id: 'cash-to-net',
      label: bi('Cash Sales', 'បង់លុយសុទ្ធ', lang),
      amountKHR: cashCollectedKHR,
      x1: 174,
      y1: 66,
      x2: 304,
      y2: 92,
      color: '#1F8F7A',
      width: strokeFor(cashCollectedKHR),
    },
    {
      id: 'credit-to-net',
      label: bi('Credit Issued', 'ជំពាក់ថ្មី', lang),
      amountKHR: creditIssuedKHR,
      x1: 174,
      y1: 156,
      x2: 304,
      y2: 128,
      color: '#D97706',
      width: strokeFor(creditIssuedKHR),
    },
    {
      id: 'gross-to-discount',
      label: bi('Agent Discount', 'កាត់ទឹកភ្នាក់ងារ', lang),
      amountKHR: discountKHR,
      x1: 436,
      y1: 76,
      x2: 564,
      y2: 40,
      color: '#6366f1',
      width: strokeFor(discountKHR),
    },
    {
      id: 'net-to-settlement',
      label: bi('Prize Payouts', 'ទូទាត់រង្វាន់', lang),
      amountKHR: settlementKHR,
      x1: 436,
      y1: 112,
      x2: 564,
      y2: 112,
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
      x1: 436,
      y1: 146,
      x2: 564,
      y2: 184,
      color: netProfitKHR >= 0 ? '#1F8F7A' : '#DC2626',
      width: strokeFor(Math.abs(netProfitKHR)),
    },
  ];

  const activeLink = links.find((l) => l.id === hoveredId);
  const cashShare = netSalesKHR > 0 ? Math.round((cashCollectedKHR / netSalesKHR) * 100) : 0;
  const creditShare = netSalesKHR > 0 ? Math.max(0, 100 - cashShare) : 0;
  const discountShare = grossSalesKHR > 0 ? Math.round((discountKHR / grossSalesKHR) * 100) : 0;
  const payoutShare = netSalesKHR > 0 ? Math.round((settlementKHR / netSalesKHR) * 100) : 0;
  const marginShare = netSalesKHR > 0 ? Math.round((netProfitKHR / netSalesKHR) * 100) : 0;

  return (
    <section
      aria-label={bi('Cashflow Sankey Diagram', 'ដ្យាក្រាមលំហូរសាច់ប្រាក់', lang)}
      className="ledger-card rounded-[12px] border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-4 sm:p-5"
    >
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--border-hairline)] pb-3">
        <div>
          <h3 className="apple-display km-label text-sm font-semibold text-[var(--text-primary)]">
            {bi('Money Flow & Margin Split (Sankey)', 'ដ្យាក្រាមលំហូរប្រាក់ និងចំណេញសុទ្ធ', lang)}
          </h3>
          <p className="km-label mt-0.5 text-[11px] text-[var(--text-muted)]">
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
          viewBox="0 0 740 226"
          role="img"
          aria-label={bi(
            'Money flow from sales to settlement and net margin',
            'លំហូរប្រាក់ពីការលក់ទៅការទូទាត់ និងចំណេញសុទ្ធ',
            lang
          )}
          className="w-full min-w-[560px] h-auto select-none"
        >
          <defs>
            {links.map((link) => (
              <linearGradient
                key={`grad-${link.id}`}
                id={`sankey-grad-${link.id}`}
                x1="0%"
                y1="0%"
                x2="100%"
                y2="0%"
              >
                <stop offset="0%" stopColor={link.color} stopOpacity="0.48" />
                <stop offset="50%" stopColor={link.color} stopOpacity="0.28" />
                <stop offset="100%" stopColor={link.color} stopOpacity="0.48" />
              </linearGradient>
            ))}
          </defs>

          {/* Flow Ribbons (rendered behind all cards and anchored flush to outer borders) */}
          {links.map((link) => {
            const cx = (link.x1 + link.x2) / 2;
            const path = `M ${link.x1} ${link.y1} C ${cx} ${link.y1}, ${cx} ${link.y2}, ${link.x2} ${link.y2}`;
            const isActive = hoveredId === link.id;
            const isDim = hoveredId !== null && !isActive;
            return (
              <path
                key={link.id}
                d={path}
                fill="none"
                stroke={isActive ? link.color : `url(#sankey-grad-${link.id})`}
                strokeWidth={link.width}
                strokeLinecap="butt"
                opacity={isDim ? 0.22 : isActive ? 0.65 : link.amountKHR > 0 ? 0.95 : 0.25}
                className="cursor-pointer"
                style={{ transition: 'opacity 180ms ease, stroke-width 240ms ease' }}
                onMouseEnter={() => setHoveredId(link.id)}
                onMouseLeave={() => setHoveredId(null)}
              />
            );
          })}

          {/* Left Column Nodes: Cash & Credit */}
          <g
            transform="translate(8, 34)"
            className="cursor-pointer"
            onMouseEnter={() => setHoveredId('cash-to-net')}
            onMouseLeave={() => setHoveredId(null)}
          >
            <rect
              width="166"
              height="64"
              rx="10"
              fill="var(--bg-surface)"
              stroke={hoveredId === 'cash-to-net' ? '#1F8F7A' : 'var(--border-hairline)'}
              strokeWidth={hoveredId === 'cash-to-net' ? '1.75' : '1.25'}
            />
            <rect x="0" y="0" width="4.5" height="64" rx="2" fill="#1F8F7A" />
            <text x="14" y="21" fill="var(--text-muted)" fontSize="10.5" fontWeight="600">
              {bi('Cash Paid', 'បង់លុយសុទ្ធ', lang)}
            </text>
            <text x="154" y="21" textAnchor="end" fill="#1F8F7A" fontSize="10.5" fontWeight="700">
              {cashShare}%
            </text>
            <text x="14" y="42" fill="var(--text-primary)" fontSize="15" fontWeight="700">
              {formatCompactKHR(cashCollectedKHR)}
            </text>
            <text x="14" y="56" fill="var(--text-muted)" fontSize="10" fontWeight="500">
              {formatUSD(cashCollectedKHR, exchangeRate)}
            </text>
          </g>

          <g
            transform="translate(8, 124)"
            className="cursor-pointer"
            onMouseEnter={() => setHoveredId('credit-to-net')}
            onMouseLeave={() => setHoveredId(null)}
          >
            <rect
              width="166"
              height="64"
              rx="10"
              fill="var(--bg-surface)"
              stroke={hoveredId === 'credit-to-net' ? '#D97706' : 'var(--border-hairline)'}
              strokeWidth={hoveredId === 'credit-to-net' ? '1.75' : '1.25'}
            />
            <rect x="0" y="0" width="4.5" height="64" rx="2" fill="#D97706" />
            <text x="14" y="21" fill="var(--text-muted)" fontSize="10.5" fontWeight="600">
              {bi('Credit Issued', 'ជំពាក់ថ្មី', lang)}
            </text>
            <text x="154" y="21" textAnchor="end" fill="#D97706" fontSize="10.5" fontWeight="700">
              {creditShare}%
            </text>
            <text x="14" y="42" fill="var(--text-primary)" fontSize="15" fontWeight="700">
              {formatCompactKHR(creditIssuedKHR)}
            </text>
            <text x="14" y="56" fill="var(--text-muted)" fontSize="10" fontWeight="500">
              {formatUSD(creditIssuedKHR, exchangeRate)}
            </text>
          </g>

          {/* Center Pool Node: Opaque surface so ribbons never bleed behind text */}
          <g transform="translate(304, 48)">
            <rect
              width="132"
              height="128"
              rx="12"
              fill="var(--bg-surface)"
              stroke="var(--accent-primary)"
              strokeWidth="1.75"
            />
            <rect x="0" y="0" width="132" height="5" rx="2.5" fill="var(--accent-primary)" />
            <text x="66" y="28" textAnchor="middle" fill="var(--text-muted)" fontSize="11" fontWeight="600">
              {bi('Net Pool', 'លក់សុទ្ធ', lang)}
            </text>
            <text x="66" y="52" textAnchor="middle" fill="var(--text-primary)" fontSize="17" fontWeight="800">
              {formatCompactKHR(netSalesKHR)}
            </text>
            <text x="66" y="67" textAnchor="middle" fill="var(--text-muted)" fontSize="10" fontWeight="500">
              {formatUSD(netSalesKHR, exchangeRate)}
            </text>
            <line x1="16" y1="79" x2="116" y2="79" stroke="var(--border-hairline)" strokeWidth="1" />
            <text x="66" y="96" textAnchor="middle" fill="var(--text-muted)" fontSize="10" fontWeight="600">
              {bi('Gross Sales', 'លក់ដើម', lang)}
            </text>
            <text x="66" y="114" textAnchor="middle" fill="var(--text-secondary)" fontSize="13" fontWeight="700">
              {formatCompactKHR(grossSalesKHR)}
            </text>
          </g>

          {/* Right Column Nodes: Discount, Prize Settlement, Operator Margin */}
          <g
            transform="translate(564, 10)"
            className="cursor-pointer"
            onMouseEnter={() => setHoveredId('gross-to-discount')}
            onMouseLeave={() => setHoveredId(null)}
          >
            <rect
              width="168"
              height="60"
              rx="10"
              fill="var(--bg-surface)"
              stroke={hoveredId === 'gross-to-discount' ? '#6366f1' : 'var(--border-hairline)'}
              strokeWidth={hoveredId === 'gross-to-discount' ? '1.75' : '1.25'}
            />
            <rect x="0" y="0" width="4.5" height="60" rx="2" fill="#6366f1" />
            <text x="14" y="20" fill="var(--text-muted)" fontSize="10.5" fontWeight="600">
              {bi('Discounts', 'កាត់ទឹក', lang)}
            </text>
            <text x="156" y="20" textAnchor="end" fill="#6366f1" fontSize="10.5" fontWeight="700">
              {discountShare}%
            </text>
            <text x="14" y="39" fill="var(--text-primary)" fontSize="14.5" fontWeight="700">
              {formatCompactKHR(discountKHR)}
            </text>
            <text x="14" y="52" fill="var(--text-muted)" fontSize="10" fontWeight="500">
              {formatUSD(discountKHR, exchangeRate)}
            </text>
          </g>

          <g
            transform="translate(564, 82)"
            className="cursor-pointer"
            onMouseEnter={() => setHoveredId('net-to-settlement')}
            onMouseLeave={() => setHoveredId(null)}
          >
            <rect
              width="168"
              height="62"
              rx="10"
              fill="var(--bg-surface)"
              stroke={hoveredId === 'net-to-settlement' ? '#D97706' : 'var(--border-hairline)'}
              strokeWidth={hoveredId === 'net-to-settlement' ? '1.75' : '1.25'}
            />
            <rect x="0" y="0" width="4.5" height="62" rx="2" fill="#D97706" />
            <text x="14" y="20" fill="var(--text-muted)" fontSize="10.5" fontWeight="600">
              {bi('Prize Payouts', 'ទូទាត់រង្វាន់', lang)}
            </text>
            <text x="156" y="20" textAnchor="end" fill="#D97706" fontSize="10.5" fontWeight="700">
              {isSettled ? `${payoutShare}%` : '—'}
            </text>
            <text x="14" y="40" fill="var(--text-primary)" fontSize="15" fontWeight="700">
              {isSettled ? formatCompactKHR(settlementKHR) : bi('Pending', 'រង់ចាំ', lang)}
            </text>
            <text x="14" y="54" fill="var(--text-muted)" fontSize="10" fontWeight="500">
              {isSettled ? formatUSD(settlementKHR, exchangeRate) : '—'}
            </text>
          </g>

          <g
            transform="translate(564, 154)"
            className="cursor-pointer"
            onMouseEnter={() => setHoveredId('net-to-margin')}
            onMouseLeave={() => setHoveredId(null)}
          >
            <rect
              width="168"
              height="62"
              rx="10"
              fill={netProfitKHR >= 0 ? 'var(--status-success-bg)' : 'var(--status-danger-bg)'}
              stroke={netProfitKHR >= 0 ? '#1F8F7A' : '#DC2626'}
              strokeWidth={hoveredId === 'net-to-margin' ? '2' : '1.4'}
            />
            <rect
              x="0"
              y="0"
              width="4.5"
              height="62"
              rx="2"
              fill={netProfitKHR >= 0 ? '#1F8F7A' : '#DC2626'}
            />
            <text
              x="14"
              y="20"
              fill={netProfitKHR >= 0 ? 'var(--status-success-fg)' : 'var(--status-danger-fg)'}
              fontSize="10.5"
              fontWeight="600"
            >
              {netProfitKHR >= 0
                ? bi('Net Surplus', 'ចំណេញសុទ្ធ', lang)
                : bi('Net Deficit', 'ខាតសុទ្ធ', lang)}
            </text>
            <text
              x="156"
              y="20"
              textAnchor="end"
              fill={netProfitKHR >= 0 ? 'var(--status-success-fg)' : 'var(--status-danger-fg)'}
              fontSize="10.5"
              fontWeight="700"
            >
              {isSettled ? `${marginShare >= 0 ? '+' : ''}${marginShare}%` : '—'}
            </text>
            <text
              x="14"
              y="40"
              fill={netProfitKHR >= 0 ? 'var(--status-success-fg)' : 'var(--status-danger-fg)'}
              fontSize="15"
              fontWeight="800"
            >
              {isSettled ? formatCompactKHR(netProfitKHR) : '—'}
            </text>
            <text
              x="14"
              y="54"
              fill={netProfitKHR >= 0 ? 'var(--status-success-fg)' : 'var(--status-danger-fg)'}
              fontSize="10"
              fontWeight="500"
              opacity="0.85"
            >
              {isSettled ? formatUSD(netProfitKHR, exchangeRate) : '—'}
            </text>
          </g>
        </svg>
      </div>
    </section>
  );
};
