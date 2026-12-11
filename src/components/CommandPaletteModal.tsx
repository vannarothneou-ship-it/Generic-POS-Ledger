import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Activity,
  BarChart3,
  CheckSquare,
  Command,
  Moon,
  Plus,
  Receipt,
  Search,
  Settings,
  ShieldAlert,
  Sun,
  X,
} from 'lucide-react';
import { LanguageMode, SessionId } from '../types/pos';
import { bi } from '../utils/formatters';

export type CommandNavModule =
  | 'pos'
  | 'archive'
  | 'exposure'
  | 'simulator'
  | 'intelligence'
  | 'settlement'
  | 'cashflow'
  | 'settings';

interface CommandAction {
  id: string;
  group: 'nav' | 'session' | 'action';
  labelEn: string;
  labelKm: string;
  hint?: string;
  keywords: string;
  icon: React.ComponentType<{ className?: string }>;
  run: () => void;
}

interface CommandPaletteModalProps {
  isOpen: boolean;
  onClose: () => void;
  lang: LanguageMode;
  isDark: boolean;
  selectedSession: SessionId;
  onSelectModule: (module: CommandNavModule) => void;
  onNewTicket: () => void;
  onSelectSession: (session: SessionId) => void;
  onToggleTheme: () => void;
  onCycleLanguage: () => void;
}

