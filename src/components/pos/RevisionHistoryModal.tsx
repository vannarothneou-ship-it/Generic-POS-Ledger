import React from 'react';
import { X } from 'lucide-react';
import { BatchOrder, LanguageMode } from '../../types/pos';
import { bi, formatKHR, formatTimeShort } from '../../utils/formatters';
import { AccessibleModal } from '../AccessibleModal';

interface RevisionHistoryModalProps {
  order: BatchOrder | null;
  lang: LanguageMode;
  onClose: () => void;
}

export const RevisionHistoryModal: React.FC<RevisionHistoryModalProps> = ({
  order,
  lang,
  onClose,
}) => {
  return (
    <AccessibleModal
      isOpen={Boolean(order)}
      onClose={onClose}
      labelledBy="revision-history-title"
      maxWidthClass="max-w-md"
    >
      {order && (
        <div className="p-4">
          <div className="flex items-center justify-between border-b border-[var(--border-hairline)] pb-3">
            <h3
              id="revision-history-title"
              className="apple-display km-label text-sm font-semibold text-[var(--text-primary)]"
            >
              {bi('Revision Audit', 'ប្រវត្តិកែប្រែ', lang)} · #{order.id}
            </h3>
            <button
              type="button"
              data-autofocus="true"
              onClick={onClose}
              aria-label={bi('Close revision history', 'បិទប្រវត្តិកែប្រែ', lang)}
              className="apple-btn-press min-h-[40px] min-w-[40px] inline-flex items-center justify-center rounded-[6px] border border-[var(--border-hairline)] bg-[var(--bg-subtle)] text-[var(--text-primary)]"
            >
              <X className="h-4 w-4" aria-hidden="true" />
            </button>
          </div>
          <div className="mt-3 space-y-2.5">
            {order.revisions.map((rev) => (
              <div
                key={rev.version}
                className="rounded-[6px] border border-[var(--border-hairline)] bg-[var(--bg-subtle)] p-3 text-xs"
              >
                <div className="flex justify-between font-semibold text-[var(--text-primary)]">
                  <span className="km-label">
                    {bi(`Edited from v${rev.version}`, `បានកែពីជំនាន់ v${rev.version}`, lang)}
                  </span>
                  <span className="font-mono-digits text-[var(--text-muted)]">
                    {formatTimeShort(rev.editedAt, lang)}
                  </span>
                </div>
                <div className="km-label mt-1 text-[var(--text-secondary)]">{rev.reason}</div>
                <div className="mt-1 font-mono-digits text-[var(--text-muted)]">
                  {bi('Net', 'សុទ្ធ', lang)}: {formatKHR(rev.previousNetKHR)} →{' '}
                  {formatKHR(rev.newNetKHR)}
                </div>
              </div>
            ))}
          </div>
        </div>
      )}
    </AccessibleModal>
  );
};
