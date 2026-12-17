import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Loader2 } from 'lucide-react';
import { useAppStore } from '../../store/index.js';
import firebaseConfig from '../../firebase-applet-config.json';

/**
 * "Sign in with Google" (Firebase Auth). Firebase is loaded lazily on
 * click so it never slows the first page load. The browser signs in
 * with Google, then our backend verifies the Firebase ID token and
 * issues the normal DocuMind session — personal records stay saved
 * under that person's own account.
 *
 * If this web address is not yet in Firebase's authorized domains,
 * Google refuses the popup; we show a plain message and the demo /
 * email sign-in right below keep working.
 */
export default function GoogleButton({ className = '' }) {
  const googleLogin = useAppStore((s) => s.googleLogin);
  const pushToast = useAppStore((s) => s.pushToast);
  const [busy, setBusy] = useState(false);
  const navigate = useNavigate();

  const handleGoogle = async () => {
    if (busy) return;
    setBusy(true);
    try {
      const [{ initializeApp, getApps }, { getAuth, GoogleAuthProvider, signInWithPopup }] =
        await Promise.all([import('firebase/app'), import('firebase/auth')]);
      const app = getApps()[0] || initializeApp(firebaseConfig);
      const auth = getAuth(app);
      const result = await signInWithPopup(auth, new GoogleAuthProvider());
      const idToken = await result.user.getIdToken();
      const ok = await googleLogin(idToken);
      if (ok) {
        pushToast('success', 'Signed in with Google — your documents are saved under your own account.');
        navigate('/dashboard', { replace: true });
      } else {
        const reason = useAppStore.getState().authError;
        pushToast('error', reason || 'Google sign-in did not complete. The demo and email sign-in below still work.');
      }
    } catch (err) {
      const code = err?.code || '';
      if (code === 'auth/popup-closed-by-user' || code === 'auth/cancelled-popup-request') {
        pushToast('error', 'Google sign-in was closed before finishing. The demo and email sign-in below still work.');
      } else if (code === 'auth/unauthorized-domain') {
        pushToast(
          'error',
          "Google sign-in isn't switched on for this web address yet. Use the demo or email sign-in below — everything still works."
        );
      } else if (code === 'auth/popup-blocked') {
        pushToast('error', 'Your browser blocked the Google popup. Allow popups for this site, or use the demo below.');
      } else {
        pushToast('error', 'Google sign-in could not start just now. The demo and email sign-in below still work.');
      }
    } finally {
      setBusy(false);
    }
  };

  return (
    <button
      type="button"
      onClick={handleGoogle}
      disabled={busy}
      aria-busy={busy}
      className={`inline-flex w-full items-center justify-center gap-2.5 rounded-xl border border-slate-200 bg-white px-5 py-3 text-sm font-semibold text-slate-700 shadow-sm transition hover:bg-slate-50 hover:shadow active:scale-[0.99] disabled:opacity-70 ${className}`}
    >
      {busy ? (
        <Loader2 className="h-4 w-4 animate-spin" />
      ) : (
        <svg className="h-4 w-4" viewBox="0 0 24 24" aria-hidden="true">
          <path fill="#4285F4" d="M23.5 12.3c0-.9-.1-1.5-.3-2.2H12v4.3h6.5c-.1 1.1-.8 2.7-2.4 3.8l3.7 2.9c2.2-2.1 3.7-5.1 3.7-8.8z" />
          <path fill="#34A853" d="M12 24c3.2 0 5.9-1.1 7.9-2.9l-3.7-2.9c-1 .7-2.4 1.2-4.2 1.2-3.2 0-5.9-2.1-6.8-5l-3.9 3C3.3 21.3 7.3 24 12 24z" />
          <path fill="#FBBC05" d="M5.2 14.4c-.2-.7-.4-1.5-.4-2.4s.1-1.7.4-2.4l-3.9-3C.5 8.2 0 10 0 12s.5 3.8 1.3 5.4l3.9-3z" />
          <path fill="#EA4335" d="M12 4.7c1.8 0 3 .8 3.7 1.4l3.3-3.2C17.9 1.1 15.2 0 12 0 7.3 0 3.3 2.7 1.3 6.6l3.9 3c.9-2.8 3.6-4.9 6.8-4.9z" />
        </svg>
      )}
      {busy ? 'Opening Google…' : 'Sign in with Google'}
    </button>
  );
}
