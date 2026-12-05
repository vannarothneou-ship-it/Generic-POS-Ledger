import {
  ABCD_POSTS,
  ALL_POSTS,
  ALL_STATIONS,
  BuyerProfile,
  PaymentMode,
  Ticket,
  TicketLine,
} from '../types/lottery';
import { calculateLineGrossKHR, calculateDiscountKHR, sumKHR } from './money';

export class TransactionValidationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'TransactionValidationError';
  }
}

function requireFinite(value: number, label: string): void {
  if (!Number.isFinite(value)) {
    throw new TransactionValidationError(`${label} must be a valid number.`);
  }
}

function requireNonNegativeSafeInteger(value: number, label: string): void {
  if (!Number.isSafeInteger(value) || value < 0) {
    throw new TransactionValidationError(`${label} must be a non-negative whole-riel amount.`);
  }
}

export interface TicketDraftValidationInput {
  buyer: BuyerProfile;
  paymentMode: PaymentMode;
  lines: TicketLine[];
  existingTicket?: Ticket;
  rolloverFromTicketId?: string;
  tickets: Ticket[];
}

export interface ValidatedTicketTotals {
  totalExpandedEntries: number;
  grossTotalKHR: number;
  discountAmountKHR: number;
  netTotalKHR: number;
  paidAmountKHR: number;
}

export function validateBuyerProfile(buyer: BuyerProfile): void {
  if (!buyer || typeof buyer !== 'object') {
    throw new TransactionValidationError('Select a valid customer before issuing the ticket.');
  }
  if (!buyer.id?.trim() || !buyer.name?.trim()) {
    throw new TransactionValidationError('Customer ID and name are required.');
  }
  requireFinite(buyer.discountPercent, 'Customer discount');
  if (buyer.discountPercent < 0 || buyer.discountPercent > 100) {
    throw new TransactionValidationError('Customer discount must be between 0% and 100%.');
  }
  requireFinite(buyer.multiplier2D, '2D multiplier');
  requireFinite(buyer.multiplier3D, '3D multiplier');
  if (buyer.multiplier2D <= 0 || buyer.multiplier3D <= 0) {
    throw new TransactionValidationError('Payout multipliers must be greater than zero.');
  }
  if (
    buyer.sessionBudgetLimitKHR !== null &&
    (!Number.isSafeInteger(buyer.sessionBudgetLimitKHR) || buyer.sessionBudgetLimitKHR < 0)
  ) {
    throw new TransactionValidationError('Customer session budget must be a non-negative whole-riel amount.');
  }
}

