import React, { useEffect, useMemo, useState } from 'react';
import { BadgeCheck, Check, Clock, Copy, Printer, RotateCcw, ShieldCheck, X } from 'lucide-react';
import QRCode from 'qrcode';
import { BatchOrder, CurrencyDisplay, LanguageMode, SESSION_CONFIGS } from '../types/pos';
import {
  bi,
  formatDateFriendly,
  formatKHR,
  formatTimeShort,
  formatUSD,
} from '../utils/formatters';
import {
  buildGroupedPlainTextReceipt,
  formatReceiptUnitRate,
  groupOrderLinesForReceipt,
} from '../utils/invoiceFormatter';
import {
  buildInvoiceVerificationPayload,
  computeInvoiceAgeHours,
  DEFAULT_CLAIM_WINDOW_HOURS,
} from '../utils/invoiceSecurity';
import {
  copyInvoiceScreenshotToClipboard,
  shareOrDownloadInvoicePdf,
} from '../utils/invoiceImage';
import { isTouchMobileOrTablet } from '../utils/a4PdfGenerator';
import { AccessibleModal } from './AccessibleModal';
import { PrintPortal } from './PrintPortal';
import { triggerPrint, type PrintPreset } from '../utils/printEngine';

interface InvoiceModalProps {
  order: BatchOrder | null;
  hostName: string;
  exchangeRate: number;
  currencyDisplay: CurrencyDisplay;
  languageMode?: LanguageMode;
  claimWindowHours?: number;
  autoPrint?: boolean;
  onAutoPrintComplete?: () => void;
  restoreFocusSelector?: string;
  onMarkInvoiceClaimed?: (orderId: string) => void;
  onUnmarkInvoiceClaimed?: (orderId: string) => void;
  onClose: () => void;
}

