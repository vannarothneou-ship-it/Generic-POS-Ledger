import type {
  AccountingCurrency,
  JournalEntry,
  JournalLine,
  JournalPostingIdentity,
} from '../types/accounting.ts';

export class JournalValidationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'JournalValidationError';
  }
}

function requireText(value: unknown, label: string): asserts value is string {
  if (typeof value !== 'string' || value.trim().length === 0) {
    throw new JournalValidationError(`${label} is required.`);
  }
}

function requireDate(value: string, label: string): void {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) {
    throw new JournalValidationError(`${label} must be a valid YYYY-MM-DD date.`);
  }
  const parsed = new Date(`${value}T00:00:00.000Z`);
  if (Number.isNaN(parsed.getTime()) || parsed.toISOString().slice(0, 10) !== value) {
    throw new JournalValidationError(`${label} must be a valid YYYY-MM-DD date.`);
  }
}

const FX_RATE_SCALE = 100_000_000n;
const USD_CENTS_PER_DOLLAR = 100n;

function parseFxRateScaled(rate: string): bigint {
  if (!/^\d{1,12}(?:\.\d{1,8})?$/.test(rate)) {
    throw new JournalValidationError('FX rate must be a positive decimal string with at most 8 fractional digits.');
  }
  const [whole, fraction = ''] = rate.split('.');
  const scaled = BigInt(whole) * FX_RATE_SCALE + BigInt(fraction.padEnd(8, '0'));
  if (scaled <= 0n) {
    throw new JournalValidationError('FX rate must be greater than zero.');
  }
  return scaled;
}

function expectedKhrFromUsdCents(amountCents: number, rate: string): number {
  const numerator = BigInt(amountCents) * parseFxRateScaled(rate);
  const denominator = USD_CENTS_PER_DOLLAR * FX_RATE_SCALE;
  // Match PostgreSQL round(numeric, 0): nearest whole riel, halves away from zero.
  const rounded = (numerator + denominator / 2n) / denominator;
  if (rounded > BigInt(Number.MAX_SAFE_INTEGER)) {
    throw new JournalValidationError('Converted KHR amount exceeds the safe integer range.');
  }
  return Number(rounded);
}

function addSafe(total: number, amount: number, label: string): number {
  const next = total + amount;
  if (!Number.isSafeInteger(next)) {
    throw new JournalValidationError(`${label} exceeds the safe integer range.`);
  }
  return next;
}

export function validateJournalEntry(entry: JournalEntry): void {
  requireText(entry.id, 'Journal entry ID');
  requireText(entry.sourceType, 'Source type');
  requireText(entry.sourceId, 'Source ID');
  requireText(entry.idempotencyKey, 'Idempotency key');
  requireText(entry.payloadHash, 'Payload hash');
  requireDate(entry.effectiveDate, 'Effective date');
  if (typeof entry.postedAt !== 'string' || Number.isNaN(Date.parse(entry.postedAt))) {
    throw new JournalValidationError('Posted timestamp must be a valid date-time.');
  }
  if (entry.currency !== 'KHR' && entry.currency !== 'USD') {
    throw new JournalValidationError('Journal currency must be KHR or USD.');
  }
  if (!Array.isArray(entry.lines) || entry.lines.length < 2) {
    throw new JournalValidationError('A journal entry requires at least two lines.');
  }

  const lineIds = new Set<string>();
  let debits = 0;
  let credits = 0;
  let functionalDebitsKHR = 0;
  let functionalCreditsKHR = 0;
  for (const line of entry.lines) {
    requireText(line.id, 'Journal line ID');
    requireText(line.accountId, 'Account ID');
    if (lineIds.has(line.id)) {
      throw new JournalValidationError(`Duplicate journal line ID: ${line.id}.`);
    }
    lineIds.add(line.id);
    if (line.currency !== entry.currency) {
      throw new JournalValidationError('All journal lines must use the entry currency; mixed-currency entries are not allowed.');
    }
    if (!Number.isSafeInteger(line.amountMinor) || line.amountMinor <= 0) {
      throw new JournalValidationError('Journal line amounts must be positive safe integers in minor units.');
    }

    const fxFields = [line.fxRateKhrPerUSD, line.fxRateSource, line.fxRateAt];
    if (line.currency === 'KHR') {
      if (fxFields.some((value) => value !== undefined)) {
        throw new JournalValidationError('KHR source lines must not carry FX evidence.');
      }
      if (
        line.functionalAmountKHR !== undefined &&
        (!Number.isSafeInteger(line.functionalAmountKHR) ||
          line.functionalAmountKHR !== line.amountMinor)
      ) {
        throw new JournalValidationError('KHR functional amount must equal the whole-riel source amount.');
      }
    } else {
      if (!Number.isSafeInteger(line.functionalAmountKHR) || (line.functionalAmountKHR ?? 0) <= 0) {
        throw new JournalValidationError('USD source lines require a positive whole-KHR functional amount.');
      }
      requireText(line.fxRateKhrPerUSD, 'USD FX rate');
      requireText(line.fxRateSource, 'USD FX rate source');
      requireText(line.fxRateAt, 'USD FX rate timestamp');
      if (
        !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,9})?(?:Z|[+-]\d{2}:\d{2})$/.test(line.fxRateAt) ||
        Number.isNaN(Date.parse(line.fxRateAt))
      ) {
        throw new JournalValidationError('USD FX rate timestamp must be an ISO date-time with an explicit timezone.');
      }
      const expectedKhr = expectedKhrFromUsdCents(line.amountMinor, line.fxRateKhrPerUSD);
      if (line.functionalAmountKHR !== expectedKhr) {
        throw new JournalValidationError(
          `USD line KHR carrying amount must equal the FX snapshot result (${expectedKhr}).`
        );
      }
    }

    const functionalAmountKHR = line.functionalAmountKHR ?? line.amountMinor;
    if (line.side === 'DEBIT') {
      debits = addSafe(debits, line.amountMinor, 'Journal debit total');
      functionalDebitsKHR = addSafe(functionalDebitsKHR, functionalAmountKHR, 'Journal KHR debit total');
    } else if (line.side === 'CREDIT') {
      credits = addSafe(credits, line.amountMinor, 'Journal credit total');
      functionalCreditsKHR = addSafe(functionalCreditsKHR, functionalAmountKHR, 'Journal KHR credit total');
    } else {
      throw new JournalValidationError('Journal line side must be DEBIT or CREDIT.');
    }
  }
  if (debits !== credits) {
    throw new JournalValidationError(`Journal entry is unbalanced: debits ${debits}, credits ${credits}.`);
  }
  if (functionalDebitsKHR !== functionalCreditsKHR) {
    throw new JournalValidationError(
      `Journal entry is unbalanced in functional KHR: debits ${functionalDebitsKHR}, credits ${functionalCreditsKHR}.`
    );
  }
  if (entry.reversalOfEntryId !== undefined) {
    requireText(entry.reversalOfEntryId, 'Reversed journal entry ID');
    if (entry.reversalOfEntryId === entry.id) {
      throw new JournalValidationError('A journal entry cannot reverse itself.');
    }
  }
}

