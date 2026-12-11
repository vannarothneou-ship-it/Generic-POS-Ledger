export type PrintTarget = 'invoice' | 'closing' | 'slip-4up' | 'session-ledger';
export type PrintPreset = 'a4' | 'thermal80';

function isIosStandalonePwa(): boolean {
  if (typeof window === 'undefined' || typeof navigator === 'undefined') return false;
  const nav = navigator as Navigator & { standalone?: boolean };
  return nav.standalone === true;
}

function collectAppStylesForStandalone(): string {
  const parts: string[] = [];
  const headNodes = document.head.querySelectorAll('link[rel="stylesheet"], style');
  headNodes.forEach((node) => {
    if (node.id === 'print-page-override') return;
    if (node.tagName === 'LINK') {
      const link = node as HTMLLinkElement;
      if (link.href) {
        parts.push(`<link rel="stylesheet" href="${link.href.replace(/"/g, '&quot;')}" />`);
      }
    } else if (node.tagName === 'STYLE') {
      parts.push(`<style>${node.textContent ?? ''}</style>`);
    }
  });
  return parts.join('\n');
}

function getStandaloneTitle(target: PrintTarget): string {
  switch (target) {
    case 'invoice':
      return 'Print Invoice';
    case 'closing':
      return 'Print Daily Closing';
    case 'session-ledger':
      return 'Print Session Ledger (A4)';
    case 'slip-4up':
    default:
      return 'Print A4 Result Sheet (4-Up)';
  }
}

/**
 * On iPhone/iPad Home Screen PWAs (display: standalone), Apple WebKit suppresses
 * `window.print()`. Opening a self-contained HTML Blob in Safari hands off cleanly
 * to iOS's native AirPrint sheet with full app stylesheets for all print targets.
 */
