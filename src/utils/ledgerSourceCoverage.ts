import type { SourceEventReference } from './ledgerReconciliation.ts';

export interface SourceIdentityCoverage {
  missingInLedger: SourceEventReference[];
  orphanedInLedger: SourceEventReference[];
  duplicateLocalSources: SourceEventReference[];
}

function keyOf(source: SourceEventReference): string {
  return JSON.stringify([source.sourceType, source.sourceId]);
}

function sortSources(sources: SourceEventReference[]): SourceEventReference[] {
  return sources.sort((a, b) =>
    a.sourceType.localeCompare(b.sourceType) || a.sourceId.localeCompare(b.sourceId)
  );
}

/** Identity-only comparison; this does not reconcile journal balances or amounts. */
export function compareSourceIdentityCoverage(
  localSources: readonly SourceEventReference[],
  ledgerSources: readonly SourceEventReference[],
): SourceIdentityCoverage {
  const localCounts = new Map<string, { source: SourceEventReference; count: number }>();
  const ledgerCounts = new Map<string, { source: SourceEventReference; count: number }>();

  for (const source of localSources) {
    const key = keyOf(source);
    const current = localCounts.get(key);
    if (current) current.count += 1;
    else localCounts.set(key, { source, count: 1 });
  }
  for (const source of ledgerSources) {
    const key = keyOf(source);
    const current = ledgerCounts.get(key);
    // Multiple journal events can legitimately share a source record identity
    // (for example, an original event and a reversal). Count the source once.
    if (!current) ledgerCounts.set(key, { source, count: 1 });
  }

  const missingInLedger: SourceEventReference[] = [];
  const duplicateLocalSources: SourceEventReference[] = [];
  for (const [key, value] of localCounts) {
    if (!ledgerCounts.has(key)) missingInLedger.push(value.source);
    if (value.count > 1) duplicateLocalSources.push(value.source);
  }

  const orphanedInLedger: SourceEventReference[] = [];
  for (const [key, value] of ledgerCounts) {
    if (!localCounts.has(key)) orphanedInLedger.push(value.source);
  }

  return {
    missingInLedger: sortSources(missingInLedger),
    orphanedInLedger: sortSources(orphanedInLedger),
    duplicateLocalSources: sortSources(duplicateLocalSources),
  };
}
