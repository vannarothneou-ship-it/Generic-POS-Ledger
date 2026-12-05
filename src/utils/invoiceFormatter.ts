import { ALL_POSTS, SESSION_CONFIGS, StationId, Ticket, TicketLine } from '../types/lottery';
import { formatDateFriendly, formatKHR, formatPostBadge, formatTimeShort, formatUSD } from './formatters';

export interface ReceiptLineGroup {
  key: string;
  headerLabel: string;
  betMode: 'POST' | 'LO';
  lines: TicketLine[];
  groupSubtotalKHR: number;
}

export function getCanonicalLineGroupKey(line: TicketLine): {
  key: string;
  headerLabel: string;
  betMode: 'POST' | 'LO';
} {
  if (line.betMode === 'LO') {
    const stations: StationId[] =
      line.loStations && line.loStations.length > 0 ? line.loStations : ['S1'];
    const stationLabel = stations.join(', ');
    return {
      key: `LO:${stations.join('')}`,
      headerLabel: `ឡូ ${stationLabel}`,
      betMode: 'LO',
    };
  }
  const canonicalPosts = ALL_POSTS.filter((p) => line.posts.includes(p));
  const postText =
    canonicalPosts.length > 0 ? canonicalPosts.map(formatPostBadge).join('') : 'NONE';
  return {
    key: `POST:${canonicalPosts.join('')}`,
    headerLabel: `POST ${postText}`,
    betMode: 'POST',
  };
}

export function groupTicketLinesForReceipt(lines: TicketLine[]): ReceiptLineGroup[] {
  const groupOrder: string[] = [];
  const groupMap = new Map<string, ReceiptLineGroup>();

  for (const line of lines) {
    const meta = getCanonicalLineGroupKey(line);
    let grp = groupMap.get(meta.key);
    if (!grp) {
      grp = {
        key: meta.key,
        headerLabel: meta.headerLabel,
        betMode: meta.betMode,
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

export function formatReceiptUnitBet(line: TicketLine): string {
  if (line.currency === 'USD') {
    return `${line.originalAmount}$`;
  }
  return line.unitBetKHR.toLocaleString('en-US');
}

export function formatReceiptChannels(line: TicketLine): string {
  if (line.betMode === 'LO') {
    const stations: StationId[] =
      line.loStations && line.loStations.length > 0 ? line.loStations : ['S1'];
    return `ឡូ ${stations.join('')}`;
  }
  const canonicalPosts = ALL_POSTS.filter((p) => line.posts.includes(p));
  if (canonicalPosts.length === 0) return '—';
  return canonicalPosts.map(formatPostBadge).join('');
}

export function formatReceiptLineLeft(line: TicketLine): string {
  const permInfo = line.expandedNumbers.length > 1 ? ` (${line.expandedNumbers.length})` : '';
  return `${line.normalizedCode}${permInfo} × ${formatReceiptUnitBet(line)}`;
}

function alignReceiptColumns(left: string, right: string, width: number = 38): string {
  const gap = Math.max(2, width - left.length - right.length);
  return `${left}${' '.repeat(gap)}${right}`;
}

export function buildGroupedPlainTextReceipt(
  ticket: Ticket,
  hostName: string,
  exchangeRate: number
): string {
  const sessionCfg = SESSION_CONFIGS[ticket.session];
  const versionBadge = ticket.version > 1 ? ` · v${ticket.version}` : '';
  const voidBadge = ticket.status === 'VOIDED' ? ' [VOIDED]' : '';
  const groups = groupTicketLinesForReceipt(ticket.lines);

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
    ticket.status === 'VOIDED'
      ? 'VOIDED'
      : ticket.paymentMode === 'CASH'
      ? 'PAID · CASH'
      : 'CREDIT · ជំពាក់';

  const totalLeft = `TOTAL · ${statusText}`;
  const totalRight = `${formatKHR(ticket.netTotalKHR)} · ${formatUSD(ticket.netTotalKHR, exchangeRate)}`;

  return [
    `${hostName}`,
    `Invoice #${ticket.id} · ${sessionCfg.drawTimeLabel}${versionBadge}${voidBadge}`,
    `${ticket.buyerName} · ${formatDateFriendly(ticket.date)}, ${formatTimeShort(ticket.createdAt)}`,
    `--------------------------------------`,
    ...groupedRows,
    `--------------------------------------`,
    ticket.discountPercent > 0
      ? `Gross: ${formatKHR(ticket.grossTotalKHR)} | Disc (${ticket.discountPercent}%): -${formatKHR(ticket.discountAmountKHR)}`
      : null,
    alignReceiptColumns(totalLeft, totalRight),
  ]
    .filter((line): line is string => line !== null)
    .join('\n');
}

export const buildFlatPlainTextReceipt = buildGroupedPlainTextReceipt;
