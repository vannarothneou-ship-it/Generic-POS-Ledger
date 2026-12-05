import assert from 'node:assert/strict';
import test from 'node:test';
import {
  createMyLedgerEntity,
  LedgerEntityAccessError,
  listMyLedgerEntities,
  listMyLedgerSourceReferences,
  resolveMyLedgerEntity,
  type AuthenticatedLedgerClient,
} from '../src/services/ledgerEntityAccess.ts';

const USER_ID = '11111111-1111-4111-8111-111111111111';
const ENTITY_ID = '22222222-2222-4222-8222-222222222222';
const OTHER_ENTITY_ID = '33333333-3333-4333-8333-333333333333';
const CREATED_AT = '2026-12-05T10:00:00.000Z';

function queryResult(data: unknown[], error: { message: string } | null = null) {
  return Object.assign(Promise.resolve({ data, error }), {
    select: () => queryResult(data, error),
    in: () => queryResult(data, error),
    order: () => queryResult(data, error),
    range: () => queryResult(data, error),
  });
}

function client(options: {
  userId?: string | null;
  memberships?: unknown[];
  entities?: unknown[];
  membershipError?: { message: string } | null;
  entityError?: { message: string } | null;
  rpcData?: unknown;
  rpcError?: { message: string } | null;
  journalRows?: unknown[];
  journalError?: { message: string } | null;
} = {}): AuthenticatedLedgerClient {
  const memberships = options.memberships ?? [{ entity_id: ENTITY_ID, member_role: 'OWNER' }];
  const entities = options.entities ?? [{
    id: ENTITY_ID,
    name: 'Main ledger',
    functional_currency: 'KHR',
    created_at: CREATED_AT,
  }];
  return {
    auth: {
      getUser: async () => ({
        data: { user: options.userId === null ? null : { id: options.userId ?? USER_ID } },
        error: null,
      }),
    },
    from: (table: string) => {
      if (table === 'ledger_entity_members') return queryResult(memberships, options.membershipError ?? null);
      if (table === 'ledger_entities') return queryResult(entities, options.entityError ?? null);
      if (table === 'ledger_journal_entries') return queryResult(options.journalRows ?? [], options.journalError ?? null);
      throw new Error(`Unexpected table ${table}`);
    },
    rpc: async () => ({ data: options.rpcData ?? ENTITY_ID, error: options.rpcError ?? null }),
  };
}

test('lists only the entities returned by the authenticated RLS membership query', async () => {
  const entities = await listMyLedgerEntities(client({
    memberships: [
      { entity_id: ENTITY_ID, member_role: 'OWNER' },
      { entity_id: OTHER_ENTITY_ID, member_role: 'VIEWER' },
    ],
    entities: [
      { id: ENTITY_ID, name: 'Primary', functional_currency: 'KHR', created_at: CREATED_AT },
      { id: OTHER_ENTITY_ID, name: 'Read only', functional_currency: 'KHR', created_at: CREATED_AT },
    ],
  }));
  assert.deepEqual(entities.map((entity) => [entity.id, entity.memberRole]), [
    [ENTITY_ID, 'OWNER'],
    [OTHER_ENTITY_ID, 'VIEWER'],
  ]);
});

test('requires a verified authenticated user and valid user UUID', async () => {
  await assert.rejects(listMyLedgerEntities(client({ userId: null })), LedgerEntityAccessError);
  await assert.rejects(listMyLedgerEntities(client({ userId: 'not-a-uuid' })), /Authenticated user ID is invalid/);
});

test('returns an empty list without querying entity details when there are no memberships', async () => {
  assert.deepEqual(await listMyLedgerEntities(client({ memberships: [] })), []);
});

test('fails closed on malformed membership, entity, and query error responses', async () => {
  await assert.rejects(listMyLedgerEntities(client({ memberships: [{ entity_id: 'bad', member_role: 'OWNER' }] })), /entity ID is invalid/);
  await assert.rejects(listMyLedgerEntities(client({ memberships: [{ entity_id: ENTITY_ID, member_role: 'ADMIN' }] })), /role was invalid/);
  await assert.rejects(listMyLedgerEntities(client({ entityError: { message: 'RLS denied' } })), /RLS denied/);
  await assert.rejects(listMyLedgerEntities(client({ entities: [] })), /could not be loaded/);
});