export function validateTicketLines(lines: TicketLine[]): {
  totalExpandedEntries: number;
  grossTotalKHR: number;
} {
  if (!Array.isArray(lines) || lines.length === 0) {
    throw new TransactionValidationError('Add at least one valid ticket line before issuing.');
  }

  const ids = new Set<string>();
  let totalExpandedEntries = 0;

  for (let index = 0; index < lines.length; index += 1) {
    const line = lines[index];
    const label = `Line ${index + 1}`;

    if (!line || typeof line !== 'object') {
      throw new TransactionValidationError(`${label} is invalid.`);
    }
    if (!line.id?.trim() || ids.has(line.id)) {
      throw new TransactionValidationError(`${label} has a missing or duplicate line ID. Re-enter this line.`);
    }
    ids.add(line.id);

    const expectedDigits = line.betType === '2D' ? 2 : line.betType === '3D' ? 3 : 0;
    if (!expectedDigits || !Array.isArray(line.expandedNumbers) || line.expandedNumbers.length === 0) {
      throw new TransactionValidationError(`${label} must contain at least one valid number.`);
    }
    if (
      line.expandedNumbers.some(
        (number) => typeof number !== 'string' || !new RegExp(`^\\d{${expectedDigits}}$`).test(number)
      )
    ) {
      throw new TransactionValidationError(`${label} contains a number with an invalid format.`);
    }

    requireFinite(line.originalAmount, `${label} original stake`);
    requireFinite(line.unitBetKHR, `${label} KHR stake`);
    requireNonNegativeSafeInteger(line.unitBetKHR, `${label} KHR stake`);
    if (line.originalAmount <= 0 || line.unitBetKHR <= 0) {
      throw new TransactionValidationError(`${label} stake must be greater than zero.`);
    }
    if (line.currency !== 'KHR' && line.currency !== 'USD') {
      throw new TransactionValidationError(`${label} has an unsupported currency.`);
    }

    let slotCount = 0;
    if (line.betMode === 'LO') {
      const stations = line.loStations ?? [];
      if (
        stations.length === 0 ||
        stations.some((station) => !ALL_STATIONS.includes(station)) ||
        new Set(stations).size !== stations.length
      ) {
        throw new TransactionValidationError(`${label} must have valid, unique Lo stations selected.`);
      }
      if (line.posts.length !== 0) {
        throw new TransactionValidationError(`${label} cannot mix Lo stations with post channels.`);
      }
      slotCount = stations.length;
    } else if (line.betMode === 'POST' || line.betMode === undefined) {
      if (
        !Array.isArray(line.posts) ||
        line.posts.length === 0 ||
        line.posts.some((post) => !ALL_POSTS.includes(post)) ||
        new Set(line.posts).size !== line.posts.length
      ) {
        throw new TransactionValidationError(`${label} must have valid, unique post channels selected.`);
      }
      slotCount = line.posts.length;
    } else {
      throw new TransactionValidationError(`${label} has an unsupported bet mode.`);
    }

    requireNonNegativeSafeInteger(line.lineGrossKHR, `${label} gross amount`);
    const expectedGross = calculateLineGrossKHR(
      line.expandedNumbers.length,
      line.unitBetKHR,
      slotCount
    );
    if (line.lineGrossKHR !== expectedGross) {
      throw new TransactionValidationError(
        `${label} total is out of date. Recalculate the line before issuing the ticket.`
      );
    }

    totalExpandedEntries += line.expandedNumbers.length * slotCount;
    if (!Number.isSafeInteger(totalExpandedEntries)) {
      throw new TransactionValidationError('Ticket entry count exceeds the supported limit.');
    }
  }

  return {
    totalExpandedEntries,
    grossTotalKHR: sumKHR(lines.map((line) => line.lineGrossKHR)),
  };
}

export function validateTicketDraft(input: TicketDraftValidationInput): ValidatedTicketTotals {
  validateBuyerProfile(input.buyer);

  if (input.paymentMode !== 'CASH' && input.paymentMode !== 'CREDIT') {
    throw new TransactionValidationError('Select a valid payment mode.');
  }

  const lineTotals = validateTicketLines(input.lines);

  if (input.rolloverFromTicketId) {
    const source = input.tickets.find((ticket) => ticket.id === input.rolloverFromTicketId);
    if (!source || source.status !== 'ACTIVE') {
      throw new TransactionValidationError('The rollover source ticket is missing or no longer active.');
    }
  }

  if (input.existingTicket) {
    const current = input.tickets.find((ticket) => ticket.id === input.existingTicket?.id);
    if (!current || current.status !== 'ACTIVE') {
      throw new TransactionValidationError('This ticket no longer exists or is no longer editable. Refresh and try again.');
    }
  }

  const discountAmountKHR = calculateDiscountKHR(
    lineTotals.grossTotalKHR,
    input.buyer.discountPercent
  );
  const netTotalKHR = lineTotals.grossTotalKHR - discountAmountKHR;
  requireNonNegativeSafeInteger(netTotalKHR, 'Ticket net total');

  // Preserve money already received when editing. Never silently reset a partial
  // payment or allow an edit to make recorded payments exceed the revised total.
  const paidAmountKHR = input.existingTicket
    ? input.existingTicket.paidAmountKHR
    : input.paymentMode === 'CASH'
      ? netTotalKHR
      : 0;

  requireNonNegativeSafeInteger(paidAmountKHR, 'Paid amount');
  if (paidAmountKHR > netTotalKHR) {
    throw new TransactionValidationError(
      'The revised ticket total is lower than the amount already paid. Adjust the payment record before reducing this ticket total.'
    );
  }

  return {
    ...lineTotals,
    discountAmountKHR,
    netTotalKHR,
    paidAmountKHR,
  };
}
