import { Link, useNavigate } from 'react-router-dom';
import { BrainCircuit, Play, LogIn, LogOut, ArrowRight } from 'lucide-react';
import { useAppStore } from '../store/index.js';
import { SylvaHero } from '../shaders/landing-pages/LandingPages.tsx';

/**
 * Public welcome page.
 *
 * The living world below is the exact ThreeUI <SylvaHero /> (variant
 * "living-green", byte-exact authored page, only the configured
 * typography props applied on top). DocuMind's own bar sits above it —
 * the authored page itself is never rewritten.
 *
 * The page always loads, even when signed in — it never redirects to
 * the dashboard on its own. Signed-in visitors get "Open dashboard"
 * and "Sign out" in the bar instead of the sign-in buttons.
 */
export default function WelcomePage() {
  const { user, demoLogin, authLoading, logout } = useAppStore();
  const navigate = useNavigate();

  const handleDemo = async () => {
    const ok = await demoLogin();
    if (ok) navigate('/dashboard', { replace: true });
  };

  const handleSignOut = async () => {
    await logout();
  };

  return (
    <div className="h-dvh flex flex-col bg-[#080808]">
      {/* DocuMind's own bar — outside the authored hero frame. */}
      <header className="shrink-0 h-14 px-4 sm:px-6 flex items-center justify-between gap-3 bg-[#080808]/90 border-b border-white/10 relative z-10">
        <div className="flex items-center gap-2.5 min-w-0">
          <div className="w-8 h-8 rounded-lg bg-gradient-to-br from-red-600 via-rose-600 to-black flex items-center justify-center text-white shrink-0">
            <BrainCircuit className="w-5 h-5" />
          </div>
          <div className="min-w-0">
            <p className="text-sm font-bold text-white leading-tight truncate">DocuMind AI</p>
            <p className="text-[11px] text-zinc-400 leading-tight truncate hidden sm:block">
              Agentic AI &amp; Automation for your PDFs
            </p>
          </div>
        </div>
        <div className="flex items-center gap-2 shrink-0">
          {user ? (
            <>
              <span className="text-xs sm:text-sm text-zinc-300 hidden sm:block">
                Signed in as {user.name || user.email}
              </span>
              <Link
                to="/dashboard"
                className="px-3.5 py-2 rounded-xl bg-white text-zinc-900 text-xs sm:text-sm font-medium flex items-center gap-1.5"
              >
                Open dashboard
                <ArrowRight className="w-4 h-4" />
              </Link>
              <button
                type="button"
                onClick={handleSignOut}
                className="px-3.5 py-2 rounded-xl border border-white/20 text-white text-xs sm:text-sm font-medium flex items-center gap-1.5 hover:bg-white/10"
              >
                <LogOut className="w-4 h-4" />
                Sign out
              </button>
            </>
          ) : (
            <>
              <button
                type="button"
                onClick={handleDemo}
                disabled={authLoading}
                className="px-3.5 py-2 rounded-xl bg-white text-zinc-900 text-xs sm:text-sm font-medium flex items-center gap-1.5 disabled:opacity-60"
              >
                <Play className="w-4 h-4" />
                Try the demo
              </button>
              <Link
                to="/login"
                className="px-3.5 py-2 rounded-xl border border-white/20 text-white text-xs sm:text-sm font-medium flex items-center gap-1.5 hover:bg-white/10"
              >
                <LogIn className="w-4 h-4" />
                Sign in
              </Link>
            </>
          )}
        </div>
      </header>

      {/* ThreeUI SylvaHero, living-green world with DocuMind AI's own words. */}
      <div className="flex-1 min-h-0">
        <SylvaHero
          variant="documind"
          headingFont="lexend"
          bodyFont="lexend"
          headingWeight="300"
          bodyWeight="300"
          primaryColor="#ffffff"
          headingSize={63}
          bodySize={16.5}
          headingLetterSpacing={-0.006}
        />
      </div>
    </div>
  );
}
