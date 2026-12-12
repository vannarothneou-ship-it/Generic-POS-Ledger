import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  Award,
  CheckCircle2,
  Clock,
  Copy,
  Database,
  Lock,
  QrCode,
  RefreshCw,
  Send,
  ShieldAlert,
  ShieldCheck,
  X,
} from 'lucide-react';
import khqrMigrationSql from '../../supabase/migrations/20261212000100_telegram_intake_khqr_tickets.sql?raw';
import type { LanguageMode, SessionId, WindowReferenceRecord } from '../types/pos';
import type { BotHealthSnapshot, TicketPaymentStatus } from '../lib/telegram-khqr-types';
import {
  fetchBotHealthSnapshot,
  runBotHealthAction,
  triggerManualMarkTicketPaid,
  triggerWinnerEvaluation,
} from '../services/telegramKhqrMonitor';
import { AccessibleModal } from './AccessibleModal';
import { emitAppToast } from './ToastHost';
import { bi } from '../utils/formatters';

interface TelegramKhqrMonitorDrawerProps {
  isOpen: boolean;
  onClose: () => void;
  selectedDate: string;
  selectedSession: SessionId;
  windowResult?: WindowReferenceRecord | null;
  languageMode: LanguageMode;
}

type ViewTab = 'TICKETS' | 'AUDIT_LOGS' | 'SECURITY' | 'SETUP';
type FilterMode = 'ALL' | TicketPaymentStatus | 'FLAGGED' | 'WINNERS';

function formatCountdown(expiresIso: string | null): string {
  if (!expiresIso) return '—';
  const diffSec = Math.floor((Date.parse(expiresIso) - Date.now()) / 1000);
  if (!Number.isFinite(diffSec)) return '—';
  if (diffSec <= 0) return 'EXPIRED';
  const mins = Math.floor(diffSec / 60);
  const secs = diffSec % 60;
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}