export function validateJournalPostingSet(
  entries: readonly JournalEntry[],
  identities: readonly JournalPostingIdentity[] = []
): void {
  const entryIds = new Set<string>();
  const idempotency = new Map<string, string>();
  const sourceEvents = new Set<string>();

  for (const identity of identities) {
    requireText(identity.idempotencyKey, 'Existing idempotency key');
    requireText(identity.payloadHash, 'Existing payload hash');
    requireText(identity.entryId, 'Existing journal entry ID');
    if (idempotency.has(identity.idempotencyKey)) {
      throw new JournalValidationError('Existing posting identities contain a duplicate idempotency key.');
    }
    idempotency.set(identity.idempotencyKey, identity.payloadHash);
  }

  for (const entry of entries) {
    validateJournalEntry(entry);
    if (entryIds.has(entry.id)) {
      throw new JournalValidationError(`Duplicate journal entry ID: ${entry.id}.`);
    }
    entryIds.add(entry.id);

    const existingHash = idempotency.get(entry.idempotencyKey);
    if (existingHash !== undefined) {
      if (existingHash !== entry.payloadHash) {
        throw new JournalValidationError('Idempotency key was reused with a different payload.');
      }
      throw new JournalValidationError('This idempotency key has already been posted.');
    }
    idempotency.set(entry.idempotencyKey, entry.payloadHash);

    const sourceKey = `${entry.sourceType}:${entry.sourceId}`;
    if (sourceEvents.has(sourceKey)) {
      throw new JournalValidationError('A source event cannot have more than one original journal posting in this set.');
    }
    sourceEvents.add(sourceKey);
  }

  const byId = new Map(entries.map((entry) => [entry.id, entry]));
  const reversed = new Set<string>();
  for (const reversal of entries) {
    if (!reversal.reversalOfEntryId) continue;
    const original = byId.get(reversal.reversalOfEntryId);
    if (!original) continue; // For persisted originals, call validateJournalReversal with the loaded original and history.
    if (reversed.has(original.id)) {
      throw new JournalValidationError('A journal entry cannot be reversed more than once.');
    }
    validateJournalReversal(original, reversal, entries.filter((candidate) => candidate.id !== reversal.id));
    reversed.add(original.id);
  }
}

export function validateJournalReversal(
  original: JournalEntry,
  reversal: JournalEntry,
  history: readonly JournalEntry[]
): void {
  validateJournalEntry(original);
  validateJournalEntry(reversal);
  if (reversal.reversalOfEntryId !== original.id) {
    throw new JournalValidationError('Reversal must reference the original journal entry.');
  }
  if (original.id === reversal.id || original.currency !== reversal.currency) {
    throw new JournalValidationError('Reversal must be a separate entry in the original currency.');
  }
  if (history.some((entry) => entry.reversalOfEntryId === original.id)) {
    throw new JournalValidationError('This journal entry has already been reversed.');
  }

  const signature = (lines: readonly JournalLine[]) =>
    lines.map((line) => [
      line.accountId,
      line.currency,
      line.side,
      line.amountMinor,
      line.functionalAmountKHR ?? line.amountMinor,
      line.fxRateKhrPerUSD ?? '',
      line.fxRateSource ?? '',
      line.fxRateAt ?? '',
    ].join('|')).sort();
  const expected = signature(original.lines.map((line) => ({
    ...line,
    side: line.side === 'DEBIT' ? 'CREDIT' : 'DEBIT',
  })));
  const actual = signature(reversal.lines);
  if (expected.length !== actual.length || expected.some((value, index) => value !== actual[index])) {
    throw new JournalValidationError('Reversal lines must exactly invert the original accounts, currencies, sides, and amounts.');
  }
}

export function invertJournalLines(
  lines: readonly JournalLine[],
  createId: (line: JournalLine, index: number) => string
): JournalLine[] {
  return lines.map((line, index) => ({
    ...line,
    id: createId(line, index),
    side: line.side === 'DEBIT' ? 'CREDIT' : 'DEBIT',
  }));
}

export function assertSupportedCurrency(value: string): asserts value is AccountingCurrency {
  if (value !== 'KHR' && value !== 'USD') {
    throw new JournalValidationError('Unsupported accounting currency.');
  }
}
