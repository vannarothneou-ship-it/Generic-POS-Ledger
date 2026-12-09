import React, { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import type { PrintPreset, PrintTarget } from '../utils/printEngine';

interface PrintPortalProps {
  active: boolean;
  target: PrintTarget;
  preset: PrintPreset;
  children: React.ReactNode;
}

/**
 * Mounts a clean print-only document directly under `document.body` so
 * `@media print` hides `#root` completely—eliminating modal `92vh` overflow
 * clipping and trailing blank pages on Desktop, iPad Safari, and Mobile.
 */
export const PrintPortal: React.FC<PrintPortalProps> = ({
  active,
  target,
  preset,
  children,
}) => {
  const [host, setHost] = useState<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!active || typeof document === 'undefined') {
      setHost(null);
      return;
    }
    const el = document.createElement('div');
    el.id = 'print-sheet-root';
    el.className = `print-portal-only print-preset--${preset}`;
    el.dataset.printPortalTarget = target;
    el.setAttribute('aria-hidden', 'true');
    document.body.appendChild(el);
    setHost(el);

    return () => {
      el.remove();
      setHost(null);
    };
  }, [active, target, preset]);

  if (!active || !host) return null;
  return createPortal(children, host);
};