export function TelegramKhqrMonitorDrawer({
  isOpen,
  onClose,
  selectedDate,
  selectedSession,
  windowResult,
  languageMode,
}: TelegramKhqrMonitorDrawerProps) {
  const [snapshot, setSnapshot] = useState<BotHealthSnapshot | null>(null);
  const [loading, setLoading] = useState(false);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [activeTab, setActiveTab] = useState<ViewTab>('TICKETS');
  const [filter, setFilter] = useState<FilterMode>('ALL');
  const [overrideTargetId, setOverrideTargetId] = useState<string | null>(null);
  const [overrideReason, setOverrideReason] = useState('');
  const [, setTick] = useState(0);

  const appOrigin =
    typeof window !== 'undefined' && window.location?.origin
      ? window.location.origin
      : 'https://your-app.vercel.app';
  const customerWebhookUrl = `${appOrigin}/api/webhooks/telegram-customer`;
  const adminWebhookUrl = `${appOrigin}/api/webhooks/telegram-admin`;

  const copyText = async (value: string, label: string) => {
    try {
      await navigator.clipboard.writeText(value);
      emitAppToast(`Copied ${label}.`, 'success');
    } catch {
      emitAppToast(`Could not copy ${label}.`, 'error');
    }
  };

  const loadSnapshot = useCallback(async () => {
    setLoading(true);
    setErrorMsg(null);
    try {
      const data = await fetchBotHealthSnapshot();
      setSnapshot(data);
    } catch (err) {
      setErrorMsg(
        err instanceof Error
          ? err.message
          : 'Unable to load Telegram, KHQR & Security monitor. Sign in with an Admin account.'
      );
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (!isOpen) return;
    void loadSnapshot();
    const timer = window.setInterval(() => setTick((t) => t + 1), 1000);
    return () => window.clearInterval(timer);
  }, [isOpen, loadSnapshot]);

  const filteredTickets = useMemo(() => {
    const list = snapshot?.tickets ?? [];
    if (filter === 'ALL') return list;
    if (filter === 'FLAGGED') return list.filter((t) => t.verifierFlags.length > 0);
    if (filter === 'WINNERS') {
      return list.filter((t) => t.winStatus === 'WON_UNPAID' || t.winStatus === 'WON_PAID');
    }
    return list.filter((t) => t.paymentStatus === filter);
  }, [snapshot, filter]);

  const handleVerifyTicket = async (ticketId: string, mockAutoApprove = false) => {
    setBusyId(ticketId);
    try {
      const res = await runBotHealthAction({
        action: 'verify_ticket',
        ticketId,
        mockAutoApprove,
      });
      setSnapshot(res.snapshot);
      const msg = String(res.result?.message || (res.ok ? 'Verified.' : 'Still pending.'));
      emitAppToast(msg, res.ok ? 'success' : 'info');
    } catch (err) {
      emitAppToast(err instanceof Error ? err.message : 'Verification failed.', 'error');
    } finally {
      setBusyId(null);
    }
  };

  const handleRegenerateQr = async (ticketId: string) => {
    setBusyId(ticketId);
    try {
      const res = await runBotHealthAction({ action: 'regenerate_qr', ticketId });
      setSnapshot(res.snapshot);
      emitAppToast(
        res.ok
          ? bi(
              'Fresh 10-minute KHQR sent to customer.',
              'បានផ្ញើ KHQR ថ្មី (១០ នាទី) ជូនអតិថិជន។',
              languageMode
            )
          : 'Could not regenerate KHQR.',
        res.ok ? 'success' : 'error'
      );
    } catch (err) {
      emitAppToast(err instanceof Error ? err.message : 'KHQR regeneration failed.', 'error');
    } finally {
      setBusyId(null);
    }
  };

  const handleManualMarkPaid = async (ticketId: string) => {
    const cleanReason = overrideReason.trim();
    if (cleanReason.length < 3) {
      emitAppToast('Enter a reason note (min 3 chars) for the immutable audit log.', 'error');
      return;
    }
    setBusyId(ticketId);
    try {
      const res = await triggerManualMarkTicketPaid(ticketId, cleanReason);
      emitAppToast(res.message, res.ok ? 'success' : 'error');
      setOverrideTargetId(null);
      setOverrideReason('');
      await loadSnapshot();
    } catch (err) {
      emitAppToast(err instanceof Error ? err.message : 'Override failed.', 'error');
    } finally {
      setBusyId(null);
    }
  };

  const handleNotifyWinner = async (ticketId: string) => {
    setBusyId(ticketId);
    try {
      const res = await runBotHealthAction({ action: 'notify_winner', ticketId });
      setSnapshot(res.snapshot);
      emitAppToast(
        bi(
          'Winner notice dispatched via Customer Bot.',
          'បានផ្ញើដំណឹងឈ្នះជូនអតិថិជន។',
          languageMode
        ),
        'success'
      );
    } catch (err) {
      emitAppToast(err instanceof Error ? err.message : 'Winner notify failed.', 'error');
    } finally {
      setBusyId(null);
    }
  };

  const handleEvaluateWinners = async () => {
    setBusyId('__evaluate__');
    try {
      const res = await triggerWinnerEvaluation({
        drawDate: selectedDate,
        sessionId: selectedSession,
        windowResult,
      });
      emitAppToast(
        `Evaluated ${res.summary.evaluatedCount} paid ticket(s): ${res.summary.winnerCount} winner(s), ${res.summary.totalPayoutKhr.toLocaleString('en-US')} KHR total payout.`,
        'success'
      );
      await loadSnapshot();
    } catch (err) {
      emitAppToast(err instanceof Error ? err.message : 'Winner evaluation failed.', 'error');
    } finally {
      setBusyId(null);
    }
  };

  const handleShiftClosing = async () => {
    setBusyId('__closing__');
    try {
      const res = await runBotHealthAction({
        action: 'shift_closing',
        drawDate: selectedDate,
      });
      setSnapshot(res.snapshot);
      emitAppToast(
        res.ok
          ? bi(
              'Shift closing summary sent to Admin Bot.',
              'បានផ្ញើរបាយការណ៍បិទវេនទៅ Admin Bot។',
              languageMode
            )
          : bi(
              'Admin Bot chat ID not configured on server.',
              'មិនទាន់កំណត់ TELEGRAM_ADMIN_CHAT_ID លើម៉ាស៊ីនមេ។',
              languageMode
            ),
        res.ok ? 'success' : 'error'
      );
    } catch (err) {
      emitAppToast(err instanceof Error ? err.message : 'Shift closing failed.', 'error');
    } finally {
      setBusyId(null);
    }
  };

  const handleToggleFlag = async (
    flag: 'botIntakeEnabled' | 'autoPayoutAlertsEnabled' | 'bakongMockMode',
    nextValue: boolean
  ) => {
    setBusyId(`__flag_${flag}`);
    try {
      const res = await runBotHealthAction({
        action: 'set_flag',
        flag,
        enabled: nextValue,
      });
      setSnapshot(res.snapshot);
      emitAppToast(`Updated ${flag} = ${String(nextValue).toUpperCase()}`, 'info');
    } catch (err) {
      emitAppToast(err instanceof Error ? err.message : 'Could not update kill switch.', 'error');
    } finally {
      setBusyId(null);
    }
  };

  return (
    <AccessibleModal
      isOpen={isOpen}
      onClose={onClose}
      labelledBy="telegram-khqr-monitor-title"
      maxWidthClass="max-w-5xl"
    >
      <div
        className="flex max-h-[88vh] flex-col bg-[var(--bg-surface)] text-[var(--text-primary)]"
        style={{ fontFamily: 'Arial, sans-serif', fontWeight: 500 }}
      >
        {/* Header */}
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--border-hairline)] px-4 py-3">
          <div className="flex items-center gap-2">
            <QrCode className="h-4 w-4 text-[#0265DC]" aria-hidden="true" />
            <h2
              id="telegram-khqr-monitor-title"
              className="text-[15px] font-semibold tracking-tight"
            >
              {bi(
                'Telegram, KHQR & Security Monitor',
                'ត្រួតពិនិត្យ Telegram, KHQR និងសុវត្ថិភាព',
                languageMode
              )}
            </h2>
            <span className="border border-[var(--border-hairline)] bg-[var(--bg-subtle)] px-2 py-0.5 text-[11px] tabular-nums text-[var(--text-secondary)]">
              {selectedDate} · {selectedSession}
            </span>
          </div>
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={() => void loadSnapshot()}
              disabled={loading}
              className="inline-flex h-8 items-center gap-1.5 border border-[var(--border-hairline)] bg-[var(--bg-subtle)] px-2.5 text-[12px] font-medium text-[var(--text-primary)] hover:border-[#0265DC]"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
              <span>{bi('Refresh', 'ផ្ទុកឡើងវិញ', languageMode)}</span>
            </button>
            <button
              type="button"
              onClick={onClose}
              aria-label="Close"
              className="inline-flex h-8 w-8 items-center justify-center border border-[var(--border-hairline)] bg-[var(--bg-subtle)] text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        </div>

        {/* Body */}
        <div className="flex-1 overflow-y-auto p-4 space-y-3">
          {errorMsg && (
            <div className="flex flex-wrap items-center justify-between gap-2 border border-red-300 bg-red-50 px-3 py-2.5 text-[12px] text-red-800 dark:border-red-800 dark:bg-red-950/40 dark:text-red-200">
              <div className="flex items-start gap-2">
                <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0" />
                <div>
                  <div className="font-semibold">Admin Authorization Required</div>
                  <div className="mt-0.5">{errorMsg}</div>
                </div>
              </div>
              <button
                type="button"
                onClick={() => void copyText(khqrMigrationSql, 'Supabase SQL Migration')}
                className="inline-flex h-8 items-center gap-1.5 border border-[#0265DC] bg-[#0265DC] px-2.5 text-[11px] font-medium text-white hover:bg-blue-700"
              >
                <Database className="h-3.5 w-3.5" />
                <span>Copy Supabase SQL</span>
              </button>
            </div>
          )}

          {snapshot && (
            <>
              {/* Service Readiness & FX Strip */}
              <div className="grid grid-cols-2 gap-2 sm:grid-cols-6">
                <StatusCell
                  label="Customer Bot"
                  ok={snapshot.customerBotConfigured && snapshot.customerWebhookSecretConfigured}
                  detail={
                    snapshot.customerWebhookSecretConfigured ? 'Secret + Token OK' : 'Secret Missing'
                  }
                />
                <StatusCell
                  label="Admin Bot"
                  ok={
                    snapshot.adminBotConfigured &&
                    snapshot.adminWebhookSecretConfigured &&
                    snapshot.adminChatIdConfigured
                  }
                  detail={snapshot.adminChatIdConfigured ? 'Locked to Admin ID' : 'Chat ID Missing'}
                />
                <StatusCell
                  label="Bakong Endpoint"
                  ok={snapshot.bakongReachable}
                  detail={snapshot.bakongMode.toUpperCase()}
                />
                <StatusCell
                  label="Intake Switch"
                  ok={snapshot.systemFlags.botIntakeEnabled}
                  detail={snapshot.systemFlags.botIntakeEnabled ? 'ENABLED' : 'PAUSED'}
                />
                <StatusCell
                  label="Storage / RLS"
                  ok
                  detail={snapshot.storageBackend.toUpperCase()}
                />
                <div className="border border-[var(--border-hairline)] bg-[var(--bg-subtle)] px-2.5 py-1.5">
                  <div className="text-[10px] uppercase tracking-wider text-[var(--text-muted)]">
                    FX Rate
                  </div>
                  <div className="mt-0.5 text-[12px] tabular-nums font-semibold">
                    1 USD = {snapshot.exchangeRateKhrPerUsd.toLocaleString('en-US')} KHR
                  </div>
                </div>
              </div>

              {/* Navigation Tabs + Global Actions */}
              <div className="flex flex-wrap items-center justify-between gap-2 border border-[var(--border-hairline)] bg-[var(--bg-subtle)] px-3 py-2">
                <div className="flex items-center gap-1">
                  {(
                    [
                      ['TICKETS', `Tickets (${snapshot.tickets.length})`],
                      ['AUDIT_LOGS', `Audit Logs (${snapshot.auditLogs.length})`],
                      ['SECURITY', 'Security & Kill Switches'],
                      ['SETUP', 'Setup & SQL'],
                    ] as [ViewTab, string][]
                  ).map(([tabId, label]) => (
                    <button
                      key={tabId}
                      type="button"
                      onClick={() => setActiveTab(tabId)}
                      className={`h-8 border px-2.5 text-[12px] font-medium ${
                        activeTab === tabId
                          ? 'border-[#0265DC] bg-[#0265DC] text-white'
                          : 'border-[var(--border-hairline)] bg-[var(--bg-surface)] text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                      }`}
                    >
                      {label}
                    </button>
                  ))}
                </div>

                <div className="flex flex-wrap items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() => void handleEvaluateWinners()}
                    disabled={busyId === '__evaluate__'}
                    className="inline-flex h-8 items-center gap-1.5 border border-emerald-600 bg-emerald-600 px-2.5 text-[12px] font-medium text-white hover:bg-emerald-700 disabled:opacity-50"
                  >
                    <Award className="h-3.5 w-3.5" />
                    <span>Evaluate Winners</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => void handleShiftClosing()}
                    disabled={busyId === '__closing__'}
                    className="inline-flex h-8 items-center gap-1.5 border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-2.5 text-[12px] font-medium text-[var(--text-primary)] hover:border-[#0265DC] disabled:opacity-50"
                  >
                    <Send className="h-3.5 w-3.5" />
                    <span>Send Closing Alert</span>
                  </button>
                </div>
              </div>

              {/* TAB 1: TICKETS */}
              {activeTab === 'TICKETS' && (
                <>
                  <div className="flex flex-wrap items-center justify-between gap-2 text-[12px] tabular-nums">
                    <div className="flex flex-wrap items-center gap-1">
                      {(['ALL', 'UNPAID', 'PAID', 'EXPIRED', 'FLAGGED', 'WINNERS'] as FilterMode[]).map(
                        (mode) => (
                          <button
                            key={mode}
                            type="button"
                            onClick={() => setFilter(mode)}
                            className={`h-7 border px-2.5 text-[11px] font-medium ${
                              filter === mode
                                ? 'border-[#0265DC] bg-[#0265DC] text-white'
                                : 'border-[var(--border-hairline)] bg-[var(--bg-surface)] text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                            }`}
                          >
                            {mode}
                          </button>
                        )
                      )}
                    </div>
                    <div className="flex flex-wrap items-center gap-3 text-[12px]">
                      <span>
                        Paid: <strong>{snapshot.stats.paidTickets}</strong> (
                        {snapshot.stats.totalPaidKhr.toLocaleString('en-US')} KHR)
                      </span>
                      <span>
                        Unpaid: <strong>{snapshot.stats.unpaidTickets}</strong>
                      </span>
                      <span>
                        Payouts:{' '}
                        <strong className="text-emerald-700 dark:text-emerald-400">
                          {snapshot.stats.totalPayoutKhr.toLocaleString('en-US')} KHR
                        </strong>
                      </span>
                    </div>
                  </div>

                  {/* Manual Paid Override Reason Bar */}
                  {overrideTargetId && (
                    <div className="flex flex-wrap items-center gap-2 border border-red-300 bg-red-50/70 px-3 py-2 text-[12px] dark:border-red-800 dark:bg-red-950/30">
                      <Lock className="h-4 w-4 shrink-0 text-red-600" />
                      <span className="font-semibold">Manual Paid Override Reason (logged to audit_logs):</span>
                      <input
                        type="text"
                        value={overrideReason}
                        onChange={(e) => setOverrideReason(e.target.value)}
                        placeholder="e.g., Verified ABA transfer ref #88219"
                        className="min-w-[220px] flex-1 border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-2 py-1 text-[12px]"
                      />
                      <button
                        type="button"
                        disabled={busyId === overrideTargetId}
                        onClick={() => void handleManualMarkPaid(overrideTargetId)}
                        className="border border-red-600 bg-red-600 px-2.5 py-1 text-[11px] font-medium text-white hover:bg-red-700"
                      >
                        Confirm Override
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setOverrideTargetId(null);
                          setOverrideReason('');
                        }}
                        className="border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-2 py-1 text-[11px]"
                      >
                        Cancel
                      </button>
                    </div>
                  )}

                  <div className="overflow-x-auto border border-[var(--border-hairline)]">
                    <table className="w-full border-collapse text-left text-[12px] tabular-nums">
                      <thead>
                        <tr className="border-b border-[var(--border-hairline)] bg-[var(--bg-subtle)] text-[11px] uppercase tracking-wider text-[var(--text-muted)]">
                          <th className="px-2.5 py-2">Ticket</th>
                          <th className="px-2.5 py-2">Customer</th>
                          <th className="px-2.5 py-2">Status / TTL</th>
                          <th className="px-2.5 py-2 text-right">Expected</th>
                          <th className="px-2.5 py-2">Verifier Flags</th>
                          <th className="px-2.5 py-2">Win / Payout</th>
                          <th className="px-2.5 py-2 text-right">Actions</th>
                        </tr>
                      </thead>
                      <tbody>
                        {filteredTickets.length === 0 ? (
                          <tr>
                            <td
                              colSpan={7}
                              className="px-3 py-8 text-center text-[12px] text-[var(--text-muted)]"
                            >
                              No Telegram or KHQR tickets match this filter yet.
                            </td>
                          </tr>
                        ) : (
                          filteredTickets.map((ticket) => {
                            const isBusy = busyId === ticket.id;
                            const ttl =
                              ticket.paymentStatus === 'UNPAID'
                                ? formatCountdown(ticket.khqrExpiresAt)
                                : ticket.paymentStatus === 'PAID'
                                  ? 'SETTLED'
                                  : ticket.paymentStatus;

                            return (
                              <tr
                                key={ticket.id}
                                className="border-b border-[var(--border-hairline)] last:border-b-0 hover:bg-[var(--bg-subtle)]/50"
                              >
                                <td className="px-2.5 py-2 align-top">
                                  <div className="font-semibold">{ticket.ticketCode}</div>
                                  <div className="text-[11px] text-[var(--text-muted)]">
                                    {ticket.drawDate} · {ticket.sessionId} · {ticket.lines.length}L
                                  </div>
                                </td>
                                <td className="px-2.5 py-2 align-top">
                                  <div>{ticket.customerName || 'Telegram Customer'}</div>
                                  <div className="text-[11px] text-[var(--text-muted)]">
                                    {ticket.telegramChatId ? `Chat ${ticket.telegramChatId}` : 'POS'}
                                  </div>
                                </td>
                                <td className="px-2.5 py-2 align-top">
                                  <span
                                    className={`inline-flex items-center gap-1 border px-1.5 py-0.5 text-[11px] font-semibold ${
                                      ticket.paymentStatus === 'PAID'
                                        ? 'border-emerald-300 bg-emerald-50 text-emerald-800 dark:border-emerald-800 dark:bg-emerald-950/40 dark:text-emerald-300'
                                        : ticket.paymentStatus === 'EXPIRED'
                                          ? 'border-red-300 bg-red-50 text-red-800 dark:border-red-800 dark:bg-red-950/40 dark:text-red-300'
                                          : 'border-amber-300 bg-amber-50 text-amber-800 dark:border-amber-800 dark:bg-amber-950/40 dark:text-amber-300'
                                    }`}
                                  >
                                    {ticket.paymentStatus === 'PAID' ? (
                                      <CheckCircle2 className="h-3 w-3" />
                                    ) : (
                                      <Clock className="h-3 w-3" />
                                    )}
                                    {ticket.paymentStatus}
                                  </span>
                                  <div className="mt-0.5 text-[11px] text-[var(--text-muted)]">
                                    {ttl}
                                  </div>
                                </td>
                                <td className="px-2.5 py-2 text-right align-top">
                                  <div className="font-semibold">
                                    {ticket.expectedAmountKhr.toLocaleString('en-US')} KHR
                                  </div>
                                  <div className="text-[11px] text-[var(--text-muted)]">
                                    ${ticket.expectedAmountUsd.toFixed(2)} ({ticket.expectedCurrency})
                                  </div>
                                </td>
                                <td className="max-w-[220px] px-2.5 py-2 align-top">
                                  {ticket.verifierFlags.length === 0 ? (
                                    <span className="text-[11px] text-emerald-700 dark:text-emerald-400">
                                      Clean
                                    </span>
                                  ) : (
                                    <div className="space-y-1">
                                      {ticket.verifierFlags.slice(0, 2).map((flag, idx) => (
                                        <div
                                          key={`${flag.code}-${idx}`}
                                          className="flex items-start gap-1 text-[11px] text-amber-700 dark:text-amber-300"
                                        >
                                          <AlertTriangle className="mt-0.5 h-3 w-3 shrink-0" />
                                          <span className="leading-tight">{flag.message}</span>
                                        </div>
                                      ))}
                                    </div>
                                  )}
                                </td>
                                <td className="px-2.5 py-2 align-top">
                                  <div className="font-semibold">{ticket.winStatus}</div>
                                  {ticket.payoutAmountKhr > 0 && (
                                    <div className="text-[11px] text-emerald-700 dark:text-emerald-400">
                                      {ticket.payoutAmountKhr.toLocaleString('en-US')} KHR
                                    </div>
                                  )}
                                  {ticket.winnerNotifiedAt && (
                                    <div className="text-[10px] text-[var(--text-muted)]">
                                      Notified
                                    </div>
                                  )}
                                </td>
                                <td className="px-2.5 py-2 text-right align-top">
                                  <div className="flex flex-wrap justify-end gap-1">
                                    {ticket.paymentStatus === 'UNPAID' && (
                                      <button
                                        type="button"
                                        disabled={isBusy}
                                        onClick={() =>
                                          void handleVerifyTicket(
                                            ticket.id,
                                            snapshot.bakongMockMode
                                          )
                                        }
                                        className="border border-[#0265DC] bg-[#0265DC] px-2 py-1 text-[11px] font-medium text-white hover:bg-blue-700 disabled:opacity-50"
                                      >
                                        {snapshot.bakongMockMode ? 'Mock Verify' : 'Verify KHQR'}
                                      </button>
                                    )}
                                    {(ticket.paymentStatus === 'UNPAID' ||
                                      ticket.paymentStatus === 'EXPIRED') && (
                                      <button
                                        type="button"
                                        disabled={isBusy}
                                        onClick={() => void handleRegenerateQr(ticket.id)}
                                        className="border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-2 py-1 text-[11px] font-medium hover:border-[#0265DC] disabled:opacity-50"
                                      >
                                        Regen QR
                                      </button>
                                    )}
                                    {ticket.paymentStatus !== 'PAID' && (
                                      <button
                                        type="button"
                                        disabled={isBusy}
                                        onClick={() => {
                                          setOverrideTargetId(ticket.id);
                                          setOverrideReason('');
                                        }}
                                        className="border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-2 py-1 text-[11px] font-medium text-[var(--text-secondary)] hover:border-red-500 hover:text-red-600 disabled:opacity-50"
                                      >
                                        Mark Paid
                                      </button>
                                    )}
                                    {(ticket.winStatus === 'WON_UNPAID' ||
                                      ticket.winStatus === 'WON_PAID') &&
                                      !ticket.winnerNotifiedAt && (
                                        <button
                                          type="button"
                                          disabled={isBusy}
                                          onClick={() => void handleNotifyWinner(ticket.id)}
                                          className="border border-emerald-600 bg-emerald-600 px-2 py-1 text-[11px] font-medium text-white hover:bg-emerald-700 disabled:opacity-50"
                                        >
                                          Notify Winner
                                        </button>
                                      )}
                                  </div>
                                </td>
                              </tr>
                            );
                          })
                        )}
                      </tbody>
                    </table>
                  </div>
                </>
              )}

              {/* TAB 2: IMMUTABLE AUDIT LOGS */}
              {activeTab === 'AUDIT_LOGS' && (
                <div className="overflow-x-auto border border-[var(--border-hairline)]">
                  <table className="w-full border-collapse text-left text-[12px] tabular-nums">
                    <thead>
                      <tr className="border-b border-[var(--border-hairline)] bg-[var(--bg-subtle)] text-[11px] uppercase tracking-wider text-[var(--text-muted)]">
                        <th className="px-2.5 py-2">Timestamp (UTC)</th>
                        <th className="px-2.5 py-2">Event</th>
                        <th className="px-2.5 py-2">Actor</th>
                        <th className="px-2.5 py-2">Details</th>
                      </tr>
                    </thead>
                    <tbody>
                      {snapshot.auditLogs.length === 0 ? (
                        <tr>
                          <td
                            colSpan={4}
                            className="px-3 py-8 text-center text-[12px] text-[var(--text-muted)]"
                          >
                            No audit log events recorded yet.
                          </td>
                        </tr>
                      ) : (
                        snapshot.auditLogs.map((log) => (
                          <tr
                            key={log.id}
                            className="border-b border-[var(--border-hairline)] last:border-b-0"
                          >
                            <td className="whitespace-nowrap px-2.5 py-2 text-[11px] text-[var(--text-muted)]">
                              {log.createdAt.replace('T', ' ').slice(0, 19)}
                            </td>
                            <td className="px-2.5 py-2 font-semibold">{log.eventType}</td>
                            <td className="px-2.5 py-2 text-[11px]">
                              {log.actorType}
                              {log.actorId ? ` (${log.actorId})` : ''}
                            </td>
                            <td className="max-w-[340px] truncate px-2.5 py-2 text-[11px] text-[var(--text-secondary)]">
                              {log.metadata ? JSON.stringify(log.metadata) : '—'}
                            </td>
                          </tr>
                        ))
                      )}
                    </tbody>
                  </table>
                </div>
              )}

              {/* TAB 3: SECURITY & KILL SWITCHES */}
              {activeTab === 'SECURITY' && (
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                  <div className="border border-[var(--border-hairline)] p-3 space-y-2.5">
                    <div className="flex items-center gap-2 text-[13px] font-semibold">
                      <ShieldCheck className="h-4 w-4 text-[#0265DC]" />
                      <span>Operational Kill Switches</span>
                    </div>

                    <KillSwitchRow
                      title="BOT_INTAKE_ENABLED"
                      description="Accept new ticket submissions & confirmations from Customer Bot."
                      enabled={snapshot.systemFlags.botIntakeEnabled}
                      busy={busyId === '__flag_botIntakeEnabled'}
                      onToggle={() =>
                        void handleToggleFlag(
                          'botIntakeEnabled',
                          !snapshot.systemFlags.botIntakeEnabled
                        )
                      }
                    />
                    <KillSwitchRow
                      title="AUTO_PAYOUT_ALERTS_ENABLED"
                      description="Automatically notify winning customers upon draw evaluation (OFF = Admin approval required)."
                      enabled={snapshot.systemFlags.autoPayoutAlertsEnabled}
                      busy={busyId === '__flag_autoPayoutAlertsEnabled'}
                      onToggle={() =>
                        void handleToggleFlag(
                          'autoPayoutAlertsEnabled',
                          !snapshot.systemFlags.autoPayoutAlertsEnabled
                        )
                      }
                    />
                    <KillSwitchRow
                      title="BAKONG_MOCK_MODE"
                      description="Simulate Bakong KHQR settlement in local/staging environments."
                      enabled={snapshot.systemFlags.bakongMockMode}
                      busy={busyId === '__flag_bakongMockMode'}
                      onToggle={() =>
                        void handleToggleFlag(
                          'bakongMockMode',
                          !snapshot.systemFlags.bakongMockMode
                        )
                      }
                    />
                  </div>

                  <div className="border border-[var(--border-hairline)] p-3 space-y-2 text-[12px]">
                    <div className="text-[13px] font-semibold">
                      Webhook & Endpoint Security Health
                    </div>
                    <HealthCheckLine
                      label="Customer Webhook Secret (timingSafeEqual)"
                      ok={snapshot.customerWebhookSecretConfigured}
                    />
                    <HealthCheckLine
                      label="Admin Webhook Secret (timingSafeEqual)"
                      ok={snapshot.adminWebhookSecretConfigured}
                    />
                    <HealthCheckLine
                      label="Admin Chat ID Allowlist Lock"
                      ok={snapshot.adminChatIdConfigured}
                    />
                    <HealthCheckLine
                      label="Bakong Endpoint / Relay Reachability"
                      ok={snapshot.bakongReachable}
                    />
                    <HealthCheckLine
                      label="Server-Side Gemini 4 Hydrogen Parser"
                      ok={snapshot.geminiConfigured}
                    />
                    <HealthCheckLine
                      label="Append-Only Audit Log Stream"
                      ok
                    />
                  </div>
                </div>
              )}

              {/* TAB 4: ONE-CLICK GO-LIVE SETUP & SQL */}
              {activeTab === 'SETUP' && (
                <div className="space-y-3 text-[12px]">
                  <div className="flex flex-wrap items-center justify-between gap-2 border border-[var(--border-hairline)] bg-[var(--bg-subtle)] p-3">
                    <div>
                      <div className="font-semibold">
                        Step 1: Run Supabase SQL Migration (RLS + Append-Only Audit Logs)
                      </div>
                      <div className="mt-0.5 text-[11px] text-[var(--text-muted)]">
                        Copy the complete SQL below and run it once in Supabase SQL Editor.
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() => void copyText(khqrMigrationSql, 'Supabase SQL Migration')}
                      className="inline-flex h-8 items-center gap-1.5 border border-[#0265DC] bg-[#0265DC] px-3 text-[12px] font-medium text-white hover:bg-blue-700"
                    >
                      <Database className="h-3.5 w-3.5" />
                      <span>Copy Supabase SQL</span>
                    </button>
                  </div>

                  <div className="border border-[var(--border-hairline)] p-3 space-y-2">
                    <div className="font-semibold">
                      Step 2: Register Both Telegram Webhooks (with Secret Tokens)
                    </div>
                    <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                      <div className="border border-[var(--border-hairline)] bg-[var(--bg-subtle)] p-2">
                        <div className="text-[10px] uppercase tracking-wider text-[var(--text-muted)]">
                          Customer Bot Webhook URL
                        </div>
                        <div className="mt-1 flex items-center justify-between gap-2">
                          <code className="truncate text-[11px]">{customerWebhookUrl}</code>
                          <button
                            type="button"
                            onClick={() => void copyText(customerWebhookUrl, 'Customer Webhook URL')}
                            className="inline-flex h-7 shrink-0 items-center gap-1 border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-2 text-[11px] hover:border-[#0265DC]"
                          >
                            <Copy className="h-3 w-3" />
                            <span>Copy</span>
                          </button>
                        </div>
                      </div>
                      <div className="border border-[var(--border-hairline)] bg-[var(--bg-subtle)] p-2">
                        <div className="text-[10px] uppercase tracking-wider text-[var(--text-muted)]">
                          Admin Bot Webhook URL
                        </div>
                        <div className="mt-1 flex items-center justify-between gap-2">
                          <code className="truncate text-[11px]">{adminWebhookUrl}</code>
                          <button
                            type="button"
                            onClick={() => void copyText(adminWebhookUrl, 'Admin Webhook URL')}
                            className="inline-flex h-7 shrink-0 items-center gap-1 border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-2 text-[11px] hover:border-[#0265DC]"
                          >
                            <Copy className="h-3 w-3" />
                            <span>Copy</span>
                          </button>
                        </div>
                      </div>
                    </div>
                    <div className="flex flex-wrap items-center justify-between gap-2 border border-[var(--border-hairline)] bg-[var(--bg-subtle)] p-2">
                      <code className="truncate text-[11px]">
                        APP_BASE_URL=&quot;{appOrigin}&quot; bash scripts/setup-telegram-webhooks.sh
                      </code>
                      <button
                        type="button"
                        onClick={() =>
                          void copyText(
                            `APP_BASE_URL="${appOrigin}" bash scripts/setup-telegram-webhooks.sh`,
                            'Webhook Setup Command'
                          )
                        }
                        className="inline-flex h-7 shrink-0 items-center gap-1 border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-2 text-[11px] hover:border-[#0265DC]"
                      >
                        <Copy className="h-3 w-3" />
                        <span>Copy Command</span>
                      </button>
                    </div>
                  </div>
                </div>
              )}
            </>
          )}
        </div>
      </div>
    </AccessibleModal>
  );
}

