import { useCallback, useEffect, useRef, useState } from 'react';
import {
  checkoutDraftKey,
  clearCheckoutDraft,
  loadCheckoutDraft,
  saveCheckoutDraft,
} from '../services/checkoutDraft';
import {
  ABCD_POSTS,
  AllocationMode,
  BatchOrder,
  BuyerProfile,
  isPostAllowedInSession,
  LanguageMode,
  OrderCurrency,
  OrderLine,
  PaymentMode,
  PostId,
  SessionId,
} from '../types/pos';
import { bi } from '../utils/formatters';

interface UsePosCheckoutDraftParams {
  selectedDate: string;
  selectedSession: SessionId;
  buyers: BuyerProfile[];
  sessionOrders: BatchOrder[];
  lang: LanguageMode;
  defaultSampleInput: string;
  editingOrderId: string | null;
  selectedBuyerId: string;
  selectedPosts: PostId[];
  targetMode: AllocationMode;
  inputCurrency: OrderCurrency;
  rawText: string;
  stagedLines: OrderLine[];
  paymentMode: PaymentMode;
  rolloverSourceId: string | undefined;
  onRestoreState: (state: {
    selectedBuyerId: string;
    selectedPosts: PostId[];
    targetMode: AllocationMode;
    inputCurrency: OrderCurrency;
    rawText: string;
    stagedLines: OrderLine[];
    paymentMode: PaymentMode;
    rolloverSourceId: string | undefined;
  }) => void;
  setDraftNotice: (notice: string) => void;
}

