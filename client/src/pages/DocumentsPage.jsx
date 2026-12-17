import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  FileText,
  ChevronLeft,
  ChevronRight,
  Database,
  Loader2,
  Trash2,
  AlertCircle,
  ListTree,
  Download,
  MessageSquare,
} from 'lucide-react';
import { useAppStore } from '../store/index.js';
import { documentsApi, exportApi } from '../services/api.js';
import PdfDropzone from '../components/document/PdfDropzone.jsx';

export default function DocumentsPage() {
  const {
    documents,
    selectedDocumentId,
    setSelectedDocumentId,
    indexDocument,
    deleteDocument,
    docsError,
    docsLoading,
    pushToast,
  } = useAppStore();

  const navigate = useNavigate();
  const [pageState, setPageState] = useState({ docId: null, page: 1 });
  const [pageText, setPageText] = useState('');
  const [pageLoading, setPageLoading] = useState(false);
  const [pageError, setPageError] = useState('');
  const [indexing, setIndexing] = useState(false);
  const [outline, setOutline] = useState(null);
  const [outlineLoading, setOutlineLoading] = useState(false);
  const [exporting, setExporting] = useState(false);

  const selectedDoc = documents.find((d) => d._id === selectedDocumentId) || null;
  const totalPages = selectedDoc?.metadata?.pageCount || selectedDoc?.pageCount || 1;
  const pageNumber = pageState.docId === selectedDocumentId ? pageState.page : 1;

  const setPageNumber = (updater) => {
    setPageState((prev) => {
      const current = prev.docId === selectedDocumentId ? prev.page : 1;
      const next = typeof updater === 'function' ? updater(current) : updater;
      return { docId: selectedDocumentId, page: next };
    });
  };

  useEffect(() => {
    if (!selectedDoc || selectedDoc.extractionStatus !== 'extracted') {
      return;
    }
    let cancelled = false;
    const loadPage = async () => {
      setPageLoading(true);
      setPageError('');
      try {
        const res = await documentsApi.getPage(selectedDoc._id, pageNumber);
        if (!cancelled) {
          setPageText(res.page?.text || '(Empty page)');
        }
      } catch (err) {
        if (!cancelled) setPageError(err.message);
      } finally {
        if (!cancelled) setPageLoading(false);
      }
    };
    loadPage();
    return () => {
      cancelled = true;
    };
  }, [selectedDoc, pageNumber]);

  const handleIndex = async () => {
    if (!selectedDoc) return;
    setIndexing(true);
    try {
      await indexDocument(selectedDoc._id);
    } finally {
      setIndexing(false);
    }
  };

  // Document outline (real headings detected during chunking).
  useEffect(() => {
    if (!selectedDoc || selectedDoc.extractionStatus !== 'extracted') {
      setOutline(null);
      return;
    }
    let cancelled = false;
    setOutlineLoading(true);
    documentsApi
      .outline(selectedDoc._id)
      .then((res) => {
        if (!cancelled) setOutline(res);
      })
      .catch(() => {
        if (!cancelled) setOutline(null);
      })
      .finally(() => {
        if (!cancelled) setOutlineLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [selectedDoc]);

  const handleExport = async () => {
    if (!selectedDoc || exporting) return;
    setExporting(true);
    try {
      const res = await exportApi.documentMarkdown(selectedDoc._id);
      const blob = new Blob([res.markdown || ''], { type: 'text/markdown' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `${(selectedDoc.originalName || 'document').replace(/\.pdf$/i, '')}.md`;
      a.click();
      URL.revokeObjectURL(url);
      pushToast('success', 'Markdown download started.');
    } catch (err) {
      setPageError(err.message);
    } finally {
      setExporting(false);
    }
  };

  const handleDelete = (doc) => {
    if (window.confirm(`Delete "${doc.originalName}"? This cannot be undone.`)) {
      deleteDocument(doc._id);
    }
  };

  const askAboutSection = (heading) => {
    if (!selectedDoc) return;
    navigate(`/chat?doc=${selectedDoc._id}&q=${encodeURIComponent(`Summarise the section "${heading}".`)}`);
  };

  return (
    <div className="max-w-7xl mx-auto space-y-6">
      <div>
        <h1 className="text-2xl font-bold text-zinc-900 dark:text-white">PDF Management & Viewer</h1>
        <p className="text-sm text-zinc-500 dark:text-zinc-400">
          Upload multiple PDFs, index them for vector search, and inspect extracted pages.
        </p>
      </div>

      <PdfDropzone />

      {docsError && (
        <div className="flex items-center gap-2 text-sm text-rose-600 dark:text-rose-400 bg-rose-50 dark:bg-rose-950/40 px-4 py-3 rounded-xl border border-rose-200 dark:border-rose-800">
          <AlertCircle className="w-4 h-4 shrink-0" />
          <span>{docsError}</span>
        </div>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        {/* Document List Sidebar */}
        <div className="lg:col-span-4 bg-white dark:bg-gradient-to-b dark:from-zinc-900/90 dark:to-black/95 border border-zinc-200 dark:border-red-950/50 rounded-2xl p-4 space-y-2 h-fit">
          <h2 className="text-xs font-semibold uppercase tracking-wider text-zinc-500 dark:text-zinc-400 px-2 pb-1">
            Uploaded PDFs ({documents.length})
          </h2>
          {docsLoading && documents.length === 0 ? (
            <div className="space-y-2 px-1 py-2" aria-label="Loading your documents">
              <div className="skeleton h-12 w-full" />
              <div className="skeleton h-12 w-5/6" />
            </div>
          ) : documents.length === 0 ? (
            <p className="text-sm text-zinc-500 dark:text-zinc-400 px-2 py-4">
              No PDFs yet — drop one in the box above and it will appear here.
            </p>
          ) : (
            documents.map((doc) => {
              const active = doc._id === selectedDocumentId;
              return (
                <div
                  key={doc._id}
                  onClick={() => setSelectedDocumentId(doc._id)}
                  className={`cursor-pointer p-3 rounded-xl border transition-all flex items-start justify-between gap-2 ${
                    active
                      ? 'border-red-500 bg-red-50/80 dark:bg-red-950/35'
                      : 'border-transparent hover:bg-zinc-100 dark:hover:bg-red-950/30/60'
                  }`}
                >
                  <div className="min-w-0">
                    <div className="flex items-center gap-2">
                      <FileText className="w-4 h-4 text-red-500 shrink-0" />
                      <p className="text-sm font-medium text-zinc-900 dark:text-white truncate">
                        {doc.originalName}
                      </p>
                    </div>
                    <p className="text-xs text-zinc-500 dark:text-zinc-400 mt-1">
                      {doc.metadata?.pageCount ?? doc.pageCount ?? 0} pages •{' '}
                      {(doc.chunkCount || 0) > 0 ? `${doc.chunkCount} chunks` : 'Not indexed'}
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      handleDelete(doc);
                    }}
                    className="p-1 rounded-lg text-zinc-400 hover:text-rose-500"
                    title="Delete"
                  >
                    <Trash2 className="w-4 h-4" />
                  </button>
                </div>
              );
            })
          )}
        </div>

        {/* Page Viewer */}
        <div className="lg:col-span-8 bg-white dark:bg-gradient-to-b dark:from-zinc-900/90 dark:to-black/95 border border-zinc-200 dark:border-red-950/50 rounded-2xl flex flex-col min-h-[480px]">
          {!selectedDoc ? (
            <div className="flex-1 flex flex-col items-center justify-center gap-2 p-8 text-center text-sm text-zinc-500 dark:text-zinc-400">
              <FileText className="w-9 h-9 text-red-500/70" />
              <p className="font-medium text-zinc-800 dark:text-zinc-100">Nothing selected yet</p>
              <p>Upload a PDF above, or pick one from the list, to read its pages,
                see its outline and index it for the AI agents.</p>
            </div>
          ) : (
            <>
              <div className="px-5 py-4 border-b border-zinc-200 dark:border-red-950/50 flex flex-wrap items-center justify-between gap-3">
                <div className="min-w-0">
                  <h3 className="font-semibold text-zinc-900 dark:text-white truncate">
                    {selectedDoc.metadata?.title || selectedDoc.originalName}
                  </h3>
                  <p className="text-xs text-zinc-500 dark:text-zinc-400">
                    Status: {selectedDoc.extractionStatus} •{' '}
                    {(selectedDoc.chunkCount || 0) > 0
                      ? `Indexed (${selectedDoc.chunkCount} chunks)`
                      : 'Not indexed for vector search'}
                  </p>
                </div>

                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={handleExport}
                    disabled={exporting || selectedDoc.extractionStatus !== 'extracted'}
                    className="px-3 py-1.5 rounded-xl text-xs font-medium bg-white dark:bg-zinc-900/90 border border-zinc-200 dark:border-zinc-800 disabled:opacity-50 flex items-center gap-1.5"
                  >
                    {exporting ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Download className="w-3.5 h-3.5" />}
                    Download .md
                  </button>
                  <button
                    type="button"
                    onClick={handleIndex}
                    disabled={indexing || selectedDoc.extractionStatus !== 'extracted'}
                    className="px-3 py-1.5 rounded-xl text-xs font-medium bg-gradient-to-r from-red-600 via-rose-600 to-red-700 hover:from-red-500 hover:via-rose-500 hover:to-red-600 disabled:opacity-50 text-white flex items-center gap-1.5"
                  >
                    {indexing ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Database className="w-3.5 h-3.5" />}
                    {(selectedDoc.chunkCount || 0) > 0 ? 'Re-index PDF' : 'Index for AI'}
                  </button>
                </div>
              </div>

              {/* Page Navigation Bar */}
              <div className="px-5 py-2.5 bg-zinc-50 dark:bg-zinc-950/80 border-b border-zinc-200 dark:border-red-950/50 flex items-center justify-between">
                <button
                  type="button"
                  disabled={pageNumber <= 1 || pageLoading}
                  onClick={() => setPageNumber((p) => Math.max(1, p - 1))}
                  className="px-2.5 py-1 rounded-lg text-xs font-medium bg-white dark:bg-zinc-900/90 border border-zinc-200 dark:border-zinc-800 disabled:opacity-40 flex items-center gap-1"
                >
                  <ChevronLeft className="w-3.5 h-3.5" />
                  Prev
                </button>
                <span className="text-xs font-medium text-zinc-600 dark:text-zinc-300">
                  Page {pageNumber} of {totalPages}
                </span>
                <button
                  type="button"
                  disabled={pageNumber >= totalPages || pageLoading}
                  onClick={() => setPageNumber((p) => Math.min(totalPages, p + 1))}
                  className="px-2.5 py-1 rounded-lg text-xs font-medium bg-white dark:bg-zinc-900/90 border border-zinc-200 dark:border-zinc-800 disabled:opacity-40 flex items-center gap-1"
                >
                  Next
                  <ChevronRight className="w-3.5 h-3.5" />
                </button>
              </div>

              {/* Document Outline — real headings from the PDF */}
              <div className="px-5 py-3 border-b border-zinc-200 dark:border-red-950/50">
                <p className="text-xs font-semibold uppercase tracking-wider text-zinc-500 dark:text-zinc-400 flex items-center gap-1.5">
                  <ListTree className="w-3.5 h-3.5" />
                  Outline
                </p>
                {outlineLoading ? (
                  <p className="text-xs text-zinc-400 mt-2 flex items-center gap-1.5">
                    <Loader2 className="w-3.5 h-3.5 animate-spin" /> Reading headings…
                  </p>
                ) : !outline?.headings?.length ? (
                  <p className="text-xs text-zinc-400 mt-2">
                    No headings detected in this PDF — it may use plain text without section titles.
                  </p>
                ) : (
                  <ul className="mt-2 space-y-1 max-h-44 overflow-y-auto">
                    {outline.headings.map((h, i) => (
                      <li key={i} className="flex items-center justify-between gap-2 text-xs">
                        <button
                          type="button"
                          onClick={() => setPageNumber(h.pageNumber)}
                          className="text-left text-zinc-700 dark:text-zinc-200 hover:text-red-600 dark:hover:text-red-400 truncate"
                          title={`Go to page ${h.pageNumber}`}
                        >
                          {h.heading}
                          <span className="text-zinc-400"> · p.{h.pageNumber}</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => askAboutSection(h.heading)}
                          className="shrink-0 px-2 py-0.5 rounded-lg bg-zinc-100 dark:bg-zinc-900/90 text-zinc-600 dark:text-zinc-300 flex items-center gap-1"
                          title="Ask the AI about this section"
                        >
                          <MessageSquare className="w-3 h-3" />
                          Ask
                        </button>
                      </li>
                    ))}
                  </ul>
                )}
              </div>

              {/* Extracted Page Text */}
              <div className="flex-1 p-5 overflow-y-auto">
                {pageLoading ? (
                  <div className="space-y-3 py-4" aria-label={`Loading page ${pageNumber}`}>
                    <p className="flex items-center gap-2 text-sm text-zinc-500">
                      <Loader2 className="w-4 h-4 animate-spin text-red-500" />
                      Loading page {pageNumber}…
                    </p>
                    <div className="skeleton h-4 w-full" />
                    <div className="skeleton h-4 w-11/12" />
                    <div className="skeleton h-4 w-4/6" />
                  </div>
                ) : pageError ? (
                  <div className="text-sm text-rose-500">{pageError}</div>
                ) : (
                  <pre className="whitespace-pre-wrap font-sans text-sm leading-relaxed text-zinc-700 dark:text-zinc-200">
                    {pageText}
                  </pre>
                )}
              </div>
            </>
          )}
        </div>
      </div>
    </div>
  );
}
