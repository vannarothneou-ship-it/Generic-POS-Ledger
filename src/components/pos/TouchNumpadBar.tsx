import React from 'react';
import { Delete, CornerDownLeft } from 'lucide-react';
import type { LanguageMode, SessionId } from '../../types/pos';
import { bi } from '../../utils/formatters';

interface TouchNumpadBarProps {
  lang: LanguageMode;
  session: SessionId;
  onInsert: (snippet: string) => void;
  onBackspace: () => void;
}

/**
 * Collapsible touch-friendly numpad for iPad & mobile counter entry without an
 * external Bluetooth numpad. Uses 44px+ hit targets and `touch-action: manipulation`.
 */
export const TouchNumpadBar: React.FC<TouchNumpadBarProps> = ({
  lang,
  session,
  onInsert,
  onBackspace,
}) => {
  const digits = ['7', '8', '9', '4', '5', '6', '1', '2', '3', '0', '000', '.'];
  const postShortcuts =
    session === 'PM_1630'
      ? ['A', 'B', 'C', 'D', 'F', 'I', 'N', ' lo']
      : ['A', 'B', 'C', 'D', ' lo'];

  return (
    <div
      role="group"
      aria-label={bi('Touch numpad', 'ក្តារលេខប៉ះ', lang)}
      className="mt-2 rounded-xl border border-slate-200 dark:border-[var(--border-hairline)] bg-slate-50/90 dark:bg-[var(--surface-inset)] p-2.5 space-y-2 popover-in"
    >
      <div className="grid grid-cols-4 gap-1.5">
        <div className="col-span-3 grid grid-cols-3 gap-1.5">
          {digits.map((d) => (
            <button
              key={d}
              type="button"
              onClick={() => onInsert(d)}
              className="apple-btn-press min-h-[44px] rounded-lg border border-slate-200 dark:border-[var(--border-hairline)] bg-white dark:bg-[var(--bg-surface)] font-mono-digits text-base font-bold text-slate-900 dark:text-[var(--text-primary)] active:bg-slate-100 dark:active:bg-[var(--bg-subtle)]"
            >
              {d}
            </button>
          ))}
        </div>
        <div className="col-span-1 grid grid-rows-4 gap-1.5">
          <button
            type="button"
            onClick={onBackspace}
            aria-label={bi('Backspace', 'លុបថយក្រោយ', lang)}
            className="apple-btn-press min-h-[44px] inline-flex items-center justify-center rounded-lg border border-rose-200 dark:border-rose-800/60 bg-rose-50 dark:bg-rose-950/40 text-rose-700 dark:text-rose-300"
          >
            <Delete className="h-4 w-4" aria-hidden="true" />
          </button>
          <button
            type="button"
            onClick={() => onInsert('x')}
            className="apple-btn-press min-h-[44px] rounded-lg border border-blue-200 dark:border-[#d4b170]/40 bg-blue-50 dark:bg-[rgba(212,177,112,0.14)] font-mono-digits text-sm font-bold text-[#0265DC] dark:text-[#d4b170]"
          >
            x
          </button>
          <button
            type="button"
            onClick={() => onInsert('-')}
            className="apple-btn-press min-h-[44px] rounded-lg border border-slate-200 dark:border-[var(--border-hairline)] bg-white dark:bg-[var(--bg-surface)] font-mono-digits text-base font-bold text-slate-800 dark:text-slate-100"
          >
            -
          </button>
          <button
            type="button"
            onClick={() => onInsert('\n')}
            aria-label={bi('New line', 'ចុះបន្ទាត់', lang)}
            className="apple-btn-press min-h-[44px] inline-flex items-center justify-center rounded-lg bg-[#0265DC] dark:bg-[#d4b170] text-white dark:text-[#0b0e14] font-semibold"
          >
            <CornerDownLeft className="h-4 w-4" aria-hidden="true" />
          </button>
        </div>
      </div>

      <div className="flex flex-wrap items-center gap-1.5 pt-1 border-t border-slate-200/80 dark:border-[var(--border-hairline)]">
        {postShortcuts.map((tok) => (
          <button
            key={tok}
            type="button"
            onClick={() => onInsert(tok)}
            className="apple-btn-press min-h-[38px] min-w-[38px] flex-1 rounded-lg border border-slate-200 dark:border-[var(--border-hairline)] bg-white dark:bg-[var(--bg-surface)] px-2 font-mono-digits text-xs font-bold text-slate-700 dark:text-slate-200"
          >
            {tok.trim().toUpperCase()}
          </button>
        ))}
      </div>
    </div>
  );
};
