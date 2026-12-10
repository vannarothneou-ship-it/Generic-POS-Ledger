import {
  ABCD_POSTS,
  AppSettings,
  BatchOrder,
  BuyerProfile,
  LedgerPayment,
  OrderLine,
  OrderSettlement,
  PaymentMode,
  PostId,
  SessionId,
  SESSION_CONFIGS,
  WindowReferenceRecord,
} from '../types/pos';
import { getTodayISO } from '../utils/formatters';
import { getReversedPaymentIds } from '../utils/ledgerSelectors';
import { assertOrderCanBeEdited, assertOrderCanBeVoided } from '../utils/orderFinancialGuards';
import { allocateCreditPayment } from '../utils/paymentAllocation';
import { reverseCreditCollection } from '../utils/paymentReversal';
import { computeBatchBreakdownTotals } from '../utils/parser';
import {
  allocateSettlementPayout,
  computeOutstandingSettlementByOrder,
} from '../utils/settlementEngine';
import { serializeBackup } from './backup';
import { AppStateSnapshot, repository } from './repository';

export interface PosDraftPrefill {
  buyerId?: string;
  rawText?: string;
  posts?: PostId[];
  rolloverFromOrderId?: string;
  paymentMode?: PaymentMode;
}

export interface SaveOrderParams {
  editingOrderId: string | null;
  buyer: BuyerProfile;
  paymentMode: PaymentMode;
  lines: OrderLine[];
  editReason?: string;
  rolloverFromOrderId?: string;
}

const RECEIPT_ID_ALPHABET = '23456789ABCDEFGHJKLMNPQRSTUVWXYZ';

function generateRandomOrderSuffix(length: number = 6): string {
  const bytes = new Uint8Array(length);
  if (typeof globalThis.crypto?.getRandomValues === 'function') {
    globalThis.crypto.getRandomValues(bytes);
  } else {
    for (let i = 0; i < length; i++) {
      bytes[i] = Math.floor(Math.random() * 256);
    }
  }
  let suffix = '';
  for (let i = 0; i < length; i++) {
    suffix += RECEIPT_ID_ALPHABET[bytes[i] % RECEIPT_ID_ALPHABET.length];
  }
  return suffix;
}

