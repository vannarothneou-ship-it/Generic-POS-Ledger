export type AccountingCurrency = 'KHR' | 'USD';
export type JournalSide = 'DEBIT' | 'CREDIT';

export interface JournalLine {
  id: string;
  accountId: string;
  side: JournalSide;
  amountMinor: number;
  currency: AccountingCurrency;
  description?: string;
  buyerId?: string;
  orderId?: string;
}

export interface JournalEntry {
  id: string;
  effectiveDate: string;
  postedAt: string;
  currency: AccountingCurrency;
  sourceType: string;
  sourceId: string;
  idempotencyKey: string;
  payloadHash: string;
  lines: JournalLine[];
  reversalOfEntryId?: string;
}

export interface JournalPostingIdentity {
  idempotencyKey: string;
  payloadHash: string;
  entryId: string;
}
