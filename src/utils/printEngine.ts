export type PrintTarget = 'invoice' | 'closing' | 'slip-3up' | 'slip-4up' | 'session-ledger';
export type PrintPreset = 'a4' | 'thermal80';

/**
 * Coordinates crisp, race-free PDF/print output across Desktop, iPad Safari,
 * and Mobile browsers:
 *  - Waits for `document.fonts.ready` (capped at 600ms) so Khmer (`Kantumruy Pro`)
 *    and Latin (`Inter` / `JetBrains Mono`) fonts are fully loaded.
 *  - Sets explicit `data-print-target` and `data-print-preset` attributes on `<body>`.
 *  - Cleans up via `afterprint` and `matchMedia('print')` without premature timeouts
 *    that would blank out iPad Safari's native print preview sheet.
 */
export async function triggerPrint(
  target: PrintTarget,
  preset: PrintPreset = 'a4'
): Promise<void> {
  if (typeof window === 'undefined' || typeof document === 'undefined') return;

  const prevTarget = document.body.dataset.printTarget;
  const prevPreset = document.body.dataset.printPreset;

  document.body.dataset.printTarget = target;
  document.body.dataset.printPreset = preset;

  // Inject an explicit @page rule so browser print dialogs always default to A4 portrait
  // (or 80mm thermal) with zero named-page transition blank pages.
  const existingOverride = document.getElementById('print-page-override');
  existingOverride?.remove();
  const pageStyle = document.createElement('style');
  pageStyle.id = 'print-page-override';
  if (preset === 'thermal80') {
    pageStyle.textContent = '@page { size: 80mm auto; margin: 3mm 4mm; }';
  } else if (target === 'slip-4up' || target === 'slip-3up') {
    pageStyle.textContent =
      '@page { size: 297mm 210mm landscape; margin: 4mm; } @page slipLandscape { size: 297mm 210mm landscape; margin: 4mm; }';
  } else {
    pageStyle.textContent = '@page { size: A4 portrait; margin: 10mm; }';
  }
  document.head.appendChild(pageStyle);
  await new Promise<void>((resolve) => window.requestAnimationFrame(() => resolve()));

  // Wait for web fonts (especially Khmer) with a bounded safety timeout
  if (document.fonts && typeof document.fonts.ready?.then === 'function') {
    await Promise.race([
      document.fonts.ready.catch(() => undefined),
      new Promise<void>((resolve) => window.setTimeout(resolve, 600)),
    ]);
  }

  let cleaned = false;
  const mediaQuery =
    typeof window.matchMedia === 'function' ? window.matchMedia('print') : null;

  const cleanup = () => {
    if (cleaned) return;
    cleaned = true;
    if (prevTarget) {
      document.body.dataset.printTarget = prevTarget;
    } else {
      delete document.body.dataset.printTarget;
    }
    if (prevPreset) {
      document.body.dataset.printPreset = prevPreset;
    } else {
      delete document.body.dataset.printPreset;
    }
    document.getElementById('print-page-override')?.remove();
    window.removeEventListener('afterprint', cleanup);
    mediaQuery?.removeEventListener?.('change', onMediaChange);
  };

  const onMediaChange = (event: MediaQueryListEvent) => {
    if (!event.matches) cleanup();
  };

  window.addEventListener('afterprint', cleanup);
  mediaQuery?.addEventListener?.('change', onMediaChange);

  // Yield one animation frame so portal DOM and print attributes commit before print dialog opens
  await new Promise<void>((resolve) => window.requestAnimationFrame(() => resolve()));
  window.print();
}
