import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Play, Loader2, Sparkles } from 'lucide-react';
import { useAppStore } from '../../store/index.js';

/**
 * The one-tap demo entry — the most prominent CTA in the app.
 * Signs into the shared viva/demo account (everything unlocked, no
 * sign-up) and lands straight on the dashboard. Shows its own loading
 * state (separate from the sign-in form) and a friendly toast if the
 * demo cannot be reached, so the button never feels dead.
 *
 * variant: "hero" (big, landing overlay) | "card" (full-width, auth
 * pages) | "header" (compact, welcome bar)
 */
export default function DemoButton({ variant = 'card', className = '' }) {
  const demoLogin = useAppStore((s) => s.demoLogin);
  const pushToast = useAppStore((s) => s.pushToast);
  const [busy, setBusy] = useState(false);
  const navigate = useNavigate();

  const handleDemo = async () => {
    if (busy) return;
    setBusy(true);
    try {
      const ok = await demoLogin();
      if (ok) {
        pushToast('success', "You're in — demo account, everything unlocked. Upload a PDF or open one that's already here.");
        navigate('/dashboard', { replace: true });
      } else {
        const reason = useAppStore.getState().authError;
        pushToast(
          'error',
          reason
            ? `The demo could not start: ${reason} Please try again in a moment.`
            : 'The demo could not start just now. Please try again in a moment.'
        );
      }
    } finally {
      setBusy(false);
    }
  };

  const sizes = {
    hero: 'px-7 py-3.5 text-base sm:text-lg rounded-2xl gap-2.5 whitespace-nowrap',
    card: 'w-full px-5 py-3 text-sm rounded-xl gap-2 whitespace-nowrap',
    header: 'px-4 py-2 text-xs sm:text-sm rounded-xl gap-1.5',
  };

  return (
    <button
      type="button"
      onClick={handleDemo}
      disabled={busy}
      aria-busy={busy}
      className={`demo-cta inline-flex items-center justify-center font-bold text-white ${sizes[variant] || sizes.card} ${className}`}
    >
      {busy ? (
        <Loader2 className={variant === 'hero' ? 'w-5 h-5 animate-spin' : 'w-4 h-4 animate-spin'} />
      ) : (
        <Play className={variant === 'hero' ? 'w-5 h-5 fill-current' : 'w-4 h-4 fill-current'} />
      )}
      {busy
        ? 'Opening your demo…'
        : variant === 'header'
          ? 'Try the demo — free'
          : 'Try the demo — everything unlocked'}
      {!busy && variant !== 'header' && <Sparkles className="w-4 h-4 opacity-90" />}
    </button>
  );
}
