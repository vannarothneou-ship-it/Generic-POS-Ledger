import { ALL_POSTS, BatchOrder, OrderLine, RegionId, SESSION_CONFIGS } from '../types/pos';
import { formatDateFriendly, formatKHR, formatPostBadge, formatTimeShort, formatUSD } from './formatters';

export interface ReceiptLineGroup {
  key: string;
  headerLabel: string;
  allocationMode: 'CHANNEL' | 'STANDARD';
  lines: OrderLine[];
  groupSubtotalKHR: number;
}

export function getCanonicalLineGroupKey(line: OrderLine): {
  key: string;
  headerLabel: string;
  allocationMode: 'CHANNEL' | 'STANDARD';
} {
  if (line.allocationMode === 'STANDARD') {
    const regions: RegionId[] =
      line.standardRegions && line.standardRegions.length > 0 ? line.standardRegions : ['S1'];
    const regionLabel = regions.join(', ');
    return {
      key: `STD:${regions.join('')}`,
      headerLabel: `STD ${regionLabel}`,
      allocationMode: 'STANDARD',
    };
  }
  const canonicalPosts = ALL_POSTS.filter((p) => line.posts.includes(p));
  const postText =
    canonicalPosts.length > 0 ? canonicalPosts.map(formatPostBadge).join('') : 'NONE';
  return {
    key: `CH:${canonicalPosts.join('')}`,
    headerLabel: `POST ${postText}`,
    allocationMode: 'CHANNEL',
  };
}

export function groupOrderLinesForReceipt(lines: OrderLine[]): ReceiptLineGroup[] {
  const groupOrder: string[] = [];
  const groupMap = new Map<string, ReceiptLineGroup>();

  for (const line of lines) {
    const meta = getCanonicalLineGroupKey(line);
    let grp = groupMap.get(meta.key);
    if (!grp) {
      grp = {
        key: meta.key,
        headerLabel: meta.headerLabel,
        allocationMode: meta.allocationMode,
        lines: [],
        groupSubtotalKHR: 0,
      };
      groupMap.set(meta.key, grp);
      groupOrder.push(meta.key);
    }
    grp.lines.push(line);
    grp.groupSubtotalKHR += line.lineGrossKHR;
  }

  return groupOrder.map((k) => groupMap.get(k)!);
}

export function formatReceiptUnitRate(line: OrderLine): string {
  if (line.currency === 'USD') {
    return `${line.originalAmount}$`;
  }
  return line.unitRateKHR.toLocaleString('en-US');
}

export function formatReceiptChannels(line: OrderLine): string {
  if (line.allocationMode === 'STANDARD') {
    const regions: RegionId[] =
      line.standardRegions && line.standardRegions.length > 0 ? line.standardRegions : ['S1'];
    return `STD ${regions.join('')}`;
  }
  const canonicalPosts = ALL_POSTS.filter((p) => line.posts.includes(p));
  if (canonicalPosts.length === 0) return '—';
  return canonicalPosts.map(formatPostBadge).join('');
}

export function formatReceiptLineLeft(line: OrderLine): string {
  const variantInfo = line.expandedNumbers.length > 1 ? ` (${line.expandedNumbers.length})` : '';
  return `${line.normalizedCode}${variantInfo} × ${formatReceiptUnitRate(line)}`;
}

function alignReceiptColumns(left: string, right: string, width: number = 38): string {
  const gap = Math.max(2, width - left.length - right.length);
  return `${left}${' '.repeat(gap)}${right}`;
}

export function buildGroupedPlainTextReceipt(
  order: BatchOrder,
  hostName: string,
  exchangeRate: number
): string {
  const sessionCfg = SESSION_CONFIGS[order.session];
  const versionBadge = order.version > 1 ? ` · v${order.version}` : '';
  const voidBadge = order.status === 'VOIDED' ? ' [VOIDED]' : '';
  const groups = groupOrderLinesForReceipt(order.lines);

  const groupedRows: string[] = [];
  groups.forEach((grp, idx) => {
    if (idx > 0) groupedRows.push('');
    groupedRows.push(grp.headerLabel);
    for (const l of grp.lines) {
      const left = `  ${formatReceiptLineLeft(l)}`;
      const right = formatKHR(l.lineGrossKHR);
      groupedRows.push(alignReceiptColumns(left, right));
    }
  });

  const statusText =
    order.status === 'VOIDED'
      ? 'VOIDED'
      : order.paymentMode === 'CASH'
      ? 'PAID · CASH'
      : 'CREDIT · ជំពាក់';

  const totalLeft = `TOTAL · ${statusText}`;
  const totalRight = `${formatKHR(order.netTotalKHR)} · ${formatUSD(order.netTotalKHR, exchangeRate)}`;

  return [
    `${hostName}`,
    `Invoice #${order.id} · ${sessionCfg.windowTimeLabel}${versionBadge}${voidBadge}`,
    `${order.buyerName} · ${formatDateFriendly(order.date)}, ${formatTimeShort(order.createdAt)}`,
    `--------------------------------------`,
    ...groupedRows,
    `--------------------------------------`,
    order.discountPercent > 0
      ? `Gross: ${formatKHR(order.grossTotalKHR)} | Disc (${order.discountPercent}%): -${formatKHR(order.discountAmountKHR)}`
      : null,
    alignReceiptColumns(totalLeft, totalRight),
  ]
    .filter((line): line is string => line !== null)
    .join('\n');
}

export const buildFlatPlainTextReceipt = buildGroupedPlainTextReceipt;
