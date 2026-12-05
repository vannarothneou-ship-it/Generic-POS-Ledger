import type { Invoice, LedgerEntry } from '../types/retail';
import { sumKHR } from './money';

export function invoiceSubtotal(lines: Invoice['lines']): number {
  return sumKHR(lines.map((line) => line.quantity * line.unitPriceKHR));
}

export function invoiceCost(lines: Invoice['lines']): number {
  return sumKHR(lines.map((line) => line.quantity * line.unitCostKHR));
}

export function buildSaleJournal(invoice: Invoice): LedgerEntry[] {
  const receivableOrCash = invoice.paymentMethod === 'CASH' ? 'Cash' : 'Accounts Receivable';
  const cost = invoiceCost(invoice.lines);
  const entries: LedgerEntry[] = [
    {
      id: `${invoice.id}-settlement`,
      invoiceId: invoice.id,
      createdAt: invoice.createdAt,
      account: receivableOrCash,
      debitKHR: invoice.totalKHR,
      creditKHR: 0,
      description: `Invoice ${invoice.id}`,
    },
  ];

  if (invoice.discountKHR > 0) {
    entries.push({
      id: `${invoice.id}-discount`,
      invoiceId: invoice.id,
      createdAt: invoice.createdAt,
      account: 'Sales Discounts',
      debitKHR: invoice.discountKHR,
      creditKHR: 0,
      description: `Discount on ${invoice.id}`,
    });
  }

  entries.push({
    id: `${invoice.id}-revenue`,
    invoiceId: invoice.id,
    createdAt: invoice.createdAt,
    account: 'Sales Revenue',
    debitKHR: 0,
    creditKHR: invoice.subtotalKHR,
    description: `Revenue from ${invoice.id}`,
  });

  if (cost > 0) {
    entries.push(
      {
        id: `${invoice.id}-cost`,
        invoiceId: invoice.id,
        createdAt: invoice.createdAt,
        account: 'Cost of Goods Sold',
        debitKHR: cost,
        creditKHR: 0,
        description: `Cost of goods sold for ${invoice.id}`,
      },
      {
        id: `${invoice.id}-inventory`,
        invoiceId: invoice.id,
        createdAt: invoice.createdAt,
        account: 'Inventory',
        debitKHR: 0,
        creditKHR: cost,
        description: `Inventory reduction for ${invoice.id}`,
      }
    );
  }

  const debits = sumKHR(entries.map((entry) => entry.debitKHR));
  const credits = sumKHR(entries.map((entry) => entry.creditKHR));
  if (debits !== credits) throw new Error('Journal entries are not balanced.');
  return entries;
}

export function customerOutstanding(invoices: Invoice[], customerId: string): number {
  return sumKHR(invoices
    .filter((invoice) => invoice.customerId === customerId && invoice.paymentMethod === 'CREDIT')
    .map((invoice) => invoice.totalKHR - invoice.paidKHR));
}
