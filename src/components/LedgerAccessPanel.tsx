import { useEffect, useState, type FormEvent } from 'react';
import {
  createMyLedgerEntity,
  listMyLedgerEntities,
  type LedgerEntitySummary,
} from '../services/ledgerEntityAccess.ts';
import {
  supabaseBrowserRuntime,
} from '../services/supabaseBrowser.ts';
import type { LedgerAuthState } from '../services/ledgerAuth.ts';
import type { LanguageMode } from '../types/pos.ts';

interface LedgerAccessPanelProps {
  languageMode: LanguageMode;
}

const SIGNED_OUT: LedgerAuthState = {
  status: 'signed_out',
  user: null,
  expiresAt: null,
  error: null,
};

const REASON_LABELS: Record<string, string> = {
  missing_url: 'Supabase project URL is not configured.',
  missing_anon_key: 'Supabase public anon key is not configured.',
  invalid_url: 'Supabase project URL is invalid. Use HTTPS (or localhost for development).',
  client_initialization_failed: 'Supabase client could not be initialized. Check the public configuration.',
};

function bi(en: string, km: string, mode: LanguageMode): string {
  if (mode === 'KM') return km;
  if (mode === 'BILINGUAL') return `${en} · ${km}`;
  return en;
}

export function LedgerAccessPanel({ languageMode }: LedgerAccessPanelProps) {
  const runtime = supabaseBrowserRuntime;
  const configured = runtime.configured;
  const authController = configured ? runtime.authController : null;
  const entityAccessClient = configured ? runtime.entityAccessClient : null;
  const [authState, setAuthState] = useState<LedgerAuthState>(() =>
    configured ? runtime.authController.getSnapshot() : SIGNED_OUT
  );
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [entityName, setEntityName] = useState('');
  const [entities, setEntities] = useState<LedgerEntitySummary[]>([]);
  const [selectedEntityId, setSelectedEntityId] = useState('');
  const [loadingEntities, setLoadingEntities] = useState(false);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!authController) return;
    const unsubscribe = authController.subscribe(setAuthState);
    void authController.start();
    return unsubscribe;
  }, [authController]);

  useEffect(() => {
    if (!entityAccessClient || authState.status !== 'signed_in') {
      setEntities([]);
      setSelectedEntityId('');
      return;
    }
    let active = true;
    setLoadingEntities(true);
    setError(null);
    void listMyLedgerEntities(entityAccessClient)
      .then((nextEntities) => {
        if (!active) return;
        setEntities(nextEntities);
        setSelectedEntityId((current) =>
          nextEntities.some((entity) => entity.id === current)
            ? current
            : nextEntities[0]?.id ?? ''
        );
      })
      .catch((cause: unknown) => {
        if (!active) return;
        setEntities([]);
        setSelectedEntityId('');
        setError(cause instanceof Error ? cause.message : 'Unable to load ledger memberships.');
      })
      .finally(() => {
        if (active) setLoadingEntities(false);
      });
    return () => {
      active = false;
    };
  }, [entityAccessClient, authState.status, authState.status === 'signed_in' ? authState.user.id : '']);

  if (!configured) {
    return (
      <section className="ledger-card rounded-[6px] border border-[#dce1e8] bg-white p-4 dark:border-[#222730] dark:bg-[#12151A]" aria-labelledby="ledger-access-title">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h2 id="ledger-access-title" className="text-sm font-semibold text-[#111827] dark:text-[#F3F4F6]">
              {bi('Ledger account', 'គណនីសៀវភៅបញ្ជី', languageMode)}
            </h2>
            <p className="mt-1 text-xs text-[#6b7280] dark:text-[#7D8590]">
              {bi('Optional cloud ledger access. Local POS data remains unchanged.', 'ការចូលប្រើ Ledger លើ Cloud ជាជម្រើស។ ទិន្នន័យ POS ក្នុងម៉ាស៊ីនមិនផ្លាស់ប្តូរទេ។', languageMode)}
            </p>
          </div>
          <span className="status-badge">Not configured</span>
        </div>
        <p role="status" className="mt-3 rounded-[5px] border border-[#ead2a2] bg-[#fff4df] px-3 py-2 text-xs text-[#875a13] dark:border-[rgba(245,158,11,0.42)] dark:bg-[rgba(245,158,11,0.12)] dark:text-[#fbbf24]">
          {REASON_LABELS[runtime.reason] ?? 'Supabase is not configured.'}
        </p>
        <p className="mt-2 text-[11px] text-[#6b7280] dark:text-[#7D8590]">
          Set <code>VITE_SUPABASE_URL</code> and <code>VITE_SUPABASE_ANON_KEY</code> in your local or deployment environment. Never use a service-role key in the browser.
        </p>
      </section>
    );
  }

  const handleSignIn = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setBusy(true);
    setError(null);
    setMessage(null);
    if (!authController) return;
    const result = await authController.signIn(email, password);
    setPassword('');
    if (result.status === 'error') setError(result.error);
    setBusy(false);
  };

  const handleSignOut = async () => {
    setBusy(true);
    setError(null);
    setMessage(null);
    if (!authController) return;
    const result = await authController.signOut();
    if (result.status === 'error') setError(result.error);
    else setMessage('Signed out. Local POS records were not changed.');
    setBusy(false);
  };

  const handleCreateEntity = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setBusy(true);
    setError(null);
    setMessage(null);
    try {
      if (!entityAccessClient) return;
      const created = await createMyLedgerEntity(entityAccessClient, entityName);
      setEntities((current) => current.some((item) => item.id === created.id) ? current : [...current, created]);
      setSelectedEntityId(created.id);
      setEntityName('');
      setMessage(`Created “${created.name}” and verified OWNER membership.`);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Unable to create the ledger entity.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <section className="ledger-card rounded-[6px] border border-[#dce1e8] bg-white p-4 dark:border-[#222730] dark:bg-[#12151A]" aria-labelledby="ledger-access-title">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 id="ledger-access-title" className="text-sm font-semibold text-[#111827] dark:text-[#F3F4F6]">
            {bi('Ledger account', 'គណនីសៀវភៅបញ្ជី', languageMode)}
          </h2>
          <p className="mt-1 text-xs text-[#6b7280] dark:text-[#7D8590]">
            {bi('Optional cloud ledger access. This does not move or post local POS transactions.', 'ការចូលប្រើ Ledger លើ Cloud ជាជម្រើស។ វាមិនផ្ទេរ ឬបញ្ចូលប្រតិបត្តិការ POS ក្នុងម៉ាស៊ីនទេ។', languageMode)}
          </p>
        </div>
        <span className={`status-badge ${authState.status === 'signed_in' ? 'status-badge--success' : ''}`}>
          {authState.status === 'initializing' ? 'Connecting…' : authState.status === 'signed_in' ? 'Signed in' : authState.status === 'error' ? 'Connection error' : 'Signed out'}
        </span>
      </div>

      {authState.status === 'initializing' && (
        <p role="status" className="mt-3 text-xs text-[#6b7280] dark:text-[#7D8590]">Restoring secure session…</p>
      )}

      {authState.status !== 'signed_in' && (
        <form onSubmit={handleSignIn} className="mt-4 grid gap-3 sm:grid-cols-[1fr_1fr_auto] sm:items-end">
          <label className="grid gap-1 text-xs font-medium text-[#374151] dark:text-[#D1D5DB]">
            Email
            <input
              type="email"
              autoComplete="username"
              required
              value={email}
              onChange={(event) => setEmail(event.target.value)}
              className="min-h-[40px] rounded-[6px] border border-[#dce1e8] bg-[#fafbfc] px-3 text-sm text-[#111827] focus:border-[#0066cc] focus:outline-none dark:border-[#2A303C] dark:bg-[#171B22] dark:text-[#F3F4F6] dark:focus:border-[#C9A86A]"
            />
          </label>
          <label className="grid gap-1 text-xs font-medium text-[#374151] dark:text-[#D1D5DB]">
            Password
            <input
              type="password"
              autoComplete="current-password"
              required
              value={password}
              onChange={(event) => setPassword(event.target.value)}
              className="min-h-[40px] rounded-[6px] border border-[#dce1e8] bg-[#fafbfc] px-3 text-sm text-[#111827] focus:border-[#0066cc] focus:outline-none dark:border-[#2A303C] dark:bg-[#171B22] dark:text-[#F3F4F6] dark:focus:border-[#C9A86A]"
            />
          </label>
          <button type="submit" disabled={busy || authState.status === 'initializing'} className="apple-btn-primary min-h-[40px] rounded-[6px] px-4 text-xs font-semibold disabled:cursor-not-allowed disabled:opacity-50">
            {busy ? 'Please wait…' : 'Sign in'}
          </button>
        </form>
      )}

      {authState.status === 'signed_in' && (
        <div className="mt-4 grid gap-4">
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-[5px] border border-[#dce1e8] bg-[#fafbfc] px-3 py-2 dark:border-[#2A303C] dark:bg-[#171B22]">
            <div className="min-w-0">
              <div className="text-xs font-semibold text-[#111827] dark:text-[#F3F4F6]">{authState.user.email ?? authState.user.id}</div>
              <div className="text-[11px] text-[#6b7280] dark:text-[#7D8590]">Authenticated with Supabase Auth</div>
            </div>
            <button type="button" onClick={() => void handleSignOut()} disabled={busy} className="apple-btn-secondary-pill min-h-[34px] px-3 text-xs font-semibold disabled:opacity-50">
              Sign out
            </button>
          </div>

          <div className="grid gap-3 sm:grid-cols-[minmax(0,1fr)_minmax(240px,1fr)]">
            <label className="grid gap-1 text-xs font-medium text-[#374151] dark:text-[#D1D5DB]">
              {bi('Ledger entity', 'អង្គភាព Ledger', languageMode)}
              <select
                value={selectedEntityId}
                onChange={(event) => setSelectedEntityId(event.target.value)}
                disabled={loadingEntities || entities.length === 0}
                className="min-h-[40px] rounded-[6px] border border-[#dce1e8] bg-[#fafbfc] px-3 text-sm text-[#111827] dark:border-[#2A303C] dark:bg-[#171B22] dark:text-[#F3F4F6]"
              >
                {entities.length === 0 ? <option value="">No ledger entities yet</option> : entities.map((entity) => (
                  <option key={entity.id} value={entity.id}>{entity.name} · {entity.memberRole}</option>
                ))}
              </select>
              <span className="text-[11px] font-normal text-[#6b7280] dark:text-[#7D8590]">
                {selectedEntityId ? 'Selection is checked against your current RLS-visible membership list.' : 'Create an entity or ask its owner to invite you.'}
              </span>
            </label>

            <form onSubmit={handleCreateEntity} className="grid gap-1">
              <label htmlFor="ledger-new-entity" className="text-xs font-medium text-[#374151] dark:text-[#D1D5DB]">
                {bi('Create ledger entity', 'បង្កើតអង្គភាព Ledger', languageMode)}
              </label>
              <div className="flex gap-2">
                <input
                  id="ledger-new-entity"
                  required
                  maxLength={160}
                  value={entityName}
                  onChange={(event) => setEntityName(event.target.value)}
                  placeholder="Business or organization name"
                  className="min-h-[40px] min-w-0 flex-1 rounded-[6px] border border-[#dce1e8] bg-[#fafbfc] px-3 text-sm text-[#111827] dark:border-[#2A303C] dark:bg-[#171B22] dark:text-[#F3F4F6]"
                />
                <button type="submit" disabled={busy || entityName.trim().length === 0} className="apple-btn-primary min-h-[40px] rounded-[6px] px-3 text-xs font-semibold disabled:opacity-50">
                  Create
                </button>
              </div>
              <span className="text-[11px] text-[#6b7280] dark:text-[#7D8590]">New entities use KHR as their functional currency.</span>
            </form>
          </div>
          {loadingEntities && <p role="status" className="text-xs text-[#6b7280] dark:text-[#7D8590]">Loading your memberships…</p>}
          {entities.length > 0 && selectedEntityId && (
            <p className="text-[11px] text-[#176b4a] dark:text-[#6ee7b7]">
              Selected: {entities.find((entity) => entity.id === selectedEntityId)?.name ?? '—'} · selection only; POS records are not linked to this entity.
            </p>
          )}
        </div>
      )}

      {error && <p role="alert" className="mt-3 rounded-[5px] border border-[#e8b9bc] bg-[#fcebec] px-3 py-2 text-xs text-[#9c3434] dark:border-[rgba(248,113,113,0.42)] dark:bg-[rgba(248,113,113,0.12)] dark:text-[#fca5a5]">{error}</p>}
      {message && <p role="status" className="mt-3 rounded-[5px] border border-[#b8d8c7] bg-[#e8f3ee] px-3 py-2 text-xs text-[#176b4a] dark:border-[rgba(52,211,153,0.42)] dark:bg-[rgba(52,211,153,0.12)] dark:text-[#6ee7b7]">{message}</p>}
      <p className="mt-3 text-[11px] text-[#6b7280] dark:text-[#7D8590]">
        Cloud entity access is separate from the local POS workspace. Account mapping, posting, and transaction migration remain disabled pending approval.
      </p>
    </section>
  );
}
