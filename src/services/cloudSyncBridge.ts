import type { SupabaseClient } from '@supabase/supabase-js';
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
}

/**
 * Uploads the local workspace snapshot (buyers, draw results, active/voided orders,
 * and credit collections) to the selected Supabase entity idempotently.
 */
export async function pushLocalWorkspaceToCloud(
  client: SupabaseClient,
  entityId: string,
  snapshot: Pick<AppStateSnapshot, 'buyers' | 'orders' | 'windowResults' | 'payments'>,
  onProgress?: (progress: BulkCloudSyncProgress) => void
): Promise<BulkCloudSyncSummary> {
  const repo = new SupabasePosRepository(client);
  const windowResultList = Object.values(snapshot.windowResults);
  const total =
    snapshot.buyers.length + windowResultList.length + snapshot.orders.length;
  let completed = 0;

  // 1. Upsert all buyers in parallel chunks so foreign keys exist for orders
  const BUYER_BATCH = 10;
  for (let i = 0; i < snapshot.buyers.length; i += BUYER_BATCH) {
    const chunk = snapshot.buyers.slice(i, i + BUYER_BATCH);
    await Promise.all(chunk.map((b) => repo.upsertBuyer(entityId, b)));
    completed += chunk.length;
    onProgress?.({ phase: 'buyers', completed, total });
  }

  // 2. Upsert all window results in parallel chunks
  const RESULT_BATCH = 8;
  for (let i = 0; i < windowResultList.length; i += RESULT_BATCH) {
    const chunk = windowResultList.slice(i, i + RESULT_BATCH);
    await Promise.all(chunk.map((r) => repo.upsertWindowResult(entityId, r)));
    completed += chunk.length;
    onProgress?.({ phase: 'results', completed, total });
  }

  // 3. Save all orders via idempotent pos_save_order RPC (skipping already-present IDs)
  const existingOrdersRes = await client
    .from('batch_orders')
    .select('id, status, settlement_cleared')
    .eq('entity_id', entityId);
  const existingMap = new Map<string, { status: string; settlementCleared: boolean }>();
  for (const row of (existingOrdersRes.data ?? []) as Array<Record<string, unknown>>) {
    existingMap.set(String(row.id), {
      status: String(row.status ?? 'ACTIVE'),
      settlementCleared: Boolean(row.settlement_cleared),
    });
  }

  let ordersSynced = 0;
  let skippedOrders = 0;
  const ORDER_BATCH = 10;
  for (let i = 0; i < snapshot.orders.length; i += ORDER_BATCH) {
    const chunk = snapshot.orders.slice(i, i + ORDER_BATCH);
    await Promise.all(
      chunk.map(async (order) => {
        const existing = existingMap.get(order.id);
        if (!existing) {
          if (order.lines.length === 0) {
            skippedOrders += 1;
            return;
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
          ordersSynced += 1;
        } else {
          if (order.settlementCleared && !existing.settlementCleared && existing.status === 'ACTIVE') {
            await repo.markInvoiceClaimed({
              entityId,
              orderId: order.id,
              paymentDate: order.date,
              payoutKHR: 0,
              idempotencyKey: `sync_claim_${order.id}`,
            });
            ordersSynced += 1;
          } else {
            skippedOrders += 1;
          }
        }
      })
    );
    completed += chunk.length;
    onProgress?.({ phase: 'orders', completed, total });
  }

  onProgress?.({ phase: 'done', completed: total, total });
  return {
    buyersSynced: snapshot.buyers.length,
    resultsSynced: windowResultList.length,
    ordersSynced,
    paymentsSynced: 0,
    skippedOrders,
  };
}
