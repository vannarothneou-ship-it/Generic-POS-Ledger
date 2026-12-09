import {
  CurrencyDisplay,
  DisplayScale,
  LanguageMode,
  PostId,
  SessionId,
  SESSION_CONFIGS,
  SkuTier,
} from '../types/pos';

export function getTodayISO(now: Date = new Date()): string {
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

export function offsetDateISO(baseISO: string, deltaDays: number): string {
  const [y, m, d] = baseISO.split('-').map(Number);
  const dt = new Date(y, m - 1, d);
  dt.setDate(dt.getDate() + deltaDays);
  const yy = dt.getFullYear();
  const mm = String(dt.getMonth() + 1).padStart(2, '0');
  const dd = String(dt.getDate()).padStart(2, '0');
  return `${yy}-${mm}-${dd}`;
}

export function formatKHR(amount: number): string {
  if (!Number.isFinite(amount)) return '0 ៛';
  const rounded = Math.round(amount);
  const normalized = Object.is(rounded, -0) ? 0 : rounded;
  const sign = normalized < 0 ? '-' : '';
  return `${sign}${Math.abs(normalized).toLocaleString('en-US')} ៛`;
}

export function formatUSD(amountKHR: number, rate: number): string {
  if (!Number.isFinite(amountKHR)) return '$0.00';
  const safeRate = Number.isFinite(rate) && rate > 0 ? rate : 4000;
  const roundedCents = Math.round((amountKHR / safeRate) * 100);
  const normalizedCents = Object.is(roundedCents, -0) ? 0 : roundedCents;
  const sign = normalizedCents < 0 ? '-' : '';
  const usd = Math.abs(normalizedCents) / 100;
  return `${sign}$${usd.toLocaleString('en-US', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`;
}

export function formatMoney(
  amountKHR: number,
  rate: number,
  display: CurrencyDisplay = 'BOTH'
): string {
  if (display === 'KHR') return formatKHR(amountKHR);
  if (display === 'USD') return formatUSD(amountKHR, rate);
  return `${formatKHR(amountKHR)} (${formatUSD(amountKHR, rate)})`;
}

export function formatCompactKHR(amountKHR: number): string {
  if (!Number.isFinite(amountKHR)) return '0 ៛';
  const rounded = Math.round(amountKHR);
  const normalized = Object.is(rounded, -0) ? 0 : rounded;
  const abs = Math.abs(normalized);
  const sign = normalized < 0 ? '-' : '';
  if (abs >= 1_000_000) {
    return `${sign}${(abs / 1_000_000).toFixed(2)}M ៛`;
  }
  if (abs >= 1_000) {
    return `${sign}${Math.round(abs / 1_000).toLocaleString('en-US')}k ៛`;
  }
  return `${sign}${abs.toLocaleString('en-US')} ៛`;
}

export function getDisplayScalePx(scale: DisplayScale): string {
  switch (scale) {
    case '75':
      return '12.5px';
    case '125':
      return '18.5px';
    case '150':
      return '21px';
    case '175':
      return '24px';
    case '100':
    default:
      return '16px';
  }
}

export function formatWholeNumber(amount: number): string {
  return Math.round(amount).toLocaleString('en-US');
}

export function formatTimeShort(iso: string, lang: LanguageMode = 'EN'): string {
  const dt = new Date(iso);
  if (Number.isNaN(dt.getTime())) return iso;
  return dt.toLocaleTimeString(lang === 'KM' ? 'km-KH' : 'en-US', {
    hour: '2-digit',
    minute: '2-digit',
  });
}

export function formatDateFriendly(dateISO: string, lang: LanguageMode = 'EN'): string {
  const [y, m, d] = dateISO.split('-').map(Number);
  const dt = new Date(y, m - 1, d);
  return dt.toLocaleDateString(lang === 'KM' ? 'km-KH' : 'en-US', {
    weekday: 'short',
    month: 'short',
    day: 'numeric',
    year: 'numeric',
  });
}

export function formatDdMmYyyy(isoDate: string): string {
  const m = isoDate.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  return m ? `${m[3]}/${m[2]}/${m[1]}` : isoDate;
}

export function formatSessionText(session: SessionId, lang: LanguageMode): string {
  const cfg = SESSION_CONFIGS[session];
  if (lang === 'EN') return cfg.enName;
  if (lang === 'KM') return cfg.kmName;
  return `${cfg.enName} / ${cfg.kmName}`;
}

export function formatPostBadge(post: PostId): string {
  return post;
}

export function formatSkuTierLabel(skuTier: SkuTier): string {
  return skuTier === 'TIER_2' ? '2D' : '3D';
}

export function bi(en: string, km: string, lang: LanguageMode): string {
  if (lang === 'EN') return en;
  if (lang === 'KM') return km;
  return `${en} / ${km}`;
}

export function getCutoffStatus(
  dateISO: string,
  session: SessionId,
  now: Date = new Date()
): { isLocked: boolean; countdownText: string; isPastDate: boolean; isFutureDate: boolean } {
  const todayISO = getTodayISO(now);
  const cfg = SESSION_CONFIGS[session];

  if (dateISO < todayISO) {
    return {
      isLocked: true,
      countdownText: 'Past Window Closed',
      isPastDate: true,
      isFutureDate: false,
    };
  }
  if (dateISO > todayISO) {
    return {
      isLocked: false,
      countdownText: `Scheduled ${cfg.cutoffTimeLabel}`,
      isPastDate: false,
      isFutureDate: true,
    };
  }

  const cutoff = new Date(now);
  cutoff.setHours(cfg.cutoffHour, cfg.cutoffMinute, 0, 0);
  const diffMs = cutoff.getTime() - now.getTime();

  if (diffMs <= 0) {
    const elapsedMin = Math.floor(Math.abs(diffMs) / 60000);
    const hrs = Math.floor(elapsedMin / 60);
    const mins = elapsedMin % 60;
    const ago = hrs > 0 ? `${hrs}h ${mins}m ago` : `${mins}m ago`;
    return {
      isLocked: true,
      countdownText: `Closed at ${cfg.cutoffTimeLabel} (${ago})`,
      isPastDate: false,
      isFutureDate: false,
    };
  }

  const totalSec = Math.floor(diffMs / 1000);
  const hrs = Math.floor(totalSec / 3600);
  const mins = Math.floor((totalSec % 3600) / 60);
  const secs = totalSec % 60;
  const countdownText =
    hrs > 0
      ? `${hrs}h ${String(mins).padStart(2, '0')}m ${String(secs).padStart(2, '0')}s left`
      : `${mins}m ${String(secs).padStart(2, '0')}s left`;

  return {
    isLocked: false,
    countdownText,
    isPastDate: false,
    isFutureDate: false,
  };
}
