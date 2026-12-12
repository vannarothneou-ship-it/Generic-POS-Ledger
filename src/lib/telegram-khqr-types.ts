import { z } from 'zod';
import type { SessionId } from '../types/pos';

export type LedgerCurrency = 'KHR' | 'USD';
export type TicketSource = 'POS_MANUAL' | 'TELEGRAM_BOT';
export type TicketPaymentStatus = 'UNPAID' | 'PAID' | 'EXPIRED' | 'CANCELED';
export type TicketWinStatus = 'PENDING_DRAW' | 'LOST' | 'WON_UNPAID' | 'WON_PAID';
export type TelegramBotType = 'CUSTOMER' | 'ADMIN';
export type TelegramSessionState = 'IDLE' | 'AWAITING_CONFIRMATION' | 'AWAITING_PAYMENT';

export type AuditEventType =
  | 'TICKET_CREATED'
  | 'KHQR_GENERATED'
  | 'KHQR_EXPIRED'
  | 'BAKONG_PAID'
  | 'ADMIN_MANUAL_PAID'
  | 'AMOUNT_MISMATCH_BLOCKED'
  | 'WINNER_EVALUATED'
  | 'WINNER_NOTIFIED'
  | 'RATE_LIMIT_HIT'
  | 'WEBHOOK_AUTH_FAILED'
  | 'KILL_SWITCH_TOGGLED';

export type AuditActorType =
  | 'CUSTOMER_TG'
  | 'ADMIN_TG'
  | 'BAKONG_API'
  | 'SYSTEM_CRON'
  | 'POS_UI';

export interface AuditLogRecord {
  id: string;
  eventType: AuditEventType;
  actorType: AuditActorType;
  actorId: string | null;
  ticketId: string | null;
  beforeState: Record<string, unknown> | null;
  afterState: Record<string, unknown> | null;
  metadata: Record<string, unknown> | null;
  createdAt: string;
}

export interface SystemFlags {
  botIntakeEnabled: boolean;
  autoPayoutAlertsEnabled: boolean;
  bakongMockMode: boolean;
}

export const ALLOWED_TICKET_CHANNELS = [
  'A',
  'B',
  'C',
  'D',
  'E',
  'F',
  'G',
  'H',
  'I',
  'J',
  'K',
  'L',
  'M',
  'N',
  'O',
  'P',
  'Z',
  'Lo',
] as const;

export type TicketChannel = (typeof ALLOWED_TICKET_CHANNELS)[number];

export const ticketLineInputSchema = z.object({
  channel: z.string().trim().min(1).max(12),
  number: z.string().trim().regex(/^\d{2,3}$/, 'Number must be 2 or 3 digits'),
  amount: z.number().finite().positive(),
  currency: z.enum(['KHR', 'USD']).default('KHR'),
  digitType: z.enum(['2D', '3D']).optional(),
  note: z.string().trim().max(120).optional(),
});

export type TicketLineInput = z.infer<typeof ticketLineInputSchema>;

export interface NormalizedTicketLine {
  channel: TicketChannel;
  number: string;
  digitType: '2D' | '3D';
  amount: number;
  currency: LedgerCurrency;
  amountKhr: number;
  amountUsd: number;
  slotMultiplier: number;
  grossKhr: number;
  grossUsd: number;
  note?: string;
}

export interface VerifierFlag {
  code: string;
  severity: 'info' | 'warning' | 'error';
  layer: 'deterministic' | 'ai_advisory';
  message: string;
  field?: string;
}

export interface TicketTotals {
  lineCount: number;
  expectedCurrency: LedgerCurrency;
  expectedAmount: number;
  expectedAmountKhr: number;
  expectedAmountUsd: number;
  exchangeRateKhrPerUsd: number;
  exposureSplitRequired: boolean;
  overflowAmountKhr: number;
}

export interface FinanceVerificationResult {
  ok: boolean;
  errors: VerifierFlag[];
  warnings: VerifierFlag[];
  anomalyNotes: VerifierFlag[];
  totals: TicketTotals;
  normalizedLines: NormalizedTicketLine[];
}

export interface ParsedTicketDraft {
  sourceType: 'text' | 'image';
  rawSummary: string;
  sessionId: SessionId;
  drawDate: string;
  preferredCurrency: LedgerCurrency;
  confidence: number;
  parserMode: 'gemini' | 'deterministic_shorthand';
  lines: TicketLineInput[];
  warnings: string[];
}

