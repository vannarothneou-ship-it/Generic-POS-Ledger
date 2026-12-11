import React, { useCallback, useEffect, useRef, useState } from 'react';
import jsQR from 'jsqr';
import {
  AlertTriangle,
  BadgeCheck,
  Camera,
  CameraOff,
  CheckCircle2,
  Clock,
  ImageUp,
  QrCode,
  Receipt,
  RotateCcw,
  ShieldAlert,
  ShieldCheck,
  X,
} from 'lucide-react';
import type { BatchOrder, LanguageMode } from '../types/pos';
import { SESSION_CONFIGS } from '../types/pos';
import {
  bi,
  formatDateFriendly,
  formatKHR,
  formatTimeShort,
  formatUSD,
} from '../utils/formatters';
import {
  formatReceiptUnitRate,
  groupOrderLinesForReceipt,
} from '../utils/invoiceFormatter';
import {
  verifyInvoiceQrPayload,
  verifyServerInvoiceSeal,
  type InvoiceVerificationResult,
} from '../utils/invoiceSecurity';
import { AccessibleModal } from './AccessibleModal';

interface QrVerifyModalProps {
  isOpen: boolean;
  onClose: () => void;
  orders: BatchOrder[];
  exchangeRate: number;
  languageMode: LanguageMode;
  claimWindowHours?: number;
  onOpenOrderInvoice?: (order: BatchOrder) => void;
  onMarkInvoiceClaimed?: (orderId: string) => void;
  onUnmarkInvoiceClaimed?: (orderId: string) => void;
}

/**
 * Decodes a QR code from an image Blob/File by scanning the full image first
 * and falling back to high-res bottom-right / bottom-half crops (where receipt QRs sit).
 */
async function decodeQrFromImageBlob(blob: Blob): Promise<string | null> {
  const url = URL.createObjectURL(blob);
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error('Image load failed'));
      el.src = url;
    });

    const natW = img.naturalWidth || img.width;
    const natH = img.naturalHeight || img.height;
    if (!natW || !natH) return null;

    const canvas = document.createElement('canvas');
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    if (!ctx) return null;

    const tryRegion = (sx: number, sy: number, sw: number, sh: number, maxDim: number): string | null => {
      const scale = Math.min(1, maxDim / Math.max(sw, sh));
      const dw = Math.max(1, Math.round(sw * scale));
      const dh = Math.max(1, Math.round(sh * scale));
      canvas.width = dw;
      canvas.height = dh;
      ctx.fillStyle = '#FFFFFF';
      ctx.fillRect(0, 0, dw, dh);
      ctx.drawImage(img, sx, sy, sw, sh, 0, 0, dw, dh);
      const imgData = ctx.getImageData(0, 0, dw, dh);
      const found = jsQR(imgData.data, dw, dh, { inversionAttempts: 'attemptBoth' });
      return found?.data?.trim() || null;
    };

    // 1. Full image (downscaled to max 1200px)
    const full = tryRegion(0, 0, natW, natH, 1200);
    if (full) return full;

    // 2. Bottom-right quadrant at full resolution (typical invoice screenshot QR location)
    const br = tryRegion(
      Math.floor(natW * 0.45),
      Math.floor(natH * 0.55),
      Math.ceil(natW * 0.55),
      Math.ceil(natH * 0.45),
      1000
    );
    if (br) return br;

    // 3. Bottom half (centered QR on 80mm thermal / print receipts)
    const bottom = tryRegion(0, Math.floor(natH * 0.5), natW, Math.ceil(natH * 0.5), 1200);
    if (bottom) return bottom;

    return null;
  } finally {
    URL.revokeObjectURL(url);
  }
}

