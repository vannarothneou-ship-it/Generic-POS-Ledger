import React, { useMemo } from 'react';
import { LanguageMode } from '../../types/pos';
import { bi, formatCompactKHR, formatKHR } from '../../utils/formatters';

export interface DailySeriesPoint {
  date: string;
  shortDate: string;
  totalNet: number;
  totalSettlement: number;
  netProfit: number;
}

interface WeeklyRhythmChartProps {
  series: DailySeriesPoint[];
  languageMode: LanguageMode;
}

const WEEKDAY_LABELS = ['MON', 'TUE', 'WED', 'THU', 'FRI', 'SAT', 'SUN'] as const;

function getIsoWeekdayIndex(isoDate: string): number {
  const ts = Date.parse(`${isoDate}T12:00:00Z`);
  if (!Number.isFinite(ts)) return 0;
  const dow = new Date(ts).getUTCDay(); // 0 = Sun, 1 = Mon .. 6 = Sat
  return dow === 0 ? 6 : dow - 1;
}

/**
 * Editorial Comparative Trend (smoothed curve vs. hatched baseline area with peak callout)
 * paired with a 7-day (MON-SUN) proportional stem-and-circle weekly rhythm strip.
 * Zero external chart dependencies, Arial 500 tabular numerals, fixed heights (zero CLS).
 */
