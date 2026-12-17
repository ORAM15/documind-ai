import { useState } from 'react';
import {
  Scale,
  Loader2,
  AlertCircle,
  CheckCircle2,
  XCircle,
  FileText,
  Sparkles,
} from 'lucide-react';
import { useAppStore } from '../store/index.js';
import { Link } from 'react-router-dom';
import { aiApi } from '../services/api.js';

export default function ComparePage() {
  const { documents } = useAppStore();
  const [docA, setDocA] = useState('');
  const [docB, setDocB] = useState('');
  const [question, setQuestion] = useState('');
  const [result, setResult] = useState(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');

  const handleCompare = async (e) => {
    e.preventDefault();
    if (!docA || !docB || docA === docB || !question.trim() || loading) return;
    setLoading(true);
    setError('');
    setResult(null);
    try {
      const res = await aiApi.compare({
        documentIdA: docA,
        documentIdB: docB,
        question: question.trim(),
      });
      setResult(res);
    } catch (err) {
      setError(err.message);
    } finally {
      setLoading(false);
    }
  };

  const docOptions = (excludeId) =>
    documents.filter((d) => d._id !== excludeId && d.extractionStatus === 'extracted');

  return (
    <div className="max-w-6xl mx-auto space-y-6">
      <div>
        <h1 className="text-2xl font-bold text-zinc-900 dark:text-white">Compare Two PDFs</h1>
        <p className="text-sm text-zinc-500 dark:text-zinc-400">
          Ask one question and get a grounded answer from each document, side by side, with page citations.
        </p>
      </div>

      <form
        onSubmit={handleCompare}
        className="bg-white dark:bg-gradient-to-b dark:from-zinc-900/90 dark:to-black/95 border border-zinc-200 dark:border-red-950/50 rounded-2xl p-5 space-y-4"
      >
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <div>
            <label className="block text-xs font-medium text-zinc-600 dark:text-zinc-300 mb-1.5">
              First document
            </label>
            <select
              required
              value={docA}
              onChange={(e) => setDocA(e.target.value)}
              className="w-full px-3.5 py-2.5 rounded-xl bg-zinc-50 dark:bg-zinc-900/90 border border-zinc-200 dark:border-zinc-800 text-sm"
            >
              <option value="">Select a PDF…</option>
              {docOptions(docB).map((d) => (
                <option key={d._id} value={d._id}>
                  {d.originalName}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label className="block text-xs font-medium text-zinc-600 dark:text-zinc-300 mb-1.5">
              Second document
            </label>
            <select
              required
              value={docB}
              onChange={(e) => setDocB(e.target.value)}
              className="w-full px-3.5 py-2.5 rounded-xl bg-zinc-50 dark:bg-zinc-900/90 border border-zinc-200 dark:border-zinc-800 text-sm"
            >
              <option value="">Select a PDF…</option>
              {docOptions(docA).map((d) => (
                <option key={d._id} value={d._id}>
                  {d.originalName}
                </option>
              ))}
            </select>
          </div>
        </div>

        <div>
          <label className="block text-xs font-medium text-zinc-600 dark:text-zinc-300 mb-1.5">
            Question for both documents
          </label>
          <input
            type="text"
            required
            value={question}
            onChange={(e) => setQuestion(e.target.value)}
            placeholder="e.g. How does this document define machine learning?"
            className="w-full px-4 py-2.5 rounded-xl bg-zinc-50 dark:bg-zinc-900/90 border border-zinc-200 dark:border-zinc-800 text-sm focus:outline-none focus:ring-2 focus:ring-red-500"
          />
        </div>

        <button
          type="submit"
          disabled={loading || !docA || !docB || docA === docB || !question.trim()}
          className="px-5 py-2.5 rounded-xl bg-gradient-to-r from-red-600 via-rose-600 to-red-700 hover:from-red-500 hover:via-rose-500 hover:to-red-600 disabled:opacity-50 text-white text-sm font-medium flex items-center gap-2"
        >
          {loading ? <Loader2 className="w-4 h-4 animate-spin" /> : <Scale className="w-4 h-4" />}
          {loading ? 'Comparing…' : 'Compare'}
        </button>
        {docA && docA === docB && (
          <p className="text-xs text-rose-500">Pick two different documents.</p>
        )}
      </form>

      {error && (
        <div className="flex items-center gap-2 text-xs text-rose-600 dark:text-rose-400 bg-rose-50 dark:bg-rose-950/40 px-3 py-2 rounded-xl border border-rose-200 dark:border-rose-800">
          <AlertCircle className="w-4 h-4 shrink-0" />
          <span>{error}</span>
        </div>
      )}

      {documents.length < 2 && (
        <div className="bg-white dark:bg-gradient-to-b dark:from-zinc-900/90 dark:to-black/95 border border-zinc-200 dark:border-red-950/50 rounded-2xl p-6 text-sm text-zinc-500 dark:text-zinc-400">
          <Scale className="w-8 h-8 text-red-500/70 mb-2" />
          <p className="font-medium text-zinc-800 dark:text-zinc-100">You need two PDFs to compare</p>
          <p className="mt-1">
            <Link to="/documents" className="text-red-600 dark:text-red-400 font-medium hover:underline">
              Upload another PDF
            </Link>{' '}
            ({documents.length} uploaded so far), then ask both documents the same question here.
          </p>
        </div>
      )}

      {result && (
        <div className="space-y-4">
          {result.synthesis && (
            <div className="bg-gradient-to-br from-red-600 via-rose-600 to-black text-white rounded-2xl p-5">
              <p className="text-xs uppercase tracking-wider opacity-80 flex items-center gap-1.5">
                <Sparkles className="w-3.5 h-3.5" />
                Comparison {result.model === 'gemini' ? '• AI model' : '• Extractive — from your PDFs'}
              </p>
              <p className="mt-2 text-sm leading-relaxed">{result.synthesis}</p>
            </div>
          )}

          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            {result.answers?.map((a) => (
              <div
                key={a.documentId}
                className="bg-white dark:bg-gradient-to-b dark:from-zinc-900/90 dark:to-black/95 border border-zinc-200 dark:border-red-950/50 rounded-2xl p-5 space-y-3"
              >
                <div className="flex items-start justify-between gap-2">
                  <p className="font-semibold text-zinc-900 dark:text-white text-sm flex items-center gap-2 min-w-0">
                    <FileText className="w-4 h-4 text-red-500 shrink-0" />
                    <span className="truncate">{a.documentName}</span>
                  </p>
                  {a.hasEvidence ? (
                    <span className="shrink-0 flex items-center gap-1 text-[11px] px-2 py-0.5 rounded bg-emerald-500/10 text-emerald-600 dark:text-emerald-400">
                      <CheckCircle2 className="w-3 h-3" />
                      Evidence {Math.round((a.confidence || 0) * 100)}%
                    </span>
                  ) : a.overview ? (
                    <span className="shrink-0 flex items-center gap-1 text-[11px] px-2 py-0.5 rounded bg-sky-500/10 text-sky-600 dark:text-sky-400">
                      <FileText className="w-3 h-3" />
                      Overview
                    </span>
                  ) : (
                    <span className="shrink-0 flex items-center gap-1 text-[11px] px-2 py-0.5 rounded bg-zinc-100 dark:bg-zinc-900/90 text-zinc-500">
                      <XCircle className="w-3 h-3" />
                      No evidence
                    </span>
                  )}
                </div>

                <p className="text-sm leading-relaxed text-zinc-700 dark:text-zinc-200">{a.answer}</p>

                {a.sources?.length > 0 && (
                  <div className="pt-2 border-t border-zinc-100 dark:border-zinc-800 space-y-2">
                    <p className="text-[11px] uppercase tracking-wider text-zinc-400">Sources</p>
                    {a.sources.slice(0, 3).map((s, i) => (
                      <p key={i} className="text-xs text-zinc-500 dark:text-zinc-400">
                        <span className="font-medium text-zinc-700 dark:text-zinc-200">
                          Page {s.pageNumber}
                        </span>{' '}
                        — {s.excerpt}
                      </p>
                    ))}
                  </div>
                )}
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
