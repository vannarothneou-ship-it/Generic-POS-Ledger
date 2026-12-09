import React, { useEffect, useState } from 'react';
import { AlertTriangle, CheckCircle2, Info, X } from 'lucide-react';

export type ToastTone = 'success' | 'info' | 'warning' | 'error';

export interface AppToastItem {
  id: string;
  message: string;
  tone: ToastTone;
}

type ToastListener = (toast: AppToastItem) => void;
const toastListeners = new Set<ToastListener>();

/**
 * Emits a non-blocking, GPU-animated toast notification from anywhere in the app.
 */
export function emitAppToast(message: string, tone: ToastTone = 'info'): void {
  const id = `toast_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
  const item: AppToastItem = { id, message, tone };
  toastListeners.forEach((listener) => listener(item));
}

export const ToastHost: React.FC = () => {
  const [toasts, setToasts] = useState<AppToastItem[]>([]);

  useEffect(() => {
    const onToast: ToastListener = (item) => {
      setToasts((prev) => [...prev.slice(-2), item]);
      window.setTimeout(() => {
        setToasts((prev) => prev.filter((t) => t.id !== item.id));
      }, 3600);
    };
    toastListeners.add(onToast);
    return () => {
      toastListeners.delete(onToast);
    };
  }, []);

  if (toasts.length === 0) return null;

  return (
    <div
      aria-live="polite"
      aria-atomic="false"
      className="no-print pointer-events-none fixed bottom-20 right-4 md:bottom-5 md:right-5 z-[60] flex flex-col items-end gap-2 max-w-[92vw] sm:max-w-sm"
    >
      {toasts.map((toast) => {
        const toneClass =
          toast.tone === 'success'
            ? 'border-emerald-200 bg-emerald-50/95 text-emerald-900 dark:border-emerald-800 dark:bg-emerald-950/90 dark:text-emerald-100'
            : toast.tone === 'warning'
              ? 'border-amber-200 bg-amber-50/95 text-amber-900 dark:border-amber-800 dark:bg-amber-950/90 dark:text-amber-100'
              : toast.tone === 'error'
                ? 'border-rose-200 bg-rose-50/95 text-rose-900 dark:border-rose-800 dark:bg-rose-950/90 dark:text-rose-100'
                : 'border-slate-200 bg-white/95 text-slate-900 dark:border-slate-700 dark:bg-slate-900/95 dark:text-slate-100';

        return (
          <div
            key={toast.id}
            role="status"
            className={`motion-toast-enter pointer-events-auto flex items-center gap-2.5 rounded-xl border px-3.5 py-2.5 text-xs font-semibold shadow-lg backdrop-blur-md ${toneClass}`}
          >
            {toast.tone === 'success' ? (
              <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-600 dark:text-emerald-400" aria-hidden="true" />
            ) : toast.tone === 'warning' || toast.tone === 'error' ? (
              <AlertTriangle className="h-4 w-4 shrink-0 text-amber-600 dark:text-amber-400" aria-hidden="true" />
            ) : (
              <Info className="h-4 w-4 shrink-0 text-[#2563EB] dark:text-blue-400" aria-hidden="true" />
            )}
            <span className="km-label leading-snug">{toast.message}</span>
            <button
              type="button"
              onClick={() => setToasts((prev) => prev.filter((t) => t.id !== toast.id))}
              aria-label="Dismiss notification"
              className="ml-1 inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-md opacity-60 hover:opacity-100"
            >
              <X className="h-3.5 w-3.5" aria-hidden="true" />
            </button>
          </div>
        );
      })}
    </div>
  );
};
