import assert from 'node:assert/strict';
import test from 'node:test';
import {
  createMyLedgerEntity,
  LedgerEntityAccessError,
  listMyLedgerEntities,
  resolveMyLedgerEntity,
  type AuthenticatedLedgerClient,
} from '../src/services/ledgerEntityAccess.ts';

const USER_ID = '11111111-1111-4111-8111-111111111111';
const ENTITY_ID = '22222222-2222-4222-8222-222222222222';
const OTHER_ENTITY_ID = '33333333-3333-4333-8333-333333333333';
const CREATED_AT = '2026-12-05T10:00:00.000Z';

function queryResult(data: unknown[], error: { message: string } | null = null) {
  const result = {
    select: () => result,
    in: () => result,
    order: () => result,
    then: (resolve: (value: { data: unknown[]; error: { message: string } | null }) => unknown, reject?: (reason: unknown) => unknown) =>
      Promise.resolve({ data, error }).then(resolve, reject),
  };
  return result;
}

function client(options: {
  userId?: string | null;
  memberships?: unknown[];
  entities?: unknown[];
  membershipError?: { message: string } | null;
  entityError?: { message: string } | null;
  rpcData?: unknown;
  rpcError?: { message: string } | null;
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
