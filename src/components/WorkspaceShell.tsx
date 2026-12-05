import { useState } from 'react';
import { Activity, BarChart3, Grid, Moon, Settings, Sun } from 'lucide-react';

type Section = 'overview' | 'activity' | 'reports' | 'settings';

const sections: Array<{ id: Section; label: string; icon: typeof Grid }> = [
  { id: 'overview', label: 'Overview', icon: Grid },
  { id: 'activity', label: 'Activity', icon: Activity },
  { id: 'reports', label: 'Reports', icon: BarChart3 },
  { id: 'settings', label: 'Settings', icon: Settings },
];

export function WorkspaceShell() {
  const [active, setActive] = useState<Section>('overview');
  const [dark, setDark] = useState(false);

  const title = sections.find((section) => section.id === active)?.label ?? 'Overview';

  return (
    <div className={dark ? 'dark' : ''}>
      <div className="flex min-h-screen bg-[var(--bg-canvas)] text-[var(--text-primary)]">
        <aside className="hidden w-60 shrink-0 flex-col border-r border-[var(--border-hairline)] bg-[var(--bg-surface)] md:flex">
          <div className="flex h-16 items-center border-b border-[var(--border-hairline)] px-5">
            <div>
              <div className="text-sm font-semibold tracking-tight">Generic POS Ledger</div>
              <div className="text-[11px] text-[var(--text-muted)]">Workspace</div>
            </div>
          </div>
          <nav aria-label="Main navigation" className="flex-1 space-y-1 p-3">
            {sections.map(({ id, label, icon: Icon }) => (
              <button key={id} type="button" onClick={() => setActive(id)}
                aria-current={active === id ? 'page' : undefined}
                className={`flex min-h-10 w-full items-center gap-3 rounded-md px-3 text-left text-sm transition-colors ${active === id ? 'bg-[var(--surface-inset)] font-semibold text-[var(--text-primary)]' : 'text-[var(--text-secondary)] hover:bg-[var(--bg-subtle)]'}`}>
                <Icon size={16} strokeWidth={1.8} />
                {label}
              </button>
            ))}
          </nav>
          <div className="border-t border-[var(--border-hairline)] p-4 text-xs text-[var(--text-muted)]">
            Original workspace layout
          </div>
        </aside>

        <div className="flex min-w-0 flex-1 flex-col">
          <header className="flex h-16 items-center justify-between border-b border-[var(--border-hairline)] bg-[var(--bg-surface)] px-4 sm:px-6">
            <div className="flex items-center gap-3">
              <div className="md:hidden"><span className="text-sm font-semibold">Generic POS Ledger</span></div>
              <h1 className="hidden text-sm font-semibold md:block">{title}</h1>
            </div>
            <button type="button" onClick={() => setDark((value) => !value)}
              className="apple-btn-press inline-flex min-h-9 items-center gap-2 rounded-md border border-[var(--border-hairline)] px-3 text-xs text-[var(--text-secondary)]"
              aria-label={dark ? 'Switch to light theme' : 'Switch to dark theme'}>
              {dark ? <Sun size={15} /> : <Moon size={15} />}
              <span className="hidden sm:inline">{dark ? 'Light mode' : 'Dark mode'}</span>
            </button>
          </header>

          <nav aria-label="Mobile navigation" className="grid grid-cols-4 border-b border-[var(--border-hairline)] bg-[var(--bg-surface)] md:hidden">
            {sections.map(({ id, label, icon: Icon }) => (
              <button key={id} type="button" onClick={() => setActive(id)}
                aria-current={active === id ? 'page' : undefined}
                className={`flex min-h-14 flex-col items-center justify-center gap-1 text-[11px] ${active === id ? 'font-semibold text-[var(--accent-primary)]' : 'text-[var(--text-muted)]'}`}>
                <Icon size={16} />{label}
              </button>
            ))}
          </nav>

          <main className="w-full flex-1 p-4 sm:p-6 lg:p-8">
            <div className="mx-auto max-w-6xl space-y-5">
              <div>
                <h2 className="apple-display text-xl font-semibold">{title}</h2>
                <p className="mt-1 text-xs text-[var(--text-muted)]">Workspace overview</p>
              </div>
              <section className="ledger-card rounded-md border p-5 sm:p-6" aria-labelledby="workspace-status-title">
                <p className="text-[11px] font-semibold uppercase tracking-wider text-[var(--text-muted)]">Workspace status</p>
                <h3 id="workspace-status-title" className="mt-2 text-base font-semibold">Original interface restored</h3>
                <p className="mt-2 max-w-2xl text-sm leading-6 text-[var(--text-secondary)]">
                  The original compact sidebar, header, typography, spacing, and light/dark visual system are back.
                  Operational modules remain paused while the product direction is reviewed.
                </p>
                <div className="mt-4 border-t border-[var(--border-hairline)] pt-4 text-xs text-[var(--text-muted)]">
                  Existing browser data and backups are not read, changed, or deleted by this screen.
                </div>
              </section>
            </div>
          </main>
        </div>
      </div>
    </div>
  );
}
