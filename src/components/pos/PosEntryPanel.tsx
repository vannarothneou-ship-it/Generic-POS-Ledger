import React, { useEffect, useRef, useState } from 'react';
import {
  AlertTriangle,
  Check,
  ChevronDown,
  Edit3,
  HelpCircle,
  Keyboard,
  Plus,
  RotateCcw,
  ScanText,
  Search,
  Undo2,
  UserPlus,
} from 'lucide-react';
import { TouchNumpadBar } from './TouchNumpadBar';
import {
  ABCD_POSTS,
  AllocationMode,
  BuyerProfile,
  FIN_POSTS,
  isDaytimeVnSession,
  isKhmerSession,
  isLoAllowedInSession,
  KPOZ_POSTS,
  LanguageMode,
  OrderCurrency,
  ParsedLineResult,
  PaymentMode,
  PM_CORE_POSTS,
  POST_LABELS,
  PostId,
  SessionId,
  VN_EXTENDED_POSTS,
} from '../../types/pos';
import { bi, formatKHR } from '../../utils/formatters';
import { BuyerSessionStats } from '../../utils/posSelectors';

interface PosEntryPanelProps {
  lang: LanguageMode;
  selectedDate: string;
  selectedSession: SessionId;
  editingOrderId: string | null;
  editReason: string;
  onChangeEditReason: (value: string) => void;
  onCancelEdit: () => void;
  rolloverSourceId?: string;
  onClearRollover: () => void;
  buyers: BuyerProfile[];
  filteredBuyers: BuyerProfile[];
  selectedBuyer?: BuyerProfile;
  buyerComboOpen: boolean;
  onToggleBuyerCombo: () => void;
  buyerComboRef: React.RefObject<HTMLDivElement | null>;
  buyerQuery: string;
  onChangeBuyerQuery: (value: string) => void;
  onSelectBuyer: (buyerId: string) => void;
  onEditSelectedBuyer: () => void;
  onAddNewBuyer: () => void;
  paymentMode: PaymentMode;
  onChangePaymentMode: (mode: PaymentMode) => void;
  buyerSessionStats: BuyerSessionStats;
  budgetPct: number;
  onCapToRemainingBudget: () => void;
  onMoveOverflowToCredit: () => void;
  sessionPosts: PostId[];
  selectedPosts: PostId[];
  targetMode: AllocationMode;
  onSelectPresetPosts: (posts: PostId[]) => void;
  onTogglePost: (post: PostId) => void;
  onToggleTargetLo: () => void;
  loSlot2D: number;
  loSlot3D: number;
  inputCurrency: OrderCurrency;
  onChangeInputCurrency: (currency: OrderCurrency) => void;
  rawText: string;
  textareaRef: React.RefObject<HTMLTextAreaElement | null>;
  onShorthandInputChange: (e: React.ChangeEvent<HTMLTextAreaElement>) => void;
  onShorthandKeyDown: (e: React.KeyboardEvent<HTMLTextAreaElement>) => void;
  onInsertTokenAtCursor: (snippet: string) => void;
  onAddBatch: () => void;
  canAddBatch: boolean;
  draftValidCount: number;
  onLoadSample: () => void;
  onClearInput: () => void;
  canUndo: boolean;
  onUndo: () => void;
  parsedErrors: ParsedLineResult[];
  onOpenSlipOcr?: (initialBlob?: Blob) => void;
}

