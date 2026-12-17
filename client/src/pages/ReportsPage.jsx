import { useState, useEffect } from 'react';
import {
  BookOpenCheck,
  Download,
  ExternalLink,
  Loader2,
  ShieldCheck,
  AlertCircle,
  FileText,
} from 'lucide-react';
import { useAppStore } from '../store/index.js';
import DocumentPicker from '../components/DocumentPicker.jsx';
import { verificationWithConfidence } from '../components/common/verificationLabel.js';

export default function ReportsPage() {
  const {
    documents,
    selectedDocumentId,
    setSelectedDocumentId,
    runs,
    agentRunning,
    agentError,
    runWorkflow,
    fetchRuns,
    pushToast,
  } = useAppStore();

  const [topic, setTopic] = useState('Generate a comprehensive research & study report');
  const [includeResearch, setIncludeResearch] = useState(false);
  const [selectedReportRun, setSelectedReportRun] = useState(null);

  useEffect(() => {
    fetchRuns();
  }, [fetchRuns]);

  const reportRuns = runs.filter(
    (r) => r.result?.reportData || r.taskType === 'report' || r.taskType === 'research'
  );

  const activeData = selectedReportRun || reportRuns[0] || null;
  const report = activeData?.result?.reportData;
  const externalSources =
    report?.externalSources || activeData?.result?.researchFindings || [];
  const citations = report?.citations || [];

  const handleGenerate = async (e) => {
    e.preventDefault();
    if (!selectedDocumentId || !topic.trim()) return;
    const query = includeResearch
      ? `${topic.trim()} (compare with latest external web research)`
      : topic.trim();

    const res = await runWorkflow({
      documentId: selectedDocumentId,
      query,
      taskType: 'report',
    });
    if (res) setSelectedReportRun(res);
  };

  const downloadMarkdown = () => {
    if (!report && !activeData?.result?.answer) return;
    const lines = [
      `# ${report?.title || 'DocuMind AI Research Report'}`,
      `Generated: ${report?.generatedAt || new Date().toISOString()}`,
      `Verification: ${verificationWithConfidence(activeData?.result?.verificationStatus, activeData?.result?.confidenceScore)}`,
      '',
      '## Executive Summary',
      report?.executiveSummary || activeData?.result?.answer || '',
      '',
    ];
    if (report?.keyFindings?.length) {
      lines.push('## Key Findings', ...report.keyFindings.map((f) => `- ${f}`), '');
    }
    if (report?.recommendations?.length) {
      lines.push('## Recommendations', ...report.recommendations.map((r) => `- ${r}`), '');
    }
    if (citations.length) {
      lines.push(
        '## PDF Citations',
        ...citations.map((c) => `- **Page ${c.pageNumber}**: ${c.excerpt}`),
        ''
      );
    }
    if (externalSources.length) {
      lines.push(
        '## External Web Sources',
        ...externalSources.map((s) => `- [${s.title}](${s.url})`)
      );
    }

    const blob = new Blob([lines.join('\n')], { type: 'text/markdown;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `documind-report-${Date.now()}.md`;
    a.click();
    URL.revokeObjectURL(url);
    pushToast('success', 'Report download started.');
  };

  const selectedDoc = documents.find((d) => d._id === selectedDocumentId);

  return (
    <div className="max-w-6xl mx-auto space-y-6">
      <div>
        <h1 className="text-2xl font-bold text-zinc-900 dark:text-white">Research & Reports</h1>
        <p className="text-sm text-zinc-500 dark:text-zinc-400">
          Generate verified research reports from your PDF, with page citations — and optional external web sources.
        </p>
      </div>

      <form
        onSubmit={handleGenerate}
        className="bg-white dark:bg-gradient-to-b dark:from-zinc-900/90 dark:to-black/95 border border-zinc-200 dark:border-red-950/50 rounded-2xl p-5 space-y-4"
      >
        <DocumentPicker
          documents={documents}
          value={selectedDocumentId}
          onChange={setSelectedDocumentId}
          label="Choose a PDF for this report"
        />

        <div className="flex flex-col md:flex-row gap-3">
          <input
            type="text"
            required
            value={topic}
            onChange={(e) => setTopic(e.target.value)}
            placeholder="Report focus or research prompt..."
            className="flex-1 px-4 py-2.5 rounded-xl bg-zinc-50 dark:bg-zinc-900/90 border border-zinc-200 dark:border-zinc-800 text-sm focus:outline-none focus:ring-2 focus:ring-red-500"
          />
          <button
            type="submit"
            disabled={!selectedDocumentId || agentRunning}
            className="px-5 py-2.5 rounded-xl bg-gradient-to-r from-red-600 via-rose-600 to-red-700 hover:from-red-500 hover:via-rose-500 hover:to-red-600 disabled:opacity-50 text-white text-sm font-medium flex items-center justify-center gap-2"
          >
            {agentRunning ? <Loader2 className="w-4 h-4 animate-spin" /> : <BookOpenCheck className="w-4 h-4" />}
            {agentRunning ? 'Generating Report...' : 'Generate Report'}
          </button>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-zinc-500 dark:text-zinc-400">
          <label className="inline-flex items-center gap-2 cursor-pointer">
            <input
              type="checkbox"
              checked={includeResearch}
              onChange={(e) => setIncludeResearch(e.target.checked)}
              className="rounded border-zinc-300 text-red-600 focus:ring-red-500"
            />
            Also check external web sources
          </label>
          <span>Target PDF: {selectedDoc ? selectedDoc.originalName : 'None selected'}</span>
        </div>

        {agentError && (
          <div className="flex items-center gap-2 text-xs text-rose-600 dark:text-rose-400 bg-rose-50 dark:bg-rose-950/40 px-3 py-2 rounded-xl border border-rose-200 dark:border-rose-800">
            <AlertCircle className="w-4 h-4 shrink-0" />
            <span>{agentError}</span>
          </div>
        )}
      </form>

      {/* Report Display */}
      {!activeData ? (
        <div className="bg-white dark:bg-gradient-to-b dark:from-zinc-900/90 dark:to-black/95 border border-zinc-200 dark:border-red-950/50 rounded-2xl p-10 text-center text-sm text-zinc-500 dark:text-zinc-400">
          <BookOpenCheck className="w-9 h-9 mx-auto text-red-500/70 mb-2" />
          <p className="font-medium text-zinc-800 dark:text-zinc-100">No report yet</p>
          <p className="mt-1">Pick a PDF above and click &quot;Generate Report&quot; — the agents
            will read it, cite the pages and verify the result for you.</p>
        </div>
      ) : (
        <div className="bg-white dark:bg-gradient-to-b dark:from-zinc-900/90 dark:to-black/95 border border-zinc-200 dark:border-red-950/50 rounded-2xl p-6 space-y-6">
          <div className="flex flex-wrap items-start justify-between gap-4 border-b border-zinc-200 dark:border-red-950/50 pb-4">
            <div>
              <h2 className="text-xl font-bold text-zinc-900 dark:text-white">
                {report?.title || 'Research Summary'}
              </h2>
              <div className="flex flex-wrap items-center gap-2 mt-2 text-xs">
                <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 font-medium">
                  <ShieldCheck className="w-3.5 h-3.5" />
                  {verificationWithConfidence(
                    activeData.result?.verificationStatus,
                    activeData.result?.confidenceScore
                  )}
                </span>
                {activeData.result?.sourcePages?.length > 0 && (
                  <span className="px-2.5 py-1 rounded-full bg-red-500/10 text-red-600 dark:text-red-400 font-medium">
                    Pages: {activeData.result.sourcePages.join(', ')}
                  </span>
                )}
              </div>
            </div>

            <button
              type="button"
              onClick={downloadMarkdown}
              disabled={!report && !activeData?.result?.answer}
              className="px-3.5 py-2 rounded-xl text-xs font-medium bg-zinc-100 dark:bg-zinc-900/90 hover:bg-zinc-200 dark:hover:bg-zinc-800 text-zinc-800 dark:text-zinc-200 flex items-center gap-1.5"
            >
              <Download className="w-3.5 h-3.5" />
              Download .md
            </button>
          </div>

          <div>
            <h3 className="text-xs font-semibold uppercase tracking-wider text-zinc-500 dark:text-zinc-400 mb-2">
              Executive Summary
            </h3>
            <p className="text-sm leading-relaxed text-zinc-700 dark:text-zinc-200 whitespace-pre-wrap">
              {report?.executiveSummary || activeData.result?.answer}
            </p>
          </div>

          {report?.keyFindings?.length > 0 && (
            <div>
              <h3 className="text-xs font-semibold uppercase tracking-wider text-zinc-500 dark:text-zinc-400 mb-2">
                Key Findings
              </h3>
              <ul className="list-disc list-inside space-y-1.5 text-sm text-zinc-700 dark:text-zinc-200">
                {report.keyFindings.map((f, i) => (
                  <li key={i}>{f}</li>
                ))}
              </ul>
            </div>
          )}

          {report?.recommendations?.length > 0 && (
            <div>
              <h3 className="text-xs font-semibold uppercase tracking-wider text-zinc-500 dark:text-zinc-400 mb-2">
                Recommendations
              </h3>
              <ul className="list-disc list-inside space-y-1.5 text-sm text-zinc-700 dark:text-zinc-200">
                {report.recommendations.map((r, i) => (
                  <li key={i}>{r}</li>
                ))}
              </ul>
            </div>
          )}

          <div className="grid grid-cols-1 md:grid-cols-2 gap-4 pt-2">
            {/* PDF Citations */}
            <div className="p-4 rounded-xl bg-zinc-50 dark:bg-zinc-950/80 space-y-2">
              <h4 className="text-xs font-semibold uppercase tracking-wider text-zinc-500 dark:text-zinc-400 flex items-center gap-1.5">
                <FileText className="w-3.5 h-3.5" />
                PDF Citations ({citations.length})
              </h4>
              {citations.length === 0 ? (
                <p className="text-xs text-zinc-500">No PDF chunk citations recorded.</p>
              ) : (
                citations.map((c, idx) => (
                  <div key={idx} className="text-xs text-zinc-600 dark:text-zinc-300 border-l-2 border-red-500 pl-2.5">
                    <span className="font-semibold text-red-500">Page {c.pageNumber}:</span>{' '}
                    {c.excerpt}
                  </div>
                ))
              )}
            </div>

            {/* External Sources */}
            <div className="p-4 rounded-xl bg-zinc-50 dark:bg-zinc-950/80 space-y-2">
              <h4 className="text-xs font-semibold uppercase tracking-wider text-zinc-500 dark:text-zinc-400 flex items-center gap-1.5">
                <ExternalLink className="w-3.5 h-3.5" />
                External Web Sources ({externalSources.length})
              </h4>
              {externalSources.length === 0 ? (
                <p className="text-xs text-zinc-500">No external web sources used for this report.</p>
              ) : (
                externalSources.map((s, idx) => (
                  <a
                    key={idx}
                    href={s.url}
                    target="_blank"
                    rel="noreferrer"
                    className="block text-xs text-red-600 dark:text-red-400 hover:underline truncate"
                  >
                    {s.title || s.url}
                  </a>
                ))
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
