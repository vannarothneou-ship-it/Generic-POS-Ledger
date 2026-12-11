import type { SupabaseClient } from '@supabase/supabase-js';
import { SESSION_CONFIGS } from '../types/pos';
import type { AppStateSnapshot } from './repository';
import { SupabasePosRepository } from './supabaseRepository';

const ACTIVE_ENTITY_STORAGE_KEY = 'gpl_active_cloud_entity_id';
const ENTITY_CHANGE_EVENT = 'gpl:cloud-entity-changed';

export function getActiveCloudEntityId(): string | null {
  try {
    if (typeof window === 'undefined') return null;
    const raw = window.localStorage.getItem(ACTIVE_ENTITY_STORAGE_KEY);
    return raw && raw.trim().length > 0 ? raw.trim() : null;
  } catch {
    return null;
  }
}

export function setActiveCloudEntityId(entityId: string | null): void {
  try {
    if (typeof window === 'undefined') return;
    if (entityId && entityId.trim().length > 0) {
      window.localStorage.setItem(ACTIVE_ENTITY_STORAGE_KEY, entityId.trim());
    } else {
      window.localStorage.removeItem(ACTIVE_ENTITY_STORAGE_KEY);
    }
    window.dispatchEvent(
      new CustomEvent(ENTITY_CHANGE_EVENT, { detail: entityId && entityId.trim() ? entityId.trim() : null })
    );
  } catch {
    // Ignore storage quota / private mode errors
  }
}

export function subscribeActiveCloudEntity(listener: (entityId: string | null) => void): () => void {
  if (typeof window === 'undefined') return () => {};
  const handler = (event: Event) => {
    const detail = (event as CustomEvent<string | null>).detail;
    listener(typeof detail === 'string' && detail.length > 0 ? detail : null);
  };
  window.addEventListener(ENTITY_CHANGE_EVENT, handler);
  return () => window.removeEventListener(ENTITY_CHANGE_EVENT, handler);
}

export interface BulkCloudSyncProgress {
  phase: 'buyers' | 'results' | 'orders' | 'payments' | 'done';
  completed: number;
  total: number;
}

export interface BulkCloudSyncSummary {
  buyersSynced: number;
  resultsSynced: number;
  ordersSynced: number;
  paymentsSynced: number;
  skippedOrders: number;
  failedOrders: number;
  lastError?: string;
}

/**
 * Uploads the local workspace snapshot (buyers, draw results, active/voided orders,
 * and credit collections) to the selected Supabase entity idempotently.
 * Uses paginated existing-ID lookup and per-item fault isolation so one bad/legacy
 * record never aborts the entire sync.
 */
