import type { RealtimeChannel, SupabaseClient } from '@supabase/supabase-js';
import { indexedDbStore, type OutboxMutation } from './indexedDbStore';
import {
  SupabaseConflictError,
  SupabasePosRepository,
  type MarkClaimedRpcParams,
  type RecordCollectionRpcParams,
  type SaveOrderRpcParams,
  type VoidOrderRpcParams,
} from './supabaseRepository';
import type { BatchOrder, BuyerProfile, WindowReferenceRecord } from '../types/pos';

export interface RealtimeSyncEvent {
  table: 'batch_orders' | 'ledger_payments' | 'window_results' | 'buyers';
  eventType: 'INSERT' | 'UPDATE' | 'DELETE';
  recordId: string;
}

export type RealtimeConnectionState = 'connected' | 'reconnecting' | 'offline';

/**
 * Deterministic multi-device conflict merge for orders:
 * - Higher `version` always wins; ties broken by latest `updatedAt` (Last-Write-Wins).
 * - `settlementCleared` is sticky (once claimed/settled on any device, it never reverts to unclaimed).
 * - `status === 'VOIDED'` is sticky once voided.
 */
export function mergeOrdersDeterministic(
  localOrders: BatchOrder[],
  remoteOrders: BatchOrder[]
): BatchOrder[] {
  const byId = new Map<string, BatchOrder>();
  for (const order of localOrders) {
    byId.set(order.id, order);
  }

  for (const remote of remoteOrders) {
    const local = byId.get(remote.id);
    if (!local) {
      byId.set(remote.id, remote);
      continue;
    }

    const remoteTime = Date.parse(remote.updatedAt) || 0;
    const localTime = Date.parse(local.updatedAt) || 0;
    const remoteWins =
      remote.version > local.version ||
      (remote.version === local.version && remoteTime >= localTime);

    const winner = remoteWins ? remote : local;
    const loser = remoteWins ? local : remote;

    const mergedClaimed = Boolean(winner.settlementCleared || loser.settlementCleared);
    const mergedClaimedAt = winner.settlementClearedAt ?? loser.settlementClearedAt;
    const mergedStatus =
      winner.status === 'VOIDED' || loser.status === 'VOIDED' ? 'VOIDED' : 'ACTIVE';

    byId.set(remote.id, {
      ...winner,
      status: mergedStatus,
      voidReason: winner.voidReason ?? loser.voidReason,
      voidedAt: winner.voidedAt ?? loser.voidedAt,
      settlementCleared: mergedClaimed,
      settlementClearedAt: mergedClaimedAt,
    });
  }

  return Array.from(byId.values()).sort(
    (a, b) => (Date.parse(b.createdAt) || 0) - (Date.parse(a.createdAt) || 0)
  );
}

/**
 * Subscribes to Supabase Realtime postgres_changes scoped strictly to a single
 * ledger entity so Desktop, iPad, and Mobile clients stay synchronized.
 */
export function subscribeToEntityRealtime(
  client: SupabaseClient,
  entityId: string,
  onChange: (event: RealtimeSyncEvent) => void,
  onStatusChange?: (status: RealtimeConnectionState) => void
): () => void {
  const tables: Array<RealtimeSyncEvent['table']> = [
    'batch_orders',
    'ledger_payments',
    'window_results',
    'buyers',
  ];

  let channel: RealtimeChannel = client.channel(`pos-ledger:${entityId}`);
  for (const table of tables) {
    channel = channel.on(
      'postgres_changes',
      {
        event: '*',
        schema: 'public',
        table,
        filter: `entity_id=eq.${entityId}`,
      },
      (payload) => {
        const nextRow = (payload.new ?? payload.old ?? {}) as Record<string, unknown>;
        onChange({
          table,
          eventType: payload.eventType as RealtimeSyncEvent['eventType'],
          recordId: String(nextRow.id ?? nextRow.window_date ?? ''),
        });
      }
    );
  }
  channel.subscribe((status) => {
    if (!onStatusChange) return;
    if (status === 'SUBSCRIBED') {
      onStatusChange('connected');
    } else if (status === 'CLOSED' || status === 'CHANNEL_ERROR' || status === 'TIMED_OUT') {
      onStatusChange('reconnecting');
    }
  });

  return () => {
    void client.removeChannel(channel);
  };
}

export interface OutboxDrainResult {
  processed: number;
  remaining: number;
  conflictMutation: OutboxMutation | null;
  lastError: string | null;
}

/**
 * Drains persisted IndexedDB outbox mutations in FIFO order against the atomic
 * Supabase RPC repository. Stops immediately on version conflict so the operator
 * can inspect and resolve stale-device edits without data loss.
 */
export async function drainPersistentOutbox(
  client: SupabaseClient
): Promise<OutboxDrainResult> {
  const repo = new SupabasePosRepository(client);
  const pending = await indexedDbStore.listMutations();
  let processed = 0;

  for (let i = 0; i < pending.length; i++) {
    const item = pending[i];
    try {
      if (item.operation === 'SAVE_ORDER') {
        await repo.saveOrder(item.payload as unknown as SaveOrderRpcParams);
      } else if (item.operation === 'VOID_ORDER') {
        await repo.voidOrder(item.payload as unknown as VoidOrderRpcParams);
      } else if (item.operation === 'RECORD_COLLECTION') {
        await repo.recordCreditCollection(item.payload as unknown as RecordCollectionRpcParams);
      } else if (item.operation === 'UPSERT_BUYER') {
        await repo.upsertBuyer(item.entityId, item.payload as unknown as BuyerProfile);
      } else if (item.operation === 'MARK_CLAIMED') {
        await repo.markInvoiceClaimed(item.payload as unknown as MarkClaimedRpcParams);
      } else if (item.operation === 'SAVE_WINDOW_RESULT') {
        await repo.upsertWindowResult(item.entityId, item.payload as unknown as WindowReferenceRecord);
      }
      await indexedDbStore.removeMutation(item.id);
      processed += 1;
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Sync failed.';
      await indexedDbStore.enqueueMutation({
        ...item,
        updatedAt: new Date().toISOString(),
        retryCount: item.retryCount + 1,
        lastError: message,
      });
      if (error instanceof SupabaseConflictError) {
        return {
          processed,
          remaining: pending.length - i,
          conflictMutation: item,
          lastError: message,
        };
      }
      return {
        processed,
        remaining: pending.length - i,
        conflictMutation: null,
        lastError: message,
      };
    }
  }

  return {
    processed,
    remaining: 0,
    conflictMutation: null,
    lastError: null,
  };
}
