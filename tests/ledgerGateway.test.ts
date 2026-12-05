import test from 'node:test';
import assert from 'node:assert/strict';

import type { JournalEntry } from '../src/types/accounting.ts';
import {
  createLedgerGateway,
  LedgerGatewayError,
  LocalLedgerGateway,
  LOCAL_LEDGER_STORAGE_KEY,
  resolveLedgerGatewayMode,
  SupabaseLedgerGateway,
  type StorageLike,
  type SupabaseRpcClient,
} from '../src/services/ledgerGateway.ts';

class MemoryStorage implements StorageLike {
  private values = new Map<string, string>();
  getItem(key: string): string | null {
    return this.values.get(key) ?? null;
  }
  setItem(key: string, value: string): void {
    this.values.set(key, value);
  }
}

function entry(overrides: Partial<JournalEntry> = {}): JournalEntry {
  return {
    id: 'journal-001',
    effectiveDate: '2026-12-05',
    postedAt: '2026-12-05T10:00:00.000Z',
    currency: 'KHR',
    sourceType: 'ORDER',
    sourceId: 'order-001',
    idempotencyKey: 'order:order-001:post',
    payloadHash: 'fingerprint-001',
    lines: [
      { id: 'line-debit', accountId: 'cash', side: 'DEBIT', amountMinor: 2500, currency: 'KHR' },
      { id: 'line-credit', accountId: 'sales', side: 'CREDIT', amountMinor: 2500, currency: 'KHR' },
    ],
    ...overrides,
  };
}

test('local gateway persists a balanced entry and returns the original on an identical retry', async () => {
  const storage = new MemoryStorage();
  const gateway = new LocalLedgerGateway(storage);

  assert.deepEqual(await gateway.postJournal('entity-a', entry()), {
    entryId: 'journal-001',
    replayed: false,
  });
  assert.deepEqual(await gateway.postJournal('entity-a', entry()), {
    entryId: 'journal-001',
    replayed: true,
  });
  assert.equal((await gateway.listEntries('entity-a')).length, 1);
  assert.equal(storage.getItem(LOCAL_LEDGER_STORAGE_KEY) !== null, true);
});

test('local gateway rejects changed payload reuse and leaves the stored journal unchanged', async () => {
  const storage = new MemoryStorage();
  const gateway = new LocalLedgerGateway(storage);
  await gateway.postJournal('entity-a', entry());

  await assert.rejects(
    gateway.postJournal('entity-a', entry({ payloadHash: 'different-fingerprint' })),
    /different payload/
  );
  assert.equal((await gateway.listEntries('entity-a')).length, 1);
});

test('local gateway isolates entities and fails closed for invalid journal entries', async () => {
  const storage = new MemoryStorage();
  const gateway = new LocalLedgerGateway(storage);
  await gateway.postJournal('entity-a', entry());

  assert.equal((await gateway.listEntries('entity-b')).length, 0);
  await assert.rejects(
    gateway.postJournal('entity-a', entry({
      id: 'journal-bad',
      idempotencyKey: 'bad-entry',
      lines: [entry().lines[0], { ...entry().lines[1], amountMinor: 2499 }],
    })),
    /unbalanced/
  );
  assert.equal((await gateway.listEntries('entity-a')).length, 1);
});

test('Supabase gateway maps KHR journal lines to the transactional RPC', async () => {
  let calledFunction = '';
  let calledArgs: Record<string, unknown> = {};
  const client: SupabaseRpcClient = {
    async rpc(functionName, args) {
      calledFunction = functionName;
      calledArgs = args;
      return { data: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', error: null };
    },
  };
  const gateway = new SupabaseLedgerGateway(client);
  const result = await gateway.postJournal('entity-uuid', entry());

  assert.equal(calledFunction, 'ledger_post_journal');
  assert.equal(calledArgs.p_entity_id, 'entity-uuid');
  assert.equal(calledArgs.p_entry_number, 'journal-001');
  assert.equal(calledArgs.p_posting_date, '2026-12-05');
  assert.equal(calledArgs.p_idempotency_key, 'order:order-001:post');
  assert.deepEqual(calledArgs.p_lines, [
    {
      account_id: 'cash',
      debit_khr: 2500,
      credit_khr: 0,
      source_currency: 'KHR',
      source_amount_minor: 2500,
      memo: '',
    },
    {
      account_id: 'sales',
      debit_khr: 0,
      credit_khr: 2500,
      source_currency: 'KHR',
      source_amount_minor: 2500,
      memo: '',
    },
  ]);
  assert.deepEqual(result, {
    entryId: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
    replayed: null,
  });
});

test('Supabase gateway rejects USD entries until FX evidence is part of the domain model', async () => {
  let rpcCalled = false;
  const client: SupabaseRpcClient = {
    async rpc() {
      rpcCalled = true;
      return { data: null, error: null };
    },
  };
  const gateway = new SupabaseLedgerGateway(client);
  const usdEntry = entry({
    currency: 'USD',
    lines: entry().lines.map((line) => ({ ...line, currency: 'USD' as const })),
  });

  await assert.rejects(gateway.postJournal('entity-uuid', usdEntry), /KHR-functional entries only/);
  assert.equal(rpcCalled, false);
});

test('Supabase gateway surfaces RPC failures and rejects missing journal IDs', async () => {
  const failing = new SupabaseLedgerGateway({
    async rpc() {
      return { data: null, error: { message: 'permission denied', code: '42501' } };
    },
  });
  await assert.rejects(failing.postJournal('entity-uuid', entry()), /permission denied/);

  const empty = new SupabaseLedgerGateway({
    async rpc() {
      return { data: null, error: null };
    },
  });
  await assert.rejects(empty.postJournal('entity-uuid', entry()), /no journal entry ID/);
});

test('feature flag defaults off and gateway construction requires its selected dependency', () => {
  assert.equal(resolveLedgerGatewayMode(undefined), 'disabled');
  assert.equal(resolveLedgerGatewayMode('unknown'), 'disabled');
  assert.equal(resolveLedgerGatewayMode('local'), 'local');
  assert.equal(resolveLedgerGatewayMode('supabase'), 'supabase');
  assert.equal(createLedgerGateway('disabled'), null);
  assert.throws(() => createLedgerGateway('local'), LedgerGatewayError);
  assert.throws(() => createLedgerGateway('supabase'), LedgerGatewayError);
});