export const CommandPaletteModal: React.FC<CommandPaletteModalProps> = ({
  isOpen,
  onClose,
  lang,
  isDark,
  selectedSession,
  onSelectModule,
  onNewTicket,
  onSelectSession,
  onToggleTheme,
  onCycleLanguage,
}) => {
  const [query, setQuery] = useState('');
  const [selectedIndex, setSelectedIndex] = useState(0);
  const inputRef = useRef<HTMLInputElement | null>(null);

  const actions = useMemo<CommandAction[]>(
    () => [
      {
        id: 'new-ticket',
        group: 'action',
        labelEn: 'New Ticket Entry',
        labelKm: 'បញ្ចូលសំបុត្រថ្មី',
        hint: 'POS',
        keywords: 'new ticket pos entry create add បញ្ចូល សំបុត្រ',
        icon: Plus,
        run: () => {
          onNewTicket();
          onClose();
        },
      },
      {
        id: 'nav-pos',
        group: 'nav',
        labelEn: 'POS & Orders',
        labelKm: 'ការលក់ និងវិក្កយបត្រ',
        keywords: 'pos orders tickets sales លក់ វិក្កយបត្រ',
        icon: Receipt,
        run: () => {
          onSelectModule('pos');
          onClose();
        },
      },
      {
        id: 'nav-settlement',
        group: 'nav',
        labelEn: 'Results & Settle',
        labelKm: 'លទ្ធផល និងទូទាត់',
        keywords: 'results draw xsmn xsmb settle លទ្ធផល ទូទាត់',
        icon: CheckSquare,
        run: () => {
          onSelectModule('settlement');
          onClose();
        },
      },
      {
        id: 'nav-exposure',
        group: 'nav',
        labelEn: 'Limits & Split',
        labelKm: 'ដែនកំណត់ & បែងចែក',
        keywords: 'exposure risk limit allocation split heatmap ដែនកំណត់ បែងចែក ហានិភ័យ',
        icon: ShieldAlert,
        run: () => {
          onSelectModule('exposure');
          onClose();
        },
      },
      {
        id: 'nav-simulator',
        group: 'nav',
        labelEn: 'Margin Simulator',
        labelKm: 'វិភាគប្រាក់ចំណេញ',
        keywords: 'margin scenario simulator risk វិភាគ ចំណេញ',
        icon: Activity,
        run: () => {
          onSelectModule('simulator');
          onClose();
        },
      },
      {
        id: 'nav-cashflow',
        group: 'nav',
        labelEn: 'Cashflow & Ledger',
        labelKm: 'ហិរញ្ញវត្ថុ និងជំពាក់',
        keywords: 'cashflow finance ledger analytics credit ហិរញ្ញវត្ថុ ជំពាក់',
        icon: BarChart3,
        run: () => {
          onSelectModule('cashflow');
          onClose();
        },
      },
      {
        id: 'nav-settings',
        group: 'nav',
        labelEn: 'Customers & Settings',
        labelKm: 'អតិថិជន និងកំណត់',
        keywords: 'customers buyers agents settings backup អតិថិជន កំណត់',
        icon: Settings,
        run: () => {
          onSelectModule('settings');
          onClose();
        },
      },
      {
        id: 'session-pm',
        group: 'session',
        labelEn: 'Switch to 4:30 PM Afternoon (XSMN)',
        labelKm: 'ប្តូរទៅវគ្គម៉ោង 4:30 រសៀល (XSMN)',
        hint: selectedSession === 'PM_1630' ? bi('Active', 'កំពុងប្រើ', lang) : undefined,
        keywords: '4:30 pm afternoon xsmn រសៀល',
        icon: CheckSquare,
        run: () => {
          onSelectSession('PM_1630');
          onClose();
        },
      },
      {
        id: 'session-ev',
        group: 'session',
        labelEn: 'Switch to 6:30 PM Evening (XSMB)',
        labelKm: 'ប្តូរទៅវគ្គម៉ោង 6:30 ល្ងាច (XSMB)',
        hint: selectedSession === 'EV_1830' ? bi('Active', 'កំពុងប្រើ', lang) : undefined,
        keywords: '6:30 pm evening xsmb ល្ងាច',
        icon: CheckSquare,
        run: () => {
          onSelectSession('EV_1830');
          onClose();
        },
      },
      {
        id: 'toggle-theme',
        group: 'action',
        labelEn: isDark ? 'Switch to Light Mode' : 'Switch to Dark Mode',
        labelKm: isDark ? 'ប្តូរទៅផ្ទៃភ្លឺ' : 'ប្តូរទៅផ្ទៃងងឹត',
        keywords: 'theme dark light mode ផ្ទៃ ងងឹត ភ្លឺ',
        icon: isDark ? Sun : Moon,
        run: () => {
          onToggleTheme();
          onClose();
        },
      },
      {
        id: 'cycle-lang',
        group: 'action',
        labelEn: 'Cycle Language (ខ្មែរ / EN / BOTH)',
        labelKm: 'ប្តូរភាសា (ខ្មែរ / EN / BOTH)',
        hint: lang,
        keywords: 'language khmer english bilingual ភាសា ខ្មែរ',
        icon: Command,
        run: () => {
          onCycleLanguage();
          onClose();
        },
      },
    ],
    [
      isDark,
      lang,
      onClose,
      onCycleLanguage,
      onNewTicket,
      onSelectModule,
      onSelectSession,
      onToggleTheme,
      selectedSession,
    ]
  );

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return actions;
    return actions.filter(
      (a) =>
        a.labelEn.toLowerCase().includes(q) ||
        a.labelKm.toLowerCase().includes(q) ||
        a.keywords.toLowerCase().includes(q)
    );
  }, [actions, query]);

  useEffect(() => {
    if (!isOpen) return;
    setQuery('');
    setSelectedIndex(0);
    const id = window.requestAnimationFrame(() => inputRef.current?.focus());
    return () => window.cancelAnimationFrame(id);
  }, [isOpen]);

  useEffect(() => {
    setSelectedIndex((prev) => Math.min(prev, Math.max(0, filtered.length - 1)));
  }, [filtered.length]);

  if (!isOpen) return null;

  const handleKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === 'Escape') {
      e.preventDefault();
      onClose();
    } else if (e.key === 'ArrowDown') {
      e.preventDefault();
      setSelectedIndex((i) => (filtered.length > 0 ? (i + 1) % filtered.length : 0));
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      setSelectedIndex((i) =>
        filtered.length > 0 ? (i - 1 + filtered.length) % filtered.length : 0
      );
    } else if (e.key === 'Enter' && filtered[selectedIndex]) {
      e.preventDefault();
      filtered[selectedIndex].run();
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-start justify-center bg-slate-950/50 p-4 pt-[12vh] backdrop-blur-xs"
      onClick={onClose}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label={bi('Quick Command Palette', 'ស្វែងរក និងបញ្ជារហ័ស', lang)}
        onClick={(e) => e.stopPropagation()}
        onKeyDown={handleKeyDown}
        className="popover-in w-full max-w-lg overflow-hidden rounded-2xl border border-[var(--border-hairline)] bg-[var(--bg-surface)] shadow-2xl"
      >
        <div className="flex items-center gap-2.5 border-b border-[var(--border-hairline)] px-4 py-3">
          <Search className="h-4 w-4 shrink-0 text-[var(--text-muted)]" aria-hidden="true" />
          <input
            ref={inputRef}
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder={bi(
              'Jump to module, switch session, or run action...',
              'ស្វែងរកទំព័រ ប្តូរវគ្គ ឬបញ្ជារហ័ស...',
              lang
            )}
            className="km-label flex-1 bg-transparent text-sm text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:outline-none"
          />
          <button
            type="button"
            onClick={onClose}
            aria-label={bi('Close command palette', 'បិទ', lang)}
            className="apple-btn-press inline-flex h-8 w-8 items-center justify-center rounded-lg text-[var(--text-muted)] hover:bg-[var(--bg-subtle)] hover:text-[var(--text-primary)]"
          >
            <X className="h-4 w-4" aria-hidden="true" />
          </button>
        </div>

        <div className="max-h-[56vh] overflow-y-auto p-2">
          {filtered.length === 0 ? (
            <div className="km-label py-8 text-center text-xs text-[var(--text-muted)]">
              {bi('No matching commands found.', 'រកមិនឃើញបញ្ជាដែលត្រូវគ្នាទេ។', lang)}
            </div>
          ) : (
            <ul role="listbox" className="space-y-1">
              {filtered.map((item, idx) => {
                const Icon = item.icon;
                const active = idx === selectedIndex;
                return (
                  <li key={item.id} role="option" aria-selected={active}>
                    <button
                      type="button"
                      onMouseEnter={() => setSelectedIndex(idx)}
                      onClick={item.run}
                      className={`w-full flex items-center justify-between gap-3 rounded-xl px-3 py-2.5 text-left transition-colors ${
                        active
                          ? 'bg-[var(--accent-tint)] text-[var(--accent-primary)]'
                          : 'text-[var(--text-primary)] hover:bg-[var(--bg-subtle)]'
                      }`}
                    >
                      <span className="flex items-center gap-2.5 min-w-0">
                        <span
                          className={`flex h-8 w-8 shrink-0 items-center justify-center rounded-lg ${
                            active
                              ? 'bg-[#0265DC] text-white dark:bg-[#d4b170] dark:text-[#0b0e14]'
                              : 'bg-[var(--bg-subtle)] text-[var(--text-secondary)]'
                          }`}
                        >
                          <Icon className="h-4 w-4" aria-hidden="true" />
                        </span>
                        <span className="km-label truncate text-sm font-medium">
                          {bi(item.labelEn, item.labelKm, lang)}
                        </span>
                      </span>
                      {item.hint && (
                        <span className="shrink-0 rounded-md border border-[var(--border-hairline)] bg-[var(--bg-subtle)] px-2 py-0.5 font-mono text-[11px] font-semibold text-[var(--text-secondary)]">
                          {item.hint}
                        </span>
                      )}
                    </button>
                  </li>
                );
              })}
            </ul>
          )}
        </div>

        <div className="flex items-center justify-between border-t border-[var(--border-hairline)] bg-[var(--bg-subtle)] px-4 py-2 text-[11px] text-[var(--text-muted)]">
          <span className="km-label">
            {bi('↑↓ Navigate · ↵ Select · Esc Close', '↑↓ រំកិល · ↵ ជ្រើសរើស · Esc បិទ', lang)}
          </span>
          <span className="font-mono font-semibold">⌘K / Ctrl+K</span>
        </div>
      </div>
    </div>
  );
};
