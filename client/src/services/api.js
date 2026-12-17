/**
 * api.js — Configured Axios client and typed endpoint helpers.
 *
 * Uses Vite proxy (`/api` -> `http://localhost:5000/api`) in dev,
 * or `VITE_API_URL` if configured. Sends HttpOnly cookies AND Bearer token.
 */

import axios from 'axios';

const api = axios.create({
  baseURL: import.meta.env.VITE_API_URL || '/api',
  withCredentials: true,
  headers: { 'Content-Type': 'application/json' },
});

api.interceptors.request.use((config) => {
  const token = localStorage.getItem('documind_token');
  if (token) {
    config.headers.Authorization = `Bearer ${token}`;
  }
  return config;
});

api.interceptors.response.use(
  (response) => response,
  (error) => {
    // Only a failed session check (/auth/me) means "logged out". A 401 from
    // any other endpoint must NOT delete the token — that is what used to
    // turn one failed request into a logged-out dashboard with a red error.
    const url = error.config?.url || '';
    if (error.response?.status === 401 && url.includes('/auth/me')) {
      localStorage.removeItem('documind_token');
    }
    // Backend message text always wins; only translate raw network
    // failures ("Network Error", timeouts) into plain, friendly words.
    const backendMessage = error.response?.data?.message || error.response?.data?.error;
    const message =
      backendMessage ||
      (error.code === 'ECONNABORTED'
        ? 'That took too long — the server may be waking up. Please try again.'
        : !error.response
          ? "Can't reach the DocuMind server right now. Check your connection and try again in a moment."
          : error.message || 'Something went wrong. Please try again.');
    return Promise.reject(new Error(message));
  }
);

// ─── Auth API (/api/auth) ─────────────────────────────────────────────────────
export const authApi = {
  register: (payload) => api.post('/auth/register', payload).then((r) => r.data.data),
  login:    (payload) => api.post('/auth/login', payload).then((r) => r.data.data),
  demo:     ()        => api.post('/auth/demo').then((r) => r.data.data),
  google:   (idToken) => api.post('/auth/google', { idToken }).then((r) => r.data.data),
  logout:   ()        => api.post('/auth/logout').then((r) => r.data),
  me:       ()        => api.get('/auth/me').then((r) => r.data.data),
};

// ─── Documents API (/api/documents) ───────────────────────────────────────────
export const documentsApi = {
  list: (params = {}) => api.get('/documents', { params }).then((r) => r.data.data),
  getById: (id)       => api.get(`/documents/${id}`).then((r) => r.data.data),
  uploadSingle: (file) => {
    const formData = new FormData();
    formData.append('pdf', file);
    return api
      .post('/documents/upload', formData, {
        headers: { 'Content-Type': 'multipart/form-data' },
      })
      .then((r) => r.data.data);
  },
  uploadMultiple: (files) => {
    const formData = new FormData();
    files.forEach((f) => formData.append('pdfs', f));
    return api
      .post('/documents/upload-multiple', formData, {
        headers: { 'Content-Type': 'multipart/form-data' },
      })
      .then((r) => r.data.data);
  },
  getPage: (id, pageNumber) =>
    api.get(`/documents/${id}/pages/${pageNumber}`).then((r) => r.data.data),
  getText: (id) =>
    api.get(`/documents/${id}/text`).then((r) => r.data.data),
  index: (id) =>
    api.post(`/documents/${id}/index`).then((r) => r.data.data),
  outline: (id) =>
    api.get(`/documents/${id}/outline`).then((r) => r.data.data),
  remove: (id) =>
    api.delete(`/documents/${id}`).then((r) => r.data),
};

// ─── AI / RAG API (/api/ai) ───────────────────────────────────────────────────
export const aiApi = {
  ask: (payload) => api.post('/ai/ask', payload).then((r) => r.data.data),
  search: (payload) => api.post('/ai/search', payload).then((r) => r.data.data),
  compare: (payload) => api.post('/ai/compare', payload).then((r) => r.data.data),
};

// ─── Multi-Agent API (/api/agents) ────────────────────────────────────────────
export const agentsApi = {
  run: (payload) => api.post('/agents/run', payload).then((r) => r.data.data),
  listRuns: (params = {}) => api.get('/agents/runs', { params }).then((r) => r.data.data),
  getRunById: (runId) => api.get(`/agents/runs/${runId}`).then((r) => r.data.data),
};

// ─── Automation Workflows API (/api/automations) ──────────────────────────────
export const automationsApi = {
  list: () => api.get('/automations').then((r) => r.data.data),
  run: (payload) => api.post('/automations/run', payload).then((r) => r.data.data),
  getRunById: (runId) => api.get(`/automations/runs/${runId}`).then((r) => r.data.data),
};

// ─── Stats + Export API ───────────────────────────────────────────────────────
export const statsApi = {
  get: () => api.get('/stats').then((r) => r.data.data),
};

export const exportApi = {
  documentMarkdown: (id) => api.get(`/documents/${id}/export`).then((r) => r.data.data),
};

export default api;
