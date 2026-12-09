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
  scopeLabel?: string;
}

interface FlowLink {
  id: string;
  label: string;
  amountKHR: number;
  pctOfGross: number;
  pctOfNet: number;
  x1: number;
  y1: number;
  x2: number;
  y2: number;
  color: string;
  width: number;
}

/**
 * Mathematically balanced 3-stage Cash Flow & P&L Sankey:
 *   Stage 1: Gross Sales (100%) -> Commission + Net Sales
 *   Stage 2: Net Sales Hub (with Settlement Split Mini-Bar: Cash vs. New Receivables)
 *   Stage 3: Net Sales Allocation -> Prize Payouts + Net Profit/Loss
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
  scopeLabel,
}) => {
  const [hoveredId, setHoveredId] = useState<string | null>(null);
  const lang = languageMode;

  const grossBase = Math.max(1, grossSalesKHR, netSalesKHR + discountKHR);
  const netBase = Math.max(1, netSalesKHR);
  const maxRibbonH = 34;

  // Strict proportional stroke width relative to Gross Sales
  const strokeFor = (amount: number): number =>
    amount <= 0 ? 2 : Math.max(4, Math.min(maxRibbonH, (amount / grossBase) * maxRibbonH));

  const pctOfGross = (amount: number): number =>
    grossSalesKHR > 0 ? Math.round((amount / grossSalesKHR) * 1000) / 10 : 0;
  const pctOfNet = (amount: number): number =>
    netSalesKHR > 0 ? Math.round((amount / netSalesKHR) * 1000) / 10 : 0;

  const isLoss = netProfitKHR < 0;
  const profitColor = isLoss ? '#EF4444' : '#10B981';

  // Exact outer-edge coordinates (Zero overlap with text):
  // Stage 1 (Gross):  x=8..172   (w=164)
  // Stage 2 (Net):    x=284..456 (w=172)
  // Stage 3 (Right):  x=564..732 (w=168)
  const links: FlowLink[] = [
    {
      id: 'gross-to-commission',
      label: bi('Commission', 'កាត់ទឹក', lang),
      amountKHR: discountKHR,
      pctOfGross: pctOfGross(discountKHR),
      pctOfNet: pctOfNet(discountKHR),
      x1: 172,
      y1: 72,
      x2: 284,
      y2: 34,
      color: '#7C3AED',
      width: strokeFor(discountKHR),
    },
    {
      id: 'gross-to-net',
      label: bi('Net Sales', 'លក់សុទ្ធ', lang),
      amountKHR: netSalesKHR,
      pctOfGross: pctOfGross(netSalesKHR),
      pctOfNet: 100,
      x1: 172,
      y1: 108,
      x2: 284,
      y2: 112,
      color: '#2563EB',
      width: strokeFor(netSalesKHR),
    },
    {
      id: 'net-to-payout',
      label: bi('Prize Payouts', 'ទូទាត់រង្វាន់', lang),
      amountKHR: settlementKHR,
      pctOfGross: pctOfGross(settlementKHR),
      pctOfNet: pctOfNet(settlementKHR),
      x1: 456,
      y1: 96,
      x2: 564,
      y2: 64,
      color: '#F59E0B',
      width: strokeFor(settlementKHR),
    },
    {
      id: 'net-to-profit',
      label: isLoss ? bi('Net Loss', 'ខាតសុទ្ធ', lang) : bi('Net Profit', 'ចំណេញសុទ្ធ', lang),
      amountKHR: Math.abs(netProfitKHR),
      pctOfGross: pctOfGross(Math.abs(netProfitKHR)),
      pctOfNet: pctOfNet(Math.abs(netProfitKHR)),
      x1: 456,
      y1: 132,
      x2: 564,
      y2: 152,
      color: profitColor,
      width: strokeFor(Math.abs(netProfitKHR)),
    },
  ];

  const activeLink = links.find((l) => l.id === hoveredId);
  const cashShare = netBase > 0 ? Math.min(100, Math.round((cashCollectedKHR / netBase) * 100)) : 0;
  const creditShare = netSalesKHR > 0 ? Math.max(0, 100 - cashShare) : 0;
  const commissionShare = Math.round(pctOfGross(discountKHR));
  const netOfGrossShare = grossSalesKHR > 0 ? Math.max(0, 100 - commissionShare) : 0;
  const payoutShare = Math.round(pctOfNet(settlementKHR));
  const profitShare = Math.round(pctOfNet(netProfitKHR));

  return (
    <section
      aria-label={bi('Cashflow Sankey Diagram', 'ដ្យាក្រាមលំហូរប្រាក់ និងចំណេញសុទ្ធ', lang)}
      className="ledger-card rounded-2xl border border-slate-200 dark:border-[var(--border-hairline)] bg-white dark:bg-[var(--bg-surface)] p-4 sm:p-5"
    >
      {/* Header + Scope Pill + Live Hover Readout */}
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 dark:border-[var(--border-hairline)] pb-2.5">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <h3 className="apple-display km-label text-sm font-bold text-slate-900 dark:text-[var(--text-primary)]">
              {bi('Cash Flow & Net Profit', 'ដ្យាក្រាមលំហូរប្រាក់ និងចំណេញសុទ្ធ', lang)}
            </h3>
            {scopeLabel && (
              <span className="font-mono-digits rounded-full border border-slate-200 dark:border-[var(--border-hairline)] bg-slate-100 dark:bg-[var(--bg-subtle)] px-2 py-0.5 text-[10.5px] font-semibold text-slate-600 dark:text-[var(--text-secondary)]">
                {scopeLabel}
              </span>
            )}
          </div>
          <p className="km-label mt-0.5 text-[11px] text-slate-500 dark:text-[var(--text-muted)] tabular-nums">
            {activeLink
              ? `${activeLink.label}: ${formatKHR(activeLink.amountKHR)} (${formatUSD(activeLink.amountKHR, exchangeRate)}) · ${activeLink.pctOfGross}% ${bi('of Gross', 'នៃលក់ដើម', lang)} · ${activeLink.pctOfNet}% ${bi('of Net', 'នៃលក់សុទ្ធ', lang)}`
              : bi(
                  `Gross → ${commissionShare}% Commission + ${netOfGrossShare}% Net · Payout ${isSettled ? `${payoutShare}%` : 'Pending'} of Net`,
                  `លក់ដើម → កាត់ទឹក ${commissionShare}% + លក់សុទ្ធ ${netOfGrossShare}% · អត្រាសង ${isSettled ? `${payoutShare}%` : 'រង់ចាំ'}`,
                  lang
                )}
          </p>
        </div>

        {/* Decoupled Semantic Legend */}
        <div className="flex flex-wrap items-center gap-3 text-[11px] font-semibold text-slate-600 dark:text-[var(--text-secondary)]">
          <span className="inline-flex items-center gap-1.5">
            <span className="h-2.5 w-2.5 rounded-full bg-[#2563EB]" />
            {bi('Sales', 'លក់សុទ្ធ', lang)}
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className="h-2.5 w-2.5 rounded-full bg-[#7C3AED]" />
            {bi('Commission', 'កាត់ទឹក', lang)}
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className="h-2.5 w-2.5 rounded-full bg-[#F59E0B]" />
            {bi('Payouts', 'ទូទាត់រង្វាន់', lang)}
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span
              className="h-2.5 w-2.5 rounded-full"
              style={{ backgroundColor: profitColor }}
            />
            {isLoss ? bi('Net Loss', 'ខាតសុទ្ធ', lang) : bi('Net Profit', 'ចំណេញសុទ្ធ', lang)}
          </span>
        </div>
      </div>

      {/* Balanced 3-Stage SVG Sankey (Compact ~200px height) */}
      <div className="mt-2.5 overflow-x-auto">
        <svg
          viewBox="0 0 740 198"
          role="img"
          aria-label={bi(
            'Balanced 3-stage money flow from Gross Sales to Commission, Net Sales, Payouts, and Net Profit',
            'លំហូរប្រាក់ ៣ ដំណាក់កាលពីលក់ដើមទៅកាត់ទឹក លក់សុទ្ធ ទូទាត់រង្វាន់ និងចំណេញសុទ្ធ',
            lang
          )}
          className="w-full min-w-[580px] h-auto max-h-[215px] select-none"
        >
          <defs>
            {links.map((link) => (
              <linearGradient
                key={`grad-${link.id}`}
                id={`sankey3-grad-${link.id}`}
                x1="0%"
                y1="0%"
                x2="100%"
                y2="0%"
              >
                <stop offset="0%" stopColor={link.color} stopOpacity="0.42" />
                <stop offset="50%" stopColor={link.color} stopOpacity="0.24" />
                <stop offset="100%" stopColor={link.color} stopOpacity="0.42" />
              </linearGradient>
            ))}
          </defs>

          {/* Proportional Flow Ribbons */}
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
                stroke={isActive ? link.color : `url(#sankey3-grad-${link.id})`}
                strokeWidth={link.width}
                strokeLinecap="butt"
                opacity={isDim ? 0.2 : isActive ? 0.72 : link.amountKHR > 0 ? 0.95 : 0.22}
                className="cursor-pointer"
                style={{ transition: 'opacity 160ms ease, stroke-width 220ms ease' }}
                onMouseEnter={() => setHoveredId(link.id)}
                onMouseLeave={() => setHoveredId(null)}
              />
            );
          })}

          {/* STAGE 1: Gross Sales Anchor Card (100%) */}
          <g transform="translate(8, 56)">
            <rect
              width="164"
              height="76"
              rx="10"
              fill="var(--bg-surface)"
              stroke="#2563EB"
              strokeWidth="1.5"
            />
            <rect x="0" y="0" width="4.5" height="76" rx="2" fill="#2563EB" />
            <text x="14" y="22" fill="var(--text-muted)" fontSize="10.5" fontWeight="600">
              {bi('Gross Sales', 'លក់ដើម', lang)}
            </text>
            <text x="152" y="22" textAnchor="end" fill="#2563EB" fontSize="10.5" fontWeight="700">
              100%
            </text>
            <text
              x="14"
              y="47"
              fill="var(--text-primary)"
              fontSize="16"
              fontWeight="800"
              style={{ fontVariantNumeric: 'tabular-nums' }}
            >
              {formatCompactKHR(grossSalesKHR)}
            </text>
            <text
              x="14"
              y="63"
              fill="#64748B"
              fontSize="11"
              fontWeight="500"
              style={{ fontVariantNumeric: 'tabular-nums' }}
            >
              {formatUSD(grossSalesKHR, exchangeRate)}
            </text>
          </g>

          {/* STAGE 2A (Top): Commission Node (Violet #7C3AED) */}
          <g
            transform="translate(284, 8)"
            className="cursor-pointer"
            onMouseEnter={() => setHoveredId('gross-to-commission')}
            onMouseLeave={() => setHoveredId(null)}
          >
            <rect
              width="172"
              height="52"
              rx="10"
              fill="var(--bg-surface)"
              stroke={hoveredId === 'gross-to-commission' ? '#7C3AED' : 'var(--border-hairline)'}
              strokeWidth={hoveredId === 'gross-to-commission' ? '1.75' : '1.25'}
            />
            <rect x="0" y="0" width="4.5" height="52" rx="2" fill="#7C3AED" />
            <text x="14" y="19" fill="var(--text-muted)" fontSize="10.5" fontWeight="600">
              {bi('Commission', 'កាត់ទឹក', lang)}
            </text>
            <text x="160" y="19" textAnchor="end" fill="#7C3AED" fontSize="10.5" fontWeight="700">
              {commissionShare}%
            </text>
            <text
              x="14"
              y="39"
              fill="var(--text-primary)"
              fontSize="14"
              fontWeight="700"
              style={{ fontVariantNumeric: 'tabular-nums' }}
            >
              {formatCompactKHR(discountKHR)}
            </text>
            <text
              x="160"
              y="39"
              textAnchor="end"
              fill="#64748B"
              fontSize="10.5"
              fontWeight="500"
              style={{ fontVariantNumeric: 'tabular-nums' }}
            >
              {formatUSD(discountKHR, exchangeRate)}
            </text>
          </g>

          {/* STAGE 2B (Center Hub): Net Sales (Blue #2563EB) */}
          <g
            transform="translate(284, 72)"
            className="cursor-pointer"
            onMouseEnter={() => setHoveredId('gross-to-net')}
            onMouseLeave={() => setHoveredId(null)}
          >
            <rect
              width="172"
              height="84"
              rx="11"
              fill="var(--bg-surface)"
              stroke="#2563EB"
              strokeWidth="1.75"
            />
            <rect x="0" y="0" width="172" height="4.5" rx="2" fill="#2563EB" />
            <text x="14" y="24" fill="var(--text-muted)" fontSize="10.5" fontWeight="600">
              {bi('Net Sales', 'លក់សុទ្ធ', lang)}
            </text>
            <text x="160" y="24" textAnchor="end" fill="#2563EB" fontSize="10.5" fontWeight="700">
              {netOfGrossShare}%
            </text>
            <text
              x="14"
              y="50"
              fill="var(--text-primary)"
              fontSize="17"
              fontWeight="800"
              style={{ fontVariantNumeric: 'tabular-nums' }}
            >
              {formatCompactKHR(netSalesKHR)}
            </text>
            <text
              x="14"
              y="68"
              fill="#64748B"
              fontSize="11.5"
              fontWeight="500"
              style={{ fontVariantNumeric: 'tabular-nums' }}
            >
              {formatUSD(netSalesKHR, exchangeRate)}
            </text>
          </g>

          {/* STAGE 3A (Top Right): Prize Payouts (Amber #F59E0B) */}
          <g
            transform="translate(564, 26)"
            className="cursor-pointer"
            onMouseEnter={() => setHoveredId('net-to-payout')}
            onMouseLeave={() => setHoveredId(null)}
          >
            <rect
              width="168"
              height="74"
              rx="10"
              fill="var(--bg-surface)"
              stroke={hoveredId === 'net-to-payout' ? '#F59E0B' : 'var(--border-hairline)'}
              strokeWidth={hoveredId === 'net-to-payout' ? '1.75' : '1.25'}
            />
            <rect x="0" y="0" width="4.5" height="74" rx="2" fill="#F59E0B" />
            <text x="14" y="22" fill="var(--text-muted)" fontSize="10.5" fontWeight="600">
              {bi('Prize Payouts', 'ទូទាត់រង្វាន់', lang)}
            </text>
            <text x="156" y="22" textAnchor="end" fill="#D97706" fontSize="10.5" fontWeight="700">
              {isSettled ? `${payoutShare}%` : '—'}
            </text>
            <text
              x="14"
              y="46"
              fill="var(--text-primary)"
              fontSize="16"
              fontWeight="800"
              style={{ fontVariantNumeric: 'tabular-nums' }}
            >
              {isSettled ? formatCompactKHR(settlementKHR) : bi('Pending', 'រង់ចាំ', lang)}
            </text>
            <text
              x="14"
              y="62"
              fill="#64748B"
              fontSize="11"
              fontWeight="500"
              style={{ fontVariantNumeric: 'tabular-nums' }}
            >
              {isSettled ? formatUSD(settlementKHR, exchangeRate) : '—'}
            </text>
          </g>

          {/* STAGE 3B (Bottom Right): Net Profit / Loss (Emerald #10B981 / Red #EF4444) */}
          <g
            transform="translate(564, 114)"
            className="cursor-pointer"
            onMouseEnter={() => setHoveredId('net-to-profit')}
            onMouseLeave={() => setHoveredId(null)}
          >
            <rect
              width="168"
              height="74"
              rx="10"
              fill={isLoss ? 'var(--status-danger-bg)' : 'var(--status-success-bg)'}
              stroke={profitColor}
              strokeWidth={isLoss ? '1.8' : hoveredId === 'net-to-profit' ? '1.8' : '1.4'}
            />
            <rect x="0" y="0" width="4.5" height="74" rx="2" fill={profitColor} />
            <text
              x="14"
              y="22"
              fill={isLoss ? 'var(--status-danger-fg)' : 'var(--status-success-fg)'}
              fontSize="10.5"
              fontWeight="700"
            >
              {isLoss ? bi('Net Loss', 'ខាតសុទ្ធ', lang) : bi('Net Profit', 'ចំណេញសុទ្ធ', lang)}
            </text>
            <text
              x="156"
              y="22"
              textAnchor="end"
              fill={isLoss ? 'var(--status-danger-fg)' : 'var(--status-success-fg)'}
              fontSize="10.5"
              fontWeight="700"
            >
              {isSettled ? `${profitShare >= 0 ? '+' : ''}${profitShare}%` : '—'}
            </text>
            <text
              x="14"
              y="46"
              fill={isLoss ? 'var(--status-danger-fg)' : 'var(--status-success-fg)'}
              fontSize="16"
              fontWeight="800"
              style={{ fontVariantNumeric: 'tabular-nums' }}
            >
              {isSettled
                ? `${netProfitKHR > 0 ? '+' : ''}${formatCompactKHR(netProfitKHR)}`
                : '—'}
            </text>
            <text
              x="14"
              y="62"
              fill={isLoss ? 'var(--status-danger-fg)' : 'var(--status-success-fg)'}
              fontSize="11"
              fontWeight="500"
              opacity="0.85"
              style={{ fontVariantNumeric: 'tabular-nums' }}
            >
              {isSettled ? formatUSD(netProfitKHR, exchangeRate) : '—'}
            </text>
          </g>
        </svg>
      </div>

      {/* Settlement Split Mini-Bar (Decouples Cash Collection from P&L Flow) */}
      <div className="mt-2.5 rounded-xl border border-slate-200 dark:border-[var(--border-hairline)] bg-slate-50/70 dark:bg-[var(--bg-subtle)] px-3 py-2">
        <div className="flex flex-wrap items-center justify-between gap-2 text-[11.5px] tabular-nums">
          <div className="flex items-center gap-2">
            <span className="h-2.5 w-2.5 rounded-full bg-[#0D9488]" />
            <span className="km-label font-semibold text-slate-700 dark:text-[var(--text-secondary)]">
              {bi('Cash Collected', 'បង់លុយសុទ្ធ', lang)}:
            </span>
            <span className="font-mono-digits font-bold text-[#0D9488] dark:text-teal-300">
              {formatCompactKHR(cashCollectedKHR)} ({cashShare}%)
            </span>
            <span className="font-mono-digits text-[11px] text-slate-500">
              {formatUSD(cashCollectedKHR, exchangeRate)}
            </span>
          </div>

          <div className="flex items-center gap-2">
            <span className="h-2.5 w-2.5 rounded-full bg-[#D97706]" />
            <span className="km-label font-semibold text-slate-700 dark:text-[var(--text-secondary)]">
              {bi('New Receivables', 'ជំពាក់ថ្មី', lang)}:
            </span>
            <span className="font-mono-digits font-bold text-[#D97706] dark:text-amber-300">
              {formatCompactKHR(creditIssuedKHR)} ({creditShare}%)
            </span>
            <span className="font-mono-digits text-[11px] text-slate-500">
              {formatUSD(creditIssuedKHR, exchangeRate)}
            </span>
          </div>
        </div>

        <div className="mt-1.5 flex h-2 w-full overflow-hidden rounded-full bg-slate-200 dark:bg-slate-800">
          <div
            className="h-full bg-[#0D9488] transition-all duration-300"
            style={{ width: `${cashShare}%` }}
          />
          <div
            className="h-full bg-[#D97706] transition-all duration-300"
            style={{ width: `${creditShare}%` }}
          />
        </div>
      </div>
    </section>
  );
};