export const PosEntryPanel: React.FC<PosEntryPanelProps> = ({
  lang,
  selectedDate,
  selectedSession,
  editingOrderId,
  editReason,
  onChangeEditReason,
  onCancelEdit,
  rolloverSourceId,
  onClearRollover,
  filteredBuyers,
  selectedBuyer,
  buyerComboOpen,
  onToggleBuyerCombo,
  buyerComboRef,
  buyerQuery,
  onChangeBuyerQuery,
  onSelectBuyer,
  onEditSelectedBuyer,
  onAddNewBuyer,
  paymentMode,
  onChangePaymentMode,
  buyerSessionStats,
  budgetPct,
  onCapToRemainingBudget,
  onMoveOverflowToCredit,
  sessionPosts,
  selectedPosts,
  targetMode,
  onSelectPresetPosts,
  onTogglePost,
  onToggleTargetLo,
  loSlot2D,
  loSlot3D,
  inputCurrency,
  onChangeInputCurrency,
  rawText,
  textareaRef,
  onShorthandInputChange,
  onShorthandKeyDown,
  onInsertTokenAtCursor,
  onAddBatch,
  canAddBatch,
  draftValidCount,
  onLoadSample,
  onClearInput,
  canUndo,
  onUndo,
  parsedErrors,
  onOpenSlipOcr,
}) => {
  const [helpOpen, setHelpOpen] = useState(false);
  const [touchNumpadOpen, setTouchNumpadOpen] = useState(false);
  const [activeBuyerIdx, setActiveBuyerIdx] = useState<number>(0);
  const helpRef = useRef<HTMLDivElement | null>(null);

  const handleTouchBackspace = () => {
    const el = textareaRef.current;
    if (!el || rawText.length === 0) return;
    const start = el.selectionStart ?? rawText.length;
    const end = el.selectionEnd ?? rawText.length;
    const nextVal =
      start !== end
        ? rawText.slice(0, start) + rawText.slice(end)
        : start > 0
          ? rawText.slice(0, start - 1) + rawText.slice(end)
          : rawText;
    const synthetic = {
      target: { value: nextVal },
    } as React.ChangeEvent<HTMLTextAreaElement>;
    onShorthandInputChange(synthetic);
    window.requestAnimationFrame(() => {
      el.focus();
      const pos = start !== end ? start : Math.max(0, start - 1);
      el.setSelectionRange(pos, pos);
    });
  };

  useEffect(() => {
    if (!buyerComboOpen) {
      setActiveBuyerIdx(0);
    } else if (activeBuyerIdx >= filteredBuyers.length) {
      setActiveBuyerIdx(Math.max(0, filteredBuyers.length - 1));
    }
  }, [buyerComboOpen, filteredBuyers.length, activeBuyerIdx]);

  useEffect(() => {
    if (!helpOpen) return;
    const onDocClick = (ev: MouseEvent) => {
      if (helpRef.current && !helpRef.current.contains(ev.target as Node)) {
        setHelpOpen(false);
      }
    };
    const onKeyDown = (ev: KeyboardEvent) => {
      if (ev.key === 'Escape') setHelpOpen(false);
    };
    document.addEventListener('mousedown', onDocClick);
    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('mousedown', onDocClick);
      document.removeEventListener('keydown', onKeyDown);
    };
  }, [helpOpen]);

  const defaultBuyerPayLabel = selectedBuyer
    ? selectedBuyer.role === 'WALK_IN'
      ? bi('Cash', 'លុយសុទ្ធ', lang)
      : selectedBuyer.role === 'AGENT'
        ? bi('Credit', 'ជំពាក់', lang)
        : selectedBuyer.defaultPaymentMode === 'CASH'
          ? bi('Cash', 'លុយសុទ្ធ', lang)
          : bi('Credit', 'ជំពាក់', lang)
    : bi('Cash', 'លុយសុទ្ធ', lang);

  return (
    <div className="ledger-card rounded-2xl border border-slate-200 dark:border-[var(--border-hairline)] bg-white dark:bg-[var(--bg-surface)] p-4 sm:p-5 shadow-xs space-y-5">
      {/* Card Header */}
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 dark:border-[var(--border-hairline)] pb-3.5">
        <h2 className="apple-display km-label text-lg font-bold text-slate-900 dark:text-[var(--text-primary)]">
          {editingOrderId
            ? `${bi('Editing Ticket', 'កែប្រែសំបុត្រ', lang)} #${editingOrderId}`
            : bi('Batch Ticket Entry', 'បញ្ចូលកន្ទុយលេខជាបណ្តុំ', lang)}
        </h2>
        <div className="flex items-center gap-2">
          <span className="font-mono-digits rounded-md bg-slate-100 dark:bg-[var(--bg-subtle)] px-2.5 py-1 text-xs font-medium text-slate-600 dark:text-slate-300 tabular-nums">
            {selectedDate} · {selectedSession === 'PM_1630' ? '4:30 PM' : '6:30 PM'}
          </span>
          {editingOrderId && (
            <button
              type="button"
              onClick={onCancelEdit}
              className="apple-btn-press km-label h-8 inline-flex items-center gap-1 rounded-lg border border-slate-200 dark:border-[var(--border-hairline)] bg-slate-50 dark:bg-[var(--bg-subtle)] px-2.5 text-xs font-semibold text-slate-700 dark:text-slate-200"
            >
              <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
              <span>{bi('Cancel', 'បោះបង់', lang)}</span>
            </button>
          )}
        </div>
      </div>

      {rolloverSourceId && (
        <div className="flex items-center justify-between rounded-xl border border-[var(--status-success-border)] bg-[var(--status-success-bg)] px-3 py-2 text-xs font-medium text-[var(--status-success-fg)]">
          <span className="km-label">
            {bi('Rolling over balance from', 'បង្វិលសមតុល្យពីវិក្កយបត្រ', lang)} #{rolloverSourceId}
          </span>
          <button
            type="button"
            onClick={onClearRollover}
            className="km-label text-xs font-semibold underline"
          >
            {bi('Clear', 'សម្អាត', lang)}
          </button>
        </div>
      )}

      {/* SECTION 1 (Top Priority): Batch Textarea & Add Batch Action */}
      <div>
        {/* Toolbar Row */}
        <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
          <label
            htmlFor="shorthand-batch-input"
            className="km-label text-sm font-semibold text-slate-800 dark:text-slate-100"
          >
            {bi('Batch Shorthand Entry', 'បញ្ចូលលេខជាបណ្តុំ', lang)}
          </label>

          <div className="flex flex-wrap items-center gap-1.5">
            {/* Smart Handwritten Slip OCR Scanner */}
            {onOpenSlipOcr && (
              <button
                type="button"
                onClick={() => onOpenSlipOcr()}
                title={bi(
                  'Scan handwritten paper slip (Photo / Upload / Ctrl+V)',
                  'ស្កេនក្រដាសលេខអក្សរដៃ (ថតរូប / បង្ហោះ / Ctrl+V)',
                  lang
                )}
                className="apple-btn-press pos-compact-btn km-label h-8 inline-flex items-center gap-1.5 rounded-lg border border-blue-200 dark:border-blue-800/70 bg-blue-50/80 dark:bg-blue-950/40 px-2.5 text-xs font-semibold text-[#2563EB] dark:text-blue-300 hover:bg-blue-100 dark:hover:bg-blue-950/70"
              >
                <ScanText className="h-3.5 w-3.5" aria-hidden="true" />
                <span>{bi('Scan Slip', 'ស្កេនក្រដាស', lang)}</span>
              </button>
            )}

            {/* Segmented Currency Toggle */}
            <div
              title={bi('Default currency for plain numbers without $', 'រូបិយប័ណ្ណលំនាំដើមសម្រាប់លេខគ្មាន $', lang)}
              className="inline-flex items-center rounded-lg border border-slate-200 dark:border-[var(--border-hairline)] bg-slate-100 dark:bg-[var(--surface-inset)] p-0.5 text-xs font-semibold"
            >
              <button
                type="button"
                aria-pressed={inputCurrency === 'KHR'}
                onClick={() => onChangeInputCurrency('KHR')}
                className={`apple-btn-press pos-compact-btn h-7 rounded-md px-2.5 transition-colors ${
                  inputCurrency === 'KHR'
                    ? 'bg-[#0265DC] text-white shadow-xs dark:bg-[rgba(212,177,112,0.2)] dark:text-[#d4b170]'
                    : 'text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white'
                }`}
              >
                KHR ៛
              </button>
              <button
                type="button"
                aria-pressed={inputCurrency === 'USD'}
                onClick={() => onChangeInputCurrency('USD')}
                className={`apple-btn-press pos-compact-btn h-7 rounded-md px-2.5 transition-colors ${
                  inputCurrency === 'USD'
                    ? 'bg-[#0265DC] text-white shadow-xs dark:bg-[rgba(212,177,112,0.2)] dark:text-[#d4b170]'
                    : 'text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white'
                }`}
              >
                USD $
              </button>
            </div>

            {/* Compact Undo */}
            <button
              type="button"
              onClick={onUndo}
              disabled={!canUndo}
              aria-label={bi('Undo last batch edit', 'ត្រឡប់ការកែចុងក្រោយ', lang)}
              title={bi('Undo last edit (Ctrl/⌘ + Z)', 'ត្រឡប់ការកែចុងក្រោយ', lang)}
              className="apple-btn-press pos-compact-btn km-label h-8 inline-flex items-center gap-1 rounded-lg border border-slate-200 dark:border-[var(--border-hairline)] bg-white dark:bg-[var(--bg-subtle)] px-2.5 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 disabled:cursor-not-allowed disabled:opacity-45"
            >
              <Undo2 className="h-3.5 w-3.5" aria-hidden="true" />
              <span>{bi('Undo', 'ត្រឡប់', lang)}</span>
            </button>

            {/* Clear Ghost Button */}
            <button
              type="button"
              onClick={onClearInput}
              className="apple-btn-press pos-compact-btn km-label h-8 rounded-lg px-2.5 text-xs font-medium text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-[var(--bg-subtle)] hover:text-slate-900 dark:hover:text-white"
            >
              {bi('Clear', 'សម្អាត', lang)}
            </button>

            {/* Subtle ? Syntax Examples Popover */}
            <div ref={helpRef} className="relative">
              <button
                type="button"
                onClick={() => setHelpOpen((o) => !o)}
                aria-expanded={helpOpen}
                aria-label={bi('Syntax examples', 'គំរូរបៀបវាយលេខ', lang)}
                title={bi('Syntax examples & sample', 'គំរូរបៀបវាយលេខ', lang)}
                className="apple-btn-press pos-compact-btn h-8 w-8 inline-flex items-center justify-center rounded-lg border border-slate-200 dark:border-[var(--border-hairline)] bg-white dark:bg-[var(--bg-subtle)] text-slate-600 dark:text-slate-300 hover:border-[#0265DC] hover:text-[#0265DC]"
              >
                <HelpCircle className="h-4 w-4" aria-hidden="true" />
              </button>

              {helpOpen && (
                <div className="absolute right-0 z-40 mt-1.5 w-64 rounded-xl border border-slate-200 dark:border-[var(--border-hairline)] bg-white dark:bg-[var(--bg-surface)] p-3 shadow-lg">
                  <div className="km-label text-xs font-bold text-slate-900 dark:text-slate-100">
                    {bi('Shorthand Examples', 'គំរូរបៀបវាយលេខ', lang)}
                  </div>
                  <ul className="mt-2 space-y-1 font-mono-digits text-xs text-slate-700 dark:text-slate-300">
                    <li>
                      <span className="font-semibold text-slate-900 dark:text-white">213x100B</span> ·{' '}
                      <span className="km-label">{bi('Permute 6 combos on B', 'ត្រឡប់ ៦ គ្រាប់ ប៉ុស្តិ៍ B', lang)}</span>
                    </li>
                    <li>
                      <span className="font-semibold text-slate-900 dark:text-white">888-500BCD</span> ·{' '}
                      <span className="km-label">{bi('Specific posts BCD', 'កំណត់ប៉ុស្តិ៍ BCD', lang)}</span>
                    </li>
                    <li>
                      <span className="font-semibold text-slate-900 dark:text-white">20~29-500</span> ·{' '}
                      <span className="km-label">{bi('Sequence range', 'អូសលេខជាជួរ', lang)}</span>
                    </li>
                    <li>
                      <span className="font-semibold text-slate-900 dark:text-white">68-500 lo</span> ·{' '}
                      <span className="km-label">{bi('Lo all draws', 'ឡូគ្រប់រង្វាន់', lang)}</span>
                    </li>
                  </ul>
                  <button
                    type="button"
                    onClick={() => {
                      onLoadSample();
                      setHelpOpen(false);
                    }}
                    className="apple-btn-press km-label mt-2.5 h-8 w-full rounded-lg border border-[#0265DC]/30 bg-[#0265DC]/8 text-xs font-semibold text-[#0265DC] hover:bg-[#0265DC]/15 dark:border-[#d4b170]/40 dark:bg-[#d4b170]/10 dark:text-[#d4b170]"
                  >
                    {bi('Load Sample Batch', 'បញ្ចូលគំរូ', lang)}
                  </button>
                </div>
              )}
            </div>
          </div>
        </div>

        {/* Textarea Box */}
        <textarea
          ref={textareaRef}
          id="shorthand-batch-input"
          aria-label={bi('Batch ticket shorthand entry', 'ប្រអប់បញ្ចូលលេខជាបណ្តុំ', lang)}
          rows={6}
          enterKeyHint="enter"
          autoCapitalize="off"
          autoCorrect="off"
          spellCheck={false}
          value={rawText}
          onChange={onShorthandInputChange}
          onKeyDown={onShorthandKeyDown}
          onPaste={(e) => {
            if (!onOpenSlipOcr) return;
            const items = e.clipboardData?.items;
            if (!items) return;
            for (let i = 0; i < items.length; i++) {
              if (items[i].type.startsWith('image/')) {
                const file = items[i].getAsFile();
                if (file) {
                  e.preventDefault();
                  onOpenSlipOcr(file);
                  return;
                }
              }
            }
          }}
          aria-keyshortcuts="F2 Escape Control+Enter Meta+Enter"
          aria-describedby="pos-shortcut-hint"
          placeholder={`213x100B\n11-500A\n888-500BCD\n988x200CD\n542`}
          className="lottery-digits block min-h-[160px] w-full rounded-t-xl rounded-b-none border border-slate-200 dark:border-[var(--border-hairline)] bg-white dark:bg-[var(--bg-subtle)] p-3.5 text-lg leading-relaxed tracking-wide font-bold text-slate-900 dark:text-[var(--text-primary)] placeholder:font-normal placeholder:text-slate-400 focus:border-[#0265DC] focus:ring-2 focus:ring-blue-500/15 focus:outline-none"
        />

        {/* Attached Action Footer */}
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-b-xl border-x border-b border-slate-200 dark:border-[var(--border-hairline)] bg-slate-50 dark:bg-[var(--surface-inset)] px-3 py-2">
          <div className="flex flex-wrap items-center gap-1.5">
            {[
              { label: '000', insert: '000', hint: bi('Fast 000', 'វាយ 000 រហ័ស', lang) },
              { label: 'x', insert: 'x', hint: bi('Expand permutations (/ or *)', 'ត្រឡប់លេខ (/ ឬ *)', lang) },
              { label: '-', insert: '-', hint: bi('Number-Bet separator', 'សញ្ញាបំបែកលេខ និងទឹកប្រាក់', lang) },
              { label: '~', insert: '~', hint: bi('Sequence e.g. 20~29-500', 'អូសលេខជាជួរ ឧ. 20~29-500', lang) },
              { label: '$', insert: '$', hint: bi('USD unit bet', 'ទឹកប្រាក់ជាដុល្លារ ($)', lang) },
              { label: '↵', insert: '\n', hint: bi('New line', 'ចុះបន្ទាត់ថ្មី', lang) },
            ].map((btn) => (
              <button
                key={btn.label}
                type="button"
                title={btn.hint}
                onClick={() => onInsertTokenAtCursor(btn.insert)}
                className="apple-btn-press pos-compact-btn h-9 min-w-[36px] rounded-md border border-slate-200 dark:border-[var(--border-hairline)] bg-white dark:bg-[var(--bg-surface)] px-2.5 font-mono-digits text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-[var(--bg-subtle)] hover:border-slate-300"
              >
                {btn.label}
              </button>
            ))}
            <button
              type="button"
              onClick={() => setTouchNumpadOpen((prev) => !prev)}
              aria-pressed={touchNumpadOpen}
              aria-label={bi('Toggle touch numpad', 'បើក/បិទក្តារលេខប៉ះ', lang)}
              title={bi('Toggle on-screen touch numpad', 'បើក/បិទក្តារលេខប៉ះលើអេក្រង់', lang)}
              className={`apple-btn-press pos-compact-btn h-9 min-w-[36px] inline-flex items-center justify-center rounded-md border px-2 text-xs font-medium transition-colors ${
                touchNumpadOpen
                  ? 'border-[#0265DC] bg-[#0265DC]/10 text-[#0265DC] dark:border-[#d4b170] dark:bg-[rgba(212,177,112,0.16)] dark:text-[#d4b170]'
                  : 'border-slate-200 dark:border-[var(--border-hairline)] bg-white dark:bg-[var(--bg-surface)] text-slate-600 dark:text-slate-300'
              }`}
            >
              <Keyboard className="h-4 w-4" aria-hidden="true" />
            </button>
          </div>

          <button
            type="button"
            onClick={onAddBatch}
            disabled={!canAddBatch}
            aria-label={bi('Add batch to ticket summary', 'បន្ថែមចូលសង្ខេបសំបុត្រ', lang)}
            className="h-9 rounded-lg bg-[#0265DC] hover:bg-[#0052B4] px-4 text-sm font-semibold text-white inline-flex items-center gap-1.5 shadow-xs active:scale-[0.98] transition-all disabled:cursor-not-allowed disabled:bg-slate-300 disabled:text-slate-600 dark:disabled:bg-slate-700 dark:disabled:text-slate-400"
          >
            <Plus className="h-4 w-4" aria-hidden="true" />
            <span className="km-label">
              {bi('Add Batch', 'បន្ថែម', lang)}
              {draftValidCount > 0 ? ` (${draftValidCount})` : ''}
            </span>
          </button>
        </div>

        {/* Collapsible Touch Numpad for iPad / Mobile */}
        {touchNumpadOpen && (
          <TouchNumpadBar
            lang={lang}
            session={selectedSession}
            onInsert={onInsertTokenAtCursor}
            onBackspace={handleTouchBackspace}
          />
        )}

        {/* Shortcut Hint Line */}
        <p
          id="pos-shortcut-hint"
          className="km-label mt-1.5 text-[11px] font-mono-digits text-slate-500 dark:text-slate-400"
        >
          {bi(
            'F2 focus · Esc leave · / or * → x · Ctrl/⌘ + Enter add to ticket',
            'F2 ចូលវាយ · Esc ចេញ · / ឬ * → x · Ctrl/⌘ + Enter បន្ថែមចូលសំបុត្រ',
            lang
          )}
        </p>

        {/* Per-Line Syntax Error Alerts Only (old valid L1..L5 preview removed) */}
        {parsedErrors.length > 0 && (
          <div
            role="alert"
            aria-live="assertive"
            className="mt-2.5 space-y-1 rounded-xl border border-[var(--status-danger-border)] bg-[var(--status-danger-bg)] p-3 text-xs text-[var(--status-danger-fg)]"
          >
            {parsedErrors.map((err) => (
              <div key={err.lineNumber} className="font-medium">
                {bi('Line', 'ជួរ', lang)} {err.lineNumber} (“{err.rawLine}”): {err.error}
              </div>
            ))}
          </div>
        )}

        {editingOrderId && (
          <div className="mt-3">
            <label
              htmlFor="edit-revision-reason"
              className="km-label mb-1 block text-xs font-medium text-slate-600 dark:text-slate-300"
            >
              {bi('Revision Note (Audit Trail)', 'មូលហេតុនៃការកែប្រែ', lang)}
            </label>
            <input
              id="edit-revision-reason"
              type="text"
              value={editReason}
              onChange={(e) => onChangeEditReason(e.target.value)}
              placeholder={bi('e.g. Buyer adjusted bet or post', 'ឧ. អតិថិជនកែទឹកប្រាក់ ឬប៉ុស្តិ៍', lang)}
              className="h-10 w-full rounded-xl border border-slate-200 dark:border-[var(--border-hairline)] bg-slate-50 dark:bg-[var(--bg-subtle)] px-3 text-sm text-slate-900 dark:text-[var(--text-primary)] focus:border-[#0265DC] focus:bg-white dark:focus:bg-[var(--bg-surface)] focus:outline-none"
            />
          </div>
        )}
      </div>

      {/* SECTION 2 (Middle): Customer / Agent & Payment Mode */}
      <div className="space-y-3.5 border-t border-slate-200 dark:border-[var(--border-hairline)] pt-4">
        {/* Customer / Agent Row */}
        <div>
          <label
            htmlFor="pos-buyer-combobox"
            className="km-label mb-1.5 block text-sm font-semibold text-slate-800 dark:text-slate-100"
          >
            {bi('Customer / Agent', 'អតិថិជន / ភ្នាក់ងារ', lang)}
          </label>

          <div className="flex items-stretch gap-2">
            <div ref={buyerComboRef} className="relative min-w-0 flex-1">
              <button
                id="pos-buyer-combobox"
                type="button"
                aria-expanded={buyerComboOpen}
                aria-haspopup="listbox"
                onClick={onToggleBuyerCombo}
                className="h-10 w-full flex items-center justify-between gap-2 rounded-xl border border-slate-200 dark:border-[var(--border-hairline)] bg-white dark:bg-[var(--bg-subtle)] px-3 text-left text-sm font-medium text-slate-900 dark:text-[var(--text-primary)] hover:border-slate-300 focus:border-[#0265DC] focus:outline-none"
              >
                <span className="min-w-0 flex-1 truncate km-label">
                  {selectedBuyer
                    ? selectedBuyer.name.includes('%)')
                      ? selectedBuyer.name
                      : `${selectedBuyer.name} (${selectedBuyer.discountPercent}%)`
                    : bi('Select Customer / Agent', 'ជ្រើសរើសអតិថិជន', lang)}
                </span>
                <ChevronDown className="h-4 w-4 shrink-0 text-slate-500" aria-hidden="true" />
              </button>

              {buyerComboOpen && (
                <div className="absolute left-0 right-0 z-40 mt-1.5 rounded-xl border border-slate-200 dark:border-[var(--border-hairline)] bg-white dark:bg-[var(--bg-surface)] shadow-lg overflow-hidden">
                  <div className="border-b border-slate-200 dark:border-[var(--border-hairline)] p-2">
                    <div className="relative">
                      <Search
                        className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-400"
                        aria-hidden="true"
                      />
                      <input
                        type="text"
                        autoFocus
                        role="combobox"
                        aria-expanded={buyerComboOpen}
                        aria-controls="pos-buyer-listbox"
                        aria-activedescendant={
                          filteredBuyers[activeBuyerIdx]
                            ? `pos-buyer-opt-${filteredBuyers[activeBuyerIdx].id}`
                            : undefined
                        }
                        value={buyerQuery}
                        onChange={(e) => {
                          onChangeBuyerQuery(e.target.value);
                          setActiveBuyerIdx(0);
                        }}
                        onKeyDown={(e) => {
                          if (e.key === 'Escape') {
                            e.preventDefault();
                            onToggleBuyerCombo();
                          } else if (e.key === 'ArrowDown' && filteredBuyers.length > 0) {
                            e.preventDefault();
                            setActiveBuyerIdx((idx) => (idx + 1) % filteredBuyers.length);
                          } else if (e.key === 'ArrowUp' && filteredBuyers.length > 0) {
                            e.preventDefault();
                            setActiveBuyerIdx((idx) =>
                              idx <= 0 ? filteredBuyers.length - 1 : idx - 1
                            );
                          } else if (e.key === 'Home' && filteredBuyers.length > 0) {
                            e.preventDefault();
                            setActiveBuyerIdx(0);
                          } else if (e.key === 'End' && filteredBuyers.length > 0) {
                            e.preventDefault();
                            setActiveBuyerIdx(filteredBuyers.length - 1);
                          } else if (e.key === 'Enter' && filteredBuyers.length > 0) {
                            e.preventDefault();
                            const chosen = filteredBuyers[activeBuyerIdx] ?? filteredBuyers[0];
                            onSelectBuyer(chosen.id);
                          }
                        }}
                        aria-label={bi('Search customer name, phone, or code', 'ស្វែងរកឈ្មោះ ឬលេខទូរស័ព្ទអតិថិជន', lang)}
                        placeholder={bi('Search name, phone, or code...', 'ស្វែងរកឈ្មោះ លេខទូរស័ព្ទ ឬកូដ...', lang)}
                        className="h-9 w-full rounded-lg border border-slate-200 dark:border-[var(--border-hairline)] bg-slate-50 dark:bg-[var(--bg-subtle)] pl-8 pr-3 text-xs text-slate-900 dark:text-[var(--text-primary)] focus:border-[#0265DC] focus:outline-none"
                      />
                    </div>
                  </div>

                  <ul
                    id="pos-buyer-listbox"
                    role="listbox"
                    className="max-h-60 overflow-y-auto divide-y divide-slate-100 dark:divide-[var(--border-hairline)] p-1"
                  >
                    {filteredBuyers.length === 0 ? (
                      <li role="presentation" className="km-label px-3 py-3 text-center text-xs text-slate-500">
                        {bi('No matching buyer found', 'រកមិនឃើញអតិថិជនត្រូវនឹងការស្វែងរកទេ', lang)}
                      </li>
                    ) : (
                      filteredBuyers.map((b, idx) => {
                        const isSelected = b.id === selectedBuyer?.id;
                        const isHighlighted = idx === activeBuyerIdx;
                        return (
                          <li key={b.id} role="presentation">
                            <button
                              id={`pos-buyer-opt-${b.id}`}
                              type="button"
                              role="option"
                              aria-selected={isSelected}
                              onMouseEnter={() => setActiveBuyerIdx(idx)}
                              onClick={() => onSelectBuyer(b.id)}
                              className={`w-full min-h-[42px] rounded-lg px-2.5 py-2 text-left transition-colors flex items-start justify-between gap-2 ${
                                isSelected
                                  ? 'bg-[#0265DC]/10 text-[#0265DC] dark:bg-[rgba(212,177,112,0.14)] dark:text-[#d4b170]'
                                  : isHighlighted
                                    ? 'bg-slate-100 dark:bg-[var(--bg-subtle)] text-slate-900 dark:text-[var(--text-primary)]'
                                    : 'hover:bg-slate-50 dark:hover:bg-[var(--bg-subtle)] text-slate-900 dark:text-[var(--text-primary)]'
                              }`}
                            >
                              <div className="min-w-0 flex-1">
                                <div className="text-[13px] font-semibold leading-snug break-words">
                                  {b.name}
                                </div>
                                <div className="mt-0.5 font-mono-digits text-[11px] text-slate-500 dark:text-slate-400">
                                  {b.role === 'AGENT'
                                    ? bi('Agent', 'ភ្នាក់ងារ', lang)
                                    : b.role === 'VIP'
                                      ? 'VIP'
                                      : bi('Walk-in', 'អតិថិជនទូទៅ', lang)}
                                  {b.phone ? ` · ${b.phone}` : ''} · {bi('Disc', 'កាត់ទឹក', lang)}{' '}
                                  {b.discountPercent}%
                                </div>
                              </div>
                              {isSelected && (
                                <Check
                                  className="mt-0.5 h-4 w-4 shrink-0 text-[#0265DC] dark:text-[#d4b170]"
                                  aria-hidden="true"
                                />
                              )}
                            </button>
                          </li>
                        );
                      })
                    )}
                  </ul>
                </div>
              )}
            </div>

            <button
              type="button"
              onClick={onEditSelectedBuyer}
              disabled={!selectedBuyer}
              aria-label={bi('Edit selected customer', 'កែប្រែអតិថិជនដែលបានជ្រើស', lang)}
              title={bi('Edit selected customer', 'កែប្រែអតិថិជនដែលបានជ្រើស', lang)}
              className="apple-btn-press h-10 w-10 shrink-0 inline-flex items-center justify-center rounded-xl border border-slate-200 dark:border-[var(--border-hairline)] bg-white dark:bg-[var(--bg-subtle)] text-slate-600 dark:text-slate-300 hover:border-[#0265DC] hover:text-[#0265DC] disabled:opacity-45"
            >
              <Edit3 className="h-4 w-4" aria-hidden="true" />
            </button>

            <button
              type="button"
              onClick={onAddNewBuyer}
              aria-label={bi('Add new customer', 'បន្ថែមអតិថិជនថ្មី', lang)}
              title={bi('Add new buyer or agent', 'បន្ថែមអតិថិជន ឬភ្នាក់ងារថ្មី', lang)}
              className="apple-btn-press km-label h-10 shrink-0 inline-flex items-center justify-center gap-1.5 rounded-xl bg-[#0265DC] hover:bg-[#0052B4] px-3.5 text-xs font-semibold text-white whitespace-nowrap shadow-xs transition-colors"
            >
              <UserPlus className="h-3.5 w-3.5" aria-hidden="true" />
              <span>{bi('+ New', '+ ថ្មី', lang)}</span>
            </button>
          </div>
        </div>

        {/* Payment Status Row */}
        <div>
          <div className="mb-1.5 flex items-center justify-between gap-2">
            <span className="km-label text-sm font-semibold text-slate-800 dark:text-slate-100">
              {bi('Payment', 'ការទូទាត់', lang)}
            </span>
            <span className="km-label text-xs text-slate-500 dark:text-slate-400">
              {bi('Default', 'លំនាំដើម', lang)}: {defaultBuyerPayLabel}
            </span>
          </div>

          <div className="grid min-h-[40px] grid-cols-2 gap-1 rounded-xl bg-slate-100 dark:bg-[var(--surface-inset)] p-1">
            <button
              type="button"
              onClick={() => onChangePaymentMode('CASH')}
              aria-pressed={paymentMode === 'CASH'}
              className={`apple-btn-press km-label min-h-[32px] rounded-lg px-3 text-xs whitespace-nowrap transition-all ${
                paymentMode === 'CASH'
                  ? 'bg-[#0F766E] text-white font-semibold shadow-xs'
                  : 'text-slate-600 dark:text-slate-300 font-medium hover:text-slate-900 dark:hover:text-white'
              }`}
            >
              {bi('Paid', 'បង់លុយ', lang)}
            </button>
            <button
              type="button"
              onClick={() => onChangePaymentMode('CREDIT')}
              aria-pressed={paymentMode === 'CREDIT'}
              className={`apple-btn-press km-label min-h-[32px] rounded-lg px-3 text-xs whitespace-nowrap transition-all ${
                paymentMode === 'CREDIT'
                  ? 'bg-[#B45309] text-white font-semibold shadow-xs'
                  : 'text-slate-600 dark:text-slate-300 font-medium hover:text-slate-900 dark:hover:text-white'
              }`}
            >
              {bi('Credit', 'ជំពាក់', lang)}
            </button>
          </div>
        </div>

        {/* Budget Cap Progress Meter (shown only if customer has cap) */}
        {selectedBuyer && selectedBuyer.sessionBudgetLimitKHR !== null && (
          <div
            className={`rounded-xl border p-3 ${
              buyerSessionStats.overByKHR > 0
                ? 'border-[var(--status-danger-border)] bg-[var(--status-danger-bg)]'
                : 'border-slate-200 dark:border-[var(--border-hairline)] bg-slate-50 dark:bg-[var(--bg-subtle)]'
            }`}
          >
            <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
              <span className="km-label font-semibold text-slate-900 dark:text-slate-100">
                {bi('Session Budget Cap', 'កម្រិតថវិកាវគ្គ', lang)}
              </span>
              <span className="font-mono-digits font-semibold text-slate-900 dark:text-slate-100 tabular-nums">
                {formatKHR(buyerSessionStats.projectedTotalKHR)} /{' '}
                {formatKHR(selectedBuyer.sessionBudgetLimitKHR)}
              </span>
            </div>
            <div className="mt-1.5 h-2 w-full overflow-hidden rounded-full bg-slate-200 dark:bg-slate-700">
              <div
                className={`h-full transition-all ${
                  buyerSessionStats.overByKHR > 0
                    ? 'bg-[#DC2626]'
                    : budgetPct >= 80
                      ? 'bg-[#D97706]'
                      : 'bg-[#0D9488]'
                }`}
                style={{ width: `${budgetPct}%` }}
              />
            </div>
            <div className="km-label mt-1.5 text-[11px] text-slate-600 dark:text-slate-400 tabular-nums">
              {bi('Prior', 'ចាស់', lang)}: {formatKHR(buyerSessionStats.alreadySpentKHR)} ·{' '}
              {bi('Remaining', 'នៅសល់', lang)}: {formatKHR(buyerSessionStats.remainingBeforeDraftKHR)}
            </div>

            {buyerSessionStats.overByKHR > 0 && (
              <div className="mt-2.5 space-y-2 border-t border-[var(--status-danger-border)] pt-2">
                <div className="km-label flex items-center gap-1.5 text-xs font-semibold text-[var(--status-danger-fg)]">
                  <AlertTriangle className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                  <span>
                    {bi('Exceeds cap by', 'លើសកម្រិតថវិកាចំនួន', lang)}{' '}
                    {formatKHR(buyerSessionStats.overByKHR)}
                  </span>
                </div>
                <div className="flex flex-wrap gap-1.5">
                  <button
                    type="button"
                    onClick={onCapToRemainingBudget}
                    className="apple-btn-press km-label h-9 rounded-lg bg-[#DC2626] px-3 text-xs font-semibold text-white hover:bg-[#b91c1c]"
                  >
                    {bi('Cap to Remaining', 'កាត់ត្រឹមសល់', lang)} (
                    {formatKHR(buyerSessionStats.remainingBeforeDraftKHR)})
                  </button>
                  {selectedBuyer.allowCreditOverflow && paymentMode !== 'CREDIT' && (
                    <button
                      type="button"
                      onClick={onMoveOverflowToCredit}
                      className="apple-btn-press km-label h-9 rounded-lg border border-[var(--status-warning-border)] bg-[var(--status-warning-bg)] px-3 text-xs font-semibold text-[var(--status-warning-fg)]"
                    >
                      {bi('Move to Credit', 'ប្តូរទៅជំពាក់', lang)}
                    </button>
                  )}
                </div>
              </div>
            )}
          </div>
        )}
      </div>

      {/* SECTION 3 (Bottom): Batch Post Preset Selector */}
      <div className="border-t border-slate-200 dark:border-[var(--border-hairline)] pt-4">
        <div className="mb-2.5 flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <span className="km-label text-sm font-semibold text-slate-800 dark:text-slate-100">
              {bi('Target Posts', 'ជ្រើសរើសប៉ុស្តិ៍', lang)}
            </span>
            <span className="km-label font-mono-digits rounded-md bg-slate-100 dark:bg-[var(--bg-subtle)] px-2 py-0.5 text-[11px] font-semibold text-slate-600 dark:text-slate-300 tabular-nums">
              (
              {targetMode === 'LO'
                ? `Lo ${loSlot2D}/${loSlot3D}`
                : `${selectedPosts.length} ${bi('active', 'សកម្ម', lang)}`}
              )
            </span>
          </div>

          <div className="flex flex-wrap items-center gap-1.5">
            <button
              type="button"
              onClick={() => onSelectPresetPosts([...ABCD_POSTS])}
              className="apple-btn-press pos-compact-btn h-7 rounded-lg border border-slate-200 dark:border-[var(--border-hairline)] bg-white dark:bg-[var(--bg-subtle)] px-2.5 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 hover:border-[#0265DC]"
            >
              {!isDaytimeVnSession(selectedSession) ? 'ABCD (4)' : 'ABCD'}
            </button>
            {isDaytimeVnSession(selectedSession) && (
              <>
                <button
                  type="button"
                  onClick={() => onSelectPresetPosts([...FIN_POSTS])}
                  className="apple-btn-press pos-compact-btn h-7 rounded-lg border border-slate-200 dark:border-[var(--border-hairline)] bg-white dark:bg-[var(--bg-subtle)] px-2.5 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 hover:border-[#0265DC]"
                >
                  FIN
                </button>
                <button
                  type="button"
                  onClick={() => onSelectPresetPosts([...KPOZ_POSTS])}
                  className="apple-btn-press pos-compact-btn h-7 rounded-lg border border-slate-200 dark:border-[var(--border-hairline)] bg-white dark:bg-[var(--bg-subtle)] px-2.5 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 hover:border-[#0265DC]"
                >
                  KPOZ
                </button>
                <button
                  type="button"
                  onClick={() => onSelectPresetPosts([...PM_CORE_POSTS])}
                  className="apple-btn-press pos-compact-btn km-label h-7 rounded-lg border border-slate-200 dark:border-[var(--border-hairline)] bg-white dark:bg-[var(--bg-subtle)] px-2.5 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 hover:border-[#0265DC]"
                >
                  {bi('All (7)', 'ទាំង ៧', lang)}
                </button>
              </>
            )}
          </div>
        </div>

        {/* Post Button Grid (Daytime VN: 11 posts + Lo | Evening VN: ABCD + Lo | Khmer: ABCD only) */}
        <div
          className={`grid gap-2 ${
            isKhmerSession(selectedSession)
              ? 'grid-cols-4'
              : isDaytimeVnSession(selectedSession)
                ? 'grid-cols-4'
                : 'grid-cols-5'
          }`}
        >
          {(isDaytimeVnSession(selectedSession) ? VN_EXTENDED_POSTS : sessionPosts).map((post) => {
            const active = targetMode === 'CHANNEL' && selectedPosts.includes(post);
            const isExtraPost = KPOZ_POSTS.includes(post);
            return (
              <button
                key={post}
                type="button"
                onClick={() => onTogglePost(post)}
                aria-pressed={active}
                title={bi(POST_LABELS[post].en, POST_LABELS[post].km, lang)}
                className={`apple-btn-press km-label h-11 rounded-xl border text-base font-bold whitespace-nowrap transition-all ${
                  active
                    ? 'border-[#0265DC] bg-[#0265DC] text-white shadow-xs dark:border-[#d4b170] dark:bg-[rgba(212,177,112,0.18)] dark:text-[#d4b170]'
                    : isExtraPost
                      ? 'border-indigo-200/80 bg-indigo-50/40 text-indigo-700 hover:border-indigo-300 dark:border-indigo-800/60 dark:bg-indigo-950/25 dark:text-indigo-300'
                      : 'border-slate-200 bg-slate-50 text-slate-600 hover:border-slate-300 hover:text-slate-900 dark:border-[var(--border-hairline)] dark:bg-[var(--bg-subtle)] dark:text-slate-300 dark:hover:text-white'
                }`}
              >
                {POST_LABELS[post].short}
              </button>
            );
          })}

          {isLoAllowedInSession(selectedSession) && (
            <button
              type="button"
              onClick={onToggleTargetLo}
              aria-pressed={targetMode === 'LO'}
              title={`${bi('Lo', 'ឡូ', lang)} · 2D×${loSlot2D} / 3D×${loSlot3D}`}
              className={`apple-btn-press h-11 rounded-xl border text-sm font-bold whitespace-nowrap flex flex-col items-center justify-center leading-tight transition-all ${
                targetMode === 'LO'
                  ? 'border-[#0265DC] bg-[#0265DC] text-white shadow-xs dark:border-[#d4b170] dark:bg-[rgba(212,177,112,0.18)] dark:text-[#d4b170]'
                  : 'border-slate-200 bg-slate-50 text-slate-600 hover:border-slate-300 hover:text-slate-900 dark:border-[var(--border-hairline)] dark:bg-[var(--bg-subtle)] dark:text-slate-300 dark:hover:text-white'
              }`}
            >
              <span>Lo</span>
              <span className="font-mono-digits text-[10px] leading-none">
                {loSlot2D}/{loSlot3D}
              </span>
            </button>
          )}
        </div>
      </div>
    </div>
  );
};
