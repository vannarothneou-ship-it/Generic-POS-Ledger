import type { SupabaseRpcError } from './ledgerGateway.ts';

export type LedgerMemberRole = 'OWNER' | 'ACCOUNTANT' | 'OPERATOR' | 'VIEWER';

export interface LedgerEntitySummary {
  id: string;
  name: string;
  functionalCurrency: 'KHR';
  createdAt: string;
  memberRole: LedgerMemberRole;
}

interface SupabaseQueryResult<T> {
  data: T | null;
  error: SupabaseRpcError | null;
}

interface SupabaseQuery<T> extends PromiseLike<SupabaseQueryResult<T>> {
  select(columns: string): SupabaseQuery<T>;
  in(column: string, values: readonly string[]): SupabaseQuery<T>;
  order(column: string, options?: { ascending?: boolean }): SupabaseQuery<T>;
  range(from: number, to: number): SupabaseQuery<T>;
}

export interface AuthenticatedLedgerClient {
  auth: {
    getUser(): Promise<{
      data: { user: { id: string } | null };
      error: SupabaseRpcError | null;
    }>;
  };
  from(table: string): SupabaseQuery<unknown[]>;
  rpc(
    functionName: string,
    args: Record<string, unknown>
  ): Promise<{ data: unknown; error: SupabaseRpcError | null }>;
}

export class LedgerEntityAccessError extends Error {
  constructor(message: string, readonly cause?: unknown) {
    super(message);
    this.name = 'LedgerEntityAccessError';
  }
}

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const MEMBER_ROLES = new Set<LedgerMemberRole>(['OWNER', 'ACCOUNTANT', 'OPERATOR', 'VIEWER']);

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function requireUuid(value: unknown, label: string): string {
  if (typeof value !== 'string' || !UUID_PATTERN.test(value)) {
    throw new LedgerEntityAccessError(`${label} is invalid.`);
  }
  return value;
}

async function requireAuthenticatedUser(client: AuthenticatedLedgerClient): Promise<string> {
  const { data, error } = await client.auth.getUser();
  if (error) {
    throw new LedgerEntityAccessError(`Unable to verify the authenticated user: ${error.message}`, error);
  }
  if (!data.user) {
    throw new LedgerEntityAccessError('Sign in is required to access a ledger entity.');
  }
  return requireUuid(data.user.id, 'Authenticated user ID');
}

/**
 * Lists only memberships and entities visible to the current authenticated
 * Supabase user. RLS is the authorization boundary; callers cannot supply a
 * user ID to widen the result.
 */
export async function listMyLedgerEntities(
  client: AuthenticatedLedgerClient
): Promise<LedgerEntitySummary[]> {
  await requireAuthenticatedUser(client);

  const membershipResult = await client
    .from('ledger_entity_members')
    .select('entity_id, member_role')
    .order('created_at', { ascending: true });

  if (membershipResult.error) {
    throw new LedgerEntityAccessError(
      `Unable to load ledger memberships: ${membershipResult.error.message}`,
      membershipResult.error
    );
  }
  if (!Array.isArray(membershipResult.data)) {
    throw new LedgerEntityAccessError('Ledger membership response was invalid.');
  }
  if (membershipResult.data.length === 0) return [];

  const memberships = membershipResult.data.map((value) => {
    if (!isRecord(value)) throw new LedgerEntityAccessError('Ledger membership record was invalid.');
    const entityId = requireUuid(value.entity_id, 'Ledger membership entity ID');
    if (typeof value.member_role !== 'string' || !MEMBER_ROLES.has(value.member_role as LedgerMemberRole)) {
      throw new LedgerEntityAccessError('Ledger membership role was invalid.');
    }
    return { entityId, memberRole: value.member_role as LedgerMemberRole };
  });

  const entityIds = [...new Set(memberships.map((membership) => membership.entityId))];
  const entityResult = await client
    .from('ledger_entities')
    .select('id, name, functional_currency, created_at')
    .in('id', entityIds)
    .order('created_at', { ascending: true });

  if (entityResult.error) {
    throw new LedgerEntityAccessError(
      `Unable to load ledger entities: ${entityResult.error.message}`,
      entityResult.error
    );
  }
  if (!Array.isArray(entityResult.data)) {
    throw new LedgerEntityAccessError('Ledger entity response was invalid.');
  }

  const entities = new Map<string, Omit<LedgerEntitySummary, 'memberRole'>>();
  for (const value of entityResult.data) {
    if (!isRecord(value)) throw new LedgerEntityAccessError('Ledger entity record was invalid.');
    const id = requireUuid(value.id, 'Ledger entity ID');
    if (
      typeof value.name !== 'string' ||
      value.name.trim().length === 0 ||
      value.name.length > 160 ||
      value.functional_currency !== 'KHR' ||
      typeof value.created_at !== 'string' ||
      Number.isNaN(Date.parse(value.created_at))
    ) {
      throw new LedgerEntityAccessError('Ledger entity details were invalid.');
    }
    entities.set(id, {
      id,
      name: value.name,
      functionalCurrency: 'KHR',
      createdAt: value.created_at,
    });
  }

  return memberships.map((membership) => {
    const entity = entities.get(membership.entityId);
    if (!entity) {
      throw new LedgerEntityAccessError('A ledger membership references an entity that could not be loaded.');
    }
    return { ...entity, memberRole: membership.memberRole };
  });
}