export const ledgerDataApi = {
  loadState(): AppStateSnapshot {
    return repository.loadState();
  },

  saveState(snapshot: AppStateSnapshot): Promise<void> {
    return repository.saveState(snapshot);
  },

  restoreBackup(raw: string): Promise<AppStateSnapshot> {
    return repository.restoreBackup(raw);
  },

  resetToDemo(): Promise<AppStateSnapshot> {
    return repository.resetToDemo();
  },

  createBackupPayload(snapshot: AppStateSnapshot): { filename: string; content: string } {
    return {
      filename: `pos-lottery-ledger-backup-${getTodayISO()}.json`,
      content: serializeBackup(snapshot),
    };
  },

  updateSettings(state: AppStateSnapshot, patch: Partial<AppSettings>): AppStateSnapshot {
    return {
      ...state,
      settings: { ...state.settings, ...patch },
    };
  },

  saveOrder(
    state: AppStateSnapshot,
    selectedDate: string,
    selectedSession: SessionId,
    params: SaveOrderParams,
    nowISO = new Date().toISOString()
  ): { nextState: AppStateSnapshot; savedOrder: BatchOrder } {
    if (!params.buyer?.id?.trim()) {
      throw new Error('A valid customer is required.');
    }
    if (!Array.isArray(params.lines) || params.lines.length === 0) {
      throw new Error('At least one valid bet line is required to save an order.');
    }
    if (params.lines.some((line) => line.allocationMode !== 'LO' && line.posts.length === 0)) {
      throw new Error('Every channel bet line must target at least one post.');
    }

    const totals = computeBatchBreakdownTotals(params.lines, params.buyer.discountPercent);
    if (totals.grossTotalKHR <= 0) {
      throw new Error('Order gross total must be greater than zero.');
    }
    const { totalExpandedEntries, grossTotalKHR, discountAmountKHR, netTotalKHR } = totals;
    const paidAmountKHR = params.paymentMode === 'CASH' ? netTotalKHR : 0;

    if (params.editingOrderId) {
      const existing = state.orders.find((o) => o.id === params.editingOrderId);
      if (!existing) {
        throw new Error('The order being edited could not be found. No new order was created.');
      }
      assertOrderCanBeEdited(existing, state.payments, params.buyer.id);

      const updatedOrder: BatchOrder = {
        ...existing,
        buyerId: params.buyer.id,
        buyerName: params.buyer.name,
        discountPercent: params.buyer.discountPercent,
        rateFactorT2: params.buyer.rateFactorT2,
        rateFactorT3: params.buyer.rateFactorT3,
        paymentMode: params.paymentMode,
        lines: params.lines,
        totalExpandedEntries,
        grossTotalKHR,
        discountAmountKHR,
        netTotalKHR,
        paidAmountKHR,
        version: existing.version + 1,
        revisions: [
          ...existing.revisions,
          {
            version: existing.version,
            editedAt: nowISO,
            reason: params.editReason || 'Updated order lines/rates',
            previousGrossKHR: existing.grossTotalKHR,
            newGrossKHR: grossTotalKHR,
            previousNetKHR: existing.netTotalKHR,
            newNetKHR: netTotalKHR,
          },
        ],
        updatedAt: nowISO,
      };

      return {
        nextState: {
          ...state,
          orders: state.orders.map((o) => (o.id === updatedOrder.id ? updatedOrder : o)),
        },
        savedOrder: updatedOrder,
      };
    }

    const prefix = SESSION_CONFIGS[selectedSession].codePrefix;
    const usedIds = new Set(state.orders.map((o) => o.id));
    let newId = `${prefix}-${generateRandomOrderSuffix(6)}`;
    while (usedIds.has(newId)) {
      newId = `${prefix}-${generateRandomOrderSuffix(6)}`;
    }

    const newOrder: BatchOrder = {
      id: newId,
      date: selectedDate,
      session: selectedSession,
      buyerId: params.buyer.id,
      buyerName: params.buyer.name,
      discountPercent: params.buyer.discountPercent,
      rateFactorT2: params.buyer.rateFactorT2,
      rateFactorT3: params.buyer.rateFactorT3,
      paymentMode: params.paymentMode,
      lines: params.lines,
      totalExpandedEntries,
      grossTotalKHR,
      discountAmountKHR,
      netTotalKHR,
      paidAmountKHR,
      status: 'ACTIVE',
      version: 1,
      revisions: [],
      rolloverFromOrderId: params.rolloverFromOrderId,
      settlementCleared: false,
      createdAt: nowISO,
      updatedAt: nowISO,
    };

    return {
      nextState: {
        ...state,
        orders: [newOrder, ...state.orders],
      },
      savedOrder: newOrder,
    };
  },

  voidOrder(
    state: AppStateSnapshot,
    orderId: string,
    reason: string,
    nowISO = new Date().toISOString()
  ): AppStateSnapshot {
    const existing = state.orders.find((order) => order.id === orderId);
    if (!existing) {
      throw new Error('The selected order could not be found.');
    }
    assertOrderCanBeVoided(existing, state.payments, reason);
    return {
      ...state,
      orders: state.orders.map((o) =>
        o.id === orderId
          ? {
              ...o,
              status: 'VOIDED',
              voidReason: reason.trim(),
              voidedAt: nowISO,
              updatedAt: nowISO,
            }
          : o
      ),
    };
  },

  /**
   * Restores a voided order back to ACTIVE with a full revision audit trail.
   */
  restoreVoidedOrder(
    state: AppStateSnapshot,
    orderId: string,
    nowISO = new Date().toISOString()
  ): AppStateSnapshot {
    const existing = state.orders.find((order) => order.id === orderId);
    if (!existing || existing.status !== 'VOIDED') return state;
    const nextVersion = existing.version + 1;
    return {
      ...state,
      orders: state.orders.map((o) =>
        o.id === orderId
          ? {
              ...o,
              status: 'ACTIVE',
              voidReason: undefined,
              voidedAt: undefined,
              version: nextVersion,
              revisions: [
                ...o.revisions,
                {
                  version: nextVersion,
                  editedAt: nowISO,
                  reason: 'Restored from voided',
                  previousGrossKHR: o.grossTotalKHR,
                  newGrossKHR: o.grossTotalKHR,
                  previousNetKHR: o.netTotalKHR,
                  newNetKHR: o.netTotalKHR,
                },
              ],
              updatedAt: nowISO,
            }
          : o
      ),
    };
  },

  saveWindowResult(state: AppStateSnapshot, record: WindowReferenceRecord): AppStateSnapshot {
    return {
      ...state,
      windowResults: {
        ...state.windowResults,
        [record.key]: record,
      },
    };
  },

  markSettlementCleared(
    state: AppStateSnapshot,
    orderId: string,
    selectedDate: string,
    nowISO = new Date().toISOString()
  ): AppStateSnapshot {
    const order = state.orders.find((candidate) => candidate.id === orderId);
    if (!order || order.status !== 'ACTIVE' || order.settlementCleared) return state;
    if (state.payments.some((payment) => payment.id === `settlement_${orderId}`)) return state;

    const outstanding =
      computeOutstandingSettlementByOrder(
        state.orders,
        state.windowResults,
        state.payments,
        state.settings.loRuleBySession ?? state.settings.loRuleConfig
      ).get(orderId) ?? 0;
    const hasLinkedPayout = state.payments.some(
      (payment) =>
        payment.direction === 'PAY_SETTLEMENT' &&
        payment.allocations?.some((allocation) => allocation.orderId === orderId)
    );
    if (outstanding <= 0 && !hasLinkedPayout) return state;

    const payment: LedgerPayment | null =
      outstanding > 0
        ? {
            id: `settlement_${orderId}`,
            date: selectedDate,
            buyerId: order.buyerId,
            buyerName: order.buyerName,
            amountKHR: -outstanding,
            direction: 'PAY_SETTLEMENT',
            allocations: [{ orderId, amountKHR: outstanding }],
            note: 'Settlement marked paid',
            createdAt: nowISO,
          }
        : null;

    return {
      ...state,
      orders: state.orders.map((candidate) =>
        candidate.id === orderId
          ? {
              ...candidate,
              settlementCleared: true,
              settlementClearedAt: nowISO,
              updatedAt: nowISO,
            }
          : candidate
      ),
      payments: payment ? [payment, ...state.payments] : state.payments,
    };
  },

  /**
   * Marks an active invoice as Claimed / Paid across the entire system.
   * Records a linked PAY_SETTLEMENT ledger entry if an outstanding payout exists,
   * and stamps settlementCleared + settlementClearedAt so repeat QR scans reject it.
   */
  markInvoiceClaimed(
    state: AppStateSnapshot,
    orderId: string,
    selectedDate: string,
    nowISO = new Date().toISOString()
  ): AppStateSnapshot {
    const order = state.orders.find((candidate) => candidate.id === orderId);
    if (!order || order.status !== 'ACTIVE' || order.settlementCleared) return state;

    const afterSettlement = this.markSettlementCleared(state, orderId, selectedDate, nowISO);
    const updated = afterSettlement.orders.find((candidate) => candidate.id === orderId);
    if (updated?.settlementCleared) {
      return afterSettlement;
    }

    return {
      ...afterSettlement,
      orders: afterSettlement.orders.map((candidate) =>
        candidate.id === orderId
          ? {
              ...candidate,
              settlementCleared: true,
              settlementClearedAt: nowISO,
              updatedAt: nowISO,
            }
          : candidate
      ),
    };
  },

  /**
   * Reverts an accidental Claimed / Settled mark back to unpaid/unclaimed,
   * and removes the auto-generated `settlement_${orderId}` payout entry if present.
   */
  unmarkSettlementCleared(
    state: AppStateSnapshot,
    orderId: string,
    nowISO = new Date().toISOString()
  ): AppStateSnapshot {
    const order = state.orders.find((candidate) => candidate.id === orderId);
    if (!order || !order.settlementCleared) return state;

    return {
      ...state,
      orders: state.orders.map((candidate) =>
        candidate.id === orderId
          ? {
              ...candidate,
              settlementCleared: false,
              settlementClearedAt: undefined,
              version: candidate.version + 1,
              updatedAt: nowISO,
            }
          : candidate
      ),
      payments: state.payments.filter((payment) => payment.id !== `settlement_${orderId}`),
    };
  },

  recordPayment(
    state: AppStateSnapshot,
    selectedDate: string,
    buyer: BuyerProfile,
    amountKHR: number,
    direction: 'COLLECT_CREDIT' | 'PAY_SETTLEMENT',
    note: string,
    nowISO = new Date().toISOString(),
    targetOrderId?: string
  ): AppStateSnapshot {
    if (!buyer?.id?.trim()) {
      throw new Error('A valid customer is required.');
    }
    if (!Number.isSafeInteger(amountKHR) || amountKHR <= 0) {
      throw new Error('Payment amount must be a positive whole-riel amount.');
    }
    const isCollection = direction === 'COLLECT_CREDIT';
    const reversedIds = getReversedPaymentIds(state.payments);
    const priorUnallocatedCollectionsKHR = state.payments
      .filter(
        (payment) =>
          payment.buyerId === buyer.id &&
          payment.direction === 'COLLECT_CREDIT' &&
          !reversedIds.has(payment.id) &&
          (!payment.allocations || payment.allocations.length === 0)
      )
      .reduce((sum, payment) => sum + payment.amountKHR, 0);

    const allocationResult = isCollection
      ? allocateCreditPayment(
          state.orders,
          buyer.id,
          amountKHR,
          priorUnallocatedCollectionsKHR,
          nowISO,
          targetOrderId
        )
      : null;

    const settlementAllocation =
      direction === 'PAY_SETTLEMENT'
        ? allocateSettlementPayout(
            state.orders,
            state.windowResults,
            state.payments,
            buyer.id,
            amountKHR,
            state.settings.loRuleBySession ?? state.settings.loRuleConfig
          )
        : null;

    const paymentId =
      typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
        ? `pay_${crypto.randomUUID()}`
        : `pay_${Date.now()}_${Math.random().toString(36).slice(2)}`;

    const payment: LedgerPayment = {
      id: paymentId,
      date: selectedDate,
      buyerId: buyer.id,
      buyerName: buyer.name,
      amountKHR: isCollection ? amountKHR : -amountKHR,
      direction,
      ...(allocationResult ? { allocations: allocationResult.allocations } : {}),
      ...(settlementAllocation ? { allocations: settlementAllocation.allocations } : {}),
      note: (typeof note === 'string' ? note.trim() : '') || 'Cash settlement',
      createdAt: nowISO,
    };

    return {
      ...state,
      orders: allocationResult ? allocationResult.orders : state.orders,
      payments: [payment, ...state.payments],
    };
  },

  reversePayment(state: AppStateSnapshot, paymentId: string, reason: string): AppStateSnapshot {
    const result = reverseCreditCollection(state.payments, state.orders, paymentId, reason);
    return {
      ...state,
      payments: result.payments,
      orders: result.orders,
    };
  },

  saveBuyer(state: AppStateSnapshot, buyer: BuyerProfile): AppStateSnapshot {
    const exists = state.buyers.some((b) => b.id === buyer.id);
    return {
      ...state,
      buyers: exists
        ? state.buyers.map((b) => (b.id === buyer.id ? buyer : b))
        : [...state.buyers, buyer],
    };
  },

  buildRolloverDraft(os: OrderSettlement): PosDraftPrefill {
    const suggestedUnit = Math.max(
      500,
      Math.min(5000, Math.floor(os.netSettlementDueKHR / 16 / 100) * 100)
    );
    const matchedSampleCode = os.matches[0]?.matchedNumber ?? '68';
    const sampleShorthand =
      matchedSampleCode.length === 2
        ? `${matchedSampleCode}x ${suggestedUnit}\n34 ${suggestedUnit}`
        : `${matchedSampleCode}x ${Math.max(200, Math.round(suggestedUnit / 2))}`;

    return {
      buyerId: os.order.buyerId,
      posts: [...ABCD_POSTS],
      rawText: sampleShorthand,
      rolloverFromOrderId: os.order.id,
      paymentMode: 'CASH',
    };
  },
};
