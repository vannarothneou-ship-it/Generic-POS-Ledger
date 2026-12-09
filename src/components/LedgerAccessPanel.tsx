import { useEffect, useMemo, useState, type FormEvent } from 'react';
import {
  createMyLedgerEntity,
  listMyLedgerEntities,
  listMyLedgerSourceReferences,
  type LedgerEntitySummary,
} from '../services/ledgerEntityAccess.ts';
import {
  supabaseBrowserRuntime,
} from '../services/supabaseBrowser.ts';
import type { LedgerAuthState } from '../services/ledgerAuth.ts';
import type { BatchOrder, LanguageMode, LedgerPayment } from '../types/pos.ts';
import { collectPosSourceInventory } from '../utils/posLedgerSourceInventory.ts';
import { compareSourceIdentityCoverage, type SourceIdentityCoverage } from '../utils/ledgerSourceCoverage.ts';

interface LedgerAccessPanelProps {
  languageMode: LanguageMode;
  orders: BatchOrder[];
  payments: LedgerPayment[];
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

export function LedgerAccessPanel({ languageMode, orders, payments }: LedgerAccessPanelProps) {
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
  const localInventory = useMemo(() => collectPosSourceInventory({ orders, payments }), [orders, payments]);
  const [coverage, setCoverage] = useState<{
    status: 'idle' | 'loading' | 'ready' | 'error';
    result: SourceIdentityCoverage | null;
    error: string | null;
  }>({ status: 'idle', result: null, error: null });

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

  useEffect(() => {
    const userId = authState.status === 'signed_in' ? authState.user.id : '';
    const selectedEntityIsVerified = entities.some((entity) => entity.id === selectedEntityId);
    if (!entityAccessClient || !userId || !selectedEntityId || !selectedEntityIsVerified) {
      setCoverage({ status: 'idle', result: null, error: null });
      return;
    }

    let active = true;
    setCoverage({ status: 'loading', result: null, error: null });
    void listMyLedgerSourceReferences(entityAccessClient, selectedEntityId)
      .then((ledgerSources) => {
        if (!active) return;
        setCoverage({
          status: 'ready',
          result: compareSourceIdentityCoverage(localInventory.references, ledgerSources),
          error: null,
        });
      })
      .catch((cause: unknown) => {
        if (!active) return;
        setCoverage({
          status: 'error',
          result: null,
          error: cause instanceof Error ? cause.message : 'Unable to load ledger source coverage.',
        });
      });
    return () => {
      active = false;
    };
  }, [
    entityAccessClient,
    authState.status,
    authState.status === 'signed_in' ? authState.user.id : '',
    entities,
    selectedEntityId,
    localInventory,
  ]);

  if (!configured) {
    return (
      <section className="ledger-card rounded-[6px] border border-[#dce1e8] bg-white p-4 dark:border-[#262B36] dark:bg-[#161920]" aria-labelledby="ledger-access-title">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h2 id="ledger-access-title" className="text-sm font-semibold text-[#111827] dark:text-[#F3F4F6]">
              {bi('Ledger account', 'គណនីសៀវភៅបញ្ជី', languageMode)}
            </h2>
            <p className="mt-1 text-xs text-[#6b7280] dark:text-[#7D8590]">
              {bi('Optional cloud ledger access. Local POS data remains unchanged.', 'ការចូលប្រើ Ledger លើ Cloud ជាជម្រើស។ ទិន្នន័យ POS ក្នុងម៉ាស៊ីនមិនផ្លាស់ប្តូរទេ។', languageMode)}
            </p>
          </div>
          <span className="km-label status-badge">
            {bi('Not configured', 'មិនទាន់កំណត់', languageMode)}
          </span>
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
    <section className="ledger-card rounded-[6px] border border-[#dce1e8] bg-white p-4 dark:border-[#262B36] dark:bg-[#161920]" aria-labelledby="ledger-access-title">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 id="ledger-access-title" className="text-sm font-semibold text-[#111827] dark:text-[#F3F4F6]">
            {bi('Ledger account', 'គណនីសៀវភៅបញ្ជី', languageMode)}
          </h2>
          <p className="mt-1 text-xs text-[#6b7280] dark:text-[#7D8590]">
            {bi('Optional cloud ledger access. This does not move or post local POS transactions.', 'ការចូលប្រើ Ledger លើ Cloud ជាជម្រើស។ វាមិនផ្ទេរ ឬបញ្ចូលប្រតិបត្តិការ POS ក្នុងម៉ាស៊ីនទេ។', languageMode)}
          </p>
        </div>
        <span className={`km-label status-badge ${authState.status === 'signed_in' ? 'status-badge--success' : ''}`}>
          {authState.status === 'initializing'
            ? bi('Connecting…', 'កំពុងភ្ជាប់…', languageMode)
            : authState.status === 'signed_in'
            ? bi('Signed in', 'បានចូលគណនី', languageMode)
            : authState.status === 'error'
            ? bi('Connection error', 'បញ្ហាតភ្ជាប់', languageMode)
            : bi('Signed out', 'បានចាកចេញ', languageMode)}
        </span>
      </div>

      {authState.status === 'initializing' && (
        <p role="status" className="km-label mt-3 text-xs text-[#6b7280] dark:text-[#7D8590]">
          {bi('Restoring secure session…', 'កំពុងស្ដារសម័យសុវត្ថិភាព…', languageMode)}
        </p>
      )}

      {authState.status !== 'signed_in' && (
        <form onSubmit={handleSignIn} className="mt-4 grid gap-3 sm:grid-cols-[1fr_1fr_auto] sm:items-end">
          <label className="km-label grid gap-1 text-xs font-medium text-[#374151] dark:text-[#D1D5DB]">
            {bi('Email', 'អ៊ីមែល', languageMode)}
            <input
              type="email"
              autoComplete="username"
              required
              value={email}
              onChange={(event) => setEmail(event.target.value)}
              className="min-h-[40px] rounded-[6px] border border-[#dce1e8] bg-[#fafbfc] px-3 text-sm text-[#111827] focus:border-[#0066cc] focus:outline-none dark:border-[#262B36] dark:bg-[#1E232D] dark:text-[#F3F4F6] dark:focus:border-[#C9A86A]"
            />
          </label>
          <label className="km-label grid gap-1 text-xs font-medium text-[#374151] dark:text-[#D1D5DB]">
            {bi('Password', 'ពាក្យសម្ងាត់', languageMode)}
            <input
              type="password"
              autoComplete="current-password"
              required
              value={password}
              onChange={(event) => setPassword(event.target.value)}
              className="min-h-[40px] rounded-[6px] border border-[#dce1e8] bg-[#fafbfc] px-3 text-sm text-[#111827] focus:border-[#0066cc] focus:outline-none dark:border-[#262B36] dark:bg-[#1E232D] dark:text-[#F3F4F6] dark:focus:border-[#C9A86A]"
            />
          </label>
          <button type="submit" disabled={busy || authState.status === 'initializing'} className="apple-btn-primary km-label min-h-[40px] rounded-[6px] px-4 text-xs font-semibold disabled:cursor-not-allowed disabled:opacity-50">
            {busy ? bi('Please wait…', 'សូមរង់ចាំ…', languageMode) : bi('Sign in', 'ចូលគណនី', languageMode)}
          </button>
        </form>
      )}

      {authState.status === 'signed_in' && (
        <div className="mt-4 grid gap-4">
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-[5px] border border-[#dce1e8] bg-[#fafbfc] px-3 py-2 dark:border-[#262B36] dark:bg-[#1E232D]">
            <div className="min-w-0">
              <div className="text-xs font-semibold text-[#111827] dark:text-[#F3F4F6]">{authState.user.email ?? authState.user.id}</div>
              <div className="km-label text-[11px] text-[#6b7280] dark:text-[#7D8590]">
                {bi('Authenticated with Supabase Auth', 'បានផ្ទៀងផ្ទាត់តាម Supabase Auth', languageMode)}
              </div>
            </div>
            <button type="button" onClick={() => void handleSignOut()} disabled={busy} className="apple-btn-secondary-pill km-label min-h-[34px] px-3 text-xs font-semibold disabled:opacity-50">
              {bi('Sign out', 'ចាកចេញ', languageMode)}
            </button>
          </div>

          <div className="grid gap-3 sm:grid-cols-[minmax(0,1fr)_minmax(240px,1fr)]">
            <label className="grid gap-1 text-xs font-medium text-[#374151] dark:text-[#D1D5DB]">
              {bi('Ledger entity', 'អង្គភាព Ledger', languageMode)}
              <select
                value={selectedEntityId}
                onChange={(event) => setSelectedEntityId(event.target.value)}
                disabled={loadingEntities || entities.length === 0}
                className="min-h-[40px] rounded-[6px] border border-[#dce1e8] bg-[#fafbfc] px-3 text-sm text-[#111827] dark:border-[#262B36] dark:bg-[#1E232D] dark:text-[#F3F4F6]"
              >
                {entities.length === 0 ? (
                  <option value="">{bi('No ledger entities yet', 'មិនទាន់មានអង្គភាព Ledger នៅឡើយទេ', languageMode)}</option>
                ) : (
                  entities.map((entity) => (
                    <option key={entity.id} value={entity.id}>{entity.name} · {entity.memberRole}</option>
                  ))
                )}
              </select>
              <span className="km-label text-[11px] font-normal text-[#6b7280] dark:text-[#7D8590]">
                {selectedEntityId
                  ? bi('Selection is checked against your current RLS-visible membership list.', 'ការជ្រើសត្រូវបានផ្ទៀងផ្ទាត់ជាមួយបញ្ជីសមាជិកភាព RLS របស់អ្នក។', languageMode)
                  : bi('Create an entity or ask its owner to invite you.', 'បង្កើតអង្គភាពថ្មី ឬសុំម្ចាស់អញ្ជើញអ្នក។', languageMode)}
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
                  placeholder={bi('Business or organization name', 'ឈ្មោះអាជីវកម្ម ឬអង្គភាព', languageMode)}
                  className="min-h-[40px] min-w-0 flex-1 rounded-[6px] border border-[#dce1e8] bg-[#fafbfc] px-3 text-sm text-[#111827] dark:border-[#262B36] dark:bg-[#1E232D] dark:text-[#F3F4F6]"
                />
                <button type="submit" disabled={busy || entityName.trim().length === 0} className="apple-btn-primary km-label min-h-[40px] rounded-[6px] px-3 text-xs font-semibold disabled:opacity-50">
                  {bi('Create', 'បង្កើត', languageMode)}
                </button>
              </div>
              <span className="km-label text-[11px] text-[#6b7280] dark:text-[#7D8590]">
                {bi('New entities use KHR as their functional currency.', 'អង្គភាពថ្មីប្រើប្រាស់ប្រាក់រៀល (KHR) ជារូបិយប័ណ្ណគោល។', languageMode)}
              </span>
            </form>
          </div>
          {selectedEntityId && coverage.status !== 'idle' && (
            <section className="rounded-[5px] border border-[#dce1e8] bg-[#fafbfc] p-3 dark:border-[#262B36] dark:bg-[#1E232D]" aria-labelledby="ledger-coverage-title">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h3 id="ledger-coverage-title" className="text-xs font-semibold text-[#111827] dark:text-[#F3F4F6]">
                  {bi('POS ↔ ledger source coverage', 'ការផ្គូផ្គងប្រភព POS ↔ Ledger', languageMode)}
                </h3>
                <span className="km-label text-[10px] font-medium text-[#6b7280] dark:text-[#7D8590]">
                  {bi('Read only', 'អានតែប៉ុណ្ណោះ', languageMode)}
                </span>
              </div>
              {coverage.status === 'loading' && (
                <p role="status" className="km-label mt-2 text-xs text-[#6b7280] dark:text-[#7D8590]">
                  {bi('Checking source identities…', 'កំពុងពិនិត្យអត្តសញ្ញាណប្រភព…', languageMode)}
                </p>
              )}
              {coverage.status === 'error' && (
                <p role="alert" className="mt-2 text-xs text-[#9c3434] dark:text-[#fca5a5]">{coverage.error}</p>
              )}
              {coverage.status === 'ready' && coverage.result && (
                <>
                  <div className="mt-3 grid grid-cols-2 gap-2 sm:grid-cols-4">
                    <div><div className="km-label text-[10px] text-[#6b7280] dark:text-[#7D8590]">{bi('Local records', 'កំណត់ត្រាក្នុងម៉ាស៊ីន', languageMode)}</div><div className="text-lg font-semibold tabular-nums text-[#111827] dark:text-[#F3F4F6]">{localInventory.orderCount + localInventory.paymentCount}</div></div>
                    <div><div className="km-label text-[10px] text-[#6b7280] dark:text-[#7D8590]">{bi('Missing in ledger', 'មិនទាន់មានក្នុង Ledger', languageMode)}</div><div className="text-lg font-semibold tabular-nums text-[#875a13] dark:text-[#fbbf24]">{coverage.result.missingInLedger.length}</div></div>
                    <div><div className="km-label text-[10px] text-[#6b7280] dark:text-[#7D8590]">{bi('Orphaned in ledger', 'លើសក្នុង Ledger', languageMode)}</div><div className="text-lg font-semibold tabular-nums text-[#111827] dark:text-[#F3F4F6]">{coverage.result.orphanedInLedger.length}</div></div>
                    <div><div className="km-label text-[10px] text-[#6b7280] dark:text-[#7D8590]">{bi('Duplicate local IDs', 'លេខកូដស្ទួនក្នុងម៉ាស៊ីន', languageMode)}</div><div className="text-lg font-semibold tabular-nums text-[#111827] dark:text-[#F3F4F6]">{coverage.result.duplicateLocalSources.length}</div></div>
                  </div>
                  {localInventory.invalidRecords.length > 0 && (
                    <p className="km-label mt-2 text-xs text-[#9c3434] dark:text-[#fca5a5]">
                      {localInventory.invalidRecords.length} {bi('local records have missing or invalid IDs.', 'កំណត់ត្រាក្នុងម៉ាស៊ីនមានលេខកូដខ្វះ ឬមិនត្រឹមត្រូវ។', languageMode)}
                    </p>
                  )}
                  <p className="km-label mt-2 text-[10px] leading-relaxed text-[#6b7280] dark:text-[#7D8590]">
                    {bi(
                      'Identity coverage only—not balance reconciliation or proof of correct accounting. Missing identities are not auto-posted. No amounts or account mappings are read.',
                      'សម្រាប់ផ្ទៀងផ្ទាត់អត្តសញ្ញាណប្រភពប៉ុណ្ណោះ—មិនមែនជាការផ្សះផ្សាសមតុល្យទេ។ កំណត់ត្រាដែលខ្វះមិនត្រូវបានបញ្ជូនដោយស្វ័យប្រវត្តិឡើយ។',
                      languageMode
                    )}
                  </p>
                </>
              )}
            </section>
          )}
          {loadingEntities && (
            <p role="status" className="km-label text-xs text-[#6b7280] dark:text-[#7D8590]">
              {bi('Loading your memberships…', 'កំពុងផ្ទុកសមាជិកភាពរបស់អ្នក…', languageMode)}
            </p>
          )}
          {entities.length > 0 && selectedEntityId && (
            <p className="km-label text-[11px] text-[#176b4a] dark:text-[#6ee7b7]">
              {bi('Selected', 'បានជ្រើស', languageMode)}: {entities.find((entity) => entity.id === selectedEntityId)?.name ?? '—'} · {bi('selection only; POS records are not linked to this entity.', 'ការជ្រើសសម្រាប់មើលប៉ុណ្ណោះ; ទិន្នន័យ POS មិនត្រូវបានភ្ជាប់ទេ។', languageMode)}
            </p>
          )}
        </div>
      )}

      {error && <p role="alert" className="mt-3 rounded-[5px] border border-[#e8b9bc] bg-[#fcebec] px-3 py-2 text-xs text-[#9c3434] dark:border-[rgba(248,113,113,0.42)] dark:bg-[rgba(248,113,113,0.12)] dark:text-[#fca5a5]">{error}</p>}
      {message && <p role="status" className="mt-3 rounded-[5px] border border-[#b8d8c7] bg-[#e8f3ee] px-3 py-2 text-xs text-[#176b4a] dark:border-[rgba(52,211,153,0.42)] dark:bg-[rgba(52,211,153,0.12)] dark:text-[#6ee7b7]">{message}</p>}
      <p className="km-label mt-3 text-[11px] text-[#6b7280] dark:text-[#7D8590]">
        {bi(
          'Cloud entity access is separate from the local POS workspace. Account mapping, posting, and transaction migration remain disabled pending approval.',
          'ការចូលប្រើអង្គភាពលើ Cloud ដាច់ដោយឡែកពីទិន្នន័យ POS ក្នុងម៉ាស៊ីន។',
          languageMode
        )}
      </p>
    </section>
  );
}