export const InvoiceModal: React.FC<InvoiceModalProps> = ({
  order,
  hostName,
  exchangeRate,
  currencyDisplay,
  languageMode = 'BILINGUAL',
  claimWindowHours = DEFAULT_CLAIM_WINDOW_HOURS,
  autoPrint = false,
  onAutoPrintComplete,
  restoreFocusSelector,
  onMarkInvoiceClaimed,
  onUnmarkInvoiceClaimed,
  onClose,
}) => {
  const [copiedMode, setCopiedMode] = useState<'idle' | 'copied' | 'downloaded'>('idle');
  const [isCapturing, setIsCapturing] = useState(false);
  const [printPreset, setPrintPreset] = useState<PrintPreset>('thermal80');
  const [isPrinting, setIsPrinting] = useState(false);
  const [qrDataUrl, setQrDataUrl] = useState<string>('');
  const autoPrintedOrderIdRef = React.useRef<string | null>(null);

  const sessionCfg = useMemo(
    () => (order ? SESSION_CONFIGS[order.session] : null),
    [order]
  );

  const lineGroups = useMemo(
    () => (order ? groupOrderLinesForReceipt(order.lines) : []),
    [order]
  );

  const signedQr = useMemo(
    () => (order ? buildInvoiceVerificationPayload(order) : null),
    [order]
  );

  useEffect(() => {
    if (!autoPrint || !order || !qrDataUrl) return;
    if (autoPrintedOrderIdRef.current === order.id) return;
    autoPrintedOrderIdRef.current = order.id;
    const timer = window.setTimeout(() => {
      void (async () => {
        setIsPrinting(true);
        try {
          if (isTouchMobileOrTablet()) {
            await shareOrDownloadInvoicePdf({
              order,
              exchangeRate,
              currencyDisplay,
              languageMode,
              qrDataUrl,
              sealCode: signedQr?.sealCode,
            });
          } else {
            await triggerPrint('invoice', printPreset);
          }
        } finally {
          setIsPrinting(false);
          onAutoPrintComplete?.();
        }
      })();
    }, 120);
    return () => window.clearTimeout(timer);
  }, [
    autoPrint,
    order,
    qrDataUrl,
    exchangeRate,
    currencyDisplay,
    languageMode,
    signedQr?.sealCode,
    printPreset,
    onAutoPrintComplete,
  ]);

  useEffect(() => {
    let cancelled = false;
    if (!signedQr) {
      setQrDataUrl('');
      return;
    }
    QRCode.toDataURL(signedQr.payload, {
      errorCorrectionLevel: 'M',
      margin: 1,
      width: 148,
      color: { dark: '#0f172a', light: '#ffffff' },
    })
      .then((url) => {
        if (!cancelled) setQrDataUrl(url);
      })
      .catch(() => {
        if (!cancelled) setQrDataUrl('');
      });
    return () => {
      cancelled = true;
    };
  }, [signedQr]);

  if (!order || !sessionCfg) return null;

  const handleCopyScreenshot = async () => {
    setIsCapturing(true);
    try {
      const outcome = await copyInvoiceScreenshotToClipboard({
        order,
        exchangeRate,
        currencyDisplay,
        languageMode,
        qrDataUrl: qrDataUrl || undefined,
        sealCode: signedQr?.sealCode,
      });
      setCopiedMode(outcome);
      window.setTimeout(() => setCopiedMode('idle'), 2800);
    } catch {
      // Fallback to text copy if canvas fails
      const receiptText = buildGroupedPlainTextReceipt(order, hostName, exchangeRate);
      await navigator.clipboard?.writeText(receiptText).catch(() => undefined);
      setCopiedMode('copied');
      window.setTimeout(() => setCopiedMode('idle'), 2400);
    } finally {
      setIsCapturing(false);
    }
  };

  const handlePrint = async () => {
    setIsPrinting(true);
    try {
      if (isTouchMobileOrTablet()) {
        await shareOrDownloadInvoicePdf({
          order,
          exchangeRate,
          currencyDisplay,
          languageMode,
          qrDataUrl: qrDataUrl || undefined,
          sealCode: signedQr?.sealCode,
        });
      } else {
        await triggerPrint('invoice', printPreset);
      }
    } finally {
      setIsPrinting(false);
    }
  };

  const formattedCustomer = order.buyerName.split('·')[0]?.trim() || order.buyerName;
  const formattedDateDMY = (() => {
    const m = order.date.match(/^(\d{4})-(\d{2})-(\d{2})$/);
    return m ? `${m[3]}-${m[2]}-${m[1]}` : order.date;
  })();
  const isWalkInCustomer = /^walk-?in/i.test(formattedCustomer);
  const dateTimeLine = `${formattedDateDMY} · ${formatTimeShort(order.createdAt, languageMode)}`;
  const headerSubline = isWalkInCustomer ? dateTimeLine : `${formattedCustomer} · ${dateTimeLine}`;
  const invoiceAgeHours = computeInvoiceAgeHours(order);
  const isExpiredUnclaimed =
    order.status === 'ACTIVE' &&
    !order.settlementCleared &&
    invoiceAgeHours > claimWindowHours;

  return (
    <AccessibleModal
      isOpen={Boolean(order)}
      onClose={onClose}
      labelledBy="invoice-modal-title"
      maxWidthClass="max-w-md"
      restoreFocusSelector={restoreFocusSelector}
    >
      {/* Clean Thermal Receipt Body */}
      <div id="printable-invoice" className="p-5 text-[var(--text-primary)]">
        <div className="pb-3.5 border-b border-[var(--border-hairline)]">
          <div className="flex items-start justify-between gap-3">
            <div className="min-w-0 flex-1">
              <div className="flex flex-wrap items-center gap-2">
                <h2
                  id="invoice-modal-title"
                  className="apple-display lottery-digits text-base font-semibold tracking-tight text-[var(--text-primary)]"
                >
                  {bi('Invoice', 'វិក្កយបត្រ', languageMode)} #{order.id} · {sessionCfg.windowTimeLabel}
                </h2>
                {order.version > 1 && (
                  <span className="status-badge status-badge--warning lottery-digits">
                    v{order.version}
                  </span>
                )}
                {order.status === 'VOIDED' && (
                  <span className="status-badge status-badge--danger lottery-digits">
                    {bi('VOIDED', 'បានលុប', languageMode)}
                  </span>
                )}
                {order.settlementCleared && (
                  <span className="inline-flex items-center gap-1 rounded-full border border-emerald-300 bg-emerald-50 px-2 py-0.5 text-[11px] font-bold text-emerald-800 dark:border-emerald-700 dark:bg-emerald-950/60 dark:text-emerald-300">
                    <BadgeCheck className="h-3 w-3" aria-hidden="true" />
                    {bi('CLAIMED', 'បានបើករង្វាន់រួច', languageMode)}
                  </span>
                )}
                {isExpiredUnclaimed && (
                  <span className="inline-flex items-center gap-1 rounded-full border border-rose-300 bg-rose-50 px-2 py-0.5 text-[11px] font-bold text-rose-700 dark:border-rose-700 dark:bg-rose-950/60 dark:text-rose-300">
                    <Clock className="h-3 w-3" aria-hidden="true" />
                    {bi('EXPIRED (>72h)', 'ផុតកំណត់ (>72ម៉ោង)', languageMode)}
                  </span>
                )}
              </div>
              <p className="mt-0.5 apple-display lottery-digits text-base font-semibold tracking-tight text-[var(--text-primary)] km-label">
                {headerSubline}
              </p>
              {order.rolloverFromOrderId && (
                <p className="mt-1 km-label text-xs font-medium text-[var(--status-success-fg)]">
                  {bi('Rollover from', 'បង្វិលពីវិក្កយបត្រ', languageMode)} #{order.rolloverFromOrderId}
                </p>
              )}
            </div>

            <button
              type="button"
              onClick={onClose}
              aria-label={bi('Close invoice modal', 'បិទវិក្កយបត្រ', languageMode)}
              className="no-print apple-btn-press min-h-[44px] min-w-[44px] shrink-0 inline-flex items-center justify-center rounded-md border border-[var(--border-hairline)] bg-[var(--bg-subtle)] text-[var(--text-primary)]"
            >
              <X className="h-4 w-4" aria-hidden="true" />
            </button>
          </div>
        </div>

        {/* Post & Lo Grouped Scannable Line List (1 divider per group) */}
        <div className="divide-y divide-[var(--border-hairline)] py-2">
          {lineGroups.map((group) => (
            <div key={group.key} className="py-2.5 first:pt-1 last:pb-1">
              <div className="mb-1.5 flex items-center justify-between">
                <span className="lottery-digits text-[20px] sm:text-[22px] leading-snug font-bold tracking-wide text-[var(--text-primary)]">
                  {group.headerLabel}
                </span>
              </div>

              <div className="space-y-1">
                {group.lines.map((line) => (
                  <div
                    key={line.id}
                    className="flex items-baseline justify-between gap-4 py-1"
                  >
                    <div className="lottery-digits text-[20px] sm:text-[22px] leading-snug font-bold text-[var(--text-primary)]">
                      <span>{line.normalizedCode}</span>
                      <span className="mx-1.5 font-semibold text-[var(--text-muted)]">-</span>
                      <span className="font-bold text-[var(--text-primary)]">
                        {formatReceiptUnitRate(line)}
                      </span>
                    </div>

                    <span className="text-right lottery-digits text-[20px] sm:text-[22px] font-bold text-[var(--text-primary)] whitespace-nowrap">
                      {formatKHR(line.lineGrossKHR)}
                    </span>
                  </div>
                ))}
              </div>
            </div>
          ))}
        </div>

        {/* Total Footer */}
        <div className="mt-2 border-t border-[var(--border-hairline)] pt-3.5 space-y-2">
          {order.discountPercent > 0 && (
            <div className="space-y-1 text-xs text-[var(--text-muted)] lottery-digits">
              <div className="flex justify-between">
                <span className="km-label">{bi('Gross', 'សរុបដើម', languageMode)}</span>
                <span className="font-medium text-[var(--text-primary)]">
                  {formatKHR(order.grossTotalKHR)}
                </span>
              </div>
              <div className="flex justify-between text-[var(--status-success-fg)]">
                <span className="km-label">
                  {bi('Discount', 'កាត់ទឹក', languageMode)} ({order.discountPercent}%)
                </span>
                <span className="font-medium">-{formatKHR(order.discountAmountKHR)}</span>
              </div>
            </div>
          )}

          <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
            <div className="flex items-center gap-2">
              <span className="km-label text-xs font-semibold uppercase tracking-wider text-[var(--text-muted)]">
                {bi('Total', 'សរុប', languageMode)}
              </span>
              <span
                className={`status-badge lottery-digits ${
                  order.status === 'VOIDED'
                    ? 'status-badge--danger'
                    : order.paymentMode === 'CASH'
                    ? 'status-badge--success'
                    : 'status-badge--warning'
                }`}
              >
                {order.status === 'VOIDED'
                  ? bi('VOIDED', 'បានលុប', languageMode)
                  : order.paymentMode === 'CASH'
                  ? bi('PAID · CASH', 'បង់រួច · សាច់ប្រាក់', languageMode)
                  : bi('CREDIT', 'ជំពាក់', languageMode)}
              </span>
            </div>

            <div className="ml-auto text-right lottery-digits whitespace-nowrap">
              <div className="text-2xl font-semibold text-[var(--text-primary)] leading-tight">
                {currencyDisplay === 'USD'
                  ? formatUSD(order.netTotalKHR, exchangeRate)
                  : formatKHR(order.netTotalKHR)}
              </div>
              {currencyDisplay !== 'KHR' && (
                <div className="mt-0.5 text-xs sm:text-sm font-medium text-[var(--text-muted)]">
                  (
                  {currencyDisplay === 'USD'
                    ? formatKHR(order.netTotalKHR)
                    : formatUSD(order.netTotalKHR, exchangeRate)}
                  )
                </div>
              )}
            </div>
          </div>

          {/* Anti-Fraud Verification QR Code Footer */}
          {signedQr && (
            <div className="mt-3.5 pt-3 border-t border-dashed border-[var(--border-hairline)] flex items-center justify-between gap-3">
              <div className="min-w-0 space-y-1">
                <div className="flex items-center gap-1.5 text-[11px] font-semibold text-emerald-700 dark:text-emerald-400">
                  <ShieldCheck className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                  <span className="km-label">
                    {bi('Official Security QR', 'កូដ QR សុវត្ថិភាពផ្លូវការ', languageMode)}
                  </span>
                </div>
                <div className="lottery-digits text-[11px] font-bold text-[var(--text-secondary)]">
                  Seal: {signedQr.sealCode}
                </div>
                <p className="km-label text-[10px] leading-snug text-[var(--text-muted)]">
                  {bi(
                    'Scan in POS Verify to confirm authenticity & prevent tampering.',
                    'ស្កេនក្នុងប្រព័ន្ធដើម្បីផ្ទៀងផ្ទាត់វិក្កយបត្រពិត និងការពារការកែបន្លំលេខ។',
                    languageMode
                  )}
                </p>
              </div>
              {qrDataUrl && (
                <img
                  src={qrDataUrl}
                  alt={bi(`Verification QR for invoice ${order.id}`, `QR ផ្ទៀងផ្ទាត់វិក្កយបត្រ ${order.id}`, languageMode)}
                  className="h-20 w-20 shrink-0 rounded-lg border border-slate-200 bg-white p-1"
                />
              )}
            </div>
          )}
        </div>
      </div>

      {/* Clean 2-Row Action Footer (Share removed; balanced primary buttons) */}
      <div className="no-print border-t border-[var(--border-hairline)] bg-[var(--bg-subtle)] px-4 py-3 sm:px-5 rounded-b-[6px] space-y-2.5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div
            role="group"
            aria-label={bi('PDF / Print format preset', 'ទម្រង់បោះពុម្ព PDF', languageMode)}
            className="inline-flex items-center rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-0.5 text-[11px] font-semibold"
          >
            <button
              type="button"
              aria-pressed={printPreset === 'thermal80'}
              onClick={() => setPrintPreset('thermal80')}
              className={`min-h-[32px] rounded-md px-2.5 transition-colors ${
                printPreset === 'thermal80'
                  ? 'bg-[var(--accent-tint)] text-[var(--accent-primary)]'
                  : 'text-[var(--text-secondary)]'
              }`}
            >
              80mm
            </button>
            <button
              type="button"
              aria-pressed={printPreset === 'a4'}
              onClick={() => setPrintPreset('a4')}
              className={`min-h-[32px] rounded-md px-2.5 transition-colors ${
                printPreset === 'a4'
                  ? 'bg-[var(--accent-tint)] text-[var(--accent-primary)]'
                  : 'text-[var(--text-secondary)]'
              }`}
            >
              A4
            </button>
          </div>

          {onMarkInvoiceClaimed &&
            order.status === 'ACTIVE' &&
            !order.settlementCleared &&
            !isExpiredUnclaimed && (
              <button
                type="button"
                onClick={() => onMarkInvoiceClaimed(order.id)}
                className="apple-btn-press km-label h-9 inline-flex items-center gap-1.5 rounded-xl bg-[#0D9488] hover:bg-[#0F766E] px-3 text-xs font-semibold text-white whitespace-nowrap"
              >
                <BadgeCheck className="h-3.5 w-3.5" aria-hidden="true" />
                <span>{bi('Mark Claimed', 'បញ្ជាក់បើករង្វាន់រួច', languageMode)}</span>
              </button>
            )}
          {onUnmarkInvoiceClaimed &&
            order.status === 'ACTIVE' &&
            order.settlementCleared && (
              <button
                type="button"
                onClick={() => onUnmarkInvoiceClaimed(order.id)}
                className="apple-btn-press km-label h-9 inline-flex items-center gap-1.5 rounded-xl border border-rose-200 dark:border-rose-800/60 bg-rose-50 dark:bg-rose-950/40 px-3 text-xs font-semibold text-rose-700 dark:text-rose-300 hover:bg-rose-100/80 whitespace-nowrap"
              >
                <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
                <span>{bi('Undo Claimed', 'ដកការបើករង្វាន់វិញ', languageMode)}</span>
              </button>
            )}
        </div>

        <div className="grid grid-cols-2 gap-2">
          <button
            type="button"
            disabled={isCapturing}
            onClick={() => void handleCopyScreenshot()}
            className="apple-btn-secondary-pill km-label min-h-[44px] w-full inline-flex items-center justify-center gap-1.5 px-3 text-xs font-semibold whitespace-nowrap disabled:opacity-60"
          >
            {copiedMode !== 'idle' ? (
              <>
                <Check className="h-3.5 w-3.5 text-[var(--status-success-fg)] shrink-0" aria-hidden="true" />
                <span className="truncate">
                  {copiedMode === 'copied'
                    ? bi('Copied!', 'បានចម្លងរូប!', languageMode)
                    : bi('Saved PNG', 'បានទាញយក PNG', languageMode)}
                </span>
              </>
            ) : (
              <>
                <Copy className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                <span className="truncate">
                  {isCapturing
                    ? bi('Capturing…', 'កំពុងថត…', languageMode)
                    : bi('Copy Image', 'ចម្លងរូបវិក្កយបត្រ', languageMode)}
                </span>
              </>
            )}
          </button>

          <button
            type="button"
            data-autofocus="true"
            disabled={isPrinting}
            onClick={() => void handlePrint()}
            className="apple-btn-primary km-label min-h-[44px] w-full inline-flex items-center justify-center gap-1.5 px-3 text-xs font-semibold whitespace-nowrap disabled:opacity-60"
          >
            <Printer className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
            <span className="truncate">
              {isPrinting
                ? bi('Preparing…', 'កំពុងរៀបចំ…', languageMode)
                : bi('Print / PDF', 'បោះពុម្ព / PDF', languageMode)}
            </span>
          </button>
        </div>
      </div>

      {/* Dedicated Top-Level Print Portal (zero modal clipping & crisp Khmer shaping) */}
      <PrintPortal active={Boolean(order)} target="invoice" preset={printPreset}>
        <article className="text-black bg-white">
          <header className="pb-2 mb-2 border-b border-dashed border-slate-400">
            <div className="lottery-digits text-sm font-bold">
              {bi('Invoice', 'វិក្កយបត្រ', languageMode)} #{order.id} · {sessionCfg.windowTimeLabel}
              {order.version > 1 ? ` · v${order.version}` : ''}
              {order.status === 'VOIDED' ? ' [VOIDED]' : ''}
            </div>
            <div className="lottery-digits text-sm font-bold text-black">
              {headerSubline}
            </div>
          </header>

          <div className="space-y-2">
            {lineGroups.map((group) => (
              <section key={group.key} className="print-avoid-break pb-1.5 border-b border-dashed border-slate-300">
                <div className="lottery-digits text-[15px] font-bold leading-snug mb-1 text-black">
                  {group.headerLabel}
                </div>
                {group.lines.map((line) => (
                  <div key={line.id} className="flex justify-between gap-2 lottery-digits text-[15px] font-bold leading-snug">
                    <span>
                      {line.normalizedCode} - {formatReceiptUnitRate(line)}
                    </span>
                    <span className="font-bold whitespace-nowrap">{formatKHR(line.lineGrossKHR)}</span>
                  </div>
                ))}
              </section>
            ))}
          </div>

          <footer className="print-avoid-break mt-2 pt-2 border-t border-slate-900 space-y-1">
            {order.discountPercent > 0 && (
              <div className="flex justify-between lottery-digits text-xs text-slate-700">
                <span className="km-label">
                  {bi('Gross / Discount', 'សរុប / កាត់ទឹក', languageMode)} ({order.discountPercent}%)
                </span>
                <span>
                  {formatKHR(order.grossTotalKHR)} / -{formatKHR(order.discountAmountKHR)}
                </span>
              </div>
            )}
            <div className="flex justify-between items-baseline lottery-digits">
              <span className="km-label text-xs font-bold uppercase">
                {order.status === 'VOIDED'
                  ? bi('VOIDED', 'បានលុប', languageMode)
                  : order.paymentMode === 'CASH'
                    ? bi('PAID · CASH', 'បង់រួច · សាច់ប្រាក់', languageMode)
                    : bi('CREDIT', 'ជំពាក់', languageMode)}
              </span>
              <span className="text-base font-bold">
                {formatKHR(order.netTotalKHR)} ({formatUSD(order.netTotalKHR, exchangeRate)})
              </span>
            </div>

            {signedQr && qrDataUrl && (
              <div className="mt-2 pt-2 border-t border-dashed border-slate-400 flex flex-col items-center text-center gap-1">
                <img
                  src={qrDataUrl}
                  alt={`QR ${order.id}`}
                  className="h-24 w-24 bg-white"
                />
                <div className="lottery-digits text-[10px] font-bold text-slate-800">
                  SEAL: {signedQr.sealCode}
                </div>
                <div className="km-label text-[9px] text-slate-600">
                  {bi('Scan to verify official receipt', 'ស្កេនដើម្បីផ្ទៀងផ្ទាត់វិក្កយបត្រផ្លូវការ', languageMode)}
                </div>
              </div>
            )}
          </footer>
        </article>
      </PrintPortal>
    </AccessibleModal>
  );
};
