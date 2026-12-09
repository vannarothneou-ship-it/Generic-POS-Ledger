import { AllocationMode, OrderCurrency, OrderLine, PaymentMode, PostId } from '../types/pos';

export interface CheckoutDraft {
  version: 1;
  selectedBuyerId: string;
  selectedPosts: PostId[];
  targetMode: AllocationMode;
  inputCurrency: OrderCurrency;
  rawText: string;
  stagedLines?: OrderLine[];
  paymentMode: PaymentMode;
  savedAt: string;
  rolloverFromOrderId?: string;
  submittedOrderId?: string;
  submittedOrderCreatedAt?: string;
}

const DRAFT_PREFIX = 'generic_pos_checkout_draft_v1';

export function checkoutDraftKey(date: string, session: string): string {
  return `${DRAFT_PREFIX}:${date}:${session}`;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

const VALID_POSTS = new Set(['ហូ', 'HO', 'A', 'B', 'C', 'D', 'F', 'I', 'N']);

function normalizeDraftPost(post: string): PostId[] {
  if (post === 'HO' || post === 'ហូ') return ['F', 'I', 'N'];
  if (post === 'A' || post === 'B' || post === 'C' || post === 'D' || post === 'F' || post === 'I' || post === 'N') {
    return [post];
  }
  return [];
}

export function isCheckoutDraft(value: unknown): value is CheckoutDraft {
  if (!isRecord(value)) return false;
  return (
    value.version === 1 &&
    typeof value.selectedBuyerId === 'string' &&
    Array.isArray(value.selectedPosts) &&
    value.selectedPosts.every((post) => typeof post === 'string' && VALID_POSTS.has(post)) &&
    (value.targetMode === 'CHANNEL' || value.targetMode === 'LO' || value.targetMode === 'STANDARD') &&
    (value.inputCurrency === 'KHR' || value.inputCurrency === 'USD') &&
    typeof value.rawText === 'string' &&
    value.rawText.length <= 100_000 &&
    (value.stagedLines === undefined || Array.isArray(value.stagedLines)) &&
    (value.paymentMode === 'CASH' || value.paymentMode === 'CREDIT') &&
    typeof value.savedAt === 'string' &&
    Number.isFinite(Date.parse(value.savedAt)) &&
    (new Set(value.selectedPosts).size === value.selectedPosts.length) &&
    (value.rolloverFromOrderId === undefined || (typeof value.rolloverFromOrderId === 'string' && value.rolloverFromOrderId.trim().length > 0)) &&
    ((value.submittedOrderId === undefined && value.submittedOrderCreatedAt === undefined) ||
      (typeof value.submittedOrderId === 'string' && value.submittedOrderId.trim().length > 0 &&
       typeof value.submittedOrderCreatedAt === 'string' && Number.isFinite(Date.parse(value.submittedOrderCreatedAt))))
  );
}

export function loadCheckoutDraft(key: string): CheckoutDraft | null {
  try {
    const raw = window.localStorage.getItem(key);
    if (!raw) return null;
    const parsed: unknown = JSON.parse(raw);
    if (!isCheckoutDraft(parsed)) return null;
    const normalizedPosts = Array.from(
      new Set(parsed.selectedPosts.flatMap((p) => normalizeDraftPost(String(p))))
    );
    return {
      ...parsed,
      selectedPosts: normalizedPosts,
      targetMode: (parsed.targetMode as string) === 'STANDARD' ? 'LO' : parsed.targetMode,
    };
  } catch {
    return null;
  }
}

export function saveCheckoutDraft(key: string, draft: CheckoutDraft): boolean {
  try {
    window.localStorage.setItem(key, JSON.stringify(draft));
    return true;
  } catch {
    return false;
  }
}

export function clearCheckoutDraft(key: string): boolean {
  try {
    window.localStorage.removeItem(key);
    return true;
  } catch {
    return false;
  }
}
