import React, { useEffect, useRef, useState } from 'react';
import { Contrast, Eye, Moon, SlidersHorizontal, Sun } from 'lucide-react';
import type { AppSettings, DisplayScale, LanguageMode } from '../types/pos';
import { bi } from '../utils/formatters';

interface HeaderDisplayPopoverProps {
  settings: AppSettings;
  onUpdateSettings: (patch: Partial<AppSettings>) => void;
}

/**
 * Compact display/language/scale/contrast popover for tablet & mobile (<xl)
 * so the sticky top bar stays clean and single-row in bilingual mode.
 */
export const HeaderDisplayPopover: React.FC<HeaderDisplayPopoverProps> = ({
  settings,
  onUpdateSettings,
}) => {
  const [open, setOpen] = useState(false);
  const containerRef = useRef<HTMLDivElement | null>(null);
  const lang = settings.languageMode;
  const isDark = settings.themeMode === 'dark';

  useEffect(() => {
    if (!open) return;
    const onOutside = (e: MouseEvent) => {
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false);
    };
    document.addEventListener('mousedown', onOutside);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onOutside);
      document.removeEventListener('keydown', onKey);
    };
  }, [open]);

  return (
    <div ref={containerRef} className="relative">
      <button
        type="button"
        onClick={() => setOpen((prev) => !prev)}
        aria-expanded={open}
        aria-haspopup="dialog"
        aria-label={bi('Display & language options', 'ជម្រើសអេក្រង់ និងភាសា', lang)}
        className="apple-btn-press h-[34px] inline-flex items-center justify-center gap-1.5 rounded-[9px] border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-2 sm:px-2.5 text-[12px] font-semibold text-[var(--text-secondary)] hover:border-[var(--border-strong)] hover:text-[var(--text-primary)]"
      >
        <SlidersHorizontal className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
        <span className="hidden sm:inline km-label text-[11px]">
          {lang === 'KM' ? 'ខ្មែរ' : lang === 'BILINGUAL' ? 'BOTH' : 'EN'}
        </span>
        <span className="hidden md:inline font-mono-digits text-[10px] text-[var(--text-muted)]">
          {settings.displayScale}%
        </span>
      </button>

      {open && (
        <div
          role="dialog"
          aria-label={bi('Display & language options', 'ជម្រើសអេក្រង់ និងភាសា', lang)}
          className="popover-in absolute right-0 z-50 mt-2 w-72 rounded-2xl border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-3.5 shadow-xl space-y-3"
        >
          <div>
            <div className="km-label mb-1.5 text-[11px] font-semibold text-[var(--text-muted)]">
              {bi('Language', 'ភាសា', lang)}
            </div>
            <div className="grid grid-cols-3 gap-1 rounded-xl border border-[var(--border-hairline)] bg-[var(--surface-inset)] p-1">
              {(
                [
                  { id: 'KM', label: 'ខ្មែរ' },
                  { id: 'EN', label: 'EN' },
                  { id: 'BILINGUAL', label: 'BOTH' },
                ] as Array<{ id: LanguageMode; label: string }>
              ).map((mode) => (
                <button
                  key={mode.id}
                  type="button"
                  aria-pressed={lang === mode.id}
                  onClick={() => onUpdateSettings({ languageMode: mode.id })}
                  className={`apple-btn-press min-h-[36px] rounded-lg text-xs font-semibold ${
                    lang === mode.id
                      ? 'bg-[var(--bg-surface)] text-[var(--accent-primary)] shadow-xs ring-1 ring-[var(--border-hairline)]'
                      : 'text-[var(--text-secondary)]'
                  }`}
                >
                  {mode.label}
                </button>
              ))}
            </div>
          </div>

          <div>
            <div className="km-label mb-1.5 flex items-center gap-1.5 text-[11px] font-semibold text-[var(--text-muted)]">
              <Eye className="h-3.5 w-3.5" aria-hidden="true" />
              <span>{bi('Display Size', 'ទំហំអេក្រង់', lang)}</span>
            </div>
            <div className="grid grid-cols-4 gap-1 rounded-xl border border-[var(--border-hairline)] bg-[var(--surface-inset)] p-1">
              {(['75', '100', '150', '200'] as DisplayScale[]).map((sc) => (
                <button
                  key={sc}
                  type="button"
                  aria-pressed={settings.displayScale === sc}
                  onClick={() => onUpdateSettings({ displayScale: sc })}
                  className={`apple-btn-press min-h-[36px] rounded-lg font-mono-digits text-[11px] font-semibold tabular-nums ${
                    settings.displayScale === sc
                      ? 'bg-[var(--bg-surface)] text-[var(--accent-primary)] shadow-xs ring-1 ring-[var(--border-hairline)]'
                      : 'text-[var(--text-secondary)]'
                  }`}
                >
                  {sc}%
                </button>
              ))}
            </div>
          </div>

          <div className="grid grid-cols-2 gap-2 pt-1 border-t border-[var(--border-hairline)]">
            <button
              type="button"
              aria-pressed={isDark}
              onClick={() => onUpdateSettings({ themeMode: isDark ? 'light' : 'dark' })}
              className="apple-btn-press km-label min-h-[40px] inline-flex items-center justify-center gap-1.5 rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-subtle)] px-2.5 text-xs font-semibold text-[var(--text-primary)]"
            >
              {isDark ? (
                <Sun className="h-4 w-4 text-[#d4b170]" aria-hidden="true" />
              ) : (
                <Moon className="h-4 w-4 text-[#0265DC]" aria-hidden="true" />
              )}
              <span>{isDark ? bi('Dark', 'ងងឹត', lang) : bi('Light', 'ភ្លឺ', lang)}</span>
            </button>
            <button
              type="button"
              aria-pressed={settings.highContrast}
              onClick={() => onUpdateSettings({ highContrast: !settings.highContrast })}
              className={`apple-btn-press km-label min-h-[40px] inline-flex items-center justify-center gap-1.5 rounded-xl border px-2.5 text-xs font-semibold ${
                settings.highContrast
                  ? 'border-[var(--text-primary)] bg-[var(--text-primary)] text-[var(--bg-surface)]'
                  : 'border-[var(--border-hairline)] bg-[var(--bg-subtle)] text-[var(--text-primary)]'
              }`}
            >
              <Contrast className="h-4 w-4" aria-hidden="true" />
              <span>{bi('Contrast', 'ច្បាស់', lang)}</span>
            </button>
          </div>
        </div>
      )}
    </div>
  );
};
