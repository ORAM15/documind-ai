import { Link } from 'react-router-dom';
import { BrainCircuit, LogIn, LogOut, ArrowRight, ChevronRight } from 'lucide-react';
import { useAppStore } from '../store/index.js';
import DemoButton from '../components/common/DemoButton.jsx';
import { SylvaHero } from '../shaders/landing-pages/LandingPages.tsx';

const AGENT_STRIP = [
  'Orchestrator',
  'Document Analysis',
  'Retrieval',
  'Research',
  'Answer Generation',
  'Summarisation',
  'Question Generation',
  'Report',
  'Verification',
];

/**
 * Public welcome page.
 *
 * The living world below is the exact ThreeUI <SylvaHero /> (variant
 * "documind", byte-exact authored page, only the configured
 * typography props applied on top). DocuMind's own bar and demo CTA
 * overlay sit above it — the authored page itself is never rewritten.
 *
 * The page always loads, even when signed in — it never redirects to
 * the dashboard on its own. Signed-in visitors get "Open dashboard"
 * and "Sign out" in the bar instead of the sign-in buttons.
 */
export default function WelcomePage() {
  const { user, logout } = useAppStore();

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
                className="demo-cta px-4 py-2 rounded-xl text-white text-xs sm:text-sm font-bold flex items-center gap-1.5"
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
              <DemoButton variant="header" />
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
      <div className="flex-1 min-h-0 relative">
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

        {/* Overlay UI only — the Sylva scene underneath is untouched.
            One unmissable tap into the fully-unlocked demo. */}
        <div className="absolute inset-x-0 bottom-0 z-10 flex flex-col items-center gap-3 px-4 pb-6 sm:pb-8 pointer-events-none">
          <div className="hidden md:flex items-center gap-1 flex-wrap justify-center max-w-4xl rounded-full whitespace-nowrap bg-black/45 backdrop-blur-md border border-white/15 px-4 py-2">
            {AGENT_STRIP.map((name, i) => (
              <span key={name} className="flex items-center gap-1 text-[10.5px] font-medium text-white/90">
                {name}
                {i < AGENT_STRIP.length - 1 && <ChevronRight className="w-3 h-3 text-rose-300" />}
              </span>
            ))}
          </div>
          <div className="pointer-events-auto page-enter">
            {user ? (
              <Link
                to="/dashboard"
                className="demo-cta inline-flex items-center justify-center gap-2.5 px-7 py-3.5 text-base sm:text-lg rounded-2xl font-bold text-white"
              >
                Open your dashboard
                <ArrowRight className="w-5 h-5" />
              </Link>
            ) : (
              <DemoButton variant="hero" />
            )}
          </div>
          <p className="text-[11px] sm:text-xs font-medium text-white/85 bg-black/40 backdrop-blur-md rounded-full px-3.5 py-1.5">
            {user
              ? 'Everything unlocked · Upload any PDF and try every feature'
              : 'No sign-up needed · Everything unlocked · Upload any PDF and try every feature'}
          </p>
        </div>
      </div>
    </div>
  );
}
