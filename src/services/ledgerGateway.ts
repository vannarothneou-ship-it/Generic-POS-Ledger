import type { JournalEntry } from '../types/accounting.ts';
import {
  JournalValidationError,
  validateJournalEntry,
  validateJournalPostingSet,
  validateJournalReversal,
} from '../utils/journal.ts';

export type LedgerGatewayMode = 'disabled' | 'local' | 'supabase';

export interface LedgerGatewayResult {
  entryId: string;
  replayed: boolean | null;
}

export interface LedgerGateway {
  postJournal(entityId: string, entry: JournalEntry): Promise<LedgerGatewayResult>;
}

export interface StorageLike {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
}

export interface SupabaseRpcError {
  message: string;
  code?: string;
}

export interface SupabaseRpcClient {
  rpc(
    functionName: string,
    args: Record<string, unknown>
  ): Promise<{ data: unknown; error: SupabaseRpcError | null }>;
}

export class LedgerGatewayError extends Error {
  constructor(message: string, readonly cause?: unknown) {
    super(message);
    this.name = 'LedgerGatewayError';
  }
}

export const LOCAL_LEDGER_STORAGE_KEY = 'generic_pos_ledger_journals_v1';

interface StoredLedgerEntry {
  entityId: string;
  entry: JournalEntry;
}

interface LocalLedgerEnvelope {
  version: 1;
  entries: StoredLedgerEntry[];
}

function requireEntityId(entityId: string): void {
  if (typeof entityId !== 'string' || entityId.trim().length === 0) {
    throw new LedgerGatewayError('A ledger entity ID is required.');
  }
}

function readLocalEnvelope(storage: StorageLike): LocalLedgerEnvelope {
  const raw = storage.getItem(LOCAL_LEDGER_STORAGE_KEY);
  if (raw === null) return { version: 1, entries: [] };

  try {
    const parsed: unknown = JSON.parse(raw);
    if (
      typeof parsed !== 'object' ||
      parsed === null ||
      (parsed as LocalLedgerEnvelope).version !== 1 ||
      !Array.isArray((parsed as LocalLedgerEnvelope).entries)
    ) {
      throw new Error('Unsupported local ledger envelope.');
    }
    return parsed as LocalLedgerEnvelope;
  } catch (error) {
    throw new LedgerGatewayError(
      'Local ledger data is unreadable. Existing data was left untouched.',
      error
    );
  }
}

/**
 * Browser-local shadow/test gateway only. It is not a multi-user ledger
 * authority and deliberately does not claim cross-tab transactional safety.
 */
export class LocalLedgerGateway implements LedgerGateway {
  constructor(private readonly storage: StorageLike) {}

  async postJournal(entityId: string, entry: JournalEntry): Promise<LedgerGatewayResult> {
    requireEntityId(entityId);
    validateJournalEntry(entry);

    const envelope = readLocalEnvelope(this.storage);
    const scoped = envelope.entries.filter((record) => record.entityId === entityId);
    const existing = scoped.find(
      (record) => record.entry.idempotencyKey === entry.idempotencyKey
    );

    if (existing) {
      if (existing.entry.payloadHash !== entry.payloadHash) {
        throw new LedgerGatewayError('Idempotency key was reused with a different payload.');
      }
      return { entryId: existing.entry.id, replayed: true };
    }

    if (entry.reversalOfEntryId) {
      const original = scoped.find((record) => record.entry.id === entry.reversalOfEntryId)?.entry;
      if (!original) {
        throw new LedgerGatewayError('The original journal entry for this reversal was not found.');
      }
      validateJournalReversal(original, entry, scoped.map((record) => record.entry));
    }

    try {
      validateJournalPostingSet(
        [...scoped.map((record) => record.entry), entry]
      );
    } catch (error) {
      if (error instanceof JournalValidationError) {
        throw new LedgerGatewayError(error.message, error);
      }
      throw error;
    }

    const next: LocalLedgerEnvelope = {
      version: 1,
      entries: [...envelope.entries, { entityId, entry }],
    };

    try {
      this.storage.setItem(LOCAL_LEDGER_STORAGE_KEY, JSON.stringify(next));
    } catch (error) {
      throw new LedgerGatewayError('Unable to persist the local ledger entry.', error);
    }

    return { entryId: entry.id, replayed: false };
  }

