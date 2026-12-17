import { CheckCircle2, AlertCircle, Info, X } from 'lucide-react';
import { useAppStore } from '../../store/index.js';

const ICONS = {
  success: <CheckCircle2 className="w-4.5 h-4.5 text-emerald-500 shrink-0" />,
  error: <AlertCircle className="w-4.5 h-4.5 text-rose-500 shrink-0" />,
  info: <Info className="w-4.5 h-4.5 text-sky-500 shrink-0" />,
};

/**
 * Tiny toast stack, rendered once in App so it works on every page —
 * including the welcome, login and register pages (demo failures).
 */
export default function Toasts() {
  const toasts = useAppStore((s) => s.toasts);
  const dismissToast = useAppStore((s) => s.dismissToast);

  if (toasts.length === 0) return null;

  return (
    <div
      className="fixed z-[100] bottom-4 inset-x-4 sm:inset-x-auto sm:right-5 sm:bottom-5 flex flex-col items-stretch sm:items-end gap-2 pointer-events-none"
      aria-live="polite"
    >
      {toasts.map((toast) => (
        <div
          key={toast.id}
          role={toast.type === 'error' ? 'alert' : 'status'}
          className="toast-in pointer-events-auto flex items-start gap-2.5 max-w-sm w-full sm:w-auto px-4 py-3 rounded-2xl bg-white dark:bg-zinc-900 border border-zinc-200 dark:border-zinc-700 shadow-xl shadow-black/20 text-sm text-zinc-800 dark:text-zinc-100"
        >
          {ICONS[toast.type] || ICONS.info}
          <span className="flex-1 leading-snug">{toast.message}</span>
          <button
            type="button"
            onClick={() => dismissToast(toast.id)}
            aria-label="Dismiss"
            className="text-zinc-400 hover:text-zinc-600 dark:hover:text-zinc-200 shrink-0"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      ))}
    </div>
  );
}
