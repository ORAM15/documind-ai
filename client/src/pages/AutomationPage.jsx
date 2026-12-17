import { useEffect, useState } from 'react';
import {
  Workflow,
  Play,
  Loader2,
  CheckCircle2,
  AlertCircle,
  GraduationCap,
  FileSearch,
  ShieldCheck,
  Telescope,
  ChevronDown,
  ChevronUp,
} from 'lucide-react';
import { useAppStore } from '../store/index.js';
import InteractiveQuiz from '../components/InteractiveQuiz.jsx';

const ICONS = {
  'exam-prep': GraduationCap,
  'research-brief': FileSearch,
  'compliance-review': ShieldCheck,
  'deep-dive': Telescope,
};

const FALLBACK_WORKFLOWS = [
  { id: 'exam-prep', name: 'Exam Prep', description: 'Summary, key points, quiz and flashcards — a full study pack.', steps: ['Summarise', 'Quiz', 'Flashcards', 'Verify'] },
  { id: 'research-brief', name: 'Research Brief', description: 'A cited report with key findings from your document.', steps: ['Analyse', 'Retrieve', 'Report', 'Verify'] },
  { id: 'compliance-review', name: 'Compliance Review', description: 'Facts and figures checked, with gaps the document does not state.', steps: ['Analyse', 'Check facts', 'Find gaps', 'Verify'] },
  { id: 'deep-dive', name: 'Deep Dive', description: 'Answers to the big questions inside the document.', steps: ['Analyse', 'Retrieve', 'Answer', 'Verify'] },
];

function Section({ title, expanded, onToggle, children }) {
  return (
    <div className="border border-zinc-200 dark:border-zinc-800 rounded-xl overflow-hidden">
      <button
        type="button"
        onClick={() => onToggle(title)}
        className="w-full px-4 py-3 flex items-center justify-between text-sm font-semibold text-zinc-900 dark:text-white bg-zinc-50 dark:bg-zinc-900/60"
      >
        {title}
        {expanded ? <ChevronUp className="w-4 h-4" /> : <ChevronDown className="w-4 h-4" />}
      </button>
      {expanded && <div className="p-4 text-sm text-zinc-700 dark:text-zinc-300 space-y-2">{children}</div>}
    </div>
  );
}

