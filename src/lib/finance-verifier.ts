import type { SessionId } from '../types/pos';
import { inspectTicketAnomalies } from './agents/anomaly-inspector';
import {
  computeTicketTotals,
  DEFAULT_EXCHANGE_RATE_KHR,
  getDefaultExchangeRateKhr,
  MAX_LINES_PER_TICKET,
  validateTicketLine,
  type ExposureRuleConfig,
} from './ledger-math';
import type {
  FinanceVerificationResult,
  LedgerCurrency,
  NormalizedTicketLine,
  TicketLineInput,
  VerifierFlag,
} from './telegram-khqr-types';

export interface VerifyTicketOptions {
  sessionId?: SessionId;
  preferredCurrency?: LedgerCurrency;
  exchangeRateKhrPerUsd?: number;
  exposureConfig?: ExposureRuleConfig;
  parserConfidence?: number;
  sourceType?: 'text' | 'image';
  rawSummary?: string;
  enableAiAnomalyReview?: boolean;
}

/**
 * Two-Layer Finance & Ticket Verifier:
 *   Layer 1 (Deterministic): Strict channel, digit, currency, finite positive amount,
 *                            totals, and exposure split rules via ledger-math.ts.
 *   Layer 2 (Advisory AI):   Anomaly & confidence inspector via anomaly-inspector.ts.
 *                            Never mutates numbers or overrides Layer 1 ok status.
 */
export async function verifyTicketDraft(
  rawLines: TicketLineInput[],
  options: VerifyTicketOptions = {}
): Promise<FinanceVerificationResult> {
  const rate = getDefaultExchangeRateKhr(
    options.exchangeRateKhrPerUsd ??
      (Number(process.env.DEFAULT_EXCHANGE_RATE_KHR) || DEFAULT_EXCHANGE_RATE_KHR)
  );

  const errors: VerifierFlag[] = [];
  const warnings: VerifierFlag[] = [];
  const normalizedLines: NormalizedTicketLine[] = [];

  if (!Array.isArray(rawLines) || rawLines.length === 0) {
    errors.push({
      code: 'EMPTY_TICKET',
      severity: 'error',
      layer: 'deterministic',
      message: 'Ticket contains no valid betting lines.',
    });
  } else if (rawLines.length > MAX_LINES_PER_TICKET) {
    errors.push({
      code: 'TOO_MANY_LINES',
      severity: 'error',
      layer: 'deterministic',
      message: `Ticket has ${rawLines.length} lines; maximum allowed per ticket is ${MAX_LINES_PER_TICKET}.`,
    });
  } else {
    rawLines.forEach((line, index) => {
      const check = validateTicketLine(line, index, {
        exchangeRateKhrPerUsd: rate,
        sessionId: options.sessionId,
      });
      errors.push(...check.errors);
      warnings.push(...check.warnings);
      if (check.ok && check.line) {
        normalizedLines.push(check.line);
      }
    });
  }

  if (errors.length > 0 || normalizedLines.length === 0) {
    return {
      ok: false,
      errors,
      warnings,
      anomalyNotes: [],
      normalizedLines: [],
      totals: {
        lineCount: 0,
        expectedCurrency: options.preferredCurrency ?? 'KHR',
        expectedAmount: 0,
        expectedAmountKhr: 0,
        expectedAmountUsd: 0,
        exchangeRateKhrPerUsd: rate,
        exposureSplitRequired: false,
        overflowAmountKhr: 0,
      },
    };
  }

  const { totals, warnings: totalWarnings } = computeTicketTotals(normalizedLines, {
    preferredCurrency: options.preferredCurrency,
    exchangeRateKhrPerUsd: rate,
    exposureConfig: options.exposureConfig,
  });
  warnings.push(...totalWarnings);

  // Layer 2 advisory inspection (cannot alter Layer 1 totals or ok status).
  const anomalyNotes = await inspectTicketAnomalies({
    normalizedLines,
    totals,
    parserConfidence: options.parserConfidence,
    sourceType: options.sourceType,
    rawSummary: options.rawSummary,
    enableAiReview: options.enableAiAnomalyReview,
  });

  return {
    ok: true,
    errors: [],
    warnings,
    anomalyNotes,
    totals,
    normalizedLines,
  };
}
