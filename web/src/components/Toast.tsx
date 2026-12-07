import React, { useEffect } from 'react';
import { AlertCircle, CheckCircle2, Info, X } from 'lucide-react';

export type ToastTone = 'info' | 'warning' | 'success' | 'error';

export interface ToastMessage {
  id: string;
  tone: ToastTone;
  text: string;
}

interface ToastContainerProps {
  toasts: ToastMessage[];
  onDismiss: (id: string) => void;
}

const TONE_STYLES: Record<ToastTone, string> = {
  info: 'bg-ink-900 text-paper-50 border-ink-900',
  warning: 'bg-amber-50 text-amber-950 border-amber-300',
  success: 'bg-emerald-50 text-emerald-950 border-emerald-300',
  error: 'bg-rose-50 text-rose-950 border-rose-300',
};

const ToastItem: React.FC<{ toast: ToastMessage; onDismiss: (id: string) => void }> = ({
  toast,
  onDismiss,
}) => {
  useEffect(() => {
    const timer = window.setTimeout(() => onDismiss(toast.id), 4200);
    return () => window.clearTimeout(timer);
  }, [toast.id, onDismiss]);

  const Icon =
    toast.tone === 'success'
      ? CheckCircle2
      : toast.tone === 'error' || toast.tone === 'warning'
        ? AlertCircle
        : Info;

  return (
    <div
      role="status"
      aria-live="polite"
      className={`pointer-events-auto flex items-start gap-2.5 max-w-md w-full sm:w-auto px-4 py-3 rounded-xl border shadow-float text-sm leading-snug animate-fade-up ${TONE_STYLES[toast.tone]}`}
    >
      <Icon className="w-4 h-4 shrink-0 mt-0.5" />
      <span className="flex-1 break-anywhere">{toast.text}</span>
      <button
        type="button"
        onClick={() => onDismiss(toast.id)}
        className="opacity-60 hover:opacity-100 transition-opacity p-0.5 -mr-1"
        aria-label="关闭提示"
      >
        <X className="w-3.5 h-3.5" />
      </button>
    </div>
  );
};

export const ToastContainer: React.FC<ToastContainerProps> = ({ toasts, onDismiss }) => {
  if (toasts.length === 0) return null;

  return (
    <div className="fixed top-16 sm:top-auto sm:bottom-6 left-1/2 -translate-x-1/2 z-[70] flex flex-col items-center gap-2 px-4 w-full max-w-lg pointer-events-none">
      {toasts.map((toast) => (
        <ToastItem key={toast.id} toast={toast} onDismiss={onDismiss} />
      ))}
    </div>
  );
};