export const QrVerifyModal: React.FC<QrVerifyModalProps> = ({
  isOpen,
  onClose,
  orders,
  exchangeRate,
  languageMode,
  claimWindowHours = 72,
  onOpenOrderInvoice,
  onMarkInvoiceClaimed,
  onUnmarkInvoiceClaimed,
}) => {
  const lang = languageMode;
  const [inputCode, setInputCode] = useState('');
  const [result, setResult] = useState<InvoiceVerificationResult | null>(null);
  const [cameraActive, setCameraActive] = useState(false);
  const [scanNotice, setScanNotice] = useState<string | null>(null);
  const [decodingImage, setDecodingImage] = useState(false);

  const videoRef = useRef<HTMLVideoElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const scanTimerRef = useRef<number | null>(null);

  const stopCamera = useCallback(() => {
    if (scanTimerRef.current !== null) {
      window.clearInterval(scanTimerRef.current);
      scanTimerRef.current = null;
    }
    if (streamRef.current) {
      streamRef.current.getTracks().forEach((t) => t.stop());
      streamRef.current = null;
    }
    setCameraActive(false);
  }, []);

  const runVerification = useCallback(
    (raw: string) => {
      const trimmed = raw.trim();
      setInputCode(trimmed);
      setScanNotice(null);
      if (!trimmed) {
        setResult(null);
        return;
      }
      const verified = verifyInvoiceQrPayload(trimmed, orders, { claimWindowHours });
      setResult(verified);
      if (trimmed.startsWith('GPL2|')) {
        void verifyServerInvoiceSeal(trimmed).then((serverHmacValid) => {
          if (serverHmacValid === null) return;
          setResult(verifyInvoiceQrPayload(trimmed, orders, { claimWindowHours, serverHmacValid }));
        });
      }
    },
    [orders, claimWindowHours]
  );

  const handleImageBlob = useCallback(
    async (blob: Blob) => {
      setDecodingImage(true);
      setScanNotice(null);
      try {
        const decoded = await decodeQrFromImageBlob(blob);
        if (decoded) {
          stopCamera();
          runVerification(decoded);
        } else {
          setScanNotice(
            bi(
              'No QR code detected in that image. Try cropping closer to the QR or type the 12-char Seal code below.',
              'រកមិនឃើញកូដ QR ក្នុងរូបភាពនេះទេ។ សូមសាកល្បងរូបច្បាស់ជាងនេះ ឬវាយកូដ Seal ១២ ខ្ទង់ខាងក្រោម។',
              lang
            )
          );
        }
      } catch {
        setScanNotice(
          bi(
            'Could not read that image file. Please try another screenshot or enter the Seal code.',
            'មិនអាចអានរូបភាពនេះបានទេ។ សូមសាកល្បងរូបផ្សេង ឬវាយកូដ Seal។',
            lang
          )
        );
      } finally {
        setDecodingImage(false);
      }
    },
    [lang, runVerification, stopCamera]
  );

  // Reset state when modal closes
  useEffect(() => {
    if (!isOpen) {
      stopCamera();
      setInputCode('');
      setResult(null);
      setScanNotice(null);
      setDecodingImage(false);
    }
    return () => stopCamera();
  }, [isOpen, stopCamera]);

  // Keep displayed verification result live when orders change (e.g. right after marking Claimed)
  useEffect(() => {
    if (!isOpen || !inputCode.trim() || !result) return;
    setResult(verifyInvoiceQrPayload(inputCode, orders, { claimWindowHours }));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [orders, claimWindowHours]);

  // Allow Ctrl+V pasting of an invoice screenshot directly while modal is open
  useEffect(() => {
    if (!isOpen) return;
    const onPaste = (e: ClipboardEvent) => {
      const items = e.clipboardData?.items;
      if (!items) return;
      for (let i = 0; i < items.length; i++) {
        const item = items[i];
        if (item.type.startsWith('image/')) {
          const file = item.getAsFile();
          if (file) {
            e.preventDefault();
            void handleImageBlob(file);
            return;
          }
        }
      }
    };
    window.addEventListener('paste', onPaste);
    return () => window.removeEventListener('paste', onPaste);
  }, [isOpen, handleImageBlob]);

  const startCameraScanner = async () => {
    setScanNotice(null);
    if (
      typeof navigator === 'undefined' ||
      !navigator.mediaDevices ||
      typeof navigator.mediaDevices.getUserMedia !== 'function'
    ) {
      setScanNotice(
        bi(
          'Camera is unavailable on this browser. Upload/paste an invoice screenshot or type the 12-char Seal code below.',
          'មិនអាចបើកកាមេរ៉ានៅលើកម្មវិធីនេះទេ។ សូមបង្ហោះរូបវិក្កយបត្រ ឬវាយកូដ Seal ខាងក្រោម។',
          lang
        )
      );
      return;
    }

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

      // Universal jsQR frame loop — works on Windows Chrome/Edge, Firefox, Safari, iOS & Android
      scanTimerRef.current = window.setInterval(() => {
        const video = videoRef.current;
        if (!video || video.readyState < 2 || !video.videoWidth || !video.videoHeight) return;
        let canvas = canvasRef.current;
        if (!canvas) {
          canvas = document.createElement('canvas');
          canvasRef.current = canvas;
        }
        const scale = Math.min(1, 640 / Math.max(video.videoWidth, video.videoHeight));
        const w = Math.max(1, Math.round(video.videoWidth * scale));
        const h = Math.max(1, Math.round(video.videoHeight * scale));
        if (canvas.width !== w) canvas.width = w;
        if (canvas.height !== h) canvas.height = h;
        const ctx = canvas.getContext('2d', { willReadFrequently: true });
        if (!ctx) return;
        ctx.drawImage(video, 0, 0, w, h);
        const imageData = ctx.getImageData(0, 0, w, h);
        const code = jsQR(imageData.data, w, h, { inversionAttempts: 'dontInvert' });
        const rawVal = code?.data?.trim();
        if (rawVal) {
          stopCamera();
          runVerification(rawVal);
        }
      }, 220);
    } catch {
      stopCamera();
      setScanNotice(
        bi(
          'Camera permission denied or no camera detected. You can upload/paste a receipt image or enter the Seal code.',
          'មិនមានសិទ្ធិប្រើកាមេរ៉ា ឬរកមិនឃើញកាមេរ៉ា។ អ្នកអាចបង្ហោះរូបវិក្កយបត្រ ឬវាយកូដ Seal ខាងក្រោម។',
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
                  'Scan with camera, upload/paste (Ctrl+V) a receipt image, or enter the 12-char Seal code.',
                  'ស្កេនតាមកាមេរ៉ា បង្ហោះ/Ctrl+V រូបវិក្កយបត្រ ឬវាយកូដ Seal ១២ ខ្ទង់ ដើម្បីផ្ទៀងផ្ទាត់។',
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

        {/* Camera & Image Upload Controls */}
        <div className="flex flex-wrap items-center gap-2">
          {!cameraActive ? (
            <button
              type="button"
              onClick={() => void startCameraScanner()}
              className="apple-btn-press km-label inline-flex min-h-[38px] items-center gap-2 rounded-xl bg-[#2563EB] px-3.5 text-xs font-semibold text-white hover:bg-[#1D4ED8]"
            >
              <Camera className="h-4 w-4" aria-hidden="true" />
              <span>{bi('Scan Camera', 'បើកកាមេរ៉ាស្កេន QR', lang)}</span>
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

          <input
            ref={fileInputRef}
            type="file"
            accept="image/*"
            className="hidden"
            onChange={(e) => {
              const file = e.target.files?.[0];
              e.target.value = '';
              if (file) void handleImageBlob(file);
            }}
          />
          <button
            type="button"
            disabled={decodingImage}
            onClick={() => fileInputRef.current?.click()}
            className="apple-btn-press km-label inline-flex min-h-[38px] items-center gap-2 rounded-xl border border-[var(--border-strong)] bg-[var(--bg-surface)] px-3.5 text-xs font-semibold text-[var(--text-primary)] hover:bg-[var(--bg-subtle)] disabled:opacity-60"
          >
            <ImageUp className="h-4 w-4 text-[#0D9488]" aria-hidden="true" />
            <span>
              {decodingImage
                ? bi('Reading QR...', 'កំពុងអាន QR...', lang)
                : bi('Upload / Paste Image', 'បង្ហោះរូប QR / Ctrl+V', lang)}
            </span>
          </button>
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

        {scanNotice && (
          <div className="km-label rounded-xl border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-800 dark:border-amber-800/60 dark:bg-amber-950/40 dark:text-amber-200">
            {scanNotice}
          </div>
        )}

        {/* USB Scanner / Seal Code / Ticket ID Input */}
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
            {bi(
              'QR Payload, 12-char Seal Code, or Ticket ID',
              'កូដ QR / កូដ Seal (១២ ខ្ទង់) / លេខសំបុត្រ',
              lang
            )}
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
                const t = v.trim();
                if (
                  (t.startsWith('GPL1|') && t.split('|').length === 8) ||
                  /^[0-9a-f]{12}$/i.test(t)
                ) {
                  runVerification(t);
                }
              }}
              placeholder={bi(
                'e.g. 6F22A7886055 or #PM-ZCQ5G9 or GPL1|...',
                'ឧ. 6F22A7886055 ឬ #PM-ZCQ5G9 ឬ GPL1|...',
                lang
              )}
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
                : result.status === 'ALREADY_CLAIMED' ||
                    result.status === 'VOIDED' ||
                    result.status === 'UNVERIFIED_EXTERNAL'
                  ? 'border-amber-300 bg-amber-50/85 text-amber-900 dark:border-amber-800 dark:bg-amber-950/40 dark:text-amber-200'
                  : 'border-rose-300 bg-rose-50/90 text-rose-900 dark:border-rose-800 dark:bg-rose-950/40 dark:text-rose-200'
            }`}
          >
            <div className="flex items-start gap-2.5">
              {result.status === 'AUTHENTIC' ? (
                <ShieldCheck className="h-5 w-5 shrink-0 text-emerald-600 dark:text-emerald-400" />
              ) : result.status === 'ALREADY_CLAIMED' ? (
                <BadgeCheck className="h-5 w-5 shrink-0 text-amber-600 dark:text-amber-400" />
              ) : result.status === 'EXPIRED' ? (
                <Clock className="h-5 w-5 shrink-0 text-rose-600 dark:text-rose-400" />
              ) : result.status === 'VOIDED' || result.status === 'UNVERIFIED_EXTERNAL' ? (
                <AlertTriangle className="h-5 w-5 shrink-0 text-amber-600 dark:text-amber-400" />
              ) : (
                <ShieldAlert className="h-5 w-5 shrink-0 text-rose-600 dark:text-rose-400" />
              )}
              <div className="min-w-0 flex-1">
                <div className="km-label text-sm font-bold">
                  {result.status === 'AUTHENTIC'
                    ? bi('VERIFIED AUTHENTIC · VALID TO CLAIM', 'វិក្កយបត្រត្រឹមត្រូវ ១០០% · មានសុពលភាព', lang)
                    : result.status === 'ALREADY_CLAIMED'
                      ? bi('ALREADY CLAIMED / PAID — DO NOT PAY AGAIN', 'បានបើករង្វាន់ / ទូទាត់រួចហើយ — ហាមសងម្តងទៀត!', lang)
                      : result.status === 'EXPIRED'
                        ? bi(
                            `EXPIRED (> ${result.claimWindowHours ?? 72}h) — INVALID TO CLAIM`,
                            `ផុតកំណត់ (> ${result.claimWindowHours ?? 72} ម៉ោង) — មិនអាចបើករង្វាន់បានទេ!`,
                            lang
                          )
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
                {result.status === 'ALREADY_CLAIMED' && result.matchedOrder?.settlementClearedAt && (
                  <p className="km-label lottery-digits mt-1 text-[11px] font-semibold">
                    {bi('Claimed at:', 'បានបើករង្វាន់នៅម៉ោង៖', lang)}{' '}
                    {formatDateFriendly(result.matchedOrder.settlementClearedAt.slice(0, 10), lang)},{' '}
                    {formatTimeShort(result.matchedOrder.settlementClearedAt, lang)}
                  </p>
                )}
              </div>
            </div>

            {result.matchedOrder && (() => {
              const ord = result.matchedOrder;
              const sessionCfg = SESSION_CONFIGS[ord.session];
              const groups = groupOrderLinesForReceipt(ord.lines);
              const customerShort = ord.buyerName.split('·')[0]?.trim() || ord.buyerName;
              return (
                <div className="rounded-xl border border-black/10 dark:border-white/10 bg-white dark:bg-slate-900/90 text-[var(--text-primary)] p-4 shadow-sm">
                  {/* Invoice-style Header */}
                  <div className="pb-2.5 border-b border-[var(--border-hairline)]">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span className="apple-display lottery-digits text-sm sm:text-base font-bold text-[var(--text-primary)]">
                          {bi('Invoice', 'វិក្កយបត្រ', lang)} #{ord.id} · {sessionCfg.windowTimeLabel}
                        </span>
                        {ord.version > 1 && (
                          <span className="status-badge status-badge--warning lottery-digits">
                            v{ord.version}
                          </span>
                        )}
                        {ord.status === 'VOIDED' && (
                          <span className="status-badge status-badge--danger lottery-digits">
                            {bi('VOIDED', 'បានលុប', lang)}
                          </span>
                        )}
                        {ord.settlementCleared && (
                          <span className="inline-flex items-center gap-1 rounded-full border border-amber-300 bg-amber-50 px-2 py-0.5 text-[10px] font-bold text-amber-800 dark:border-amber-700 dark:bg-amber-950/60 dark:text-amber-300">
                            <BadgeCheck className="h-3 w-3" aria-hidden="true" />
                            {bi('CLAIMED', 'បានបើករង្វាន់រួច', lang)}
                          </span>
                        )}
                        {!ord.settlementCleared && result.status === 'EXPIRED' && (
                          <span className="inline-flex items-center gap-1 rounded-full border border-rose-300 bg-rose-50 px-2 py-0.5 text-[10px] font-bold text-rose-700 dark:border-rose-700 dark:bg-rose-950/60 dark:text-rose-300">
                            <Clock className="h-3 w-3" aria-hidden="true" />
                            {bi('EXPIRED', 'ផុតកំណត់', lang)}
                          </span>
                        )}
                      </div>
                    </div>
                    <p className="mt-0.5 text-xs text-[var(--text-muted)] km-label">
                      {customerShort} · {formatDateFriendly(ord.date, lang)},{' '}
                      {formatTimeShort(ord.createdAt, lang)}
                    </p>
                  </div>

                  {/* Invoice-style Post & Lo Grouped Lines */}
                  <div className="max-h-[38vh] overflow-y-auto divide-y divide-[var(--border-hairline)] py-1.5 pr-1">
                    {groups.map((group) => (
                      <div key={group.key} className="py-2 first:pt-1 last:pb-1">
                        <div className="mb-1">
                          <span className="km-label lottery-digits text-xs sm:text-sm font-bold tracking-wide text-[var(--text-secondary)] dark:text-[#C9A86A]">
                            {group.headerLabel}
                          </span>
                        </div>
                        <div className="space-y-0.5">
                          {group.lines.map((line) => (
                            <div
                              key={line.id}
                              className="flex items-baseline justify-between gap-3 py-0.5"
                            >
                              <div className="lottery-digits text-[17px] sm:text-[19px] leading-snug font-bold text-[var(--text-primary)]">
                                <span>{line.normalizedCode}</span>
                                <span className="mx-1.5 font-semibold text-[var(--text-muted)]">-</span>
                                <span>{formatReceiptUnitRate(line)}</span>
                              </div>
                              <span className="text-right lottery-digits text-[17px] sm:text-[19px] font-bold text-[var(--text-primary)] whitespace-nowrap">
                                {formatKHR(line.lineGrossKHR)}
                              </span>
                            </div>
                          ))}
                        </div>
                      </div>
                    ))}
                  </div>

                  {/* Invoice-style Total Footer */}
                  <div className="mt-1.5 border-t border-[var(--border-hairline)] pt-2.5 space-y-1.5">
                    {ord.discountPercent > 0 && (
                      <div className="space-y-0.5 text-xs text-[var(--text-muted)] lottery-digits">
                        <div className="flex justify-between">
                          <span className="km-label">{bi('Gross', 'សរុបដើម', lang)}</span>
                          <span className="font-medium text-[var(--text-primary)]">
                            {formatKHR(ord.grossTotalKHR)}
                          </span>
                        </div>
                        <div className="flex justify-between text-[var(--status-success-fg)]">
                          <span className="km-label">
                            {bi('Discount', 'កាត់ទឹក', lang)} ({ord.discountPercent}%)
                          </span>
                          <span className="font-medium">-{formatKHR(ord.discountAmountKHR)}</span>
                        </div>
                      </div>
                    )}

                    <div className="flex flex-wrap items-center justify-between gap-2 pt-0.5">
                      <div className="flex items-center gap-2">
                        <span className="km-label text-xs font-semibold uppercase tracking-wider text-[var(--text-muted)]">
                          {bi('Total', 'សរុប', lang)}
                        </span>
                        <span
                          className={`status-badge lottery-digits ${
                            ord.status === 'VOIDED'
                              ? 'status-badge--danger'
                              : ord.paymentMode === 'CASH'
                                ? 'status-badge--success'
                                : 'status-badge--warning'
                          }`}
                        >
                          {ord.status === 'VOIDED'
                            ? bi('VOIDED', 'បានលុប', lang)
                            : ord.paymentMode === 'CASH'
                              ? bi('PAID · CASH', 'បង់រួច · សាច់ប្រាក់', lang)
                              : bi('CREDIT', 'ជំពាក់', lang)}
                        </span>
                      </div>
                      <div className="ml-auto text-right lottery-digits whitespace-nowrap">
                        <div className="text-xl font-bold text-[var(--text-primary)] leading-tight">
                          {formatKHR(ord.netTotalKHR)}
                        </div>
                        <div className="text-xs font-medium text-[var(--text-muted)]">
                          ({formatUSD(ord.netTotalKHR, exchangeRate)})
                        </div>
                      </div>
                    </div>

                    <div className="pt-2 border-t border-dashed border-[var(--border-hairline)] flex flex-wrap items-center justify-between gap-2">
                      {result.parsed?.sealCode ? (
                        <span className="inline-flex items-center gap-1.5 text-[11px] font-semibold text-emerald-700 dark:text-emerald-400">
                          <CheckCircle2 className="h-3.5 w-3.5" aria-hidden="true" />
                          <span className="lottery-digits">Seal: {result.parsed.sealCode}</span>
                        </span>
                      ) : (
                        <span />
                      )}
                      <div className="flex flex-wrap items-center gap-2">
                        {result.status === 'AUTHENTIC' && onMarkInvoiceClaimed && (
                          <button
                            type="button"
                            onClick={() => onMarkInvoiceClaimed(ord.id)}
                            className="apple-btn-press km-label inline-flex items-center gap-1.5 rounded-lg bg-[#0D9488] px-3 py-1.5 text-[11px] font-semibold text-white hover:bg-[#0F766E]"
                          >
                            <BadgeCheck className="h-3.5 w-3.5" aria-hidden="true" />
                            <span>{bi('Mark Claimed / Paid', 'បញ្ជាក់បានបើករង្វាន់រួច', lang)}</span>
                          </button>
                        )}
                        {result.status === 'ALREADY_CLAIMED' && onUnmarkInvoiceClaimed && (
                          <button
                            type="button"
                            onClick={() => onUnmarkInvoiceClaimed(ord.id)}
                            className="apple-btn-press km-label inline-flex items-center gap-1.5 rounded-lg border border-rose-200 dark:border-rose-800/60 bg-rose-50 dark:bg-rose-950/40 px-3 py-1.5 text-[11px] font-semibold text-rose-700 dark:text-rose-300 hover:bg-rose-100/80"
                          >
                            <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
                            <span>{bi('Undo Claimed', 'ដកការបើករង្វាន់វិញ', lang)}</span>
                          </button>
                        )}
                        {onOpenOrderInvoice && (
                          <button
                            type="button"
                            onClick={() => {
                              onClose();
                              onOpenOrderInvoice(ord);
                            }}
                            className="apple-btn-press km-label inline-flex items-center gap-1.5 rounded-lg bg-[#2563EB] px-3 py-1.5 text-[11px] font-semibold text-white hover:bg-[#1D4ED8]"
                          >
                            <Receipt className="h-3.5 w-3.5" aria-hidden="true" />
                            <span>{bi('Open Official Invoice', 'បើកវិក្កយបត្រផ្លូវការ', lang)}</span>
                          </button>
                        )}
                      </div>
                    </div>
                  </div>
                </div>
              );
            })()}

            {result.parsed && !result.matchedOrder && (
              <div className="lottery-digits text-[11px] opacity-80">
                #{result.parsed.orderId} · {result.parsed.date} · Seal: {result.parsed.sealCode}
              </div>
            )}

            {result.status === 'AUTHENTIC' && result.parsed?.sealCode && !result.matchedOrder && (
              <div className="flex items-center gap-1.5 text-[11px] font-semibold">
                <CheckCircle2 className="h-3.5 w-3.5" aria-hidden="true" />
                <span className="lottery-digits">Seal: {result.parsed.sealCode}</span>
              </div>
            )}
          </div>
        )}
      </div>
    </AccessibleModal>
  );
};
