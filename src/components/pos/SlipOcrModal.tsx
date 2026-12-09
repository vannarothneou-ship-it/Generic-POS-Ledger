import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Camera,
  Check,
  ImageUp,
  KeyRound,
  Loader2,
  Plus,
  Replace,
  ScanText,
  Sparkles,
  X,
} from 'lucide-react';
import type { LanguageMode, OrderCurrency, PostId, SessionId } from '../../types/pos';
import { bi } from '../../utils/formatters';
import { parseShorthandBatch } from '../../utils/parser';
import {
  extractSlipShorthandFromImage,
  getSavedGeminiOcrKey,
  saveGeminiOcrKey,
  type SlipOcrEngine,
} from '../../utils/slipOcr';
import { AccessibleModal } from '../AccessibleModal';

interface SlipOcrModalProps {
  isOpen: boolean;
  onClose: () => void;
  lang: LanguageMode;
  selectedPosts: PostId[];
  inputCurrency: OrderCurrency;
  exchangeRate: number;
  selectedSession: SessionId;
  initialImageBlob?: Blob | null;
  onInsertShorthand: (text: string, mode: 'append' | 'replace') => void;
}

export const SlipOcrModal: React.FC<SlipOcrModalProps> = ({
  isOpen,
  onClose,
  lang,
  selectedPosts,
  inputCurrency,
  exchangeRate,
  selectedSession,
  initialImageBlob,
  onInsertShorthand,
}) => {
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);
  const [extractedText, setExtractedText] = useState('');
  const [isScanning, setIsScanning] = useState(false);
  const [progressPct, setProgressPct] = useState(0);
  const [progressLabel, setProgressLabel] = useState('');
  const [engineUsed, setEngineUsed] = useState<SlipOcrEngine | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [showKeyPanel, setShowKeyPanel] = useState(false);
  const [geminiKey, setGeminiKey] = useState<string>(() => getSavedGeminiOcrKey());
  const [keySavedToast, setKeySavedToast] = useState(false);

  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const cameraInputRef = useRef<HTMLInputElement | null>(null);
  const lastBlobRef = useRef<Blob | null>(null);

  const scanImageBlob = useCallback(
    async (blob: Blob) => {
      lastBlobRef.current = blob;
      setErrorMsg(null);
      setIsScanning(true);
      setProgressPct(10);
      setProgressLabel(bi('Preparing image...', 'កំពុងរៀបចំរូបភាព...', lang));

      setPreviewUrl((prev) => {
        if (prev) URL.revokeObjectURL(prev);
        return URL.createObjectURL(blob);
      });

      try {
        const res = await extractSlipShorthandFromImage(blob, {
          geminiApiKey: geminiKey,
          onProgress: (pct, label) => {
            setProgressPct(pct);
            setProgressLabel(label);
          },
        });
        setEngineUsed(res.engine);
        setExtractedText(res.shorthandText || res.rawText);
        if (!res.shorthandText && !res.rawText) {
          setErrorMsg(
            bi(
              'No numbers detected. Try a clearer photo or add a free Gemini AI Key for messy handwriting.',
              'រកមិនឃើញលេខក្នុងរូបភាពទេ។ សូមថតរូបឱ្យច្បាស់ជាងនេះ ឬបន្ថែម Gemini AI Key សម្រាប់អក្សរដៃ។',
              lang
            )
          );
        }
      } catch (err) {
        setErrorMsg(
          err instanceof Error
            ? err.message
            : bi('Failed to scan image.', 'មិនអាចស្កេនរូបភាពបានទេ។', lang)
        );
      } finally {
        setIsScanning(false);
      }
    },
    [geminiKey, lang]
  );

  // Trigger scan immediately if opened via Ctrl+V image paste on the POS textarea
  useEffect(() => {
    if (isOpen && initialImageBlob) {
      void scanImageBlob(initialImageBlob);
    }
  }, [isOpen, initialImageBlob, scanImageBlob]);

  // Clean up object URL when closing
  useEffect(() => {
    if (!isOpen) {
      setPreviewUrl((prev) => {
        if (prev) URL.revokeObjectURL(prev);
        return null;
      });
      setExtractedText('');
      setErrorMsg(null);
      setEngineUsed(null);
      setIsScanning(false);
      setProgressPct(0);
      lastBlobRef.current = null;
    }
  }, [isOpen]);

  // Allow Ctrl+V image paste anywhere inside the modal
  useEffect(() => {
    if (!isOpen) return;
    const onPaste = (e: ClipboardEvent) => {
      const items = e.clipboardData?.items;
      if (!items) return;
      for (let i = 0; i < items.length; i++) {
        if (items[i].type.startsWith('image/')) {
          const file = items[i].getAsFile();
          if (file) {
            e.preventDefault();
            void scanImageBlob(file);
            return;
          }
        }
      }
    };
    window.addEventListener('paste', onPaste);
    return () => window.removeEventListener('paste', onPaste);
  }, [isOpen, scanImageBlob]);

  const parsedPreview = useMemo(() => {
    if (!extractedText.trim()) return { lines: [], errors: [] };
    return parseShorthandBatch(
      extractedText,
      selectedPosts,
      inputCurrency,
      exchangeRate,
      { currency: inputCurrency, originalAmount: inputCurrency === 'KHR' ? 500 : 1 },
      'CHANNEL',
      selectedSession
    );
  }, [extractedText, selectedPosts, inputCurrency, exchangeRate, selectedSession]);

  if (!isOpen) return null;

  return (
    <AccessibleModal
      isOpen={isOpen}
      onClose={onClose}
      labelledBy="slip-ocr-modal-title"
      maxWidthClass="max-w-2xl"
    >
      <div className="p-5 space-y-4 text-[var(--text-primary)]">
        {/* Header */}
        <div className="flex items-start justify-between gap-3 border-b border-[var(--border-hairline)] pb-3">
          <div className="flex items-center gap-2.5">
            <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-blue-50 text-[#2563EB] dark:bg-blue-950/50 dark:text-blue-300">
              <ScanText className="h-5 w-5" aria-hidden="true" />
            </div>
            <div>
              <h2
                id="slip-ocr-modal-title"
                className="apple-display km-label text-base font-bold text-[var(--text-primary)]"
              >
                {bi('Smart Handwritten Slip Scanner (OCR)', 'ស្កេនក្រដាសលេខអក្សរដៃស្វ័យប្រវត្តិ (OCR)', lang)}
              </h2>
              <p className="km-label text-xs text-[var(--text-muted)]">
                {bi(
                  'Take a photo, upload an image, or press Ctrl+V to convert handwritten paper slips into POS shorthand.',
                  'ថតរូប បង្ហោះរូបភាព ឬចុច Ctrl+V ដើម្បីបម្លែងក្រដាសលេខអក្សរដៃចូលប្រអប់បញ្ចូលលេខដោយស្វ័យប្រវត្តិ។',
                  lang
                )}
              </p>
            </div>
          </div>

          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={() => setShowKeyPanel((v) => !v)}
              title={bi(
                'Configure optional Gemini AI Vision Key for best handwriting accuracy',
                'កំណត់ Gemini AI Key (ស្រេចចិត្ត) ដើម្បីអានអក្សរដៃកាន់តែច្បាស់',
                lang
              )}
              className={`apple-btn-press km-label inline-flex h-8 items-center gap-1 rounded-lg border px-2.5 text-[11px] font-semibold ${
                geminiKey.trim()
                  ? 'border-emerald-300 bg-emerald-50 text-emerald-700 dark:border-emerald-800 dark:bg-emerald-950/40 dark:text-emerald-300'
                  : 'border-[var(--border-hairline)] bg-[var(--bg-subtle)] text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
              }`}
            >
              <Sparkles className="h-3.5 w-3.5" aria-hidden="true" />
              <span>{geminiKey.trim() ? 'AI ON' : 'AI Key'}</span>
            </button>
            <button
              type="button"
              onClick={onClose}
              aria-label={bi('Close scanner', 'បិទ', lang)}
              className="apple-btn-press inline-flex h-8 w-8 items-center justify-center rounded-lg border border-[var(--border-hairline)] text-[var(--text-secondary)] hover:bg-[var(--bg-subtle)]"
            >
              <X className="h-4 w-4" aria-hidden="true" />
            </button>
          </div>
        </div>

        {/* Optional Gemini AI Key Drawer (for messy handwriting) */}
        {showKeyPanel && (
          <div className="rounded-xl border border-blue-200 dark:border-blue-800/60 bg-blue-50/50 dark:bg-blue-950/30 p-3 space-y-2">
            <div className="flex items-center gap-1.5 text-xs font-semibold text-blue-900 dark:text-blue-200 km-label">
              <KeyRound className="h-3.5 w-3.5" aria-hidden="true" />
              <span>
                {bi(
                  'Optional Gemini API Key (Best for Messy Handwriting — Offline OCR works without a key)',
                  'Gemini API Key (ស្រេចចិត្ត — ជួយអានអក្សរដៃពិបាកមើលបាន ៩៨% · បើមិនដាក់ ប្រព័ន្ធប្រើ Offline OCR)',
                  lang
                )}
              </span>
            </div>
            <div className="flex gap-2">
              <input
                type="password"
                value={geminiKey}
                onChange={(e) => setGeminiKey(e.target.value)}
                placeholder="AIzaSy..."
                className="h-9 flex-1 rounded-lg border border-slate-200 dark:border-[var(--border-hairline)] bg-white dark:bg-[var(--bg-surface)] px-3 text-xs font-mono"
              />
              <button
                type="button"
                onClick={() => {
                  saveGeminiOcrKey(geminiKey);
                  setKeySavedToast(true);
                  window.setTimeout(() => setKeySavedToast(false), 1800);
                  if (lastBlobRef.current) {
                    void scanImageBlob(lastBlobRef.current);
                  }
                }}
                className="apple-btn-press km-label h-9 rounded-lg bg-[#2563EB] px-3 text-xs font-semibold text-white hover:bg-[#1D4ED8]"
              >
                {keySavedToast ? (
                  <span className="inline-flex items-center gap-1">
                    <Check className="h-3.5 w-3.5" /> {bi('Saved', 'បានរក្សាទុក', lang)}
                  </span>
                ) : (
                  bi('Save & Rescan', 'រក្សាទុក', lang)
                )}
              </button>
            </div>
          </div>
        )}

        {/* Capture / Upload / Ctrl+V Bar */}
        <div className="flex flex-wrap items-center gap-2">
          <input
            ref={cameraInputRef}
            type="file"
            accept="image/*"
            capture="environment"
            className="hidden"
            onChange={(e) => {
              const f = e.target.files?.[0];
              e.target.value = '';
              if (f) void scanImageBlob(f);
            }}
          />
          <button
            type="button"
            disabled={isScanning}
            onClick={() => cameraInputRef.current?.click()}
            className="apple-btn-press km-label inline-flex h-10 items-center gap-2 rounded-xl bg-[#2563EB] px-4 text-xs font-semibold text-white hover:bg-[#1D4ED8] disabled:opacity-60"
          >
            <Camera className="h-4 w-4" aria-hidden="true" />
            <span>{bi('Take Photo', 'ថតរូបក្រដាសលេខ', lang)}</span>
          </button>

          <input
            ref={fileInputRef}
            type="file"
            accept="image/*"
            className="hidden"
            onChange={(e) => {
              const f = e.target.files?.[0];
              e.target.value = '';
              if (f) void scanImageBlob(f);
            }}
          />
          <button
            type="button"
            disabled={isScanning}
            onClick={() => fileInputRef.current?.click()}
            className="apple-btn-press km-label inline-flex h-10 items-center gap-2 rounded-xl border border-[var(--border-strong)] bg-[var(--bg-surface)] px-4 text-xs font-semibold text-[var(--text-primary)] hover:bg-[var(--bg-subtle)] disabled:opacity-60"
          >
            <ImageUp className="h-4 w-4 text-[#0D9488]" aria-hidden="true" />
            <span>{bi('Upload / Ctrl+V', 'បង្ហោះរូប / Ctrl+V', lang)}</span>
          </button>

          {engineUsed && !isScanning && (
            <span className="ml-auto rounded-full border border-slate-200 dark:border-[var(--border-hairline)] bg-slate-50 dark:bg-[var(--bg-subtle)] px-2.5 py-1 text-[11px] font-semibold text-slate-600 dark:text-slate-300">
              {engineUsed === 'gemini-vision' ? '✨ AI Vision (Gemini)' : '⚡ Offline OCR'}
            </span>
          )}
        </div>

        {/* Progress Bar */}
        {isScanning && (
          <div className="rounded-xl border border-blue-200 bg-blue-50/70 dark:border-blue-800/60 dark:bg-blue-950/30 p-3 space-y-2">
            <div className="flex items-center justify-between text-xs font-semibold text-blue-800 dark:text-blue-200">
              <span className="inline-flex items-center gap-2 km-label">
                <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                {progressLabel || bi('Scanning slip...', 'កំពុងស្កេនលេខ...', lang)}
              </span>
              <span className="lottery-digits">{progressPct}%</span>
            </div>
            <div className="h-1.5 w-full overflow-hidden rounded-full bg-blue-200/70 dark:bg-blue-900">
              <div
                className="h-full rounded-full bg-[#2563EB] transition-all duration-200"
                style={{ width: `${Math.max(8, progressPct)}%` }}
              />
            </div>
          </div>
        )}

        {errorMsg && (
          <div className="km-label rounded-xl border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-800 dark:border-amber-800/60 dark:bg-amber-950/40 dark:text-amber-200">
            {errorMsg}
          </div>
        )}

        {/* Side-by-side Image Preview + Editable Extracted Shorthand */}
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <div className="flex flex-col rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-subtle)] p-2.5 min-h-[220px]">
            <span className="km-label mb-1.5 text-[11px] font-semibold text-[var(--text-muted)]">
              {bi('Slip Photo', 'រូបភាពក្រដាសលេខ', lang)}
            </span>
            {previewUrl ? (
              <img
                src={previewUrl}
                alt={bi('Uploaded slip preview', 'រូបភាពក្រដាសលេខ', lang)}
                className="max-h-64 w-full rounded-lg object-contain bg-white"
              />
            ) : (
              <div className="km-label flex flex-1 flex-col items-center justify-center gap-1.5 text-center text-xs text-[var(--text-muted)] p-4">
                <ScanText className="h-8 w-8 opacity-35" aria-hidden="true" />
                <span>
                  {bi(
                    'Paste a photo (Ctrl+V) or upload a handwritten slip to preview here.',
                    'ចុច Ctrl+V ឬបង្ហោះរូបក្រដាសលេខអក្សរដៃនៅទីនេះ។',
                    lang
                  )}
                </span>
              </div>
            )}
          </div>

          <div className="flex flex-col rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-2.5 min-h-[220px]">
            <div className="mb-1.5 flex items-center justify-between gap-2">
              <span className="km-label text-[11px] font-semibold text-[var(--text-muted)]">
                {bi('Extracted Shorthand (Editable)', 'លេខដែលស្កេនបាន (អាចកែសម្រួល)', lang)}
              </span>
              {extractedText.trim() && (
                <span className="lottery-digits rounded-full bg-emerald-50 dark:bg-emerald-950/40 px-2 py-0.5 text-[10px] font-bold text-emerald-700 dark:text-emerald-300">
                  {parsedPreview.lines.length} {bi('valid', 'ជួរត្រឹមត្រូវ', lang)}
                </span>
              )}
            </div>
            <textarea
              rows={7}
              value={extractedText}
              onChange={(e) => setExtractedText(e.target.value)}
              placeholder={`213x100B\n11-500A\n68-2000 lo`}
              className="lottery-digits flex-1 w-full rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-subtle)] p-2.5 text-base font-bold text-[var(--text-primary)] focus:border-[#2563EB] focus:outline-none"
            />
          </div>
        </div>

        {/* Footer Insert Buttons */}
        <div className="flex flex-wrap items-center justify-end gap-2 border-t border-[var(--border-hairline)] pt-3">
          <button
            type="button"
            onClick={onClose}
            className="apple-btn-press km-label h-10 rounded-xl border border-[var(--border-hairline)] px-4 text-xs font-semibold text-[var(--text-secondary)] hover:bg-[var(--bg-subtle)]"
          >
            {bi('Cancel', 'បោះបង់', lang)}
          </button>
          <button
            type="button"
            disabled={!extractedText.trim() || isScanning}
            onClick={() => {
              onInsertShorthand(extractedText.trim(), 'append');
              onClose();
            }}
            className="apple-btn-press km-label inline-flex h-10 items-center gap-1.5 rounded-xl bg-[#0D9488] px-4 text-xs font-semibold text-white hover:bg-[#0F766E] disabled:opacity-45"
          >
            <Plus className="h-4 w-4" aria-hidden="true" />
            <span>{bi('Append to Batch', 'បន្ថែមចូលប្រអប់', lang)}</span>
          </button>
          <button
            type="button"
            disabled={!extractedText.trim() || isScanning}
            onClick={() => {
              onInsertShorthand(extractedText.trim(), 'replace');
              onClose();
            }}
            className="apple-btn-press km-label inline-flex h-10 items-center gap-1.5 rounded-xl bg-[#2563EB] px-4 text-xs font-semibold text-white hover:bg-[#1D4ED8] disabled:opacity-45"
          >
            <Replace className="h-4 w-4" aria-hidden="true" />
            <span>{bi('Replace Batch', 'ជំនួសទាំងអស់', lang)}</span>
          </button>
        </div>
      </div>
    </AccessibleModal>
  );
};