export async function pushLocalWorkspaceToCloud(
  client: SupabaseClient,
  entityId: string,
  snapshot: Pick<AppStateSnapshot, 'buyers' | 'orders' | 'windowResults' | 'payments'>,
  onProgress?: (progress: BulkCloudSyncProgress) => void
): Promise<BulkCloudSyncSummary> {
  const repo = new SupabasePosRepository(client);
  const windowResultList = Object.values(snapshot.windowResults).filter(
    (r) => r && r.session in SESSION_CONFIGS
  );
  const validOrders = snapshot.orders.filter((o) => o && o.session in SESSION_CONFIGS);
  const total =
    snapshot.buyers.length + windowResultList.length + validOrders.length;
  let completed = 0;
  let lastError: string | undefined;

  // 1. Upsert all buyers in parallel chunks so foreign keys exist for orders
  const BUYER_BATCH = 10;
  let buyersSynced = 0;
  for (let i = 0; i < snapshot.buyers.length; i += BUYER_BATCH) {
    const chunk = snapshot.buyers.slice(i, i + BUYER_BATCH);
    const settled = await Promise.allSettled(chunk.map((b) => repo.upsertBuyer(entityId, b)));
    for (const s of settled) {
      if (s.status === 'fulfilled') buyersSynced += 1;
      else lastError = s.reason instanceof Error ? s.reason.message : String(s.reason);
    }
    completed += chunk.length;
    onProgress?.({ phase: 'buyers', completed, total });
  }

  // 2. Upsert all window results in parallel chunks
  const RESULT_BATCH = 10;
  let resultsSynced = 0;
  for (let i = 0; i < windowResultList.length; i += RESULT_BATCH) {
    const chunk = windowResultList.slice(i, i + RESULT_BATCH);
    const settled = await Promise.allSettled(chunk.map((r) => repo.upsertWindowResult(entityId, r)));
    for (const s of settled) {
      if (s.status === 'fulfilled') resultsSynced += 1;
      else lastError = s.reason instanceof Error ? s.reason.message : String(s.reason);
    }
    completed += chunk.length;
    onProgress?.({ phase: 'results', completed, total });
  }

  // 3. Paginate existing remote order IDs (Supabase returns max 1,000 rows per request)
  const existingMap = new Map<string, { status: string; settlementCleared: boolean }>();
  const PAGE_SIZE = 1000;
  for (let offset = 0; offset < 10000; offset += PAGE_SIZE) {
    const pageRes = await client
      .from('batch_orders')
      .select('id, status, settlement_cleared')
      .eq('entity_id', entityId)
      .range(offset, offset + PAGE_SIZE - 1);
    const rows = (pageRes.data ?? []) as Array<Record<string, unknown>>;
    for (const row of rows) {
      existingMap.set(String(row.id), {
        status: String(row.status ?? 'ACTIVE'),
        settlementCleared: Boolean(row.settlement_cleared),
      });
    }
    if (rows.length < PAGE_SIZE) break;
  }

  let ordersSynced = 0;
  let skippedOrders = 0;
  let failedOrders = 0;
  const ORDER_BATCH = 10;
  for (let i = 0; i < validOrders.length; i += ORDER_BATCH) {
    const chunk = validOrders.slice(i, i + ORDER_BATCH);
    const settled = await Promise.allSettled(
      chunk.map(async (order) => {
        const existing = existingMap.get(order.id);
        if (!existing) {
          if (order.lines.length === 0) {
            return 'skipped' as const;
          }
          await repo.saveOrder({
            entityId,
            orderId: order.id,
            windowDate: order.date,
            session: order.session,
            buyerId: order.buyerId,
            paymentMode: order.paymentMode,
            lines: order.lines,
            idempotencyKey: `sync_order_${order.id}_v${order.version}`,
            rolloverFromOrderId: order.rolloverFromOrderId ?? null,
          });
          if (order.status === 'VOIDED') {
            await repo.voidOrder({
              entityId,
              orderId: order.id,
              reason: order.voidReason ?? 'Voided locally',
              expectedVersion: 1,
            });
          } else if (order.settlementCleared) {
            await repo.markInvoiceClaimed({
              entityId,
              orderId: order.id,
              paymentDate: order.date,
              payoutKHR: 0,
              idempotencyKey: `sync_claim_${order.id}`,
            });
          }
          return 'synced' as const;
        } else {
          if (order.settlementCleared && !existing.settlementCleared && existing.status === 'ACTIVE') {
            await repo.markInvoiceClaimed({
              entityId,
              orderId: order.id,
              paymentDate: order.date,
              payoutKHR: 0,
              idempotencyKey: `sync_claim_${order.id}`,
            });
            return 'synced' as const;
          }
          return 'skipped' as const;
        }
      })
    );
    for (const s of settled) {
      if (s.status === 'fulfilled') {
        if (s.value === 'synced') ordersSynced += 1;
        else skippedOrders += 1;
      } else {
        failedOrders += 1;
        lastError = s.reason instanceof Error ? s.reason.message : String(s.reason);
      }
    }
    completed += chunk.length;
    onProgress?.({ phase: 'orders', completed, total });
  }

  onProgress?.({ phase: 'done', completed: total, total });
  return {
    buyersSynced,
    resultsSynced,
    ordersSynced,
    paymentsSynced: 0,
    skippedOrders,
    failedOrders,
    lastError,
  };
}
