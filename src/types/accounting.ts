export type AccountingCurrency = 'KHR' | 'USD';
export type JournalSide = 'DEBIT' | 'CREDIT';

export interface JournalLine {
  id: string;
  accountId: string;
  side: JournalSide;
  /** Source amount in whole riel for KHR, or integer cents for USD. */
  amountMinor: number;
  currency: AccountingCurrency;
  /**
   * Functional carrying amount in whole KHR. Required for USD lines;
   * optional for KHR lines (where it must equal amountMinor).
   */
  functionalAmountKHR?: number;
  /** Exact decimal string, KHR per USD, up to 8 fractional digits. */
  fxRateKhrPerUSD?: string;
  fxRateSource?: string;
  fxRateAt?: string;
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
