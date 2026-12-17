/**
 * store/index.js — Central Zustand Store for DocuMind AI
 *
 * Manages:
 *   - Theme (dark/light)
 *   - Auth (user, token, login, register, logout, fetchMe)
 *   - Documents (list, upload, index, delete, selectedDocumentId)
 *   - Agent Runs (history, activeRun, runWorkflow)
 */

import { create } from 'zustand';
import { authApi, documentsApi, agentsApi, automationsApi, statsApi } from '../services/api.js';

const getInitialDarkMode = () => {
  const saved = localStorage.getItem('documind_theme');
  if (saved) return saved === 'dark';
  return true; // Default to sleek dark SaaS theme
};

const applyThemeClass = (isDark) => {
  if (typeof document !== 'undefined') {
    document.documentElement.classList.toggle('dark', isDark);
  }
};

const initialDark = getInitialDarkMode();
applyThemeClass(initialDark);

export const useAppStore = create((set, get) => ({
  // ─── Theme ──────────────────────────────────────────────────────────────────
  darkMode: initialDark,
  toggleTheme: () => {
    const next = !get().darkMode;
    localStorage.setItem('documind_theme', next ? 'dark' : 'light');
    applyThemeClass(next);
    set({ darkMode: next });
  },

  // ─── Toasts (tiny built-in feedback system) ─────────────────────────────────
  toasts: [],
  pushToast: (type, message) => {
    if (!message) return;
    const id = `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
    set((state) => ({ toasts: [...state.toasts.slice(-3), { id, type, message }] }));
    setTimeout(() => get().dismissToast(id), type === 'error' ? 6000 : 4000);
  },
  dismissToast: (id) =>
    set((state) => ({ toasts: state.toasts.filter((t) => t.id !== id) })),

  // ─── Auth ───────────────────────────────────────────────────────────────────
  user: null,
  token: localStorage.getItem('documind_token') || null,
  authInitialized: false,
  authLoading: false,
  authError: null,

  clearAuthError: () => set({ authError: null }),

  fetchMe: async () => {
    const token = localStorage.getItem('documind_token');
    if (!token) {
      set({ user: null, token: null, authInitialized: true });
      return;
    }
    set({ authLoading: true });
    try {
      const { user } = await authApi.me();
      set({ user, token, authLoading: false, authInitialized: true, authError: null });
    } catch {
      localStorage.removeItem('documind_token');
      set({ user: null, token: null, authLoading: false, authInitialized: true });
    }
  },

  login: async (email, password) => {
    set({ authLoading: true, authError: null });
    try {
      const { token, user } = await authApi.login({ email, password });
      localStorage.setItem('documind_token', token);
      set({ user, token, authLoading: false, authInitialized: true });
      return true;
    } catch (err) {
      set({ authLoading: false, authError: err.message });
      return false;
    }
  },

  demoLogin: async () => {
    set({ authLoading: true, authError: null });
    try {
      const { token, user } = await authApi.demo();
      localStorage.setItem('documind_token', token);
      set({ user, token, authLoading: false, authInitialized: true });
      return true;
    } catch (err) {
      set({ authLoading: false, authError: err.message });
      return false;
    }
  },

  googleLogin: async (idToken) => {
    set({ authLoading: true, authError: null });
    try {
      const { token, user } = await authApi.google(idToken);
      localStorage.setItem('documind_token', token);
      set({ user, token, authLoading: false, authInitialized: true });
      return true;
    } catch (err) {
      set({ authLoading: false, authError: err.message });
      return false;
    }
  },

  register: async (name, email, password, confirmPassword) => {
    set({ authLoading: true, authError: null });
    try {
      const { token, user } = await authApi.register({
        name,
        email,
        password,
        confirmPassword,
      });
      localStorage.setItem('documind_token', token);
      set({ user, token, authLoading: false, authInitialized: true });
      return true;
    } catch (err) {
      set({ authLoading: false, authError: err.message });
      return false;
    }
  },

  logout: async () => {
    try {
      await authApi.logout();
    } catch {
      // Ignore network errors on logout
    }
    localStorage.removeItem('documind_token');
    set({
      user: null,
      token: null,
      documents: [],
      selectedDocumentId: null,
      runs: [],
      activeRun: null,
    });
  },

  // ─── Documents ──────────────────────────────────────────────────────────────
  documents: [],
  selectedDocumentId: null,
  docsLoading: false,
  docsError: null,

  setSelectedDocumentId: (id) => set({ selectedDocumentId: id }),

  fetchDocuments: async () => {
    // No token yet (e.g. session still verifying): do not fire an
    // unauthenticated request that would paint a red auth error on the page.
    if (!localStorage.getItem('documind_token')) return;
    set({ docsLoading: true, docsError: null });
    try {
      const { documents: serverDocs } = await documentsApi.list({ limit: 50 });
      // A just-uploaded PDF can be missing from this list for a few
      // seconds (a different serverless instance may answer before the
      // upload has been saved to shared storage). Keep any document we
      // uploaded in the last 2 minutes so it never vanishes from the
      // dropdowns right after uploading.
      const nowMs = Date.now();
      const freshLocal = get().documents.filter(
        (d) => d._justUploadedAt && nowMs - d._justUploadedAt < 120_000 && !serverDocs.some((s) => s._id === d._id)
      );
      const documents = [...freshLocal, ...serverDocs];
      const currentSelected = get().selectedDocumentId;
      const stillExists = documents.some((d) => d._id === currentSelected);
      set({
        documents,
        docsLoading: false,
        selectedDocumentId: stillExists ? currentSelected : documents[0]?._id || null,
      });
    } catch (err) {
      // A dead/expired session must send the user to the login page,
      // not leave them on a dashboard with a red auth error.
      if (/token|authenticated|no longer exists|log in/i.test(err.message || '')) {
        localStorage.removeItem('documind_token');
        set({ user: null, token: null, docsLoading: false, docsError: null });
        return;
      }
      set({ docsLoading: false, docsError: err.message });
    }
  },

  uploadDocuments: async (files) => {
    set({ docsLoading: true, docsError: null });
    try {
      let uploaded = [];
      if (files.length === 1) {
        const res = await documentsApi.uploadSingle(files[0]);
        if (res?.document) uploaded = [res.document];
      } else {
        const res = await documentsApi.uploadMultiple(files);
        uploaded = res?.documents || [];
      }
      // Put the new PDF(s) into the store immediately and select the
      // newest one, so every feature dropdown shows it right away —
      // no refresh, no re-login, even if the server list lags behind.
      if (uploaded.length) {
        const stamped = uploaded.map((d) => ({ ...d, _justUploadedAt: Date.now() }));
        const rest = get().documents.filter((d) => !stamped.some((u) => u._id === d._id));
        set({
          documents: [...stamped, ...rest],
          selectedDocumentId: stamped[0]._id,
          docsLoading: false,
        });
      }
      await get().fetchDocuments();
      // fetchDocuments keeps the current selection; re-assert the new
      // upload as active in case the server list did not include it yet.
      if (uploaded.length) set({ selectedDocumentId: uploaded[0]._id });
      get().pushToast('success', `Uploaded ${files.length} PDF${files.length > 1 ? 's' : ''} — ready to chat, quiz and summarise.`);
      return true;
    } catch (err) {
      set({ docsLoading: false, docsError: err.message });
      get().pushToast('error', err.message);
      return false;
    }
  },

  indexDocument: async (id) => {
    set({ docsError: null });
    try {
      const res = await documentsApi.index(id);
      await get().fetchDocuments();
      get().pushToast('success', 'PDF indexed — the agents can now search inside it.');
      return res;
    } catch (err) {
      set({ docsError: err.message });
      get().pushToast('error', err.message);
      throw err;
    }
  },

  deleteDocument: async (id) => {
    set({ docsError: null });
    try {
      await documentsApi.remove(id);
      const remaining = get().documents.filter((d) => d._id !== id);
      set({
        documents: remaining,
        selectedDocumentId:
          get().selectedDocumentId === id ? remaining[0]?._id || null : get().selectedDocumentId,
      });
      get().pushToast('success', 'Document deleted.');
      return true;
    } catch (err) {
      set({ docsError: err.message });
      get().pushToast('error', err.message);
      return false;
    }
  },

  // ─── Agent Workflows ────────────────────────────────────────────────────────
  runs: [],
  activeRun: null,
  agentRunning: false,
  agentError: null,

  fetchRuns: async (documentId = null) => {
    if (!localStorage.getItem('documind_token')) return;
    try {
      const params = documentId ? { documentId, limit: 30 } : { limit: 30 };
      const { runs } = await agentsApi.listRuns(params);
      set({ runs });
    } catch (err) {
      set({ agentError: err.message });
    }
  },

  runWorkflow: async (payload) => {
    set({ agentRunning: true, agentError: null });
    try {
      const runResult = await agentsApi.run(payload);
      set({ activeRun: runResult, agentRunning: false });
      await get().fetchRuns();
      get().pushToast('success', 'Agents finished — your result is ready below.');
      return runResult;
    } catch (err) {
      set({ agentRunning: false, agentError: err.message });
      get().pushToast('error', err.message);
      return null;
    }
  },

  setActiveRun: (run) => set({ activeRun: run }),

  // ─── Automation Workflows ───────────────────────────────────────────────────
  automationTemplates: [],
  automationRuns: [],
  activeAutomation: null,
  automationRunning: false,
  automationError: null,

  fetchAutomations: async () => {
    if (!localStorage.getItem('documind_token')) return;
    try {
      const { workflows, runs } = await automationsApi.list();
      set({ automationTemplates: workflows || [], automationRuns: runs || [] });
    } catch (err) {
      set({ automationError: err.message });
    }
  },

  runAutomation: async (payload) => {
    set({ automationRunning: true, automationError: null });
    try {
      const result = await automationsApi.run(payload);
      set({ activeAutomation: result, automationRunning: false });
      await get().fetchAutomations();
      get().pushToast('success', 'Automation finished — your study pack is ready below.');
      return result;
    } catch (err) {
      set({ automationRunning: false, automationError: err.message });
      get().pushToast('error', err.message);
      return null;
    }
  },

  setActiveAutomation: (run) => set({ activeAutomation: run }),

  // ─── Stats ──────────────────────────────────────────────────────────────────
  stats: null,

  fetchStats: async () => {
    if (!localStorage.getItem('documind_token')) return;
    try {
      const stats = await statsApi.get();
      set({ stats });
    } catch {
      // Stats are a nice-to-have; the dashboard still works without them.
    }
  },
}));
