import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  FileText,
  Sparkles,
  Activity,
  Trash2,
  FolderOpen,
  Database,
  Loader2,
  AlertCircle,
} from 'lucide-react';
import { useAppStore } from '../store/index.js';
import PdfDropzone from '../components/document/PdfDropzone.jsx';

export default function DashboardPage() {
  const navigate = useNavigate();
  const [indexingId, setIndexingId] = useState(null);

  const {
    user,
    documents,
    docsLoading,
    docsError,
    runs,
    stats,
    fetchDocuments,
    fetchRuns,
    fetchStats,
    indexDocument,
    deleteDocument,
    setSelectedDocumentId,
  } = useAppStore();

  useEffect(() => {
    fetchDocuments();
    fetchRuns();
    fetchStats();
  }, [fetchDocuments, fetchRuns, fetchStats]);

  const indexedCount = documents.filter((d) => (d.chunkCount || 0) > 0).length;

  const handleOpen = (id) => {
    setSelectedDocumentId(id);
    navigate('/documents');
  };

  const handleIndex = async (id) => {
    setIndexingId(id);
    try {
      await indexDocument(id);
    } finally {
      setIndexingId(null);
    }
  };

  return (
    <div className="max-w-6xl mx-auto space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold text-zinc-900 dark:text-white">
            Welcome back, {user?.name?.split(' ')[0] || 'Researcher'}
          </h1>
          <p className="text-sm text-zinc-500 dark:text-zinc-400">
            Upload PDFs, index them for RAG, and run autonomous multi-agent workflows.
          </p>
        </div>
      </div>

      {/* Automation banner */}
      <button
        type="button"
        onClick={() => navigate('/automation')}
        className="w-full text-left bg-gradient-to-r from-red-600 via-rose-600 to-red-700 rounded-2xl p-5 text-white flex flex-col sm:flex-row sm:items-center justify-between gap-3"
      >
        <div>
          <p className="font-semibold flex items-center gap-2">
            <Sparkles className="w-5 h-5" />
            Agentic Automation — one click, a full study pack
          </p>
          <p className="text-sm text-red-100 mt-1">
            Exam Prep, Research Brief, Compliance Review or Deep Dive — a chain of agents
            summarises, quizzes, flashes cards and verifies, all from your PDF.
          </p>
        </div>
        <span className="px-4 py-2 rounded-xl bg-white text-red-700 text-sm font-semibold shrink-0">
          Open Automation →
        </span>
      </button>

      {/* Stats Grid */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="bg-white dark:bg-gradient-to-b dark:from-zinc-900/90 dark:to-black/95 border border-zinc-200 dark:border-red-950/50 rounded-2xl p-5 flex items-center gap-4">
          <div className="w-11 h-11 rounded-xl bg-red-500/10 text-red-600 dark:text-red-400 flex items-center justify-center">
            <FileText className="w-5 h-5" />
          </div>
          <div>
            <p className="text-xs font-medium text-zinc-500 dark:text-zinc-400">Uploaded PDFs</p>
            <p className="text-2xl font-bold text-zinc-900 dark:text-white">{documents.length}</p>
          </div>
        </div>

        <div className="bg-white dark:bg-gradient-to-b dark:from-zinc-900/90 dark:to-black/95 border border-zinc-200 dark:border-red-950/50 rounded-2xl p-5 flex items-center gap-4">
          <div className="w-11 h-11 rounded-xl bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 flex items-center justify-center">
            <Sparkles className="w-5 h-5" />
          </div>
          <div>
            <p className="text-xs font-medium text-zinc-500 dark:text-zinc-400">RAG Indexed</p>
            <p className="text-2xl font-bold text-zinc-900 dark:text-white">{indexedCount}</p>
          </div>
        </div>

        <div className="bg-white dark:bg-gradient-to-b dark:from-zinc-900/90 dark:to-black/95 border border-zinc-200 dark:border-red-950/50 rounded-2xl p-5 flex items-center gap-4">
          <div className="w-11 h-11 rounded-xl bg-amber-500/10 text-amber-600 dark:text-amber-400 flex items-center justify-center">
            <Activity className="w-5 h-5" />
          </div>
          <div>
            <p className="text-xs font-medium text-zinc-500 dark:text-zinc-400">Agent Runs</p>
            <p className="text-2xl font-bold text-zinc-900 dark:text-white">{runs.length}</p>
          </div>
        </div>

        <div className="bg-white dark:bg-gradient-to-b dark:from-zinc-900/90 dark:to-black/95 border border-zinc-200 dark:border-red-950/50 rounded-2xl p-5 flex items-center gap-4">
          <div className="w-11 h-11 rounded-xl bg-sky-500/10 text-sky-600 dark:text-sky-400 flex items-center justify-center">
            <Sparkles className="w-5 h-5" />
          </div>
          <div>
            <p className="text-xs font-medium text-zinc-500 dark:text-zinc-400">Evidence rate</p>
            <p className="text-2xl font-bold text-zinc-900 dark:text-white">
              {stats ? `${Math.round((stats.evidenceRate || 0) * 100)}%` : '—'}
            </p>
            <p className="text-xs text-zinc-500 dark:text-zinc-400">
              {stats ? `avg confidence ${Math.round((stats.avgConfidence || 0) * 100)}%` : 'answers verified against the PDF'}
            </p>
          </div>
        </div>
      </div>

      {/* Upload */}
      <PdfDropzone />

      {docsError && (
        <div className="flex items-center gap-2 text-sm text-rose-600 dark:text-rose-400 bg-rose-50 dark:bg-rose-950/40 px-4 py-3 rounded-xl border border-rose-200 dark:border-rose-800">
          <AlertCircle className="w-4 h-4 shrink-0" />
          <span>{docsError}</span>
        </div>
      )}

      {/* Document List */}
      <div className="bg-white dark:bg-gradient-to-b dark:from-zinc-900/90 dark:to-black/95 border border-zinc-200 dark:border-red-950/50 rounded-2xl overflow-hidden">
        <div className="px-5 py-4 border-b border-zinc-200 dark:border-red-950/50 flex items-center justify-between">
          <h2 className="font-semibold text-zinc-900 dark:text-white">Your Documents</h2>
          {docsLoading && <Loader2 className="w-4 h-4 animate-spin text-red-500" />}
        </div>

        {documents.length === 0 ? (
          <div className="p-10 text-center text-sm text-zinc-500 dark:text-zinc-400">
            No PDFs uploaded yet. Drop a PDF above to get started.
          </div>
        ) : (
          <div className="divide-y divide-zinc-200 dark:divide-zinc-800">
            {documents.map((doc) => {
              const isIndexed = (doc.chunkCount || 0) > 0;
              return (
                <div
                  key={doc._id}
                  className="px-5 py-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3 hover:bg-zinc-50/70 dark:hover:bg-red-950/30/40 transition-colors"
                >
                  <div className="min-w-0">
                    <p className="font-medium text-zinc-900 dark:text-white truncate">
                      {doc.originalName}
                    </p>
                    {doc.autoInsights?.overview && (
                      <p className="text-xs text-zinc-500 dark:text-zinc-400 mt-1.5 line-clamp-2">
                        {doc.autoInsights.overview}
                      </p>
                    )}
                    {doc.autoInsights?.keyTerms?.length > 0 && (
                      <div className="flex flex-wrap gap-1 mt-1.5">
                        {doc.autoInsights.keyTerms.slice(0, 5).map((t, i) => (
                          <span key={i} className="px-1.5 py-0.5 rounded-full text-[11px] bg-zinc-100 dark:bg-zinc-800 text-zinc-600 dark:text-zinc-300">
                            {typeof t === 'string' ? t : t.term}
                          </span>
                        ))}
                      </div>
                    )}
                    <div className="flex flex-wrap items-center gap-2 mt-1 text-xs text-zinc-500 dark:text-zinc-400">
                      <span>{doc.metadata?.pageCount ?? doc.pageCount ?? 0} pages</span>
                      <span>•</span>
                      <span>{((doc.fileSize || 0) / 1024).toFixed(1)} KB</span>
                      <span
                        className={`px-2 py-0.5 rounded-full font-medium ${
                          doc.extractionStatus === 'extracted'
                            ? 'bg-emerald-500/10 text-emerald-600 dark:text-emerald-400'
                            : 'bg-amber-500/10 text-amber-600 dark:text-amber-400'
                        }`}
                      >
                        {doc.extractionStatus}
                      </span>
                      <span
                        className={`px-2 py-0.5 rounded-full font-medium ${
                          isIndexed
                            ? 'bg-red-500/10 text-red-600 dark:text-red-400'
                            : 'bg-zinc-200 dark:bg-zinc-900/90 text-zinc-600 dark:text-zinc-400'
                        }`}
                      >
                        {isIndexed ? `Indexed (${doc.chunkCount} chunks)` : 'Not indexed'}
                      </span>
                    </div>
                  </div>

                  <div className="flex items-center gap-2 shrink-0">
                    {!isIndexed && doc.extractionStatus === 'extracted' && (
                      <button
                        type="button"
                        onClick={() => handleIndex(doc._id)}
                        disabled={indexingId === doc._id}
                        className="px-3 py-1.5 rounded-lg text-xs font-medium bg-gradient-to-r from-red-600 via-rose-600 to-red-700 hover:from-red-500 hover:via-rose-500 hover:to-red-600 text-white flex items-center gap-1.5 disabled:opacity-60"
                      >
                        {indexingId === doc._id ? (
                          <Loader2 className="w-3.5 h-3.5 animate-spin" />
                        ) : (
                          <Database className="w-3.5 h-3.5" />
                        )}
                        Index
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => handleOpen(doc._id)}
                      className="px-3 py-1.5 rounded-lg text-xs font-medium bg-zinc-100 dark:bg-zinc-900/90 hover:bg-zinc-200 dark:hover:bg-zinc-800 text-zinc-800 dark:text-zinc-200 flex items-center gap-1.5"
                    >
                      <FolderOpen className="w-3.5 h-3.5" />
                      Open
                    </button>
                    <button
                      type="button"
                      onClick={() => deleteDocument(doc._id)}
                      className="p-1.5 rounded-lg text-rose-500 hover:bg-rose-50 dark:hover:bg-rose-950/50"
                      title="Delete document"
                    >
                      <Trash2 className="w-4 h-4" />
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
}