export interface TicketRecord {
  id: string;
  ticketCode: string;
  source: TicketSource;
  telegramChatId: string | null;
  customerName: string | null;
  sessionId: SessionId;
  drawDate: string;
  lines: NormalizedTicketLine[];
  paymentStatus: TicketPaymentStatus;
  expectedAmount: number;
  expectedCurrency: LedgerCurrency;
  exchangeRateKhrPerUsd: number;
  expectedAmountKhr: number;
  expectedAmountUsd: number;
  settledAmount: number | null;
  settledCurrency: LedgerCurrency | null;
  khqrString: string | null;
  khqrMd5: string | null;
  khqrExpiresAt: string | null;
  paidAt: string | null;
  verifierFlags: VerifierFlag[];
  winStatus: TicketWinStatus;
  payoutAmountUsd: number;
  payoutAmountKhr: number;
  winnerNotifiedAt: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface TelegramSessionRecord {
  chatId: string;
  customerName?: string | null;
  username?: string | null;
  state: TelegramSessionState;
  activeTicketId: string | null;
  draftPayload: {
    draft: ParsedTicketDraft;
    verification: FinanceVerificationResult;
    customerName?: string | null;
    username?: string | null;
  } | null;
  updatedAt: string;
}

export interface BakongKhqrPayload {
  khqrString: string;
  md5: string;
  amount: number;
  currency: LedgerCurrency;
  billNumber: string;
  expiresAtIso: string;
  pngBuffer: Buffer;
}

export interface BakongVerificationResult {
  paid: boolean;
  status: 'PAID' | 'PENDING' | 'UNREACHABLE' | 'ERROR';
  md5: string;
  amount: number | null;
  currency: LedgerCurrency | null;
  transactionHash?: string;
  fromAccountId?: string;
  toAccountId?: string;
  paidAtIso?: string;
  source: 'mock' | 'relay' | 'nbc_open_api';
  message: string;
}

export interface DrawResultPostEntry {
  twoD?: string;
  threeD?: string;
  t2?: string;
  t3?: string;
}

export interface DrawResultInput {
  posts?: Record<string, DrawResultPostEntry | undefined>;
  loNumbers?: string[];
}

export interface WinningLineMatch {
  channel: TicketChannel;
  number: string;
  digitType: '2D' | '3D';
  hitCount: number;
  stakeKhr: number;
  payoutRate: number;
  payoutKhr: number;
  payoutUsd: number;
}

export interface TicketWinEvaluation {
  ticketId: string;
  ticketCode: string;
  telegramChatId: string | null;
  customerName: string | null;
  winStatus: 'WON_UNPAID' | 'LOST';
  payoutAmountKhr: number;
  payoutAmountUsd: number;
  matchedLines: WinningLineMatch[];
}

export interface WinnerEvaluationSummary {
  drawDate: string;
  sessionId: SessionId;
  evaluatedCount: number;
  winnerCount: number;
  loserCount: number;
  totalPayoutKhr: number;
  totalPayoutUsd: number;
  winners: TicketWinEvaluation[];
  adminAlertSent: boolean;
  autoNotifiedCount: number;
}

export interface BotHealthSnapshot {
  ok: boolean;
  timestamp: string;
  storageBackend: 'supabase_sql' | 'supabase_storage' | 'memory';
  exchangeRateKhrPerUsd: number;
  customerBotConfigured: boolean;
  customerWebhookSecretConfigured: boolean;
  adminBotConfigured: boolean;
  adminWebhookSecretConfigured: boolean;
  adminChatIdConfigured: boolean;
  geminiConfigured: boolean;
  bakongMode: 'mock' | 'relay' | 'nbc_open_api' | 'unconfigured';
  bakongMockMode: boolean;
  bakongRelayConfigured: boolean;
  bakongReachable: boolean;
  systemFlags: SystemFlags;
  stats: {
    totalTickets: number;
    unpaidTickets: number;
    paidTickets: number;
    expiredTickets: number;
    flaggedTickets: number;
    winningTickets: number;
    totalPaidKhr: number;
    totalPaidUsd: number;
    totalPayoutKhr: number;
    totalPayoutUsd: number;
  };
  tickets: TicketRecord[];
  auditLogs: AuditLogRecord[];
}