export default function AutomationPage() {
  const {
    documents,
    selectedDocumentId,
    setSelectedDocumentId,
    fetchDocuments,
    automationTemplates,
    automationRuns,
    activeAutomation,
    automationRunning,
    automationError,
    fetchAutomations,
    runAutomation,
    setActiveAutomation,
  } = useAppStore();

  const [workflowId, setWorkflowId] = useState('exam-prep');
  const [expanded, setExpanded] = useState({});

  useEffect(() => {
    fetchDocuments();
    fetchAutomations();
  }, [fetchDocuments, fetchAutomations]);

  const templates = automationTemplates.length ? automationTemplates : FALLBACK_WORKFLOWS;
  const selectedDoc = documents.find((d) => d._id === selectedDocumentId) || null;
  const pack = activeAutomation?.pack || null;

  const handleRun = async () => {
    if (!selectedDocumentId || selectedDocumentId === 'all' || automationRunning) return;
    await runAutomation({ documentId: selectedDocumentId, workflow: workflowId });
  };

  const toggle = (key) => setExpanded((p) => ({ ...p, [key]: !p[key] }));


  return (
    <div className="max-w-6xl mx-auto space-y-6">
      <div>
        <h1 className="text-2xl font-bold text-zinc-900 dark:text-white flex items-center gap-2">
          <Workflow className="w-6 h-6 text-red-500" />
          Agentic Automation
        </h1>
        <p className="text-sm text-zinc-500 dark:text-zinc-400 mt-1">
          Pick a workflow, pick a PDF, press run. A chain of agents — summariser, retriever,
          quiz maker, verifier — runs on its own and hands you a finished study pack.
          Everything is grounded in the PDF you chose; nothing is invented.
        </p>
      </div>

      {/* Run a workflow */}
      <div className="bg-white dark:bg-gradient-to-b dark:from-zinc-900/90 dark:to-black/95 border border-zinc-200 dark:border-red-950/50 rounded-2xl p-5 space-y-4">
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <div>
            <label className="text-xs font-medium text-zinc-500 dark:text-zinc-400">Document</label>
            <select
              value={selectedDocumentId === 'all' ? '' : selectedDocumentId || ''}
              onChange={(e) => setSelectedDocumentId(e.target.value || null)}
              className="mt-1 w-full bg-zinc-100 dark:bg-zinc-900/90 border border-zinc-200 dark:border-zinc-800 rounded-lg px-3 py-2 text-sm"
            >
              {documents.length === 0 && <option value="">No PDFs uploaded</option>}
              {documents.map((d) => (
                <option key={d._id} value={d._id}>{d.originalName}</option>
              ))}
            </select>
          </div>
          <div>
            <label className="text-xs font-medium text-zinc-500 dark:text-zinc-400">Workflow</label>
            <select
              value={workflowId}
              onChange={(e) => setWorkflowId(e.target.value)}
              className="mt-1 w-full bg-zinc-100 dark:bg-zinc-900/90 border border-zinc-200 dark:border-zinc-800 rounded-lg px-3 py-2 text-sm"
            >
              {templates.map((w) => (
                <option key={w.id} value={w.id}>{w.name}</option>
              ))}
            </select>
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
          {templates.map((w) => {
            const Icon = ICONS[w.id] || Workflow;
            const active = workflowId === w.id;
            return (
              <button
                key={w.id}
                type="button"
                onClick={() => setWorkflowId(w.id)}
                className={`card-hover text-left p-4 rounded-xl border ${
                  active
                    ? 'border-red-500 bg-red-500/10'
                    : 'border-zinc-200 dark:border-zinc-800 hover:border-red-400'
                }`}
              >
                <Icon className="w-5 h-5 text-red-500 mb-2" />
                <p className="font-semibold text-sm text-zinc-900 dark:text-white">{w.name}</p>
                <p className="text-xs text-zinc-500 dark:text-zinc-400 mt-1">{w.description}</p>
                <p className="text-xs text-zinc-400 dark:text-zinc-500 mt-2">
                  {(w.steps || []).join(' → ')}
                </p>
              </button>
            );
          })}
        </div>

        {automationError && (
          <div className="flex items-center gap-2 text-sm text-rose-600 dark:text-rose-400 bg-rose-50 dark:bg-rose-950/40 px-4 py-3 rounded-xl border border-rose-200 dark:border-rose-800">
            <AlertCircle className="w-4 h-4 shrink-0" />
            <span>{automationError}</span>
          </div>
        )}

        <button
          type="button"
          onClick={handleRun}
          disabled={!selectedDocumentId || selectedDocumentId === 'all' || automationRunning}
          className="px-5 py-2.5 rounded-xl bg-gradient-to-r from-red-600 via-rose-600 to-red-700 hover:from-red-500 hover:via-rose-500 hover:to-red-600 disabled:opacity-50 text-white text-sm font-medium flex items-center gap-2"
        >
          {automationRunning ? <Loader2 className="w-4 h-4 animate-spin" /> : <Play className="w-4 h-4" />}
          {automationRunning ? 'Agents are working…' : `Run workflow on ${selectedDoc?.originalName || 'selected PDF'}`}
        </button>
      </div>

      {!pack && !automationRunning && (
        <div className="bg-white dark:bg-gradient-to-b dark:from-zinc-900/90 dark:to-black/95 border border-dashed border-zinc-300 dark:border-zinc-700 rounded-2xl p-8 text-center space-y-2">
          <Workflow className="w-9 h-9 mx-auto text-red-500/70" />
          <p className="font-medium text-zinc-800 dark:text-zinc-100">Your study pack will appear here</p>
          <p className="text-sm text-zinc-500 dark:text-zinc-400 max-w-md mx-auto">
            {documents.length === 0
              ? 'Upload a PDF on the Dashboard first, then pick a workflow above and press run.'
              : 'Pick a workflow and a PDF above, press run, and the agents will build it for you.'}
          </p>
        </div>
      )}

      {/* Result pack */}
      {pack && (
        <div className="bg-white dark:bg-gradient-to-b dark:from-zinc-900/90 dark:to-black/95 border border-zinc-200 dark:border-red-950/50 rounded-2xl p-5 space-y-4">
          <div className="flex items-center gap-2">
            <CheckCircle2 className="w-5 h-5 text-emerald-500" />
            <h2 className="font-semibold text-zinc-900 dark:text-white">
              {activeAutomation.workflow} — finished in {((activeAutomation.totalDurationMs || 0) / 1000).toFixed(1)}s
            </h2>
          </div>

          {(activeAutomation.stepLogs || []).length > 0 && (
            <div className="flex flex-wrap gap-1.5">
              {activeAutomation.stepLogs.map((s, i) => (
                <span key={i} className="px-2 py-0.5 rounded-full text-xs bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 font-medium">
                  {s.step} ✓ {s.durationMs}ms
                </span>
              ))}
            </div>
          )}

          {pack.summary && (
            <Section title="Summary" expanded={expanded["Summary"] !== false} onToggle={toggle}>
              <p>{typeof pack.summary === 'string' ? pack.summary : pack.summary.overview}</p>
            </Section>
          )}

          {pack.keyPoints?.length > 0 && (
            <Section title={`Key points (${pack.keyPoints.length})`} expanded={expanded[`Key points (${pack.keyPoints.length})`] !== false} onToggle={toggle}>
              <ul className="list-disc pl-5 space-y-1">
                {pack.keyPoints.map((k, i) => <li key={i}>{k}</li>)}
              </ul>
            </Section>
          )}

          {pack.keyTerms?.length > 0 && (
            <Section title="Key terms" expanded={expanded["Key terms"] !== false} onToggle={toggle}>
              <div className="flex flex-wrap gap-1.5">
                {pack.keyTerms.map((t, i) => (
                  <span key={i} className="px-2 py-0.5 rounded-full text-xs bg-zinc-100 dark:bg-zinc-800">
                    {typeof t === 'string' ? t : `${t.term} (${t.count})`}
                  </span>
                ))}
              </div>
            </Section>
          )}

          {pack.facts?.length > 0 && (
            <Section title={`Facts & figures (${pack.facts.length})`} expanded={expanded[`Facts & figures (${pack.facts.length})`] !== false} onToggle={toggle}>
              <ul className="list-disc pl-5 space-y-1">
                {pack.facts.map((f, i) => (
                  <li key={i}>{typeof f === 'string' ? f : `${f.text || f.sentence || ''} — p.${f.pageNumber || f.page || '?'}`}</li>
                ))}
              </ul>
            </Section>
          )}

          {pack.quizQuestions?.length > 0 && (
            <Section title={`Quiz (${pack.quizQuestions.length} questions) — answer them, then submit for your score`} expanded={expanded[`Quiz (${pack.quizQuestions.length} questions) — answer them, then submit for your score`] !== false} onToggle={toggle}>
              <InteractiveQuiz questions={pack.quizQuestions} />
            </Section>
          )}

          {pack.flashcards?.length > 0 && (
            <Section title={`Flashcards (${pack.flashcards.length})`} expanded={expanded[`Flashcards (${pack.flashcards.length})`] !== false} onToggle={toggle}>
              {pack.flashcards.map((c, i) => (
                <div key={i} className="border-b border-zinc-100 dark:border-zinc-800 pb-2 last:border-0">
                  <p className="font-medium text-zinc-900 dark:text-white">Q: {c.front}</p>
                  <p className="mt-0.5">A: {c.back}</p>
                </div>
              ))}
            </Section>
          )}

          {pack.answers?.length > 0 && (
            <Section title="Deep-dive answers" expanded={expanded["Deep-dive answers"] !== false} onToggle={toggle}>
              {pack.answers.map((a, i) => (
                <div key={i} className="border-b border-zinc-100 dark:border-zinc-800 pb-2 last:border-0">
                  <p className="font-medium text-zinc-900 dark:text-white">{a.question}</p>
                  <p className="mt-0.5">{a.answer}</p>
                </div>
              ))}
            </Section>
          )}

          {pack.gaps?.length > 0 && (
            <Section title="Gaps — what the document does not state" expanded={expanded["Gaps — what the document does not state"] !== false} onToggle={toggle}>
              <ul className="list-disc pl-5 space-y-1">
                {pack.gaps.map((g, i) => <li key={i}>{typeof g === 'string' ? g : g.note || g.text}</li>)}
              </ul>
            </Section>
          )}

          {pack.followUps?.length > 0 && (
            <Section title="Suggested follow-ups" expanded={expanded["Suggested follow-ups"] !== false} onToggle={toggle}>
              <ul className="list-disc pl-5 space-y-1">
                {pack.followUps.map((f, i) => <li key={i}>{f}</li>)}
              </ul>
            </Section>
          )}

          {pack.reportData && (
            <Section title={pack.reportData.title || 'Report'} expanded={expanded[pack.reportData.title || 'Report'] !== false} onToggle={toggle}>
              <p>{pack.reportData.executiveSummary}</p>
              {(pack.reportData.keyFindings || []).length > 0 && (
                <ul className="list-disc pl-5 space-y-1">
                  {pack.reportData.keyFindings.map((f, i) => <li key={i}>{f}</li>)}
                </ul>
              )}
            </Section>
          )}
        </div>
      )}

      {/* Past runs */}
      {automationRuns.length > 0 && (
        <div className="bg-white dark:bg-gradient-to-b dark:from-zinc-900/90 dark:to-black/95 border border-zinc-200 dark:border-red-950/50 rounded-2xl overflow-hidden">
          <div className="px-5 py-4 border-b border-zinc-200 dark:border-red-950/50">
            <h2 className="font-semibold text-zinc-900 dark:text-white">Past automation runs</h2>
          </div>
          <div className="divide-y divide-zinc-200 dark:divide-zinc-800">
            {automationRuns.map((r) => (
              <button
                key={r._id}
                type="button"
                onClick={() => setActiveAutomation(r)}
                className="w-full text-left px-5 py-3 hover:bg-zinc-50 dark:hover:bg-zinc-900/60 flex items-center justify-between gap-3"
              >
                <span className="text-sm text-zinc-800 dark:text-zinc-200">
                  <span className="font-medium">{r.workflow}</span>
                  {' — '}
                  {documents.find((d) => d._id === r.documentId)?.originalName || 'document'}
                </span>
                <span className="text-xs text-zinc-500 dark:text-zinc-400 shrink-0">
                  {new Date(r.createdAt).toLocaleString()}
                </span>
              </button>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
