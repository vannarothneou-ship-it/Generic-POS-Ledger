import type { BatchOrder } from '../types/pos';
import type { CustomerLedgerSummary } from './settlementEngine';

function csvEscape(value: string | number | boolean | null | undefined): string {
  const str = value === null || value === undefined ? '' : String(value);
  if (/[",\r\n]/.test(str)) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

function buildCsv(headers: string[], rows: Array<Array<string | number | boolean | null | undefined>>): string {
  const lines = [
    headers.map(csvEscape).join(','),
    ...rows.map((row) => row.map(csvEscape).join(',')),
  ];
  // UTF-8 BOM so Khmer Unicode opens cleanly in Microsoft Excel and Apple Numbers
  return `\uFEFF${lines.join('\r\n')}`;
}

export function downloadCsvFile(filename: string, csvContent: string): void {
  const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  link.remove();
  URL.revokeObjectURL(url);
}

export function buildOrdersCsv(orders: readonly BatchOrder[]): string {
  const headers = [
    'Ticket ID',
    'Date',
    'Session',
    'Customer',
    'Status',
    'Payment Mode',
    'Heads',
    'Gross KHR',
    'Discount %',
    'Discount KHR',
    'Net KHR',
    'Paid KHR',
    'Unpaid KHR',
    'Version',
    'Void Reason',
    'Updated At',
  ];
  const rows = orders.map((o) => [
    o.id,
    o.date,
    o.session,
    o.buyerName,
    o.status,
    o.paymentMode,
    o.totalExpandedEntries,
    o.grossTotalKHR,
    o.discountPercent,
    o.discountAmountKHR,
    o.netTotalKHR,
    o.paidAmountKHR,
    o.status === 'ACTIVE' && o.paymentMode === 'CREDIT'
      ? Math.max(0, o.netTotalKHR - o.paidAmountKHR)
      : 0,
    o.version,
    o.voidReason ?? '',
    o.updatedAt,
  ]);
  return buildCsv(headers, rows);
}

export function buildCustomerLedgerCsv(summaries: readonly CustomerLedgerSummary[]): string {
  const headers = [
    'Customer ID',
    'Customer Name',
    'Role',
    'Orders',
    'Net Volume KHR',
    'Unpaid Credit KHR',
    'Total Rebate KHR',
    'Unsettled Rebate KHR',
    'Collections KHR',
    'Settlements Paid KHR',
    'Net Balance Due From Customer KHR',
  ];
  const rows = summaries.map((s) => [
    s.buyer.id,
    s.buyer.name,
    s.buyer.role,
    s.totalOrders,
    s.totalNetVolumeKHR,
    s.unpaidCreditKHR,
    s.totalRebateKHR,
    s.unsettledCreditKHR,
    s.paymentsCollectedKHR,
    s.settlementsPaidKHR,
    s.netBalanceDueFromBuyerKHR,
  ]);
  return buildCsv(headers, rows);
}
