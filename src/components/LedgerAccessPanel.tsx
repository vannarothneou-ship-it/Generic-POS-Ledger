import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { Cloud, CloudDownload, CloudUpload, RefreshCw } from 'lucide-react';
import {
  createMyLedgerEntity,
  listMyLedgerEntities,
  type LedgerEntitySummary,
} from '../services/ledgerEntityAccess.ts';
import {
  getActiveCloudEntityId,
  pushLocalWorkspaceToCloud,
  setActiveCloudEntityId,
  type BulkCloudSyncProgress,
} from '../services/cloudSyncBridge.ts';
import {
  supabaseBrowserRuntime,
} from '../services/supabaseBrowser.ts';
import { SupabasePosRepository } from '../services/supabaseRepository.ts';
import type { LedgerAuthState } from '../services/ledgerAuth.ts';
import type {
  BatchOrder,
  BuyerProfile,
  LanguageMode,
  LedgerPayment,
  WindowReferenceRecord,
} from '../types/pos.ts';
import { emitAppToast } from './ToastHost.tsx';

interface LedgerAccessPanelProps {
  languageMode: LanguageMode;
  buyers?: BuyerProfile[];
  orders: BatchOrder[];
  windowResults?: Record<string, WindowReferenceRecord>;
  payments: LedgerPayment[];
  onPullCloudUpdates?: () => Promise<void>;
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

export function LedgerAccessPanel({
  languageMode,
  buyers = [],
  orders,
  windowResults = {},
  payments,
  onPullCloudUpdates,
}: LedgerAccessPanelProps) {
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
  const [selectedEntityId, setSelectedEntityId] = useState(() => getActiveCloudEntityId() ?? '');
  const [loadingEntities, setLoadingEntities] = useState(false);
  const [busy, setBusy] = useState(false);
  const [syncingAll, setSyncingAll] = useState(false);
  const [pullingCloud, setPullingCloud] = useState(false);
  const [syncProgress, setSyncProgress] = useState<BulkCloudSyncProgress | null>(null);
  const [cloudCounts, setCloudCounts] = useState<{
    orders: number;
    buyers: number;
    payments: number;
    windowResults: number;
  } | null>(null);
  const [loadingCounts, setLoadingCounts] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [showCreateEntity, setShowCreateEntity] = useState(false);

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
      setActiveCloudEntityId(null);
      return;
    }
    let active = true;
    setLoadingEntities(true);
    setError(null);
    void listMyLedgerEntities(entityAccessClient)
      .then((nextEntities) => {
        if (!active) return;
        setEntities(nextEntities);
        setSelectedEntityId((current) => {
          const resolved = nextEntities.some((entity) => entity.id === current)
            ? current
            : nextEntities[0]?.id ?? '';
          setActiveCloudEntityId(resolved || null);
          return resolved;
        });
      })
      .catch((cause: unknown) => {
        if (!active) return;
        setEntities([]);
        setSelectedEntityId('');
        setActiveCloudEntityId(null);
        setError(cause instanceof Error ? cause.message : 'Unable to load ledger memberships.');
      })
      .finally(() => {
        if (active) setLoadingEntities(false);
      });
    return () => {
      active = false;
    };
  }, [entityAccessClient, authState.status, authState.status === 'signed_in' ? authState.user.id : '']);

  const refreshCloudCounts = useCallback(async (entityId: string) => {
    if (!runtime.configured || !runtime.client || !entityId) return;
    setLoadingCounts(true);
    try {
      const repo = new SupabasePosRepository(runtime.client);
      const counts = await repo.getEntityCloudCounts(entityId);
      setCloudCounts(counts);
    } catch {
      // Keep previous counts on transient network hiccup
    } finally {
      setLoadingCounts(false);
    }
  }, [runtime]);

  useEffect(() => {
    const selectedEntityIsVerified = entities.some((entity) => entity.id === selectedEntityId);
    if (!selectedEntityId || !selectedEntityIsVerified || authState.status !== 'signed_in') {
      setCloudCounts(null);
      return;
    }
    setActiveCloudEntityId(selectedEntityId);
    void refreshCloudCounts(selectedEntityId);
  }, [selectedEntityId, entities, authState.status, orders.length, payments.length, refreshCloudCounts]);

  const handleSyncAllToCloud = async () => {
    if (!runtime.configured || !runtime.client || !selectedEntityId || syncingAll) return;
    setSyncingAll(true);
    setError(null);
    setMessage(null);
    setSyncProgress({ phase: 'buyers', completed: 0, total: orders.length + buyers.length });
    try {
      const summary = await pushLocalWorkspaceToCloud(
        runtime.client,
        selectedEntityId,
        { buyers, orders, windowResults, payments },
        setSyncProgress
      );
      await refreshCloudCounts(selectedEntityId);
      const msg = bi(
        `Cloud sync complete: ${summary.ordersSynced} uploaded (${summary.skippedOrders} already in cloud${summary.failedOrders ? `, ${summary.failedOrders} skipped/error` : ''}), ${summary.buyersSynced} customers, ${summary.resultsSynced} results.`,
        `បញ្ជូនទៅ Cloud រួចរាល់៖ សំបុត្រថ្មី ${summary.ordersSynced} (មានស្រាប់ ${summary.skippedOrders}${summary.failedOrders ? `, មិនអាចផ្ញើ ${summary.failedOrders}` : ''}) · អតិថិជន ${summary.buyersSynced} · លទ្ធផល ${summary.resultsSynced}។`,
        languageMode
      );
      setMessage(msg);
      if (summary.failedOrders > 0 && summary.lastError) {
        setError(summary.lastError);
      }
      emitAppToast(bi('Synced all data to Cloud', 'បានបញ្ជូនទិន្នន័យទាំងអស់ទៅ Cloud', languageMode), 'success');
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Unable to sync local data to cloud.');
    } finally {
      setSyncingAll(false);
      setSyncProgress(null);
    }
  };

  const handlePullFromCloud = async () => {
    if (!onPullCloudUpdates || !selectedEntityId || pullingCloud) return;
    setPullingCloud(true);
    setError(null);
    setMessage(null);
    try {
      await onPullCloudUpdates();
      await refreshCloudCounts(selectedEntityId);
      setMessage(
        bi(
          'Pulled latest tickets, customers, and draw results from Cloud.',
          'បានទាញសំបុត្រ អតិថិជន និងលទ្ធផលថ្មីបំផុតពី Cloud រួចរាល់។',
          languageMode
        )
      );
      emitAppToast(bi('Pulled latest Cloud data', 'បានទាញទិន្នន័យថ្មីពី Cloud', languageMode), 'success');
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Unable to pull cloud updates.');
    } finally {
      setPullingCloud(false);
    }
  };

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
            {bi(
              'Multi-device Cloud Sync via Supabase. New tickets, edits, payments, and results sync automatically.',
              'ភ្ជាប់ Cloud Sync ឆ្លងឧបករណ៍តាម Supabase។ សំបុត្រថ្មី ការកែប្រែ និងការទូទាត់នឹងសមកាលកម្មដោយស្វ័យប្រវត្តិ។',
              languageMode
            )}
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

          <div className="space-y-2.5">
            <div className="flex flex-wrap items-end justify-between gap-2">
              <label className="grid flex-1 min-w-[200px] gap-1 text-xs font-medium text-[#374151] dark:text-[#D1D5DB]">
                {bi('Ledger entity', 'អង្គភាព Ledger', languageMode)}
                <select
                  value={selectedEntityId}
                  onChange={(event) => setSelectedEntityId(event.target.value)}
                  disabled={loadingEntities || entities.length === 0}
                  className="min-h-[40px] rounded-[8px] border border-[#dce1e8] bg-[#fafbfc] px-3 text-sm font-semibold text-[#111827] dark:border-[#262B36] dark:bg-[#1E232D] dark:text-[#F3F4F6]"
                >
                  {entities.length === 0 ? (
                    <option value="">{bi('No ledger entities yet', 'មិនទាន់មានអង្គភាព Ledger នៅឡើយទេ', languageMode)}</option>
                  ) : (
                    entities.map((entity) => (
                      <option key={entity.id} value={entity.id}>{entity.name} · {entity.memberRole}</option>
                    ))
                  )}
                </select>
              </label>

              <button
                type="button"
                onClick={() => setShowCreateEntity((v) => !v)}
                className="apple-btn-press km-label min-h-[40px] rounded-[8px] border border-[#dce1e8] dark:border-[#262B36] bg-[#fafbfc] dark:bg-[#1E232D] px-3 text-xs font-semibold text-[#374151] dark:text-[#D1D5DB] hover:border-[#0265DC] hover:text-[#0265DC] whitespace-nowrap"
              >
                {showCreateEntity
                  ? bi('Close', 'បិទ', languageMode)
                  : bi('+ New Entity', '+ បង្កើតអង្គភាពថ្មី', languageMode)}
              </button>
            </div>

            {(showCreateEntity || entities.length === 0) && (
              <form onSubmit={handleCreateEntity} className="rounded-xl border border-[#dce1e8] dark:border-[#262B36] bg-[#fafbfc] dark:bg-[#1E232D] p-3 grid gap-2">
                <label htmlFor="ledger-new-entity" className="text-xs font-medium text-[#374151] dark:text-[#D1D5DB]">
                  {bi('Create ledger entity', 'បង្កើតអង្គភាព Ledger ថ្មី', languageMode)}
                </label>
                <div className="flex gap-2">
                  <input
                    id="ledger-new-entity"
                    required
                    maxLength={160}
                    value={entityName}
                    onChange={(event) => setEntityName(event.target.value)}
                    placeholder={bi('Business or organization name', 'ឈ្មោះអាជីវកម្ម ឬអង្គភាព', languageMode)}
                    className="min-h-[40px] min-w-0 flex-1 rounded-[8px] border border-[#dce1e8] bg-white px-3 text-sm text-[#111827] dark:border-[#262B36] dark:bg-[#161920] dark:text-[#F3F4F6]"
                  />
                  <button type="submit" disabled={busy || entityName.trim().length === 0} className="apple-btn-primary km-label min-h-[40px] rounded-[8px] px-4 text-xs font-semibold disabled:opacity-50">
                    {bi('Create', 'បង្កើត', languageMode)}
                  </button>
                </div>
              </form>
            )}
          </div>
          {selectedEntityId && (
            <section
              className="rounded-xl border border-[#dce1e8] bg-[#fafbfc] p-3.5 dark:border-[#262B36] dark:bg-[#1E232D] space-y-3"
              aria-labelledby="ledger-coverage-title"
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <Cloud className="h-4 w-4 text-[#0265DC]" aria-hidden="true" />
                  <h3 id="ledger-coverage-title" className="km-label text-xs font-bold text-[#111827] dark:text-[#F3F4F6]">
                    {bi('Live Cloud POS Sync', 'សមកាលកម្មទិន្នន័យ POS ↔ Cloud ផ្ទាល់', languageMode)}
                  </h3>
                </div>
                <div className="flex items-center gap-2">
                  <span className="km-label inline-flex items-center gap-1 rounded-full bg-emerald-50 dark:bg-emerald-950/50 px-2.5 py-0.5 text-[10.5px] font-bold text-emerald-700 dark:text-emerald-300">
                    <span className="h-1.5 w-1.5 rounded-full bg-emerald-500" />
                    {bi('Auto-Sync ON', 'បើកសមកាលកម្មស្វ័យប្រវត្តិ', languageMode)}
                  </span>
                  <button
                    type="button"
                    disabled={loadingCounts}
                    onClick={() => void refreshCloudCounts(selectedEntityId)}
                    title={bi('Refresh cloud counts', 'ផ្ទុកចំនួនលើ Cloud ឡើងវិញ', languageMode)}
                    className="inline-flex h-7 w-7 items-center justify-center rounded-lg border border-[#dce1e8] dark:border-[#262B36] bg-white dark:bg-[#161920] text-[#6b7280] hover:text-[#0265DC]"
                  >
                    <RefreshCw className={`h-3.5 w-3.5 ${loadingCounts ? 'animate-spin' : ''}`} />
                  </button>
                </div>
              </div>

              <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-4">
                <div className="rounded-lg border border-[#e5e9f0] dark:border-[#262B36] bg-white dark:bg-[#161920] p-2.5">
                  <div className="km-label text-[10.5px] text-[#6b7280] dark:text-[#7D8590]">
                    {bi('Local Tickets', 'សំបុត្រក្នុងម៉ាស៊ីន', languageMode)}
                  </div>
                  <div className="mt-0.5 text-lg font-bold tabular-nums text-[#111827] dark:text-[#F3F4F6]">
                    {orders.length}
                  </div>
                </div>
                <div className="rounded-lg border border-[#e5e9f0] dark:border-[#262B36] bg-white dark:bg-[#161920] p-2.5">
                  <div className="km-label text-[10.5px] text-[#6b7280] dark:text-[#7D8590]">
                    {bi('Synced in Cloud', 'សំបុត្រលើ Cloud', languageMode)}
                  </div>
                  <div className="mt-0.5 text-lg font-bold tabular-nums text-[#0265DC] dark:text-blue-300">
                    {cloudCounts ? cloudCounts.orders : '—'}
                  </div>
                </div>
                <div className="rounded-lg border border-[#e5e9f0] dark:border-[#262B36] bg-white dark:bg-[#161920] p-2.5">
                  <div className="km-label text-[10.5px] text-[#6b7280] dark:text-[#7D8590]">
                    {bi('Cloud Customers', 'អតិថិជនលើ Cloud', languageMode)}
                  </div>
                  <div className="mt-0.5 text-lg font-bold tabular-nums text-[#111827] dark:text-[#F3F4F6]">
                    {cloudCounts ? cloudCounts.buyers : '—'}
                  </div>
                </div>
                <div className="rounded-lg border border-[#e5e9f0] dark:border-[#262B36] bg-white dark:bg-[#161920] p-2.5">
                  <div className="km-label text-[10.5px] text-[#6b7280] dark:text-[#7D8590]">
                    {bi('Cloud Draw Results', 'លទ្ធផលលើ Cloud', languageMode)}
                  </div>
                  <div className="mt-0.5 text-lg font-bold tabular-nums text-[#111827] dark:text-[#F3F4F6]">
                    {cloudCounts ? cloudCounts.windowResults : '—'}
                  </div>
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  disabled={syncingAll || pullingCloud}
                  onClick={() => void handleSyncAllToCloud()}
                  className="apple-btn-primary km-label h-9 inline-flex items-center gap-1.5 rounded-lg px-3.5 text-xs font-semibold disabled:opacity-60"
                >
                  <CloudUpload className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>
                    {syncingAll && syncProgress
                      ? bi(
                          `Syncing… ${syncProgress.completed}/${syncProgress.total}`,
                          `កំពុងបញ្ជូន… ${syncProgress.completed}/${syncProgress.total}`,
                          languageMode
                        )
                      : bi('Sync All Local Data to Cloud', 'បញ្ជូនទិន្នន័យទាំងអស់ទៅ Cloud', languageMode)}
                  </span>
                </button>

                {onPullCloudUpdates && (
                  <button
                    type="button"
                    disabled={syncingAll || pullingCloud}
                    onClick={() => void handlePullFromCloud()}
                    className="apple-btn-press km-label h-9 inline-flex items-center gap-1.5 rounded-lg border border-[#dce1e8] dark:border-[#262B36] bg-white dark:bg-[#161920] px-3.5 text-xs font-semibold text-[#111827] dark:text-[#F3F4F6] hover:border-[#0265DC] disabled:opacity-60"
                  >
                    <CloudDownload className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>
                      {pullingCloud
                        ? bi('Pulling…', 'កំពុងទាញ…', languageMode)
                        : bi('Pull from Cloud', 'ទាញទិន្នន័យពី Cloud', languageMode)}
                    </span>
                  </button>
                )}
              </div>
            </section>
          )}
          {loadingEntities && (
            <p role="status" className="km-label text-xs text-[#6b7280] dark:text-[#7D8590]">
              {bi('Loading your memberships…', 'កំពុងផ្ទុកសមាជិកភាពរបស់អ្នក…', languageMode)}
            </p>
          )}
          {entities.length > 0 && selectedEntityId && (
            <p className="km-label text-[11px] font-medium text-[#176b4a] dark:text-[#6ee7b7]">
              {bi('Connected', 'ភ្ជាប់រួច', languageMode)}:{' '}
              <strong>{entities.find((entity) => entity.id === selectedEntityId)?.name ?? '—'}</strong> ·{' '}
              {bi(
                'Every new ticket, edit, void, payment, and draw result now syncs automatically.',
                'រាល់សំបុត្រថ្មី ការកែប្រែ ការលុប ការទូទាត់ និងលទ្ធផល នឹងបញ្ជូនទៅ Cloud ដោយស្វ័យប្រវត្តិ។',
                languageMode
              )}
            </p>
          )}
        </div>
      )}

      {error && <p role="alert" className="mt-3 rounded-[5px] border border-[#e8b9bc] bg-[#fcebec] px-3 py-2 text-xs text-[#9c3434] dark:border-[rgba(248,113,113,0.42)] dark:bg-[rgba(248,113,113,0.12)] dark:text-[#fca5a5]">{error}</p>}
      {message && <p role="status" className="mt-3 rounded-[5px] border border-[#b8d8c7] bg-[#e8f3ee] px-3 py-2 text-xs text-[#176b4a] dark:border-[rgba(52,211,153,0.42)] dark:bg-[rgba(52,211,153,0.12)] dark:text-[#6ee7b7]">{message}</p>}
      <p className="km-label mt-3 text-[11px] text-[#6b7280] dark:text-[#7D8590]">
        {bi(
          'Offline-first: if Wi-Fi drops, your POS keeps working locally and replays pending changes when reconnected.',
          'ដំណើរការបានទោះគ្មានអ៊ីនធឺណិត៖ ទិន្នន័យត្រូវរក្សាទុកក្នុងម៉ាស៊ីន និងបញ្ជូនទៅ Cloud ដោយស្វ័យប្រវត្តិពេលមានអ៊ីនធឺណិតវិញ។',
          languageMode
        )}
      </p>
    </section>
  );
}
