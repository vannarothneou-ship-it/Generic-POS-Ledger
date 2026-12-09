import type { RealtimeChannel, SupabaseClient } from '@supabase/supabase-js';
import { indexedDbStore, type OutboxMutation } from './indexedDbStore';
import {
  SupabaseConflictError,
  SupabasePosRepository,
  type RecordCollectionRpcParams,
  type SaveOrderRpcParams,
  type VoidOrderRpcParams,
} from './supabaseRepository';
import type { BuyerProfile } from '../types/pos';

export interface RealtimeSyncEvent {
  table: 'batch_orders' | 'ledger_payments' | 'window_results' | 'buyers';
  eventType: 'INSERT' | 'UPDATE' | 'DELETE';
  recordId: string;
}

/**
 * Subscribes to Supabase Realtime postgres_changes scoped strictly to a single
 * ledger entity so Desktop, iPad, and Mobile clients stay synchronized.
 */
export function subscribeToEntityRealtime(
  client: SupabaseClient,
  entityId: string,
  onChange: (event: RealtimeSyncEvent) => void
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
  channel.subscribe();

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
      }
      await indexedDbStore.removeMutation(item.id);
      processed += 1;
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Sync failed.';
      await indexedDbStore.enqueueMutation({
        ...item,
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
