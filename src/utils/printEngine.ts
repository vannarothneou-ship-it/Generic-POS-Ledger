export type PrintTarget = 'invoice' | 'closing' | 'slip-3up' | 'slip-4up' | 'session-ledger';
export type PrintPreset = 'a4' | 'thermal80';

function isIosStandalonePwa(): boolean {
  if (typeof window === 'undefined' || typeof navigator === 'undefined') return false;
  const nav = navigator as Navigator & { standalone?: boolean };
  return nav.standalone === true;
}

/**
 * On iPhone/iPad Home Screen PWAs (display: standalone), Apple WebKit suppresses
 * `window.print()`. Opening a self-contained HTML Blob in Safari hands off cleanly
 * to iOS's native AirPrint sheet with exact A4 Landscape 4-Up table formatting.
 */
function openStandalonePrintSheet(target: PrintTarget, preset: PrintPreset): boolean {
  const portal = document.querySelector<HTMLElement>(
    `#print-sheet-root[data-print-portal-target="${target}"]`
  ) ?? document.getElementById('print-sheet-root');
  if (!portal) return false;

  const isSlip4Up = target === 'slip-4up' || target === 'slip-3up';
  const pageRule =
    preset === 'thermal80'
      ? '@page { size: 80mm auto; margin: 3mm 4mm; }'
      : isSlip4Up
        ? '@page { size: 297mm 210mm landscape; margin: 4mm; }'
        : '@page { size: A4 portrait; margin: 10mm; }';

  const html = `<!doctype html>
<html lang="km">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1" />
<title>Print A4 Result Sheet</title>
<style>
  ${pageRule}
  * { box-sizing: border-box; -webkit-print-color-adjust: exact; print-color-adjust: exact; }
  html, body { margin: 0; padding: 0; background: #ffffff; color: #0f172a; font-family: Arial, 'Helvetica Neue', sans-serif; }
  .print-toolbar { display: flex; align-items: center; justify-content: space-between; gap: 8px; padding: 10px 14px; background: #0f172a; color: #fff; font-size: 13px; }
  .print-toolbar button { background: #0265dc; color: #fff; border: 0; border-radius: 8px; padding: 8px 16px; font-size: 14px; font-weight: 700; cursor: pointer; }
  .sheet-wrap { width: 100%; padding: 8px; }
  #printable-slip-4up { display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); gap: 2.5mm; width: 100%; height: 201mm; background: #fff; }
  .slip-4up-col { display: flex; flex-direction: column; height: 100%; min-height: 0; }
  .slip-4up-table { width: 100%; height: 100%; border-collapse: collapse; table-layout: fixed; border: 1.5px solid #1e293b; background: #fff; color: #0f172a; }
  .slip-4up-table th, .slip-4up-table td { border: 1px solid #334155; vertical-align: middle; text-align: center; padding: 0 2px; line-height: 1; }
  .lottery-digits { font-family: Arial, 'Helvetica Neue', sans-serif; font-weight: 700; font-variant-numeric: tabular-nums; }
  .flex { display: flex; }
  .flex-col { flex-direction: column; }
  .items-center { align-items: center; }
  .justify-center { justify-content: center; }
  .justify-between { justify-content: space-between; }
  .gap-2 { gap: 8px; }
  .whitespace-nowrap { white-space: nowrap; }
  .truncate { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .leading-none { line-height: 1; }
  .font-bold { font-weight: 700; }
  .font-semibold { font-weight: 600; }
  .font-extrabold { font-weight: 800; }
  .text-\\[14px\\] { font-size: 14px; }
  .text-\\[9\\.5px\\] { font-size: 9.5px; }
  .text-\\[8px\\] { font-size: 8px; }
  @media print {
    .print-toolbar { display: none !important; }
    .sheet-wrap { padding: 0 !important; }
    #printable-slip-4up { width: 100% !important; height: 201mm !important; }
  }
  @media print and (orientation: portrait) {
    #printable-slip-4up { height: 278mm !important; }
  }
</style>
</head>
<body>
  <div class="print-toolbar">
    <span>A4 Result Sheet (4-Up)</span>
    <button type="button" onclick="window.print()">Print / Save PDF</button>
  </div>
  <div class="sheet-wrap">${portal.innerHTML}</div>
  <script>window.addEventListener('load', function(){ setTimeout(function(){ window.print(); }, 180); });</script>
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
 *    hands off a self-contained A4 print sheet to Safari so AirPrint works cleanly.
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
  } else if (target === 'slip-4up' || target === 'slip-3up') {
    pageStyle.textContent =
      '@page { size: 297mm 210mm landscape; margin: 4mm; } @page slipLandscape { size: 297mm 210mm landscape; margin: 4mm; }';
  } else {
    pageStyle.textContent = '@page { size: A4 portrait; margin: 10mm; }';
  }
  document.head.appendChild(pageStyle);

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

  // Force synchronous style flush and invoke window.print() within the same user gesture
  void document.body.offsetHeight;
  window.print();
}
