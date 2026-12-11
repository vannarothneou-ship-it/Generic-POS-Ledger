import type { SupabaseClient } from '@supabase/supabase-js';
import {
  SESSION_CONFIGS,
  type BatchOrder,
  type BuyerProfile,
  type LedgerPayment,
  type OrderLine,
  type PaymentMode,
  type SessionId,
  type WindowReferenceRecord,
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
      post_overrides_json: record.postOverrides ?? {},
      source_label: record.sourceLabel ?? null,
      fetched_at: record.fetchedAt ?? null,
      confirmed_at: record.confirmedAt ?? null,
      updated_at: new Date().toISOString(),
    });
    if (error) {
      throw new Error(`Remote window result save failed: ${error.message}`);
    }
  }

  async fetchEntityOrders(entityId: string, limit = 1000): Promise<BatchOrder[]> {
    const { data, error } = await this.client
      .from('batch_orders')
      .select('*, batch_order_lines(*), order_revisions(*)')
      .eq('entity_id', entityId)
      .order('created_at', { ascending: false })
      .limit(limit);
    if (error) {
      throw new Error(`Unable to fetch remote orders: ${error.message}`);
    }
    return ((data ?? []) as Array<Record<string, unknown>>)
      .filter((row) => String(row.session) in SESSION_CONFIGS)
      .map((row) => {
      const rawLines = Array.isArray(row.batch_order_lines)
        ? (row.batch_order_lines as Array<Record<string, unknown>>)
        : [];
      rawLines.sort((a, b) => Number(a.line_index ?? 0) - Number(b.line_index ?? 0));
      const rawRevisions = Array.isArray(row.order_revisions)
        ? (row.order_revisions as Array<Record<string, unknown>>)
        : [];
      const paymentMode = String(row.payment_mode) === 'CREDIT' ? 'CREDIT' : 'CASH';
      const grossTotalKHR = Math.max(0, Math.round(Number(row.gross_total_khr ?? 0)));
      const discountAmountKHR = Math.min(
        grossTotalKHR,
        Math.max(0, Math.round(Number(row.discount_amount_khr ?? 0)))
      );
      const netTotalKHR = Math.max(0, grossTotalKHR - discountAmountKHR);
      const rawPaid = Math.max(0, Math.round(Number(row.paid_amount_khr ?? 0)));
      const paidAmountKHR =
        paymentMode === 'CASH' ? netTotalKHR : Math.min(rawPaid, netTotalKHR);
      return {
        id: String(row.id),
        date: String(row.window_date),
        session: String(row.session) as SessionId,
        buyerId: String(row.buyer_id),
        buyerName: String(row.buyer_name),
        discountPercent: Number(row.discount_percent ?? 0),
        rateFactorT2: Number(row.rate_factor_t2 ?? 80),
        rateFactorT3: Number(row.rate_factor_t3 ?? 700),
        paymentMode,
        totalExpandedEntries: Number(row.total_expanded_entries ?? 0),
        grossTotalKHR,
        discountAmountKHR,
        netTotalKHR,
        paidAmountKHR,
        status: String(row.status ?? 'ACTIVE') as BatchOrder['status'],
        version: Number(row.version ?? 1),
        voidReason: typeof row.void_reason === 'string' ? row.void_reason : undefined,
        voidedAt: typeof row.voided_at === 'string' ? row.voided_at : undefined,
        rolloverFromOrderId:
          typeof row.rollover_from_order_id === 'string' ? row.rollover_from_order_id : undefined,
        settlementCleared: Boolean(row.settlement_cleared),
        settlementClearedAt:
          typeof row.settlement_cleared_at === 'string' ? row.settlement_cleared_at : undefined,
        createdAt: String(row.created_at ?? new Date().toISOString()),
        updatedAt: String(row.updated_at ?? row.created_at ?? new Date().toISOString()),
        lines: rawLines.map((l) => ({
          id: String(l.id),
          rawInput: String(l.raw_input ?? ''),
          normalizedCode: String(l.normalized_code ?? ''),
          skuTier: String(l.sku_tier ?? 'TIER_2') as OrderLine['skuTier'],
          allocationMode: String(l.allocation_mode ?? 'CHANNEL') as OrderLine['allocationMode'],
          isVariantSet: String(l.normalized_code ?? '').includes('x'),
          isSequence: String(l.normalized_code ?? '').includes('~'),
          expandedNumbers: Array.isArray(l.expanded_numbers)
            ? (l.expanded_numbers as string[])
            : [],
          currency: String(l.currency ?? 'KHR') as OrderLine['currency'],
          originalAmount: Number(l.original_amount ?? l.unit_rate_khr ?? 0),
          exchangeRateKHRPerUSD:
            typeof l.exchange_rate_khr_per_usd === 'number'
              ? l.exchange_rate_khr_per_usd
              : undefined,
          unitRateKHR: Number(l.unit_rate_khr ?? 0),
          posts: Array.isArray(l.posts) ? (l.posts as OrderLine['posts']) : [],
          loSlotCount: typeof l.lo_slot_count === 'number' ? l.lo_slot_count : undefined,
          lineGrossKHR: Number(l.line_gross_khr ?? 0),
        })),
        revisions: rawRevisions.map((rev) => ({
          version: Number(rev.version ?? 1),
          editedAt: String(rev.edited_at ?? new Date().toISOString()),
          reason: String(rev.reason ?? ''),
          previousGrossKHR: Number(rev.previous_gross_khr ?? 0),
          newGrossKHR: Number(rev.new_gross_khr ?? 0),
          previousNetKHR: Number(rev.previous_net_khr ?? 0),
          newNetKHR: Number(rev.new_net_khr ?? 0),
        })),
      };
    });
  }

  async fetchEntityBuyers(entityId: string): Promise<BuyerProfile[]> {
    const { data, error } = await this.client
      .from('buyers')
      .select('*')
      .eq('entity_id', entityId)
      .order('created_at', { ascending: true });
    if (error) {
      throw new Error(`Unable to fetch remote customers: ${error.message}`);
    }
    return ((data ?? []) as Array<Record<string, unknown>>).map((row) => ({
      id: String(row.id),
      name: String(row.name),
      phone: typeof row.phone === 'string' ? row.phone : undefined,
      role: String(row.role ?? 'AGENT') as BuyerProfile['role'],
      discountPercent: Number(row.discount_percent ?? 0),
      rateFactorT2: Number(row.rate_factor_t2 ?? 80),
      rateFactorT3: Number(row.rate_factor_t3 ?? 700),
      defaultPaymentMode: String(row.default_payment_mode ?? 'CASH') as PaymentMode,
      allowCreditOverflow: Boolean(row.allow_credit_overflow ?? true),
      sessionBudgetLimitKHR:
        typeof row.session_budget_limit_khr === 'number' ? row.session_budget_limit_khr : null,
      notes: typeof row.notes === 'string' ? row.notes : undefined,
      createdAt: String(row.created_at ?? new Date().toISOString()),
    }));
  }

  async fetchEntityWindowResults(entityId: string): Promise<Record<string, WindowReferenceRecord>> {
    const { data, error } = await this.client
      .from('window_results')
      .select('*')
      .eq('entity_id', entityId);
    if (error) {
      throw new Error(`Unable to fetch remote draw results: ${error.message}`);
    }
    const result: Record<string, WindowReferenceRecord> = {};
    for (const row of (data ?? []) as Array<Record<string, unknown>>) {
      const sessionStr = String(row.session);
      if (!(sessionStr in SESSION_CONFIGS)) continue;
      const date = String(row.window_date);
      const session = sessionStr as SessionId;
      const key = `${date}_${session}`;
      result[key] = {
        key,
        date,
        session,
        status: String(row.status ?? 'DRAFT') as WindowReferenceRecord['status'],
        activeMainRegionId: (row.active_main_region_id as WindowReferenceRecord['activeMainRegionId']) ?? 'S1',
        posts: (row.posts_json ?? {}) as WindowReferenceRecord['posts'],
        regions: (row.regions_json ?? undefined) as WindowReferenceRecord['regions'],
        postOverrides: (row.post_overrides_json ?? undefined) as WindowReferenceRecord['postOverrides'],
        sourceLabel: typeof row.source_label === 'string' ? row.source_label : undefined,
        fetchedAt: typeof row.fetched_at === 'string' ? row.fetched_at : undefined,
        confirmedAt: typeof row.confirmed_at === 'string' ? row.confirmed_at : undefined,
      };
    }
    return result;
  }

  async fetchEntityPayments(entityId: string, limit = 1000): Promise<LedgerPayment[]> {
    const { data, error } = await this.client
      .from('ledger_payments')
      .select('*, payment_allocations(*)')
      .eq('entity_id', entityId)
      .order('created_at', { ascending: false })
      .limit(limit);
    if (error) {
      throw new Error(`Unable to fetch remote payments: ${error.message}`);
    }
    return ((data ?? []) as Array<Record<string, unknown>>).map((row) => {
      const rawAllocs = Array.isArray(row.payment_allocations)
        ? (row.payment_allocations as Array<Record<string, unknown>>)
        : [];
      return {
        id: String(row.id),
        date: String(row.payment_date),
        buyerId: String(row.buyer_id),
        buyerName: String(row.buyer_name),
        amountKHR: Number(row.amount_khr ?? 0),
        direction: String(row.direction) as LedgerPayment['direction'],
        reversalOfPaymentId:
          typeof row.reversal_of_payment_id === 'string' ? row.reversal_of_payment_id : undefined,
        reversalReason:
          typeof row.reversal_reason === 'string' ? row.reversal_reason : undefined,
        allocations:
          rawAllocs.length > 0
            ? rawAllocs.map((a) => ({
                orderId: String(a.order_id),
                amountKHR: Number(a.amount_khr ?? 0),
              }))
            : undefined,
        note: String(row.note ?? ''),
        createdAt: String(row.created_at ?? new Date().toISOString()),
      };
    });
  }

  async getEntityCloudCounts(entityId: string): Promise<{
    orders: number;
    buyers: number;
    payments: number;
    windowResults: number;
  }> {
    const [ordersRes, buyersRes, paymentsRes, resultsRes] = await Promise.all([
      this.client.from('batch_orders').select('id', { count: 'exact', head: true }).eq('entity_id', entityId),
      this.client.from('buyers').select('id', { count: 'exact', head: true }).eq('entity_id', entityId),
      this.client.from('ledger_payments').select('id', { count: 'exact', head: true }).eq('entity_id', entityId),
      this.client.from('window_results').select('window_date', { count: 'exact', head: true }).eq('entity_id', entityId),
    ]);
    return {
      orders: ordersRes.count ?? 0,
      buyers: buyersRes.count ?? 0,
      payments: paymentsRes.count ?? 0,
      windowResults: resultsRes.count ?? 0,
    };
  }
}
