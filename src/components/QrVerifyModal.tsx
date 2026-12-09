import React, { useEffect, useRef, useState } from 'react';
import {
  AlertTriangle,
  Camera,
  CameraOff,
  CheckCircle2,
  QrCode,
  Receipt,
  ShieldAlert,
  ShieldCheck,
  X,
} from 'lucide-react';
import type { BatchOrder, LanguageMode } from '../types/pos';
import { bi, formatKHR, formatUSD } from '../utils/formatters';
import {
  verifyInvoiceQrPayload,
  type InvoiceVerificationResult,
} from '../utils/invoiceSecurity';
import { AccessibleModal } from './AccessibleModal';

interface QrVerifyModalProps {
  isOpen: boolean;
  onClose: () => void;
  orders: BatchOrder[];
  exchangeRate: number;
  languageMode: LanguageMode;
  onOpenOrderInvoice?: (order: BatchOrder) => void;
}

interface BarcodeDetectorLike {
  detect: (source: HTMLVideoElement) => Promise<Array<{ rawValue?: string }>>;
}

export const QrVerifyModal: React.FC<QrVerifyModalProps> = ({
  isOpen,
  onClose,
  orders,
  exchangeRate,
  languageMode,
  onOpenOrderInvoice,
}) => {
  const lang = languageMode;
  const [inputCode, setInputCode] = useState('');
  const [result, setResult] = useState<InvoiceVerificationResult | null>(null);
  const [cameraActive, setCameraActive] = useState(false);
  const [cameraError, setCameraError] = useState<string | null>(null);

  const videoRef = useRef<HTMLVideoElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const scanTimerRef = useRef<number | null>(null);

  const stopCamera = () => {
    if (scanTimerRef.current !== null) {
      window.clearInterval(scanTimerRef.current);
      scanTimerRef.current = null;
    }
    if (streamRef.current) {
      streamRef.current.getTracks().forEach((t) => t.stop());
      streamRef.current = null;
    }
    setCameraActive(false);
  };

  useEffect(() => {
    if (!isOpen) {
      stopCamera();
      setInputCode('');
      setResult(null);
      setCameraError(null);
    }
    return () => stopCamera();
  }, [isOpen]);

  const runVerification = (raw: string) => {
    const trimmed = raw.trim();
    setInputCode(trimmed);
    if (!trimmed) {
      setResult(null);
      return;
    }
    const verified = verifyInvoiceQrPayload(trimmed, orders);
    setResult(verified);
  };

  const startCameraScanner = async () => {
    setCameraError(null);
    if (
      typeof navigator === 'undefined' ||
      !navigator.mediaDevices ||
      typeof navigator.mediaDevices.getUserMedia !== 'function'
    ) {
      setCameraError(
        bi(
          'Camera is unavailable on this browser. Use a USB/Bluetooth QR scanner or paste the code below.',
          'មិនអាចបើកកាមេរ៉ានៅលើកម្មវិធីនេះទេ។ សូមប្រើម៉ាស៊ីនស្កេន QR ឬបញ្ចូលកូដខាងក្រោម។',
          lang
        )
      );
      return;
    }

    const BarcodeDetectorCtor = (
      window as unknown as {
        BarcodeDetector?: new (opts: { formats: string[] }) => BarcodeDetectorLike;
      }
    ).BarcodeDetector;

    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: 'environment' },
      });
      streamRef.current = stream;
      setCameraActive(true);

      window.setTimeout(() => {
        if (videoRef.current) {
          videoRef.current.srcObject = stream;
          void videoRef.current.play().catch(() => undefined);
        }
      }, 60);

      if (!BarcodeDetectorCtor) {
        setCameraError(
          bi(
            'Camera preview started, but live auto-decode requires Chrome/Edge/Android or a USB QR scanner.',
            'កាមេរ៉ាបានបើក ប៉ុន្តែការអាន QR ស្វ័យប្រវត្តិដំណើរការលើ Chrome/Edge ឬម៉ាស៊ីនស្កេន QR។',
            lang
          )
        );
        return;
      }

      const detector = new BarcodeDetectorCtor({ formats: ['qr_code'] });
      scanTimerRef.current = window.setInterval(async () => {
        const video = videoRef.current;
        if (!video || video.readyState < 2) return;
        try {
          const codes = await detector.detect(video);
          const rawVal = codes[0]?.rawValue?.trim();
          if (rawVal) {
            stopCamera();
            runVerification(rawVal);
          }
        } catch {
          // ignore transient frame decode errors
        }
      }, 280);
    } catch {
      stopCamera();
      setCameraError(
        bi(
          'Camera permission denied or no camera detected. You can still scan with a USB scanner or paste the QR text.',
          'មិនមានសិទ្ធិប្រើកាមេរ៉ា ឬរកមិនឃើញកាមេរ៉ា។ អ្នកនៅតែអាចប្រើម៉ាស៊ីនស្កេន ឬបិទភ្ជាប់កូដ QR បាន។',
          lang
        )
      );
    }
  };

  if (!isOpen) return null;

  return (
    <AccessibleModal
      isOpen={isOpen}
      onClose={onClose}
      labelledBy="qr-verify-modal-title"
      maxWidthClass="max-w-lg"
    >
      <div className="p-5 space-y-4 text-[var(--text-primary)]">
        {/* Header */}
        <div className="flex items-start justify-between gap-3 border-b border-[var(--border-hairline)] pb-3">
          <div className="flex items-center gap-2.5">
            <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-blue-50 text-[#2563EB] dark:bg-blue-950/50 dark:text-blue-300">
              <QrCode className="h-5 w-5" aria-hidden="true" />
            </div>
            <div>
              <h2
                id="qr-verify-modal-title"
                className="apple-display km-label text-base font-bold text-[var(--text-primary)]"
              >
                {bi('Invoice QR Security Verification', 'ស្កេនផ្ទៀងផ្ទាត់សុវត្ថិភាពវិក្កយបត្រ QR', lang)}
              </h2>
              <p className="km-label text-xs text-[var(--text-muted)]">
                {bi(
                  'Scan with camera or USB/Bluetooth QR reader to detect forged or altered tickets.',
                  'ស្កេនតាមកាមេរ៉ា ឬម៉ាស៊ីនស្កេន QR ដើម្បីការពារការក្លែងបន្លំលេខ និងវិក្កយបត្រ។',
                  lang
                )}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label={bi('Close verifier', 'បិទ', lang)}
            className="apple-btn-press inline-flex h-8 w-8 items-center justify-center rounded-lg border border-[var(--border-hairline)] text-[var(--text-secondary)] hover:bg-[var(--bg-subtle)]"
          >
            <X className="h-4 w-4" aria-hidden="true" />
          </button>
        </div>

        {/* Camera Controls */}
        <div className="flex flex-wrap items-center gap-2">
          {!cameraActive ? (
            <button
              type="button"
              onClick={() => void startCameraScanner()}
              className="apple-btn-press km-label inline-flex min-h-[38px] items-center gap-2 rounded-xl bg-[#2563EB] px-3.5 text-xs font-semibold text-white hover:bg-[#1D4ED8]"
            >
              <Camera className="h-4 w-4" aria-hidden="true" />
              <span>{bi('Scan with Camera', 'បើកកាមេរ៉ាស្កេន QR', lang)}</span>
            </button>
          ) : (
            <button
              type="button"
              onClick={stopCamera}
              className="apple-btn-press km-label inline-flex min-h-[38px] items-center gap-2 rounded-xl border border-rose-300 bg-rose-50 px-3.5 text-xs font-semibold text-rose-700"
            >
              <CameraOff className="h-4 w-4" aria-hidden="true" />
              <span>{bi('Stop Camera', 'បិទកាមេរ៉ា', lang)}</span>
            </button>
          )}
          <span className="km-label text-[11px] text-[var(--text-muted)]">
            {bi(
              'Or scan directly with a handheld QR scanner into the box below.',
              'ឬប្រើម៉ាស៊ីនស្កេន QR បាញ់ចូលប្រអប់ខាងក្រោមដោយផ្ទាល់។',
              lang
            )}
          </span>
        </div>

        {cameraActive && (
          <div className="relative overflow-hidden rounded-xl border border-[var(--border-strong)] bg-black">
            <video
              ref={videoRef}
              playsInline
              muted
              className="h-52 w-full object-cover"
            />
            <div className="pointer-events-none absolute inset-0 flex items-center justify-center">
              <div className="h-36 w-36 rounded-xl border-2 border-emerald-400/90 shadow-[0_0_0_9999px_rgba(0,0,0,0.35)]" />
            </div>
          </div>
        )}

        {cameraError && (
          <div className="km-label rounded-xl border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-800 dark:border-amber-800/60 dark:bg-amber-950/40 dark:text-amber-200">
            {cameraError}
          </div>
        )}

        {/* USB Scanner / Manual Input */}
        <form
          onSubmit={(e) => {
            e.preventDefault();
            runVerification(inputCode);
          }}
          className="space-y-2"
        >
          <label
            htmlFor="qr-verify-input"
            className="km-label block text-xs font-semibold text-[var(--text-secondary)]"
          >
            {bi('QR Verification Payload', 'កូដផ្ទៀងផ្ទាត់ QR', lang)}
          </label>
          <div className="flex gap-2">
            <input
              id="qr-verify-input"
              type="text"
              autoFocus
              value={inputCode}
              onChange={(e) => {
                const v = e.target.value;
                setInputCode(v);
                if (v.trim().startsWith('GPL1|') && v.trim().split('|').length === 8) {
                  runVerification(v);
                }
              }}
              placeholder="GPL1|PM-261208-1|2026-12-08|PM_1630|1|..."
              className="lottery-digits min-h-[40px] flex-1 rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-subtle)] px-3 text-xs font-semibold text-[var(--text-primary)] focus:border-[#2563EB] focus:outline-none"
            />
            <button
              type="submit"
              className="apple-btn-press km-label min-h-[40px] rounded-xl bg-[#0D9488] px-4 text-xs font-semibold text-white hover:bg-[#0F766E]"
            >
              {bi('Verify', 'ផ្ទៀងផ្ទាត់', lang)}
            </button>
          </div>
        </form>

        {/* Verification Verdict Panel */}
        {result && (
          <div
            role="status"
            className={`rounded-2xl border p-4 space-y-2.5 ${
              result.status === 'AUTHENTIC'
                ? 'border-emerald-300 bg-emerald-50/80 text-emerald-900 dark:border-emerald-800 dark:bg-emerald-950/40 dark:text-emerald-200'
                : result.status === 'VOIDED' || result.status === 'UNVERIFIED_EXTERNAL'
                  ? 'border-amber-300 bg-amber-50/80 text-amber-900 dark:border-amber-800 dark:bg-amber-950/40 dark:text-amber-200'
                  : 'border-rose-300 bg-rose-50/90 text-rose-900 dark:border-rose-800 dark:bg-rose-950/40 dark:text-rose-200'
            }`}
          >
            <div className="flex items-start gap-2.5">
              {result.status === 'AUTHENTIC' ? (
                <ShieldCheck className="h-5 w-5 shrink-0 text-emerald-600 dark:text-emerald-400" />
              ) : result.status === 'VOIDED' || result.status === 'UNVERIFIED_EXTERNAL' ? (
                <AlertTriangle className="h-5 w-5 shrink-0 text-amber-600 dark:text-amber-400" />
              ) : (
                <ShieldAlert className="h-5 w-5 shrink-0 text-rose-600 dark:text-rose-400" />
              )}
              <div className="min-w-0 flex-1">
                <div className="km-label text-sm font-bold">
                  {result.status === 'AUTHENTIC'
                    ? bi('VERIFIED AUTHENTIC', 'វិក្កយបត្រត្រឹមត្រូវ ១០០%', lang)
                    : result.status === 'VOIDED'
                      ? bi('VOIDED TICKET — DO NOT PAY', 'សំបុត្រត្រូវបានលុប (VOIDED)', lang)
                      : result.status === 'TAMPERED'
                        ? bi('TAMPERED / FORGED DETECTED', 'សង្ស័យក្លែងបន្លំ / កែប្រែលេខ!', lang)
                        : result.status === 'UNVERIFIED_EXTERNAL'
                          ? bi('VALID SEAL · NOT IN LOCAL LEDGER', 'កូដត្រឹមត្រូវ · មិនទាន់មានក្នុងបញ្ជីនេះ', lang)
                          : bi('INVALID QR CODE', 'កូដ QR មិនត្រឹមត្រូវ', lang)}
                </div>
                <p className="km-label mt-0.5 text-xs opacity-90">
                  {bi(result.reasonEn, result.reasonKm, lang)}
                </p>
              </div>
            </div>

            {result.matchedOrder && (
              <div className="rounded-xl border border-black/10 dark:border-white/10 bg-white/80 dark:bg-black/20 p-3 text-xs space-y-1.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="lottery-digits font-bold text-sm">
                    #{result.matchedOrder.id} · v{result.matchedOrder.version}
                  </span>
                  <span className="lottery-digits font-bold text-sm">
                    {formatKHR(result.matchedOrder.netTotalKHR)} ({formatUSD(result.matchedOrder.netTotalKHR, exchangeRate)})
                  </span>
                </div>
                <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] opacity-80">
                  <span className="km-label">{result.matchedOrder.buyerName}</span>
                  <span className="lottery-digits">
                    {result.matchedOrder.date} · {result.matchedOrder.session === 'PM_1630' ? '4:30 PM' : '6:30 PM'}
                  </span>
                </div>
                <div className="pt-1 border-t border-black/10 dark:border-white/10 lottery-digits flex flex-wrap gap-1.5">
                  {result.matchedOrder.lines.map((line) => (
                    <span
                      key={line.id}
                      className="rounded-md bg-slate-100 dark:bg-slate-800 px-2 py-0.5 text-[11px] font-bold text-slate-800 dark:text-slate-100"
                    >
                      {line.rawInput || line.expandedNumbers.join(',')}
                    </span>
                  ))}
                </div>
                {onOpenOrderInvoice && (
                  <div className="pt-1.5 flex justify-end">
                    <button
                      type="button"
                      onClick={() => {
                        onClose();
                        onOpenOrderInvoice(result.matchedOrder!);
                      }}
                      className="apple-btn-press km-label inline-flex items-center gap-1.5 rounded-lg bg-[#2563EB] px-3 py-1.5 text-[11px] font-semibold text-white hover:bg-[#1D4ED8]"
                    >
                      <Receipt className="h-3.5 w-3.5" aria-hidden="true" />
                      <span>{bi('Open Official Invoice', 'បើកវិក្កយបត្រផ្លូវការ', lang)}</span>
                    </button>
                  </div>
                )}
              </div>
            )}

            {result.parsed && !result.matchedOrder && (
              <div className="lottery-digits text-[11px] opacity-80">
                #{result.parsed.orderId} · {result.parsed.date} · Seal: {result.parsed.sealCode}
              </div>
            )}

            {result.status === 'AUTHENTIC' && (
              <div className="flex items-center gap-1.5 text-[11px] font-semibold">
                <CheckCircle2 className="h-3.5 w-3.5" aria-hidden="true" />
                <span className="lottery-digits">Seal: {result.parsed?.sealCode}</span>
              </div>
            )}
          </div>
        )}
      </div>
    </AccessibleModal>
  );
};