test('creates an entity via the authenticated RPC and verifies OWNER membership by read-back', async () => {
  const created = await createMyLedgerEntity(client({ rpcData: ENTITY_ID }), '  New ledger  ');
  assert.equal(created.id, ENTITY_ID);
  assert.equal(created.name, 'Main ledger');
  assert.equal(created.memberRole, 'OWNER');
});

test('rejects invalid names, RPC errors, and unverified entity creation', async () => {
  await assert.rejects(createMyLedgerEntity(client(), '   '), /1 to 160 characters/);
  await assert.rejects(createMyLedgerEntity(client({ rpcError: { message: 'permission denied' } }), 'Ledger'), /permission denied/);
  await assert.rejects(createMyLedgerEntity(client({ rpcData: 'invalid' }), 'Ledger'), /Created ledger entity ID is invalid/);
  await assert.rejects(
    createMyLedgerEntity(client({
      rpcData: OTHER_ENTITY_ID,
      memberships: [{ entity_id: ENTITY_ID, member_role: 'OWNER' }],
    }), 'Ledger'),
    /could not be verified/
  );
});

test('selected entity is retained only while present in the current membership list', async () => {
  const entities = await listMyLedgerEntities(client());
  assert.equal(resolveMyLedgerEntity(entities, ENTITY_ID)?.id, ENTITY_ID);
  assert.equal(resolveMyLedgerEntity(entities, OTHER_ENTITY_ID), null);
  assert.equal(resolveMyLedgerEntity(entities, 'invalid'), null);
  assert.equal(resolveMyLedgerEntity(entities, null), null);
});


test('reads only source identities for an entity in the current membership list', async () => {
  const refs = await listMyLedgerSourceReferences(client({
    journalRows: [
      { source_type: 'POS_ORDER', source_id: 'order-1' },
      { source_type: 'POS_PAYMENT', source_id: 'payment-1' },
    ],
  }), ENTITY_ID);
  assert.deepEqual(refs, [
    { sourceType: 'POS_ORDER', sourceId: 'order-1' },
    { sourceType: 'POS_PAYMENT', sourceId: 'payment-1' },
  ]);
});

test('rejects an entity outside the current membership list before querying journals', async () => {
  let journalQueryCalled = false;
  const base = client();
  const guarded = {
    ...base,
    from: (table: string) => {
      if (table === 'ledger_journal_entries') journalQueryCalled = true;
      return base.from(table);
    },
  } satisfies AuthenticatedLedgerClient;
  await assert.rejects(listMyLedgerSourceReferences(guarded, OTHER_ENTITY_ID), /not in the current user membership list/);
  assert.equal(journalQueryCalled, false);
});

test('fails closed on malformed journal source identities and RLS/query errors', async () => {
  await assert.rejects(
    listMyLedgerSourceReferences(client({ journalRows: [{ source_type: 'POS_ORDER', source_id: '' }] }), ENTITY_ID),
    /source identity record was invalid/
  );
  await assert.rejects(
    listMyLedgerSourceReferences(client({ journalError: { message: 'RLS denied' } }), ENTITY_ID),
    /RLS denied/
  );
});


test('paginates more than 500 ledger source identities without truncation', async () => {
  const rows = Array.from({ length: 501 }, (_, index) => ({
    source_type: 'POS_ORDER',
    source_id: `order-${String(index).padStart(4, '0')}`,
  }));
  const pagedQuery = (data: unknown[], error: { message: string } | null = null) =>
    Object.assign(Promise.resolve({ data, error }), {
      select: () => pagedQuery(data, error),
      in: () => pagedQuery(data, error),
      order: () => pagedQuery(data, error),
      range: (from: number, to: number) => pagedQuery(data.slice(from, to + 1), error),
    });
  const base = client();
  const pagedClient: AuthenticatedLedgerClient = {
    ...base,
    from: (table: string) => table === 'ledger_journal_entries'
      ? pagedQuery(rows)
      : base.from(table),
  };

  const result = await listMyLedgerSourceReferences(pagedClient, ENTITY_ID);
  assert.equal(result.length, 501);
  assert.equal(result[0].sourceId, 'order-0000');
  assert.equal(result[500].sourceId, 'order-0500');
});