function openStandalonePrintSheet(target: PrintTarget, preset: PrintPreset): boolean {
  const portal =
    document.querySelector<HTMLElement>(
      `#print-sheet-root[data-print-portal-target="${target}"]`
    ) ?? document.getElementById('print-sheet-root');
  if (!portal) return false;

  const isSlip4Up = target === 'slip-4up';
  const pageRule =
    preset === 'thermal80'
      ? '@page { size: 80mm auto; margin: 3mm 4mm; }'
      : isSlip4Up
        ? '@page { size: 297mm 210mm landscape; margin: 3.5mm; }'
        : '@page { size: A4 portrait; margin: 10mm; }';

  const appStyles = collectAppStylesForStandalone();
  const title = getStandaloneTitle(target);

  const html = `<!doctype html>
<html lang="km">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1" />
<title>${title}</title>
${appStyles}
<style>
  ${pageRule}
  * { box-sizing: border-box; -webkit-print-color-adjust: exact; print-color-adjust: exact; }
  html, body { margin: 0; padding: 0; background: #ffffff !important; color: #0f172a !important; }
  .print-toolbar { display: flex; align-items: center; justify-content: space-between; gap: 8px; padding: 10px 14px; background: #0f172a; color: #fff; font-size: 13px; font-family: Arial, 'Helvetica Neue', sans-serif; }
  .print-toolbar button { background: #0265dc; color: #fff; border: 0; border-radius: 8px; padding: 8px 16px; font-size: 14px; font-weight: 700; cursor: pointer; }
  .sheet-wrap { width: 100%; padding: 8px; background: #ffffff; }
  #printable-slip-4up { display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); align-items: start; gap: 2mm; width: 100%; height: 198mm; background: #fff; --lottery-digit-weight: 800; }
  .slip-4up-col { display: flex; flex-direction: column; height: auto; max-height: 198mm; min-height: 0; }
  .slip-4up-table { width: 100%; height: auto; border-collapse: collapse; table-layout: fixed; border: 1.5px solid #1e293b; background: #fff; color: #0f172a; }
  .slip-4up-table th, .slip-4up-table td { border: 1px solid #334155; vertical-align: middle; text-align: center; padding: 0; line-height: 1; overflow: hidden; }
  .slip-4up-cell { display: flex; align-items: center; justify-content: center; width: 100%; box-sizing: border-box; overflow: hidden; line-height: 1; padding-top: 0.5px; }
  @media print {
    .print-toolbar { display: none !important; }
    .sheet-wrap { padding: 0 !important; }
    #printable-slip-4up { width: 100% !important; height: 198mm !important; }
  }
  @media print and (orientation: portrait) {
    #printable-slip-4up { height: 278mm !important; }
  }
</style>
</head>
<body data-print-target="${target}" data-print-preset="${preset}">
  <div class="print-toolbar">
    <span>${title}</span>
    <button type="button" onclick="window.print()">Print / Save PDF</button>
  </div>
  <div class="sheet-wrap">${portal.innerHTML}</div>
  <script>window.addEventListener('load', function(){ setTimeout(function(){ window.print(); }, 220); });</script>
</body>
</html>`;

  const blob = new Blob([html], { type: 'text/html;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const win = window.open(url, '_blank');
  if (win) {
    window.setTimeout(() => URL.revokeObjectURL(url), 60_000);
    return true;
  }
  URL.revokeObjectURL(url);
  return false;
}

/**
 * Coordinates crisp, race-free PDF/print output across Desktop, iPad Safari,
 * iPhone Safari, and iPhone Home Screen PWA:
 *  - Sets print attributes & `@page` rules SYNCHRONOUSLY inside the user click gesture
 *    so iOS Safari never drops user-activation permission for `window.print()`.
 *  - In iOS Home Screen standalone PWA mode (where Apple WebKit suppresses `window.print()`),
 *    hands off a self-contained styled print sheet to Safari so AirPrint works cleanly.
 */
export async function triggerPrint(
  target: PrintTarget,
  preset: PrintPreset = 'a4'
): Promise<void> {
  if (typeof window === 'undefined' || typeof document === 'undefined') return;

  // iOS Home Screen PWA standalone handoff (Apple WebKit blocks window.print() in standalone mode)
  if (isIosStandalonePwa() && openStandalonePrintSheet(target, preset)) {
    return;
  }

  const prevTarget = document.body.dataset.printTarget;
  const prevPreset = document.body.dataset.printPreset;

  document.body.dataset.printTarget = target;
  document.body.dataset.printPreset = preset;

  const existingOverride = document.getElementById('print-page-override');
  existingOverride?.remove();
  const pageStyle = document.createElement('style');
  pageStyle.id = 'print-page-override';
  if (preset === 'thermal80') {
    pageStyle.textContent = '@page { size: 80mm auto; margin: 3mm 4mm; }';
  } else if (target === 'slip-4up') {
    pageStyle.textContent =
      '@page { size: 297mm 210mm landscape; margin: 3.5mm; } @page slipLandscape { size: 297mm 210mm landscape; margin: 3.5mm; }';
  } else {
    pageStyle.textContent = '@page { size: A4 portrait; margin: 10mm; }';
  }
  document.head.appendChild(pageStyle);

  let cleaned = false;
  const mediaQuery =
    typeof window.matchMedia === 'function' ? window.matchMedia('print') : null;
  let fallbackTimer: number | null = null;

  const cleanup = () => {
    if (cleaned) return;
    cleaned = true;
    if (fallbackTimer !== null) {
      window.clearTimeout(fallbackTimer);
      fallbackTimer = null;
    }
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
    document.removeEventListener('visibilitychange', onVisibilityChange);
    mediaQuery?.removeEventListener?.('change', onMediaChange);
  };

  const onMediaChange = (event: MediaQueryListEvent) => {
    if (!event.matches) cleanup();
  };

  const onVisibilityChange = () => {
    if (document.visibilityState === 'visible') {
      window.setTimeout(cleanup, 300);
    }
  };

  window.addEventListener('afterprint', cleanup);
  document.addEventListener('visibilitychange', onVisibilityChange);
  mediaQuery?.addEventListener?.('change', onMediaChange);
  fallbackTimer = window.setTimeout(cleanup, 15_000);

  // Force synchronous style flush and invoke window.print() within the same user gesture
  void document.body.offsetHeight;
  window.print();
}