export function usePosCheckoutDraft({
  selectedDate,
  selectedSession,
  buyers,
  sessionOrders,
  lang,
  defaultSampleInput,
  editingOrderId,
  selectedBuyerId,
  selectedPosts,
  targetMode,
  inputCurrency,
  rawText,
  stagedLines,
  paymentMode,
  rolloverSourceId,
  onRestoreState,
  setDraftNotice,
}: UsePosCheckoutDraftParams) {
  const [restoredDraftScope, setRestoredDraftScope] = useState<string | null>(null);
  const lastRestoredScope = useRef<string | null>(null);
  const pendingSubmissionRef = useRef<{
    scopeKey: string;
    submittedOrderId: string;
    submittedOrderCreatedAt: string;
  } | null>(null);

  const checkoutScopeKey = checkoutDraftKey(selectedDate, selectedSession);

  // Restore only an unfinished new-order draft. Existing-order edits are
  // deliberately excluded because their source order may have changed.
  useEffect(() => {
    if (lastRestoredScope.current === checkoutScopeKey) return;
    lastRestoredScope.current = checkoutScopeKey;
    let draft = loadCheckoutDraft(checkoutScopeKey);
    pendingSubmissionRef.current = null;
    if (draft?.submittedOrderId && draft.submittedOrderCreatedAt) {
      const recoveredOrderExists = sessionOrders.some(
        (order) =>
          order.id === draft?.submittedOrderId &&
          order.createdAt === draft?.submittedOrderCreatedAt
      );
      if (recoveredOrderExists) {
        clearCheckoutDraft(checkoutScopeKey);
        draft = null;
      } else {
        pendingSubmissionRef.current = {
          scopeKey: checkoutScopeKey,
          submittedOrderId: draft.submittedOrderId,
          submittedOrderCreatedAt: draft.submittedOrderCreatedAt,
        };
      }
    }
    if (draft) {
      const allowedDraftPosts = draft.selectedPosts.filter((p) =>
        isPostAllowedInSession(p, selectedSession)
      );
      onRestoreState({
        selectedBuyerId: buyers.some((buyer) => buyer.id === draft.selectedBuyerId)
          ? draft.selectedBuyerId
          : (buyers[0]?.id ?? ''),
        selectedPosts: allowedDraftPosts.length > 0 ? allowedDraftPosts : [...ABCD_POSTS],
        targetMode: draft.targetMode,
        inputCurrency: draft.inputCurrency,
        rawText: draft.rawText,
        stagedLines: Array.isArray(draft.stagedLines) ? draft.stagedLines : [],
        paymentMode: draft.paymentMode,
        rolloverSourceId: draft.rolloverFromOrderId,
      });
      setDraftNotice(
        draft.submittedOrderId
          ? bi(
              'Recovered a checkout whose previous save could not be confirmed. Verify the order ledger before submitting again.',
              'បានស្តារសំបុត្រដែលមិនទាន់បញ្ជាក់ការរក្សាទុក។ សូមពិនិត្យបញ្ជីមុននឹងបញ្ជូនម្តងទៀត។',
              lang
            )
          : bi(
              'Recovered an unfinished checkout draft. Review it before saving the order.',
              'បានស្តារព្រាងសំបុត្រមិនទាន់រក្សាទុក។ សូមពិនិត្យមុននឹងរក្សាទុក។',
              lang
            )
      );
    } else {
      onRestoreState({
        selectedBuyerId: buyers[0]?.id ?? '',
        selectedPosts: [...ABCD_POSTS],
        targetMode: 'CHANNEL',
        inputCurrency: 'KHR',
        rawText: defaultSampleInput,
        stagedLines: [],
        paymentMode: buyers[0]?.defaultPaymentMode ?? 'CASH',
        rolloverSourceId: undefined,
      });
      setDraftNotice('');
    }
    setRestoredDraftScope(checkoutScopeKey);
  }, [
    checkoutScopeKey,
    buyers,
    sessionOrders,
    selectedSession,
    lang,
    defaultSampleInput,
    onRestoreState,
    setDraftNotice,
  ]);

  useEffect(() => {
    if (restoredDraftScope !== checkoutScopeKey || editingOrderId !== null) return;
    if (!rawText.trim() && stagedLines.length === 0) return;
    const saved = saveCheckoutDraft(checkoutScopeKey, {
      version: 1,
      selectedBuyerId,
      selectedPosts,
      targetMode,
      inputCurrency,
      rawText,
      ...(stagedLines.length > 0 ? { stagedLines } : {}),
      paymentMode,
      rolloverFromOrderId: rolloverSourceId,
      savedAt: new Date().toISOString(),
      ...(pendingSubmissionRef.current?.scopeKey === checkoutScopeKey
        ? {
            submittedOrderId: pendingSubmissionRef.current.submittedOrderId,
            submittedOrderCreatedAt: pendingSubmissionRef.current.submittedOrderCreatedAt,
          }
        : {}),
    });
    if (!saved) {
      setDraftNotice(
        bi(
          'Checkout draft could not be saved. Do not refresh until your work is saved.',
          'មិនអាចរក្សាទុកព្រាងសំបុត្របានទេ។ សូមកុំផ្ទុកទំព័រឡើងវិញមុនពេលរក្សាទុករួច។',
          lang
        )
      );
    }
  }, [
    restoredDraftScope,
    checkoutScopeKey,
    editingOrderId,
    selectedBuyerId,
    selectedPosts,
    targetMode,
    inputCurrency,
    rawText,
    stagedLines,
    paymentMode,
    rolloverSourceId,
    lang,
    setDraftNotice,
  ]);

  const recordSubmittedRecoveryMarker = useCallback(
    (savedOrder: BatchOrder) => {
      const recoveryMarkerSaved = saveCheckoutDraft(checkoutScopeKey, {
        version: 1,
        selectedBuyerId,
        selectedPosts,
        targetMode,
        inputCurrency,
        rawText,
        paymentMode,
        rolloverFromOrderId: rolloverSourceId,
        savedAt: new Date().toISOString(),
        submittedOrderId: savedOrder.id,
        submittedOrderCreatedAt: savedOrder.createdAt,
      });
      pendingSubmissionRef.current = {
        scopeKey: checkoutScopeKey,
        submittedOrderId: savedOrder.id,
        submittedOrderCreatedAt: savedOrder.createdAt,
      };
      setDraftNotice(
        recoveryMarkerSaved
          ? ''
          : bi(
              'Order submitted, but its recovery marker could not be saved. Verify the order ledger before retrying.',
              'បានបញ្ជូនសំបុត្រ ប៉ុន្តែមិនអាចរក្សាទុកសញ្ញាស្តារឡើងវិញបានទេ។ សូមពិនិត្យបញ្ជីមុននឹងព្យាយាមម្តងទៀត។',
              lang
            )
      );
    },
    [
      checkoutScopeKey,
      selectedBuyerId,
      selectedPosts,
      targetMode,
      inputCurrency,
      rawText,
      paymentMode,
      rolloverSourceId,
      lang,
      setDraftNotice,
    ]
  );

  return { recordSubmittedRecoveryMarker };
}