export const WeeklyRhythmChart: React.FC<WeeklyRhythmChartProps> = ({
  series,
  languageMode: lang,
}) => {
  const weeklyBuckets = useMemo(() => {
    const totals = Array.from({ length: 7 }, () => ({ net: 0, payout: 0, days: 0 }));
    for (const pt of series) {
      if (pt.totalNet <= 0 && pt.totalSettlement <= 0) continue;
      const idx = getIsoWeekdayIndex(pt.date);
      totals[idx].net += pt.totalNet;
      totals[idx].payout += pt.totalSettlement;
      totals[idx].days += 1;
    }
    const maxAvg = Math.max(
      1,
      ...totals.map((t) => (t.days > 0 ? Math.round(t.net / t.days) : 0))
    );
    return totals.map((t, i) => {
      const avgNet = t.days > 0 ? Math.round(t.net / t.days) : 0;
      const avgPayout = t.days > 0 ? Math.round(t.payout / t.days) : 0;
      return {
        label: WEEKDAY_LABELS[i],
        avgNet,
        avgPayout,
        days: t.days,
        intensity: avgNet / maxAvg,
      };
    });
  }, [series]);

  const peakBucket = useMemo(() => {
    return weeklyBuckets.reduce(
      (best, cur) => (cur.avgNet > best.avgNet ? cur : best),
      weeklyBuckets[0]
    );
  }, [weeklyBuckets]);

  // Comparative curve geometry (last 14 points for clean editorial smoothness)
  const curvePoints = useMemo(() => series.slice(-14), [series]);
  const w = 360;
  const h = 112;
  const padX = 14;
  const padTop = 18;
  const padBot = 20;
  const innerW = w - padX * 2;
  const innerH = h - padTop - padBot;

  const maxCurve = Math.max(
    10_000,
    ...curvePoints.map((p) => Math.max(p.totalNet, p.totalSettlement))
  );

  const coordsNet = curvePoints.map((p, i) => {
    const x = padX + (curvePoints.length <= 1 ? innerW / 2 : (i / (curvePoints.length - 1)) * innerW);
    const y = padTop + innerH - (p.totalNet / maxCurve) * innerH;
    return { x, y, pt: p };
  });

  const coordsPay = curvePoints.map((p, i) => {
    const x = padX + (curvePoints.length <= 1 ? innerW / 2 : (i / (curvePoints.length - 1)) * innerW);
    const y = padTop + innerH - (p.totalSettlement / maxCurve) * innerH;
    return { x, y, pt: p };
  });

  const buildSmoothPath = (pts: Array<{ x: number; y: number }>): string => {
    if (pts.length === 0) return '';
    if (pts.length === 1) return `M ${pts[0].x} ${pts[0].y}`;
    let d = `M ${pts[0].x.toFixed(1)} ${pts[0].y.toFixed(1)}`;
    for (let i = 0; i < pts.length - 1; i++) {
      const p0 = pts[i];
      const p1 = pts[i + 1];
      const cx = ((p0.x + p1.x) / 2).toFixed(1);
      d += ` C ${cx} ${p0.y.toFixed(1)}, ${cx} ${p1.y.toFixed(1)}, ${p1.x.toFixed(1)} ${p1.y.toFixed(1)}`;
    }
    return d;
  };

  const netLinePath = buildSmoothPath(coordsNet);
  const payLinePath = buildSmoothPath(coordsPay);
  const baseLineY = padTop + innerH;
  const payAreaPath =
    coordsPay.length > 1
      ? `${payLinePath} L ${coordsPay[coordsPay.length - 1].x.toFixed(1)} ${baseLineY} L ${coordsPay[0].x.toFixed(1)} ${baseLineY} Z`
      : '';

  const peakNetCoord = coordsNet.reduce<(typeof coordsNet)[number] | null>(
    (best, cur) => (!best || cur.pt.totalNet > best.pt.totalNet ? cur : best),
    null
  );

  return (
    <div className="mt-4 grid grid-cols-1 gap-3 md:grid-cols-2 border-t border-slate-200 dark:border-[var(--border-hairline)] pt-4">
      {/* Left: Editorial Comparative Curve (Net Sales Curve vs. Hatched Payout Baseline Area) */}
      <div className="rounded-xl border border-slate-200 dark:border-[var(--border-hairline)] bg-slate-50/60 dark:bg-[var(--bg-subtle)] p-3 min-h-[164px]">
        <div className="flex items-center justify-between gap-2 mb-1.5">
          <span className="km-label text-[11px] font-semibold text-slate-600 dark:text-[var(--text-secondary)]">
            {bi('Sales Curve vs. Payout Baseline', 'ខ្សែកោងលក់សុទ្ធ ធៀបនឹងមូលដ្ឋានប្រាក់សង', lang)}
          </span>
          {peakNetCoord && peakNetCoord.pt.totalNet > 0 && (
            <span className="numeric-arial-500 rounded-md bg-blue-50 dark:bg-blue-950/50 px-1.5 py-0.5 text-[10.5px] text-[#0265DC] dark:text-blue-300">
              {bi('Peak', 'ខ្ពស់បំផុត', lang)} {peakNetCoord.pt.shortDate}: {formatCompactKHR(peakNetCoord.pt.totalNet)}
            </span>
          )}
        </div>

        <svg viewBox={`0 0 ${w} ${h}`} className="h-[112px] w-full" role="img" aria-label={bi('Comparative sales vs payout curve', 'ក្រាហ្វខ្សែកោងលក់សុទ្ធ និងប្រាក់សង', lang)}>
          <defs>
            <pattern id="payout-hatch" width="6" height="6" patternTransform="rotate(45 0 0)" patternUnits="userSpaceOnUse">
              <line x1="0" y1="0" x2="0" y2="6" stroke="#F59E0B" strokeWidth="1.2" opacity="0.28" />
            </pattern>
          </defs>
          <line x1={padX} y1={baseLineY} x2={w - padX} y2={baseLineY} stroke="currentColor" className="text-slate-200 dark:text-slate-700" />
          {payAreaPath && <path d={payAreaPath} fill="url(#payout-hatch)" />}
          {payLinePath && (
            <path d={payLinePath} fill="none" stroke="#F59E0B" strokeWidth="1.5" strokeDasharray="3 2" />
          )}
          {netLinePath && (
            <path d={netLinePath} fill="none" stroke="#0265DC" strokeWidth="2.2" strokeLinecap="round" />
          )}
          {peakNetCoord && peakNetCoord.pt.totalNet > 0 && (
            <g>
              <circle cx={peakNetCoord.x} cy={peakNetCoord.y} r="3.5" fill="#0265DC" />
              <circle cx={peakNetCoord.x} cy={peakNetCoord.y} r="6.5" fill="#0265DC" opacity="0.16" />
            </g>
          )}
          {coordsNet.length > 0 && (
            <>
              <text x={padX} y={h - 4} className="numeric-arial-500 fill-slate-500 text-[9px]">
                {coordsNet[0].pt.shortDate}
              </text>
              <text x={w - padX} y={h - 4} textAnchor="end" className="numeric-arial-500 fill-slate-500 text-[9px]">
                {coordsNet[coordsNet.length - 1].pt.shortDate}
              </text>
            </>
          )}
        </svg>
      </div>

      {/* Right: 7-Day (MON-SUN) Proportional Stem-and-Circle Weekly Rhythm Strip */}
      <div className="rounded-xl border border-slate-200 dark:border-[var(--border-hairline)] bg-slate-50/60 dark:bg-[var(--bg-subtle)] p-3 min-h-[164px] flex flex-col justify-between">
        <div className="flex items-center justify-between gap-2">
          <span className="km-label text-[11px] font-semibold text-slate-600 dark:text-[var(--text-secondary)]">
            {bi('Weekly Volume Rhythm (MON–SUN)', 'ចង្វាក់ការលក់ប្រចាំសប្តាហ៍ (ចន្ទ–អាទិត្យ)', lang)}
          </span>
          {peakBucket && peakBucket.avgNet > 0 && (
            <span className="numeric-arial-500 text-[10.5px] text-slate-600 dark:text-slate-300">
              {peakBucket.label}: {formatCompactKHR(peakBucket.avgNet)}/{bi('d', 'ថ្ងៃ', lang)}
            </span>
          )}
        </div>

        <div className="mt-2 grid grid-cols-7 gap-1.5 items-end h-[108px] pt-2">
          {weeklyBuckets.map((b) => {
            const stemH = Math.max(8, Math.round(b.intensity * 62));
            const circleSize = Math.max(8, Math.round(8 + b.intensity * 10));
            const isPeak = b.label === peakBucket?.label && b.avgNet > 0;
            return (
              <div
                key={b.label}
                title={`${b.label}: ${formatKHR(b.avgNet)} (${b.days}d)`}
                className="flex flex-col items-center justify-end h-full gap-1"
              >
                <span className="numeric-arial-500 text-[9px] text-slate-500 dark:text-slate-400">
                  {b.avgNet > 0 ? formatCompactKHR(b.avgNet).replace(' ៛', '') : '—'}
                </span>
                <div className="flex flex-col items-center justify-end flex-1">
                  <div
                    style={{
                      width: `${circleSize}px`,
                      height: `${circleSize}px`,
                    }}
                    className={`rounded-full transition-transform duration-200 ${
                      isPeak
                        ? 'bg-[#0265DC] ring-4 ring-[#0265DC]/15'
                        : b.avgNet > 0
                          ? 'bg-[#60A5FA]'
                          : 'bg-slate-300 dark:bg-slate-700'
                    }`}
                  />
                  <div
                    style={{ height: `${stemH}px` }}
                    className={`w-[2px] rounded-full ${
                      isPeak
                        ? 'bg-[#0265DC]'
                        : b.avgNet > 0
                          ? 'bg-slate-300 dark:bg-slate-600'
                          : 'bg-slate-200 dark:bg-slate-800'
                    }`}
                  />
                </div>
                <span
                  className={`numeric-arial-500 text-[10px] ${
                    isPeak
                      ? 'text-[#0265DC] dark:text-blue-300'
                      : 'text-slate-500 dark:text-slate-400'
                  }`}
                >
                  {b.label}
                </span>
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
};
