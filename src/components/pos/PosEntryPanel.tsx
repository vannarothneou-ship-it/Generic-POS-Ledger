import React from 'react';
import {
  AlertTriangle,
  Check,
  ChevronDown,
  Edit3,
  RotateCcw,
  Search,
  Undo2,
  UserPlus,
} from 'lucide-react';
import {
  ABCD_POSTS,
  AllocationMode,
  BuyerProfile,
  FIN_POSTS,
  LanguageMode,
  OrderCurrency,
  OrderLine,
  ParsedLineResult,
  PaymentMode,
  POST_LABELS,
  PostId,
  SessionId,
} from '../../types/pos';
import { bi, formatKHR, formatPostBadge } from '../../utils/formatters';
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
  onLoadSample: () => void;
  onClearInput: () => void;
  canUndo: boolean;
  onUndo: () => void;
  activeLines: OrderLine[];
  parsedResults: ParsedLineResult[];
  parsedErrors: ParsedLineResult[];
  pinnedMode: AllocationMode;
  pinnedPosts: PostId[];
  manualLinesOverride: boolean;
  totalExpandedEntries: number;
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
  onLoadSample,
  onClearInput,
  canUndo,
  onUndo,
  activeLines,
  parsedResults,
  parsedErrors,
  pinnedMode,
  pinnedPosts,
  manualLinesOverride,
  totalExpandedEntries,
}) => {
  return (
    <div className="ledger-card rounded-[6px] border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-4">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--border-hairline)] pb-3">
        <h2 className="apple-display km-label text-[15px] font-semibold text-[var(--text-primary)]">
          {editingOrderId
            ? `${bi('Editing Ticket', 'កែប្រែសំបុត្រ', lang)} #${editingOrderId}`
            : bi('New Batch Ticket', 'បញ្ចូលកន្ទុយលេខជាបណ្តុំ', lang)}
        </h2>
        <div className="flex items-center gap-2">
          <span className="font-mono-digits text-[11px] text-[var(--text-muted)]">
            {selectedDate} · {selectedSession === 'PM_1630' ? '4:30 PM' : '6:30 PM'}
          </span>
          {editingOrderId && (
            <button
              type="button"
              onClick={onCancelEdit}
              className="apple-btn-press km-label min-h-[36px] inline-flex items-center gap-1 rounded-[6px] border border-[var(--border-hairline)] bg-[var(--bg-subtle)] px-2.5 text-xs font-medium text-[var(--text-secondary)]"
            >
              <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
              <span>{bi('Cancel', 'បោះបង់', lang)}</span>
            </button>
          )}
        </div>
      </div>

      {rolloverSourceId && (
        <div className="mt-3 flex items-center justify-between rounded-[6px] border border-[var(--status-success-border)] bg-[var(--status-success-bg)] px-3 py-2 text-xs font-medium text-[var(--status-success-fg)]">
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

      {/* Target Posts Selector moved to top for rapid numpad/iPad entry */}
      <div className="mt-3.5">
        <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
          <span className="km-label text-[13px] font-medium text-[var(--text-secondary)]">
            {bi('Target Posts', 'ជ្រើសរើសប៉ុស្តិ៍', lang)}{' '}
            <span className="font-mono-digits text-[11px] text-[var(--text-muted)]">
              ({targetMode === 'LO'
                ? `Lo · 2D×${loSlot2D} / 3D×${loSlot3D}`
                : `${selectedPosts.length} ${bi('active', 'សកម្ម', lang)}`})
            </span>
          </span>
          <div className="flex flex-wrap items-center gap-1">
            <button
              type="button"
              onClick={() => onSelectPresetPosts([...ABCD_POSTS])}
              className="apple-btn-press pos-compact-btn h-7 rounded-[6px] border border-[var(--border-hairline)] bg-[var(--bg-subtle)] px-2.5 text-[11px] font-semibold text-[var(--text-secondary)] hover:border-[var(--accent-primary)]"
            >
              {selectedSession === 'EV_1830' ? 'ABCD (4)' : 'ABCD'}
            </button>
            {selectedSession === 'PM_1630' && (
              <>
                <button
                  type="button"
                  onClick={() => onSelectPresetPosts([...FIN_POSTS])}
                  className="apple-btn-press pos-compact-btn h-7 rounded-[6px] border border-[var(--border-hairline)] bg-[var(--bg-subtle)] px-2.5 text-[11px] font-semibold text-[var(--text-secondary)] hover:border-[var(--accent-primary)]"
                >
                  FIN
                </button>
                <button
                  type="button"
                  onClick={() => onSelectPresetPosts([...sessionPosts])}
                  className="apple-btn-press pos-compact-btn km-label h-7 rounded-[6px] border border-[var(--border-hairline)] bg-[var(--bg-subtle)] px-2.5 text-[11px] font-semibold text-[var(--text-secondary)] hover:border-[var(--accent-primary)]"
                >
                  {bi('All (7)', 'ទាំង ៧', lang)}
                </button>
              </>
            )}
          </div>
        </div>

        <div
          className={`grid gap-1.5 ${
            selectedSession === 'PM_1630' ? 'grid-cols-4' : 'grid-cols-5'
          }`}
        >
          {sessionPosts.map((post) => {
            const active = targetMode === 'CHANNEL' && selectedPosts.includes(post);
            return (
              <button
                key={post}
                type="button"
                onClick={() => onTogglePost(post)}
                aria-pressed={active}
                title={POST_LABELS[post].en}
                className={`apple-btn-press km-label min-h-[46px] rounded-[6px] border px-2 text-base font-bold whitespace-nowrap transition-colors ${
                  active
                    ? 'border-[#0066cc] bg-[#0066cc] text-white dark:border-[#C9A86A] dark:bg-[rgba(201,168,106,0.16)] dark:text-[#C9A86A]'
                    : 'border-[var(--border-hairline)] bg-[var(--bg-subtle)] text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                }`}
              >
                {POST_LABELS[post].short}
              </button>
            );
          })}
          <button
            type="button"
            onClick={onToggleTargetLo}
            aria-pressed={targetMode === 'LO'}
            title={`Lo (ឡូ) · 2D×${loSlot2D} / 3D×${loSlot3D}`}
            className={`apple-btn-press min-h-[46px] rounded-[6px] border px-2 text-sm font-bold whitespace-nowrap flex flex-col items-center justify-center leading-tight ${
              targetMode === 'LO'
                ? 'border-[#0F766E] bg-[#0F766E] text-white dark:border-[#C9A86A] dark:bg-[rgba(201,168,106,0.16)] dark:text-[#C9A86A]'
                : 'border-[var(--border-hairline)] bg-[var(--bg-subtle)] text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
            }`}
          >
            <span>Lo</span>
            <span className="font-mono-digits text-[10px] opacity-85">
              {loSlot2D}/{loSlot3D}
            </span>
          </button>
        </div>
      </div>

      {/* Shorthand Multi-Line Textarea + Docked Symbol Helper Bar */}
      <div className="mt-4">
        <div className="mb-1.5 flex flex-wrap items-center justify-between gap-2">
          <label
            htmlFor="shorthand-batch-input"
            className="km-label text-[13px] font-medium text-[var(--text-secondary)]"
          >
            {bi('Batch Shorthand Entry', 'បញ្ចូលលេខជាបណ្តុំ', lang)}
          </label>
          <div className="flex flex-wrap items-center gap-1.5">
            <div
              title={bi('Default currency for plain numbers without $', 'រូបិយប័ណ្ណលំនាំដើមសម្រាប់លេខគ្មាន $', lang)}
              className="inline-flex rounded-[6px] border border-[var(--border-hairline)] bg-[var(--surface-inset)] p-0.5 text-[11px] font-semibold"
            >
              <button
                type="button"
                aria-pressed={inputCurrency === 'KHR'}
                onClick={() => onChangeInputCurrency('KHR')}
                className={`apple-btn-press pos-compact-btn h-7 rounded-[4px] px-2 ${
                  inputCurrency === 'KHR'
                    ? 'bg-[#0066cc] text-white dark:bg-[rgba(201,168,106,0.14)] dark:text-[#C9A86A]'
                    : 'text-[var(--text-secondary)]'
                }`}
              >
                KHR ៛
              </button>
              <button
                type="button"
                aria-pressed={inputCurrency === 'USD'}
                onClick={() => onChangeInputCurrency('USD')}
                className={`apple-btn-press pos-compact-btn h-7 rounded-[4px] px-2 ${
                  inputCurrency === 'USD'
                    ? 'bg-[#0066cc] text-white dark:bg-[rgba(201,168,106,0.14)] dark:text-[#C9A86A]'
                    : 'text-[var(--text-secondary)]'
                }`}
              >
                USD $
              </button>
            </div>

            <button
              type="button"
              onClick={onUndo}
              disabled={!canUndo}
              aria-label={bi('Undo last batch edit', 'ត្រឡប់ការកែចុងក្រោយ', lang)}
              title={bi('Undo last edit (Ctrl/⌘ + Z)', 'ត្រឡប់ការកែចុងក្រោយ', lang)}
              className="apple-btn-press pos-compact-btn km-label h-7 inline-flex items-center gap-1 rounded-[6px] border border-[var(--border-hairline)] bg-[var(--bg-subtle)] px-2 text-[11px] font-semibold text-[var(--text-secondary)] disabled:cursor-not-allowed disabled:opacity-45"
            >
              <Undo2 className="h-3 w-3" aria-hidden="true" />
              <span>{bi('Undo', 'ត្រឡប់', lang)}</span>
            </button>

            <button
              type="button"
              onClick={onLoadSample}
              className="apple-btn-press pos-compact-btn km-label h-7 rounded-[6px] border border-[var(--border-hairline)] bg-[var(--bg-subtle)] px-2 text-[11px] font-semibold text-[#005bb5] dark:text-[#C9A86A]"
            >
              {bi('Sample', 'គំរូ', lang)}
            </button>
            <button
              type="button"
              onClick={onClearInput}
              className="apple-btn-press pos-compact-btn km-label h-7 rounded-[6px] border border-[var(--border-hairline)] bg-[var(--bg-subtle)] px-2 text-[11px] font-semibold text-[var(--text-secondary)]"
            >
              {bi('Clear', 'សម្អាត', lang)}
            </button>
          </div>
        </div>

        <textarea
          ref={textareaRef}
          id="shorthand-batch-input"
          aria-label={bi('Batch ticket shorthand entry', 'ប្រអប់បញ្ចូលលេខជាបណ្តុំ', lang)}
          rows={6}
          autoCapitalize="off"
          autoCorrect="off"
          spellCheck={false}
          value={rawText}
          onChange={onShorthandInputChange}
          onKeyDown={onShorthandKeyDown}
          aria-keyshortcuts="F2 Escape Control+Enter Meta+Enter"
          aria-describedby="pos-shortcut-hint"
          placeholder={`213x100B\n11-500A\n888-500BCD\n988x200CD\n542`}
          className="font-mono-digits block w-full rounded-t-[6px] rounded-b-none border border-[var(--border-hairline)] bg-[var(--bg-subtle)] p-3 text-lg sm:text-xl font-bold tracking-wide leading-relaxed text-[var(--text-primary)] focus:border-[var(--focus-ring)] focus:bg-[var(--bg-surface)] focus:outline-none"
        />

        {/* Seamlessly Docked Symbol Helper Bar */}
        <div className="rounded-b-[6px] border border-t-0 border-[var(--border-hairline)] bg-[var(--bg-subtle)] px-2.5 py-1.5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-1">
              {[
                { label: '000', insert: '000', hint: 'Fast 000' },
                { label: 'x (Perm)', insert: 'x', hint: 'Expand permutations (/ or *)' },
                { label: '- (Bet)', insert: '-', hint: 'Number-Bet separator' },
                { label: '~ (Seq)', insert: '~', hint: 'Sequence e.g. 20~29-500' },
                { label: '$', insert: '$', hint: 'USD unit bet' },
              ].map((btn) => (
                <button
                  key={btn.label}
                  type="button"
                  title={btn.hint}
                  onClick={() => onInsertTokenAtCursor(btn.insert)}
                  className="apple-btn-press pos-compact-btn h-7 rounded-[5px] border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-2 font-mono-digits text-[11px] font-medium text-[var(--text-primary)] hover:border-[var(--accent-primary)]"
                >
                  {btn.label}
                </button>
              ))}
            </div>
            <span id="pos-shortcut-hint" className="km-label text-[11px] font-mono-digits text-[var(--text-muted)]">
              {bi(
                'F2 focus · Esc leave · / or * → x · Ctrl/⌘ + Enter issue',
                'F2 ចូលវាយ · Esc ចេញ · / ឬ * → x · Ctrl/⌘ + Enter ចេញវិក្កយបត្រ',
                lang
              )}
            </span>
          </div>
        </div>

        {/* Live Validation & Pinned Posts Status Bar */}
        <div className="mt-2 flex flex-wrap items-center justify-between gap-2 rounded-[6px] border border-[var(--border-hairline)] bg-[var(--bg-subtle)] px-3 py-1.5 text-xs font-mono-digits">
          <div className="flex flex-wrap items-center gap-2.5">
            <span className="km-label font-semibold text-[var(--status-success-fg)]">
              {activeLines.length} {bi(activeLines.length === 1 ? 'valid line' : 'valid lines', 'ជួរត្រឹមត្រូវ', lang)}
            </span>
            {parsedErrors.length > 0 && !manualLinesOverride && (
              <span className="km-label font-semibold text-[var(--status-danger-fg)]">
                {parsedErrors.length} {bi('invalid', 'ខុសទម្រង់', lang)}
              </span>
            )}
            <span className="km-label text-[var(--text-muted)]">
              {totalExpandedEntries} {bi('bets', 'ក្បាល', lang)}
            </span>
          </div>
          <span className="km-label rounded-[4px] border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-1.5 py-0.5 text-[11px] font-medium text-[var(--text-secondary)]">
            {bi('Pin Posts', 'ប៉ុស្តិ៍ជាប់', lang)}:{' '}
            {pinnedMode === 'LO'
              ? `Lo (2D×${loSlot2D}/3D×${loSlot3D})`
              : pinnedPosts.map(formatPostBadge).join('') || '—'}
          </span>
        </div>

        {/* Inline Per-Line Parse Preview & Line-Level Errors */}
        {parsedResults.length > 0 && !manualLinesOverride && (
          <div
            aria-label={bi('Inline line-by-line parse preview', 'ការមើលលទ្ធផលបំបែកតាមជួរ', lang)}
            aria-live="polite"
            className="mt-2 max-h-44 overflow-y-auto rounded-[6px] border border-[var(--border-hairline)] bg-[var(--bg-subtle)] divide-y divide-[var(--border-hairline)] text-xs"
          >
            {parsedResults.map((res) => {
              if (res.isHeaderOnly) {
                return (
                  <div
                    key={`prev_${res.lineNumber}`}
                    className="flex items-center justify-between gap-2 px-2.5 py-1.5 text-[11px] text-[var(--text-muted)]"
                  >
                    <span className="font-mono-digits">
                      L{res.lineNumber} · {res.rawLine}
                    </span>
                    <span className="km-label status-badge">
                      {res.headerPosts
                        ? `${bi('Post Pin', 'ប៉ុស្តិ៍ជាប់', lang)}: ${res.headerPosts.map(formatPostBadge).join('')}`
                        : `${bi('Post Pin', 'ប៉ុស្តិ៍ជាប់', lang)}: Lo`}
                    </span>
                  </div>
                );
              }
              if (res.error) {
                return (
                  <div
                    key={`prev_${res.lineNumber}`}
                    role="alert"
                    className="flex flex-wrap items-start justify-between gap-2 bg-[var(--status-danger-bg)] px-2.5 py-1.5 text-[var(--status-danger-fg)]"
                  >
                    <span className="font-mono-digits font-semibold">
                      {bi('Line', 'ជួរ', lang)} {res.lineNumber} (“{res.rawLine}”)
                    </span>
                    <span className="km-label font-medium">{res.error}</span>
                  </div>
                );
              }
              if (!res.line) return null;
              const line = res.line;
              const slots =
                line.allocationMode === 'LO'
                  ? line.loSlotCount ?? (line.skuTier === 'TIER_3' ? loSlot3D : loSlot2D)
                  : line.posts.length;
              const qty = line.expandedNumbers.length * slots;
              const amtLabel =
                line.currency === 'USD'
                  ? `${line.originalAmount}$`
                  : `${line.originalAmount.toLocaleString('en-US')}៛`;
              const channelLabel =
                line.allocationMode === 'LO'
                  ? `Lo ${line.skuTier === 'TIER_3' ? '3D' : '2D'}×${slots}`
                  : line.posts.map(formatPostBadge).join('') || '—';

              return (
                <div
                  key={`prev_${res.lineNumber}`}
                  className="flex flex-wrap items-center justify-between gap-2 px-2.5 py-1 text-[11px]"
                >
                  <div className="flex items-center gap-2 font-mono-digits">
                    <span className="text-[var(--text-muted)]">L{res.lineNumber}</span>
                    <span className="font-medium text-[var(--text-primary)]">{line.normalizedCode}</span>
                    <span className="text-[var(--text-muted)]">
                      {line.expandedNumbers.length}×{slots} ({qty} {bi('bets', 'ក្បាល', lang)})
                    </span>
                  </div>
                  <div className="flex items-center gap-2 font-mono-digits">
                    <span className="text-[var(--text-secondary)]">
                      {amtLabel} · {channelLabel}
                    </span>
                    <span className="font-medium text-[var(--text-primary)]">
                      {formatKHR(line.lineGrossKHR)}
                    </span>
                  </div>
                </div>
              );
            })}
          </div>
        )}

        {parsedErrors.length > 0 && manualLinesOverride && (
          <div
            role="alert"
            aria-live="assertive"
            className="mt-2 rounded-[6px] border border-[var(--status-danger-border)] bg-[var(--status-danger-bg)] p-2.5 text-xs text-[var(--status-danger-fg)] space-y-1"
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
              className="km-label mb-1 block text-xs font-medium text-[var(--text-secondary)]"
            >
              {bi('Revision Note (Audit Trail)', 'មូលហេតុនៃការកែប្រែ', lang)}
            </label>
            <input
              id="edit-revision-reason"
              type="text"
              value={editReason}
              onChange={(e) => onChangeEditReason(e.target.value)}
              placeholder={bi('e.g. Buyer adjusted bet or post', 'ឧ. អតិថិជនកែទឹកប្រាក់ ឬប៉ុស្តិ៍', lang)}
              className="h-10 w-full rounded-[6px] border border-[var(--border-hairline)] bg-[var(--bg-subtle)] px-3 text-[13px] text-[var(--text-primary)] focus:border-[var(--focus-ring)] focus:outline-none"
            />
          </div>
        )}
      </div>

      {/* Buyer / Agent & Payment Mode */}
      <div className="mt-4 space-y-3 border-t border-[var(--border-hairline)] pt-3.5">
        <div>
          <div className="mb-1 flex items-center justify-between gap-2">
            <label
              htmlFor="pos-buyer-combobox"
              className="km-label text-[13px] font-medium text-[var(--text-secondary)]"
            >
              {bi('Buyer / Agent', 'អតិថិជន / ភ្នាក់ងារ', lang)}
            </label>
          </div>

          <div className="flex items-stretch gap-1.5">
            <div ref={buyerComboRef} className="relative min-w-0 flex-1">
              <button
                id="pos-buyer-combobox"
                type="button"
                aria-expanded={buyerComboOpen}
                aria-haspopup="listbox"
                onClick={onToggleBuyerCombo}
                className="min-h-[42px] w-full flex items-center justify-between gap-2 rounded-[6px] border border-[var(--border-hairline)] bg-[var(--bg-subtle)] px-3 text-left text-[13px] font-medium text-[var(--text-primary)] hover:border-[var(--focus-ring)] focus:border-[var(--focus-ring)] focus:outline-none"
              >
                <span className="min-w-0 flex-1 km-label">
                  {selectedBuyer ? selectedBuyer.name : bi('Select Buyer / Agent', 'ជ្រើសរើសអតិថិជន', lang)}
                </span>
                <ChevronDown className="h-3.5 w-3.5 shrink-0 text-[var(--text-muted)]" aria-hidden="true" />
              </button>

              {buyerComboOpen && (
                <div className="absolute left-0 right-0 z-40 mt-1 rounded-[6px] border border-[var(--border-hairline)] bg-[var(--bg-surface)] shadow-lg overflow-hidden">
                  <div className="border-b border-[var(--border-hairline)] p-2">
                    <div className="relative">
                      <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-[var(--text-muted)]" aria-hidden="true" />
                      <input
                        type="text"
                        autoFocus
                        value={buyerQuery}
                        onChange={(e) => onChangeBuyerQuery(e.target.value)}
                        onKeyDown={(e) => {
                          if (e.key === 'Escape') {
                            onToggleBuyerCombo();
                          } else if (e.key === 'Enter' && filteredBuyers.length > 0) {
                            e.preventDefault();
                            onSelectBuyer(filteredBuyers[0].id);
                          }
                        }}
                        aria-label={bi('Search customer name, phone, or code', 'ស្វែងរកឈ្មោះ ឬលេខទូរស័ព្ទអតិថិជន', lang)}
                        placeholder={bi('Search name, phone, or code...', 'ស្វែងរកឈ្មោះ លេខទូរស័ព្ទ ឬកូដ...', lang)}
                        className="h-9 w-full rounded-[6px] border border-[var(--border-hairline)] bg-[var(--bg-subtle)] pl-8 pr-3 text-xs text-[var(--text-primary)] focus:border-[var(--focus-ring)] focus:outline-none"
                      />
                    </div>
                  </div>

                  <ul
                    role="listbox"
                    className="max-h-60 overflow-y-auto divide-y divide-[var(--border-hairline)] p-1"
                  >
                    {filteredBuyers.length === 0 ? (
                      <li className="km-label px-3 py-3 text-center text-xs text-[var(--text-muted)]">
                        {bi('No matching buyer found', 'រកមិនឃើញអតិថិជនត្រូវនឹងការស្វែងរកទេ', lang)}
                      </li>
                    ) : (
                      filteredBuyers.map((b) => {
                        const isSelected = b.id === selectedBuyer?.id;
                        return (
                          <li key={b.id}>
                            <button
                              type="button"
                              role="option"
                              aria-selected={isSelected}
                              onClick={() => onSelectBuyer(b.id)}
                              className={`w-full min-h-[42px] rounded-[5px] px-2.5 py-2 text-left transition-colors flex items-start justify-between gap-2 ${
                                isSelected
                                  ? 'bg-[#0066cc]/12 text-[#005bb5] dark:bg-[rgba(201,168,106,0.14)] dark:text-[#C9A86A]'
                                  : 'hover:bg-[var(--bg-subtle)] text-[var(--text-primary)]'
                              }`}
                            >
                              <div className="min-w-0 flex-1">
                                <div className="text-[13px] font-medium leading-snug break-words">
                                  {b.name}
                                </div>
                                <div className="mt-0.5 font-mono-digits text-[11px] text-[var(--text-muted)]">
                                  {b.role === 'AGENT'
                                    ? bi('Agent', 'ភ្នាក់ងារ', lang)
                                    : b.role === 'VIP'
                                    ? 'VIP'
                                    : bi('Walk-in', 'អតិថិជនទូទៅ', lang)}
                                  {b.phone ? ` · ${b.phone}` : ''} · {bi('Disc', 'កាត់ទឹក', lang)} {b.discountPercent}%
                                </div>
                              </div>
                              {isSelected && (
                                <Check className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[#005bb5] dark:text-[#C9A86A]" aria-hidden="true" />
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
              className="apple-btn-press min-h-[42px] w-[42px] shrink-0 inline-flex items-center justify-center rounded-[6px] border border-[var(--border-hairline)] bg-[var(--bg-subtle)] text-[var(--text-secondary)] hover:border-[var(--accent-primary)] disabled:opacity-50"
            >
              <Edit3 className="h-3.5 w-3.5" aria-hidden="true" />
            </button>
            <button
              type="button"
              onClick={onAddNewBuyer}
              aria-label={bi('Add new customer', 'បន្ថែមអតិថិជនថ្មី', lang)}
              title={bi('Add new buyer or agent', 'បន្ថែមអតិថិជន ឬភ្នាក់ងារថ្មី', lang)}
              className="apple-btn-primary km-label min-h-[42px] shrink-0 inline-flex items-center justify-center gap-1 px-3 text-xs font-semibold whitespace-nowrap"
            >
              <UserPlus className="h-3.5 w-3.5" aria-hidden="true" />
              <span>{bi('New', 'ថ្មី', lang)}</span>
            </button>
          </div>
        </div>

        {/* Segmented Payment Mode */}
        <div>
          <div className="mb-1 flex items-center justify-between">
            <span className="km-label text-[13px] font-medium text-[var(--text-secondary)]">
              {bi('Payment Mode', 'ការទូទាត់', lang)}
            </span>
            {selectedBuyer && (
              <span className="km-label text-[11px] font-medium text-[var(--text-muted)]">
                {bi('Default', 'លំនាំដើម', lang)}:{' '}
                {selectedBuyer.role === 'WALK_IN'
                  ? bi('Cash', 'លុយសុទ្ធ', lang)
                  : selectedBuyer.role === 'AGENT'
                  ? bi('Credit', 'ជំពាក់', lang)
                  : selectedBuyer.defaultPaymentMode === 'CASH'
                  ? bi('Cash', 'លុយសុទ្ធ', lang)
                  : bi('Credit', 'ជំពាក់', lang)}
              </span>
            )}
          </div>
          <div className="grid grid-cols-2 gap-1 rounded-[6px] border border-[var(--border-hairline)] bg-[var(--surface-inset)] p-0.5">
            <button
              type="button"
              onClick={() => onChangePaymentMode('CASH')}
              aria-pressed={paymentMode === 'CASH'}
              className={`apple-btn-press km-label min-h-[38px] rounded-[5px] px-3 text-xs font-semibold whitespace-nowrap ${
                paymentMode === 'CASH'
                  ? 'bg-[#0F766E] text-white'
                  : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
              }`}
            >
              {bi('Cash Paid', 'បង់លុយ', lang)}
            </button>
            <button
              type="button"
              onClick={() => onChangePaymentMode('CREDIT')}
              aria-pressed={paymentMode === 'CREDIT'}
              className={`apple-btn-press km-label min-h-[38px] rounded-[5px] px-3 text-xs font-semibold whitespace-nowrap ${
                paymentMode === 'CREDIT'
                  ? 'bg-[#b45309] text-white'
                  : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
              }`}
            >
              {bi('Credit', 'ជំពាក់', lang)}
            </button>
          </div>
        </div>
      </div>

      {/* Budget Cap Progress Meter */}
      {selectedBuyer && selectedBuyer.sessionBudgetLimitKHR !== null && (
        <div
          className={`mt-3.5 rounded-[6px] border p-3 ${
            buyerSessionStats.overByKHR > 0
              ? 'border-[var(--status-danger-border)] bg-[var(--status-danger-bg)]'
              : 'border-[var(--border-hairline)] bg-[var(--bg-subtle)]'
          }`}
        >
          <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
            <span className="km-label font-medium text-[var(--text-primary)]">
              {bi('Session Budget Cap', 'កម្រិតថវិកាវគ្គ', lang)}
            </span>
            <span className="font-mono-digits font-semibold text-[var(--text-primary)]">
              {formatKHR(buyerSessionStats.projectedTotalKHR)} /{' '}
              {formatKHR(selectedBuyer.sessionBudgetLimitKHR)}
            </span>
          </div>
          <div className="mt-1.5 h-2 w-full overflow-hidden rounded-[3px] bg-[var(--surface-inset)]">
            <div
              className={`h-full transition-all ${
                buyerSessionStats.overByKHR > 0
                  ? 'bg-[#DC2626]'
                  : budgetPct >= 80
                  ? 'bg-[#D97706]'
                  : 'bg-[#1F8F7A]'
              }`}
              style={{ width: `${budgetPct}%` }}
            />
          </div>
          <div className="km-label mt-1.5 text-[11px] text-[var(--text-muted)] tabular-nums">
            {bi('Prior', 'ចាស់', lang)}: {formatKHR(buyerSessionStats.alreadySpentKHR)} ·{' '}
            {bi('Remaining', 'នៅសល់', lang)}: {formatKHR(buyerSessionStats.remainingBeforeDraftKHR)}
          </div>

          {buyerSessionStats.overByKHR > 0 && (
            <div className="mt-2.5 space-y-2 border-t border-[var(--status-danger-border)] pt-2">
              <div className="km-label flex items-center gap-1.5 text-xs font-semibold text-[var(--status-danger-fg)]">
                <AlertTriangle className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                <span>
                  {bi('Exceeds cap by', 'លើសកម្រិតថវិកាចំនួន', lang)} {formatKHR(buyerSessionStats.overByKHR)}
                </span>
              </div>
              <div className="flex flex-wrap gap-1.5">
                <button
                  type="button"
                  onClick={onCapToRemainingBudget}
                  className="apple-btn-press km-label min-h-[38px] rounded-[6px] bg-[#DC2626] px-2.5 text-xs font-semibold text-white hover:bg-[#b91c1c]"
                >
                  {bi('Cap to Remaining', 'កាត់ត្រឹមសល់', lang)} ({formatKHR(buyerSessionStats.remainingBeforeDraftKHR)})
                </button>
                {selectedBuyer.allowCreditOverflow && paymentMode !== 'CREDIT' && (
                  <button
                    type="button"
                    onClick={onMoveOverflowToCredit}
                    className="apple-btn-press km-label min-h-[38px] rounded-[6px] border border-[var(--status-warning-border)] bg-[var(--status-warning-bg)] px-2.5 text-xs font-semibold text-[var(--status-warning-fg)]"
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
  );
};
