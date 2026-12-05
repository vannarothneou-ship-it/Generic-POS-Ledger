import type { JournalEntry } from '../types/accounting.ts';

export interface SourceEventReference {
  sourceType: string;
  sourceId: string;
}

export interface PostingCoverageResult {
  missingSources: SourceEventReference[];
  orphanedEntries: JournalEntry[];
  duplicateSourceEvents: SourceEventReference[];
  duplicateJournalSources: SourceEventReference[];
}

function sourceKey(source: SourceEventReference): string {
  return JSON.stringify([source.sourceType, source.sourceId]);
}

/**
 * Compares source-event coverage with journal identity only. This is not a
 * balance-sheet or accounting-policy reconciliation and does not infer amounts.
 */
export function reconcilePostingCoverage(
  sourceEvents: readonly SourceEventReference[],
  entries: readonly JournalEntry[]
): PostingCoverageResult {
  const sourceCounts = new Map<string, { source: SourceEventReference; count: number }>();
  const journalCounts = new Map<string, { source: SourceEventReference; entries: JournalEntry[] }>();

  for (const source of sourceEvents) {
    const key = sourceKey(source);
    const current = sourceCounts.get(key);
    if (current) current.count += 1;
    else sourceCounts.set(key, { source, count: 1 });
  }

  for (const entry of entries) {
    const source = { sourceType: entry.sourceType, sourceId: entry.sourceId };
    const key = sourceKey(source);
    const current = journalCounts.get(key);
    if (current) current.entries.push(entry);
    else journalCounts.set(key, { source, entries: [entry] });
  }

  const sortSources = (values: SourceEventReference[]) =>
    values.sort((a, b) =>
      a.sourceType.localeCompare(b.sourceType) || a.sourceId.localeCompare(b.sourceId)
    );

  const missingSources: SourceEventReference[] = [];
  const duplicateSourceEvents: SourceEventReference[] = [];
  for (const [key, value] of sourceCounts) {
    if (value.count > 1) duplicateSourceEvents.push(value.source);
    if (!journalCounts.has(key)) missingSources.push(value.source);
  }

  const orphanedEntries: JournalEntry[] = [];
  const duplicateJournalSources: SourceEventReference[] = [];
  for (const [key, value] of journalCounts) {
    if (!sourceCounts.has(key)) orphanedEntries.push(...value.entries);
    if (value.entries.length > 1) duplicateJournalSources.push(value.source);
  }

  return {
    missingSources: sortSources(missingSources),
    orphanedEntries: orphanedEntries.sort((a, b) => a.id.localeCompare(b.id)),
    duplicateSourceEvents: sortSources(duplicateSourceEvents),
    duplicateJournalSources: sortSources(duplicateJournalSources),
  };
}