/**
 * Creates an entity using the existing security-definer RPC. The function
 * assigns the authenticated creator OWNER membership atomically. A read-back
 * through RLS confirms that the new entity is visible to the current user.
 */
export async function createMyLedgerEntity(
  client: AuthenticatedLedgerClient,
  name: string
): Promise<LedgerEntitySummary> {
  await requireAuthenticatedUser(client);
  if (typeof name !== 'string' || name.trim().length < 1 || name.trim().length > 160) {
    throw new LedgerEntityAccessError('Entity name must contain 1 to 160 characters.');
  }

  const { data, error } = await client.rpc('ledger_create_entity', {
    p_name: name.trim(),
  });
  if (error) {
    throw new LedgerEntityAccessError(`Unable to create ledger entity: ${error.message}`, error);
  }
  const createdId = requireUuid(data, 'Created ledger entity ID');

  const entities = await listMyLedgerEntities(client);
  const created = entities.find((entity) => entity.id === createdId);
  if (!created || created.memberRole !== 'OWNER') {
    throw new LedgerEntityAccessError(
      'The new ledger entity was created but could not be verified through the authenticated membership view.'
    );
  }
  return created;
}

/** Keeps a selected ID only while it remains in the caller's RLS-filtered list. */
export function resolveMyLedgerEntity(
  entities: readonly LedgerEntitySummary[],
  selectedEntityId: string | null | undefined
): LedgerEntitySummary | null {
  if (!selectedEntityId || !UUID_PATTERN.test(selectedEntityId)) return null;
  return entities.find((entity) => entity.id === selectedEntityId) ?? null;
}


export interface LedgerSourceReference {
  sourceType: string;
  sourceId: string;
}

/**
 * Reads source identities for one currently accessible entity. Every page is
 * scoped by entity_id and remains subject to the database's membership RLS.
 * No journal amounts, account mappings, or posting operations are requested.
 */
export async function listMyLedgerSourceReferences(
  client: AuthenticatedLedgerClient,
  entityId: string,
): Promise<LedgerSourceReference[]> {
  await requireAuthenticatedUser(client);
  requireUuid(entityId, 'Ledger entity ID');

  const memberships = await listMyLedgerEntities(client);
  if (!resolveMyLedgerEntity(memberships, entityId)) {
    throw new LedgerEntityAccessError('The selected ledger entity is not in the current user membership list.');
  }

  const pageSize = 500;
  const references: LedgerSourceReference[] = [];
  for (let offset = 0; ; offset += pageSize) {
    const result = await client
      .from('ledger_journal_entries')
      .select('source_type, source_id')
      .in('entity_id', [entityId])
      .order('id', { ascending: true })
      .range(offset, offset + pageSize - 1);

    if (result.error) {
      throw new LedgerEntityAccessError(
        `Unable to load ledger source identities: ${result.error.message}`,
        result.error
      );
    }
    if (!Array.isArray(result.data)) {
      throw new LedgerEntityAccessError('Ledger source identity response was invalid.');
    }

    for (const value of result.data) {
      if (
        !isRecord(value) ||
        typeof value.source_type !== 'string' ||
        value.source_type.trim().length === 0 ||
        typeof value.source_id !== 'string' ||
        value.source_id.trim().length === 0
      ) {
        throw new LedgerEntityAccessError('A ledger source identity record was invalid.');
      }
      references.push({
        sourceType: value.source_type.trim(),
        sourceId: value.source_id.trim(),
      });
    }

    if (result.data.length < pageSize) break;
  }

  return references;
}
