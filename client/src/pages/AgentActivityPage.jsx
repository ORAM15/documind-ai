import { useEffect, useState } from 'react';
import {
  Play,
  Loader2,
  CheckCircle2,
  XCircle,
  Clock,
  RefreshCw,
  AlertCircle,
  ShieldCheck,
} from 'lucide-react';
import { useAppStore } from '../store/index.js';
import { agentsApi } from '../services/api.js';
import DocumentPicker from '../components/DocumentPicker.jsx';
import { verificationWithConfidence } from '../components/common/verificationLabel.js';

export default function AgentActivityPage() {
  const {
    documents,
    selectedDocumentId,
    setSelectedDocumentId,
    runs,
    activeRun,
    agentRunning,
    agentError,
    fetchRuns,
    runWorkflow,
    setActiveRun,
    pushToast,
  } = useAppStore();

  const [query, setQuery] = useState('');
  const [taskType, setTaskType] = useState('auto');
  const [maxIterations, setMaxIterations] = useState(3);

  useEffect(() => {
    fetchRuns();
  }, [fetchRuns]);

  const handleRun = async (e) => {
    e.preventDefault();
    if (!selectedDocumentId || !query.trim()) return;
    await runWorkflow({
      documentId: selectedDocumentId,
      query: query.trim(),
      taskType,
      maxIterations,
    });
  };

  const [refreshing, setRefreshing] = useState(false);
  const handleRefresh = async () => {
    setRefreshing(true);
    try {
      await fetchRuns();
    } finally {
      setRefreshing(false);
    }
  };

  const handleSelectRun = async (runId) => {
    try {
      const { run } = await agentsApi.getRunById(runId);
      setActiveRun(run);
    } catch (err) {
      pushToast('error', `Could not open that run: ${err.message}`);
    }
  };

  const displayedRun = activeRun || runs[0] || null;

  return (
    <div className="max-w-7xl mx-auto space-y-6">
      <div>
        <h1 className="text-2xl font-bold text-zinc-900 dark:text-white">
          Multi-Agent Workflow & Activity
        </h1>
        <p className="text-sm text-zinc-500 dark:text-zinc-400">
          Execute the 9-agent LangGraph pipeline and inspect real backend execution logs, retries, and tool outputs.
        </p>
      </div>

      {/* Workflow Launcher */}
      <form
        onSubmit={handleRun}
        className="bg-white dark:bg-gradient-to-b dark:from-zinc-900/90 dark:to-black/95 border border-zinc-200 dark:border-red-950/50 rounded-2xl p-5 space-y-4"
      >
        <DocumentPicker
          documents={documents}
          value={selectedDocumentId}
          onChange={setSelectedDocumentId}
          label="Choose a PDF for the agents to work on"
        />

        <div className="grid grid-cols-1 md:grid-cols-12 gap-3">
          <div className="md:col-span-6">
            <label className="block text-xs font-medium text-zinc-500 dark:text-zinc-400 mb-1">
              Instruction / Query
            </label>
            <input
              type="text"
              required
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="e.g., Summarize key methodologies and verify claims"
              className="w-full px-3.5 py-2 rounded-xl bg-zinc-50 dark:bg-zinc-900/90 border border-zinc-200 dark:border-zinc-800 text-sm focus:outline-none focus:ring-2 focus:ring-red-500"
            />
          </div>

          <div className="md:col-span-3">
            <label className="block text-xs font-medium text-zinc-500 dark:text-zinc-400 mb-1">
              Task Type
            </label>
            <select
              value={taskType}
              onChange={(e) => setTaskType(e.target.value)}
              className="w-full px-3 py-2 rounded-xl bg-zinc-50 dark:bg-zinc-900/90 border border-zinc-200 dark:border-zinc-800 text-sm"
            >
              <option value="auto">Auto (Orchestrator)</option>
              <option value="qa">Grounded Q&A</option>
              <option value="summary">Summarization</option>
              <option value="quiz">Quiz Generation</option>
              <option value="research">External Research</option>
              <option value="report">Full Report</option>
            </select>
          </div>

          <div className="md:col-span-3 flex items-end gap-2">
            <div className="w-20">
              <label className="block text-xs font-medium text-zinc-500 dark:text-zinc-400 mb-1">
                Max Retry
              </label>
              <input
                type="number"
                min={1}
                max={5}
                value={maxIterations}
                onChange={(e) => setMaxIterations(Number(e.target.value) || 3)}
                className="w-full px-2.5 py-2 rounded-xl bg-zinc-50 dark:bg-zinc-900/90 border border-zinc-200 dark:border-zinc-800 text-sm"
              />
            </div>
            <button
              type="submit"
              disabled={!selectedDocumentId || agentRunning}
              className="flex-1 py-2 px-4 rounded-xl bg-gradient-to-r from-red-600 via-rose-600 to-red-700 hover:from-red-500 hover:via-rose-500 hover:to-red-600 disabled:opacity-50 text-white text-sm font-medium flex items-center justify-center gap-2"
            >
              {agentRunning ? <Loader2 className="w-4 h-4 animate-spin" /> : <Play className="w-4 h-4" />}
              {agentRunning ? 'Running...' : 'Run Agents'}
            </button>
          </div>
        </div>

        {agentError && (
          <div className="flex items-center gap-2 text-xs text-rose-600 dark:text-rose-400 bg-rose-50 dark:bg-rose-950/40 px-3 py-2 rounded-xl border border-rose-200 dark:border-rose-800">
            <AlertCircle className="w-4 h-4 shrink-0" />
            <span>{agentError}</span>
          </div>
        )}
      </form>

      {/* Main Grid: Past Runs + Active Run Inspector */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        {/* Run History */}
        <div className="lg:col-span-4 bg-white dark:bg-gradient-to-b dark:from-zinc-900/90 dark:to-black/95 border border-zinc-200 dark:border-red-950/50 rounded-2xl p-4 space-y-2 h-fit">
          <div className="flex items-center justify-between px-2 pb-1">
            <h2 className="text-xs font-semibold uppercase tracking-wider text-zinc-500 dark:text-zinc-400">
              Recent Runs ({runs.length})
            </h2>
            <button
              type="button"
              onClick={handleRefresh}
              className="text-zinc-400 hover:text-red-500"
              title="Refresh"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${refreshing ? 'animate-spin' : ''}`} />
            </button>
          </div>
          {runs.length === 0 ? (
            <p className="text-sm text-zinc-500 dark:text-zinc-400 px-2 py-4">
              No agent runs yet — write an instruction above and press
              &quot;Run Agents&quot; to watch the 9 agents work.
            </p>
          ) : (
            runs.map((r) => {
              const id = r._id || r.runId;
              const active = (displayedRun?._id || displayedRun?.runId) === id;
              return (
                <button
                  key={id}
                  type="button"
                  onClick={() => handleSelectRun(id)}
                  className={`w-full text-left p-3 rounded-xl border transition-all ${
                    active
                      ? 'border-red-500 bg-red-50/80 dark:bg-red-950/35'
                      : 'border-transparent hover:bg-zinc-100 dark:hover:bg-red-950/30/60'
                  }`}
                >
                  <p className="text-sm font-medium text-zinc-900 dark:text-white truncate">
                    {r.userQuery}
                  </p>
                  <div className="flex items-center gap-2 mt-1 text-xs text-zinc-500 dark:text-zinc-400">
                    <span className="uppercase font-semibold text-red-500">{r.taskType}</span>
                    <span>•</span>
                    <span>{r.status}</span>
                    <span>•</span>
                    <span>{r.totalDurationMs || 0} ms</span>
                  </div>
                </button>
              );
            })
          )}
        </div>

        {/* Active Run Telemetry */}
        <div className="lg:col-span-8 bg-white dark:bg-gradient-to-b dark:from-zinc-900/90 dark:to-black/95 border border-zinc-200 dark:border-red-950/50 rounded-2xl p-5 space-y-5">
          {!displayedRun ? (
            <div className="py-12 text-center text-sm text-zinc-500 dark:text-zinc-400">
              Run a workflow above or select a past run to inspect real agent activity.
            </div>
          ) : (
            <>
              {/* Summary Metrics */}
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                <div className="p-3 rounded-xl bg-zinc-50 dark:bg-zinc-900/70">
                  <p className="text-xs text-zinc-500 dark:text-zinc-400">Status</p>
                  <p className="text-sm font-semibold text-zinc-900 dark:text-white capitalize">
                    {displayedRun.status}
                  </p>
                </div>
                <div className="p-3 rounded-xl bg-zinc-50 dark:bg-zinc-900/70">
                  <p className="text-xs text-zinc-500 dark:text-zinc-400">Verification</p>
                  <p className="text-sm font-semibold text-emerald-600 dark:text-emerald-400 flex items-center gap-1">
                    <ShieldCheck className="w-4 h-4" />
                    {verificationWithConfidence(
                      displayedRun.result?.verificationStatus,
                      displayedRun.result?.confidenceScore
                    )}
                  </p>
                </div>
                <div className="p-3 rounded-xl bg-zinc-50 dark:bg-zinc-900/70">
                  <p className="text-xs text-zinc-500 dark:text-zinc-400">Retries / Iterations</p>
                  <p className="text-sm font-semibold text-zinc-900 dark:text-white">
                    {displayedRun.iterationCount || 0}
                  </p>
                </div>
                <div className="p-3 rounded-xl bg-zinc-50 dark:bg-zinc-900/70">
                  <p className="text-xs text-zinc-500 dark:text-zinc-400">Duration / Tokens</p>
                  <p className="text-sm font-semibold text-zinc-900 dark:text-white">
                    {displayedRun.totalDurationMs || 0} ms • {displayedRun.totalTokensUsed || 0} tok
                  </p>
                </div>
              </div>

              {/* Execution Plan */}
              {displayedRun.executionPlan?.length > 0 && (
                <div>
                  <h3 className="text-xs font-semibold uppercase tracking-wider text-zinc-500 dark:text-zinc-400 mb-2">
                    Orchestrator Execution Plan
                  </h3>
                  <div className="flex flex-wrap items-center gap-2">
                    {displayedRun.executionPlan.map((step, i) => (
                      <span
                        key={i}
                        className="px-2.5 py-1 rounded-lg text-xs font-medium bg-red-500/10 text-red-600 dark:text-red-400"
                      >
                        {i + 1}. {step}
                      </span>
                    ))}
                  </div>
                </div>
              )}

              {/* Real Agent Logs Timeline */}
              <div>
                <h3 className="text-xs font-semibold uppercase tracking-wider text-zinc-500 dark:text-zinc-400 mb-2">
                  Agent Execution Timeline ({displayedRun.agentLogs?.length || 0} steps)
                </h3>
                <div className="space-y-2.5">
                  {(displayedRun.agentLogs || []).map((log, idx) => (
                    <div
                      key={idx}
                      className="p-3.5 rounded-xl border border-zinc-200 dark:border-red-950/50 bg-zinc-50/70 dark:bg-zinc-900/90/40"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <div className="flex items-center gap-2">
                          {log.status === 'completed' ? (
                            <CheckCircle2 className="w-4 h-4 text-emerald-500" />
                          ) : (
                            <XCircle className="w-4 h-4 text-rose-500" />
                          )}
                          <span className="font-semibold text-sm text-zinc-900 dark:text-white">
                            {log.agentName}
                          </span>
                          {log.retryCount > 0 && (
                            <span className="text-xs px-2 py-0.5 rounded bg-amber-500/10 text-amber-600 dark:text-amber-400">
                              Retry #{log.retryCount}
                            </span>
                          )}
                        </div>
                        <span className="text-xs text-zinc-500 dark:text-zinc-400 flex items-center gap-1">
                          <Clock className="w-3 h-3" />
                          {log.durationMs ?? 0} ms
                        </span>
                      </div>

                      {log.error && (
                        <p className="mt-1.5 text-xs text-rose-600 dark:text-rose-400">
                          Error: {log.error}
                        </p>
                      )}

                      {log.outputSnapshot && (
                        <pre className="mt-2 p-2 rounded-lg bg-white dark:bg-gradient-to-b dark:from-zinc-900/90 dark:to-black/95 text-[11px] text-zinc-600 dark:text-zinc-300 overflow-x-auto">
                          {JSON.stringify(log.outputSnapshot, null, 2)}
                        </pre>
                      )}
                    </div>
                  ))}
                </div>
              </div>

              {/* Result Preview */}
              {displayedRun.result?.answer && (
                <div>
                  <h3 className="text-xs font-semibold uppercase tracking-wider text-zinc-500 dark:text-zinc-400 mb-2">
                    Final Output
                  </h3>
                  <div className="p-4 rounded-xl bg-zinc-50 dark:bg-zinc-900/70 text-sm text-zinc-800 dark:text-zinc-200 whitespace-pre-wrap">
                    {displayedRun.result.answer}
                  </div>
                </div>
              )}
            </>
          )}
        </div>
      </div>
    </div>
  );
}
