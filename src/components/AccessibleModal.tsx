import React, { useEffect, useRef } from 'react';
import { createPortal } from 'react-dom';

interface AccessibleModalProps {
  isOpen: boolean;
  onClose: () => void;
  /** id of the element that titles the dialog (aria-labelledby). */
  labelledBy: string;
  maxWidthClass?: string;
  /** Optional CSS selector to focus when modal closes instead of previouslyFocused. */
  restoreFocusSelector?: string;
  children: React.ReactNode;
}

const FOCUSABLE =
  'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';

/**
 * Modal dialog with: role=dialog/aria-modal, Escape to close, backdrop click to
 * close, Tab focus trap, initial focus on [data-autofocus], focus restore, and
 * body scroll lock.
 */
export function AccessibleModal({
  isOpen,
  onClose,
  labelledBy,
  maxWidthClass = 'max-w-lg',
  restoreFocusSelector,
  children,
}: AccessibleModalProps) {
  const panelRef = useRef<HTMLDivElement | null>(null);
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;
  const restoreSelectorRef = useRef(restoreFocusSelector);
  restoreSelectorRef.current = restoreFocusSelector;

  useEffect(() => {
    if (!isOpen) return;
    const panel = panelRef.current;
    const previouslyFocused =
      document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';

    const focusables = (): HTMLElement[] =>
      panel
        ? Array.from(panel.querySelectorAll<HTMLElement>(FOCUSABLE)).filter(
            (el) => el.getAttribute('aria-hidden') !== 'true'
          )
        : [];

    const initial = panel?.querySelector<HTMLElement>('[data-autofocus="true"]') ?? focusables()[0];
    (initial ?? panel)?.focus();

    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        onCloseRef.current();
        return;
      }
      if (event.key !== 'Tab') return;
      const items = focusables();
      if (items.length === 0) {
        event.preventDefault();
        panel?.focus();
        return;
      }
      const first = items[0];
      const last = items[items.length - 1];
      if (!panel?.contains(document.activeElement)) {
        event.preventDefault();
        first.focus();
      } else if (event.shiftKey && document.activeElement === first) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault();
        first.focus();
      }
    };

    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('keydown', onKeyDown);
      document.body.style.overflow = previousOverflow;
      const customTarget = restoreSelectorRef.current
        ? document.querySelector<HTMLElement>(restoreSelectorRef.current)
        : null;
      if (customTarget && !(customTarget as HTMLButtonElement).disabled) {
        customTarget.focus();
      } else if (
        previouslyFocused?.isConnected &&
        !(previouslyFocused as HTMLButtonElement).disabled
      ) {
        previouslyFocused.focus();
      }
    };
  }, [isOpen]);

  if (!isOpen) return null;

  const modalContent = (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-4 no-print">
      <div
        aria-hidden="true"
        className="motion-modal-backdrop fixed inset-0 bg-black/45 backdrop-blur-[2px]"
        onClick={() => onCloseRef.current()}
      />
      <div
        ref={panelRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby={labelledBy}
        tabIndex={-1}
        className={`sheet-panel motion-modal-panel relative z-10 max-h-[90dvh] w-full overflow-y-auto rounded-2xl border border-[var(--border-hairline)] bg-[var(--bg-surface)] text-[var(--text-primary)] shadow-2xl ${maxWidthClass}`}
      >
        {children}
      </div>
    </div>
  );

  if (typeof document !== 'undefined' && document.body) {
    return createPortal(modalContent, document.body);
  }
  return modalContent;
}