  async listEntries(entityId: string): Promise<JournalEntry[]> {
    requireEntityId(entityId);
    return readLocalEnvelope(this.storage).entries
      .filter((record) => record.entityId === entityId)
      .map((record) => record.entry);
  }
}

/**
 * Thin adapter over an already-authenticated Supabase client. The canonical
 * database schema stores every journal in whole KHR and keeps source currency
 * as line metadata. This adapter therefore fails closed for the older USD
 * journal shape until explicit FX evidence is represented in JournalEntry.
 */
export class SupabaseLedgerGateway implements LedgerGateway {
  constructor(private readonly client: SupabaseRpcClient) {}

  async postJournal(entityId: string, entry: JournalEntry): Promise<LedgerGatewayResult> {
    requireEntityId(entityId);
    validateJournalEntry(entry);

    if (entry.currency !== 'KHR' || entry.lines.some((line) => line.currency !== 'KHR')) {
      throw new LedgerGatewayError(
        'Supabase posting currently accepts KHR-functional entries only. USD source postings require explicit FX rate, source, timestamp, and KHR carrying amounts.'
      );
    }
    if (entry.id.length > 64) {
      throw new LedgerGatewayError('Journal entry ID must be 64 characters or fewer for the database entry number.');
    }

    const lines = entry.lines.map((line) => ({
      account_id: line.accountId,
      debit_khr: line.side === 'DEBIT' ? line.amountMinor : 0,
      credit_khr: line.side === 'CREDIT' ? line.amountMinor : 0,
      source_currency: 'KHR',
      source_amount_minor: line.amountMinor,
      memo: line.description ?? '',
    }));

    const { data, error } = await this.client.rpc('ledger_post_journal', {
      p_entity_id: entityId,
      p_entry_number: entry.id,
      p_posting_date: entry.effectiveDate,
      p_source_type: entry.sourceType,
      p_source_id: entry.sourceId,
      p_event_key: entry.reversalOfEntryId ? 'REVERSAL' : 'POST',
      p_idempotency_key: entry.idempotencyKey,
      p_request_fingerprint: entry.payloadHash,
      p_description: '',
      p_lines: lines,
      p_reversal_of_entry_id: entry.reversalOfEntryId ?? null,
    });

    if (error) {
      throw new LedgerGatewayError(`Supabase ledger posting failed: ${error.message}`, error);
    }
    if (typeof data !== 'string' || data.trim().length === 0) {
      throw new LedgerGatewayError('Supabase ledger posting returned no journal entry ID.');
    }

    // The RPC returns the journal UUID but does not disclose whether it was a replay.\n    return { entryId: data, replayed: null };
  }
}

export function resolveLedgerGatewayMode(value: string | undefined): LedgerGatewayMode {
  if (value === 'local' || value === 'supabase') return value;
  return 'disabled';
}

export function createLedgerGateway(
  mode: LedgerGatewayMode,
  dependencies: {
    localStorage?: StorageLike;
    supabaseClient?: SupabaseRpcClient;
  } = {}
): LedgerGateway | null {
  if (mode === 'disabled') return null;
  if (mode === 'local') {
    if (!dependencies.localStorage) {
      throw new LedgerGatewayError('Local ledger storage was not provided.');
    }
    return new LocalLedgerGateway(dependencies.localStorage);
  }
  if (!dependencies.supabaseClient) {
    throw new LedgerGatewayError('An authenticated Supabase RPC client was not provided.');
  }
  return new SupabaseLedgerGateway(dependencies.supabaseClient);
}
