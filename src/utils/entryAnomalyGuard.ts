import type { BatchOrder, OrderLine } from '../types/pos';
import { formatKHR } from './formatters';

export type AnomalyCode = 'DUPLICATE_BATCH' | 'STAKE_SPIKE' | 'NUMPAD_TYPO' | 'LARGE_SEQUENCE';

export interface EntryAnomalyWarning {
  code: AnomalyCode;
  severity: 'info' | 'warning';
  messageEn: string;
  messageKm: string;
}

function median(values: number[]): number {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 0 ? (sorted[mid - 1] + sorted[mid]) / 2 : sorted[mid];
}

function batchSignature(lines: readonly OrderLine[]): string {
  return lines
    .map(
      (l) =>
        `${l.normalizedCode}|${l.allocationMode ?? 'CHANNEL'}|${l.posts.join('')}|${l.unitRateKHR}`
    )
    .sort()
    .join(';');
}

/**
 * Pure non-blocking anomaly detector for active POS drafts.
 * Flags potential duplicate submissions, unusual stake spikes, and accidental
 * extra-zero numpad typos without blocking legitimate high-roller bets.
 */
export function detectDraftAnomalies(
  activeLines: readonly OrderLine[],
  buyerId: string | undefined,
  sessionOrders: readonly BatchOrder[],
  nowMs: number = Date.now()
): EntryAnomalyWarning[] {
  if (activeLines.length === 0) return [];
  const warnings: EntryAnomalyWarning[] = [];

  // 1. Potential duplicate batch (same buyer + identical lines within 5 minutes)
  if (buyerId) {
    const draftSig = batchSignature(activeLines);
    const fiveMinMs = 5 * 60 * 1000;
    const dupOrder = sessionOrders.find((o) => {
      if (o.status !== 'ACTIVE' || o.buyerId !== buyerId) return false;
      const createdMs = Date.parse(o.createdAt);
      if (!Number.isFinite(createdMs) || Math.abs(nowMs - createdMs) > fiveMinMs) return false;
      return batchSignature(o.lines) === draftSig;
    });
    if (dupOrder) {
      warnings.push({
        code: 'DUPLICATE_BATCH',
        severity: 'warning',
        messageEn: `Matches ticket #${dupOrder.id} submitted within the last 5 minutes. Verify before saving.`,
        messageKm: `ដូចគ្នានឹងសំបុត្រ #${dupOrder.id} ដែលទើបបញ្ជូនក្នុងរយៈពេល ៥ នាទីមុន។ សូមពិនិត្យមុនរក្សាទុក។`,
      });
    }
  }

  // 2. Intra-batch extra-zero numpad typo (one line >= 10x median of the rest in >=3-line batch)
  if (activeLines.length >= 3) {
    const rates = activeLines.map((l) => l.unitRateKHR).filter((r) => r > 0);
    const draftMed = median(rates);
    if (draftMed > 0) {
      const outlier = activeLines.find((l) => l.unitRateKHR >= draftMed * 10);
      if (outlier) {
        warnings.push({
          code: 'NUMPAD_TYPO',
          severity: 'warning',
          messageEn: `Check "${outlier.normalizedCode}" (${formatKHR(outlier.unitRateKHR)}) — 10× higher than batch median (${formatKHR(draftMed)}).`,
          messageKm: `សូមពិនិត្យ "${outlier.normalizedCode}" (${formatKHR(outlier.unitRateKHR)}) — ខ្ពស់ជាង ១០ ដងនៃមធ្យមក្នុងបណ្តុំ (${formatKHR(draftMed)})។`,
        });
      }
    }
  }

  // 3. Unusual stake spike vs buyer's session history (or >= 500,000 KHR single-line unit rate)
  const buyerPriorRates = buyerId
    ? sessionOrders
        .filter((o) => o.status === 'ACTIVE' && o.buyerId === buyerId)
        .flatMap((o) => o.lines.map((l) => l.unitRateKHR))
    : [];
  const buyerMed = median(buyerPriorRates);
  const spikeLine = activeLines.find(
    (l) =>
      l.unitRateKHR >= 500_000 ||
      (buyerMed >= 100 && buyerPriorRates.length >= 3 && l.unitRateKHR >= buyerMed * 5)
  );
  if (spikeLine && !warnings.some((w) => w.code === 'NUMPAD_TYPO')) {
    warnings.push({
      code: 'STAKE_SPIKE',
      severity: 'warning',
      messageEn: `High unit stake on "${spikeLine.normalizedCode}" (${formatKHR(spikeLine.unitRateKHR)}). Confirm amount.`,
      messageKm: `ទឹកប្រាក់ខ្ពស់លើ "${spikeLine.normalizedCode}" (${formatKHR(spikeLine.unitRateKHR)})។ សូមបញ្ជាក់ចំនួនទឹកប្រាក់។`,
    });
  }

  // 4. Large sequence expansion (>= 50 numbers on one line)
  const largeSeq = activeLines.find((l) => l.expandedNumbers.length >= 50);
  if (largeSeq) {
    warnings.push({
      code: 'LARGE_SEQUENCE',
      severity: 'info',
      messageEn: `"${largeSeq.normalizedCode}" expands to ${largeSeq.expandedNumbers.length} numbers (${formatKHR(largeSeq.lineGrossKHR)}).`,
      messageKm: `"${largeSeq.normalizedCode}" ពង្រីកបាន ${largeSeq.expandedNumbers.length} លេខ (${formatKHR(largeSeq.lineGrossKHR)})។`,
    });
  }

  return warnings;
}
