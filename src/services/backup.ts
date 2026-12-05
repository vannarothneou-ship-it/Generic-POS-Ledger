import { AppStateSnapshot } from './repository';

export interface BackupEnvelope {
  format: 'generic-pos-ledger-backup';
  version: 1;
  exportedAt: string;
  snapshot: AppStateSnapshot;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isSnapshot(value: unknown): value is AppStateSnapshot {
  return (
    isRecord(value) &&
    Array.isArray(value.buyers) &&
    Array.isArray(value.orders) &&
    isRecord(value.windowResults) &&
    Array.isArray(value.payments) &&
    isRecord(value.settings)
  );
}

export function serializeBackup(
  snapshot: AppStateSnapshot,
  exportedAt = new Date().toISOString()
): string {
  if (!isSnapshot(snapshot) || !Number.isFinite(Date.parse(exportedAt))) {
    throw new TypeError('Cannot export an invalid application snapshot.');
  }
  const envelope: BackupEnvelope = {
    format: 'generic-pos-ledger-backup',
    version: 1,
    exportedAt,
    snapshot,
  };
  return JSON.stringify(envelope, null, 2);
}

export function parseBackup(raw: string): BackupEnvelope {
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    throw new TypeError('Backup file is not valid JSON.');
  }
  if (
    !isRecord(parsed) ||
    parsed.format !== 'generic-pos-ledger-backup' ||
    parsed.version !== 1 ||
    typeof parsed.exportedAt !== 'string' ||
    !Number.isFinite(Date.parse(parsed.exportedAt)) ||
    !isSnapshot(parsed.snapshot)
  ) {
    throw new TypeError('Backup file has an unsupported version or invalid data structure.');
  }
  return parsed as unknown as BackupEnvelope;
}