function StatusCell({ label, ok, detail }: { label: string; ok: boolean; detail: string }) {
  return (
    <div className="border border-[var(--border-hairline)] bg-[var(--bg-subtle)] px-2.5 py-1.5">
      <div className="text-[10px] uppercase tracking-wider text-[var(--text-muted)]">{label}</div>
      <div className="mt-0.5 flex items-center gap-1.5 text-[12px] font-semibold">
        <span
          className={`inline-block h-2 w-2 ${ok ? 'bg-emerald-500' : 'bg-amber-500'}`}
          aria-hidden="true"
        />
        <span className="truncate">{detail}</span>
      </div>
    </div>
  );
}

function KillSwitchRow({
  title,
  description,
  enabled,
  busy,
  onToggle,
}: {
  title: string;
  description: string;
  enabled: boolean;
  busy: boolean;
  onToggle: () => void;
}) {
  return (
    <div className="flex items-center justify-between gap-3 border border-[var(--border-hairline)] bg-[var(--bg-subtle)] px-3 py-2">
      <div>
        <div className="text-[12px] font-semibold">{title}</div>
        <div className="text-[11px] text-[var(--text-muted)]">{description}</div>
      </div>
      <button
        type="button"
        disabled={busy}
        onClick={onToggle}
        className={`h-7 min-w-[74px] border px-2 text-[11px] font-semibold ${
          enabled
            ? 'border-emerald-600 bg-emerald-600 text-white'
            : 'border-amber-500 bg-amber-50 text-amber-800 dark:bg-amber-950/40 dark:text-amber-200'
        }`}
      >
        {enabled ? 'ENABLED' : 'PAUSED'}
      </button>
    </div>
  );
}

function HealthCheckLine({ label, ok }: { label: string; ok: boolean }) {
  return (
    <div className="flex items-center justify-between border-b border-[var(--border-hairline)] py-1.5 last:border-b-0">
      <span>{label}</span>
      <span
        className={`font-semibold ${
          ok ? 'text-emerald-700 dark:text-emerald-400' : 'text-amber-600 dark:text-amber-400'
        }`}
      >
        {ok ? 'CONFIGURED' : 'MISSING'}
      </span>
    </div>
  );
}
