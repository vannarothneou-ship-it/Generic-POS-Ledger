import type { SupabaseClient } from '@supabase/supabase-js';
import type {
  BatchOrder,
  BuyerProfile,
  LedgerPayment,
  OrderLine,
  PaymentMode,
  SessionId,
  WindowReferenceRecord,
} from '../types/pos';

export interface SaveOrderRpcParams {
  entityId: string;
  orderId: string;
  windowDate: string;
  session: SessionId;
  buyerId: string;
  paymentMode: PaymentMode;
  lines: OrderLine[];
  idempotencyKey: string;
  expectedVersion?: number | null;
  editReason?: string | null;
  rolloverFromOrderId?: string | null;
}

export interface VoidOrderRpcParams {
  entityId: string;
  orderId: string;
  reason: string;
  expectedVersion: number;
}

export interface RecordCollectionRpcParams {
  entityId: string;
  paymentId: string;
  paymentDate: string;
  buyerId: string;
  amountKHR: number;
  note: string;
  idempotencyKey: string;
  targetOrderId?: string | null;
}

export interface MarkClaimedRpcParams {
  entityId: string;
  orderId: string;
  paymentDate: string;
  payoutKHR?: number;
  idempotencyKey: string;
}

export class SupabaseConflictError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'SupabaseConflictError';
  }
}

/**
 * Thin typed client around the atomic Postgres RPCs in
 * `supabase/migrations/202612090002_pos_ledger_rpcs.sql`.
 */
export class SupabasePosRepository {
  constructor(private readonly client: SupabaseClient) {}

  async saveOrder(params: SaveOrderRpcParams): Promise<void> {
    const { error } = await this.client.rpc('pos_save_order', {
      p_entity_id: params.entityId,
      p_order_id: params.orderId,
      p_window_date: params.windowDate,
      p_session: params.session,
      p_buyer_id: params.buyerId,
      p_payment_mode: params.paymentMode,
      p_lines: params.lines,
      p_idempotency_key: params.idempotencyKey,
      p_expected_version: params.expectedVersion ?? null,
      p_edit_reason: params.editReason ?? null,
      p_rollover_from_order_id: params.rolloverFromOrderId ?? null,
    });
    if (error) {
      if (error.code === '40001' || error.message.includes('VERSION_CONFLICT')) {
        throw new SupabaseConflictError(error.message);
      }
      throw new Error(`Remote order save failed: ${error.message}`);
    }
  }

  async voidOrder(params: VoidOrderRpcParams): Promise<void> {
    const { error } = await this.client.rpc('pos_void_order', {
      p_entity_id: params.entityId,
      p_order_id: params.orderId,
      p_reason: params.reason,
      p_expected_version: params.expectedVersion,
    });
    if (error) {
      if (error.code === '40001' || error.message.includes('VERSION_CONFLICT')) {
        throw new SupabaseConflictError(error.message);
      }
      throw new Error(`Remote order void failed: ${error.message}`);
    }
  }

  async recordCreditCollection(params: RecordCollectionRpcParams): Promise<void> {
    const { error } = await this.client.rpc('pos_record_credit_collection', {
      p_entity_id: params.entityId,
      p_payment_id: params.paymentId,
      p_payment_date: params.paymentDate,
      p_buyer_id: params.buyerId,
      p_amount_khr: params.amountKHR,
      p_note: params.note,
      p_idempotency_key: params.idempotencyKey,
      p_target_order_id: params.targetOrderId ?? null,
    });
    if (error) {
      throw new Error(`Remote credit collection failed: ${error.message}`);
    }
  }

  async upsertBuyer(entityId: string, buyer: BuyerProfile): Promise<void> {
    const { error } = await this.client.from('buyers').upsert({
      id: buyer.id,
      entity_id: entityId,
      name: buyer.name,
      phone: buyer.phone ?? null,
      role: buyer.role,
      discount_percent: buyer.discountPercent,
      rate_factor_t2: buyer.rateFactorT2,
      rate_factor_t3: buyer.rateFactorT3,
      default_payment_mode: buyer.defaultPaymentMode,
      allow_credit_overflow: buyer.allowCreditOverflow,
      session_budget_limit_khr: buyer.sessionBudgetLimitKHR,
      notes: buyer.notes ?? null,
      updated_at: new Date().toISOString(),
    });
    if (error) {
      throw new Error(`Remote customer save failed: ${error.message}`);
    }
  }

  async markInvoiceClaimed(params: MarkClaimedRpcParams): Promise<void> {
    const { error } = await this.client.rpc('pos_mark_invoice_claimed', {
      p_entity_id: params.entityId,
      p_order_id: params.orderId,
      p_payment_date: params.paymentDate,
      p_payout_khr: params.payoutKHR ?? 0,
      p_idempotency_key: params.idempotencyKey,
    });
    if (error) {
      throw new Error(`Remote invoice claim failed: ${error.message}`);
    }
  }

  async upsertWindowResult(entityId: string, record: WindowReferenceRecord): Promise<void> {
    const { error } = await this.client.from('window_results').upsert({
      entity_id: entityId,
      window_date: record.date,
      session: record.session,
      status: record.status,
      active_main_region_id: record.activeMainRegionId ?? 'S1',
      posts_json: record.posts,
      regions_json: record.regions ?? null,
      post_overrides_json: record.postOverrides ?? null,
      source_label: record.sourceLabel ?? null,
      fetched_at: record.fetchedAt ?? null,
      confirmed_at: record.confirmedAt ?? null,
      updated_at: new Date().toISOString(),
    });
    if (error) {
      throw new Error(`Remote window result save failed: ${error.message}`);
    }
  }

  async fetchEntityOrders(entityId: string, limit = 500): Promise<BatchOrder[]> {
    const { data, error } = await this.client
      .from('batch_orders')
      .select('*, batch_order_lines(*), order_revisions(*)')
      .eq('entity_id', entityId)
      .order('created_at', { ascending: false })
      .limit(limit);
    if (error) {
      throw new Error(`Unable to fetch remote orders: ${error.message}`);
    }
    return (data ?? []) as unknown as BatchOrder[];
  }

  async fetchEntityPayments(entityId: string, limit = 500): Promise<LedgerPayment[]> {
    const { data, error } = await this.client
      .from('ledger_payments')
      .select('*, payment_allocations(*)')
      .eq('entity_id', entityId)
      .order('created_at', { ascending: false })
      .limit(limit);
    if (error) {
      throw new Error(`Unable to fetch remote payments: ${error.message}`);
    }
    return (data ?? []) as unknown as LedgerPayment[];
  }
}
