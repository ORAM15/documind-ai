import { useState, useEffect, useRef } from 'react';
import { useSearchParams } from 'react-router-dom';
import {
  Send,
  Bot,
  User,
  Loader2,
  AlertCircle,
  BookOpen,
  Sparkles,
  ChevronDown,
  ChevronUp,
} from 'lucide-react';
import { useAppStore } from '../store/index.js';
import { Link } from 'react-router-dom';
import { aiApi, agentsApi } from '../services/api.js';
import { verificationWithConfidence } from '../components/common/verificationLabel.js';

const AGENT_LABELS = {
  orchestrator: 'Orchestrator',
  documentAnalysis: 'Document Analysis',
  retrieval: 'Retrieval',
  research: 'Research',
  answerGeneration: 'Answer Generation',
  summarization: 'Summarisation',
  questionGeneration: 'Question Generation',
  report: 'Report',
  verification: 'Verification',
};

const describeLog = (log) => {
  const out = log.outputSnapshot || {};
  switch (log.agentName) {
    case 'orchestrator':
      return `Plan: ${(out.executionPlan || []).map((a) => AGENT_LABELS[a] || a).join(' → ')}`;
    case 'documentAnalysis':
      return `${out.pageCount ?? '?'} pages • relevant pages: ${(out.relevantPages || []).join(', ') || '—'}`;
    case 'retrieval':
      return `${out.chunkCount ?? '?'} chunks • pages ${(out.sourcePages || []).join(', ') || '—'}`;
    case 'research':
      return out.note || 'External research skipped — PDF evidence used.';
    case 'answerGeneration':
      return `Answer checked against pages ${(out.sourcePages || []).join(', ') || '—'}`;
    case 'summarization':
      return `${out.keyPointCount ?? '?'} key points • ${out.sectionCount ?? '?'} sections`;
    case 'questionGeneration':
      return `${out.questionCount ?? out.flashcardCount ?? '?'} generated`;
    case 'report':
      return `${out.citationCount ?? '?'} citations`;
    case 'verification':
      return verificationWithConfidence(out.status, out.confidenceScore);
    default:
      return '';
  }
};

export default function ChatPage() {
  const { documents, selectedDocumentId, setSelectedDocumentId, indexDocument } = useAppStore();
  const [mode, setMode] = useState('rag'); // 'rag' | 'agent'
  const [input, setInput] = useState('');
  const [messages, setMessages] = useState([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [expandedSources, setExpandedSources] = useState({});
  const [expandedAgents, setExpandedAgents] = useState({});

  const selectedDoc = documents.find((d) => d._id === selectedDocumentId) || null;
  const isAllDocs = selectedDocumentId === 'all';
  const hasSelection = isAllDocs || Boolean(selectedDoc);
  const messagesEndRef = useRef(null);

  useEffect(() => {
    messagesEndRef.current?.scrollIntoView({ behavior: 'smooth', block: 'end' });
  }, [messages, loading]);

  // Deep link from the Documents outline: ?doc=<id>&q=<question>
  const [searchParams, setSearchParams] = useSearchParams();
  const prefillDone = useRef(false);
  useEffect(() => {
    if (prefillDone.current) return;
    const doc = searchParams.get('doc');
    const q = searchParams.get('q');
    if (!doc && !q) return;
    prefillDone.current = true;
    if (doc) setSelectedDocumentId(doc);
    if (q) setInput(q);
    setSearchParams({}, { replace: true });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const toggleSources = (idx) => {
    setExpandedSources((prev) => ({ ...prev, [idx]: !prev[idx] }));
  };

  const handleSend = async (e, overrideQuestion) => {
    if (e) e.preventDefault();
    const raw = overrideQuestion ?? input;
    if (!raw.trim() || !selectedDocumentId || loading) return;

    const question = raw.trim();
    setInput('');
    setError('');
    setMessages((prev) => [...prev, { role: 'user', content: question }]);
    setLoading(true);

    try {
      // Auto-index extracted PDFs if the user hasn't indexed them yet
      // (skipped for "All documents" — those are auto-indexed on upload).
      if (selectedDocumentId !== 'all' && selectedDoc && (!selectedDoc.chunkCount || selectedDoc.chunkCount === 0) && selectedDoc.extractionStatus === 'extracted') {
        await indexDocument(selectedDocumentId);
      }

      if (mode === 'rag') {
        const res = await aiApi.ask({
          documentId: selectedDocumentId,
          question,
          topK: 5,
        });
        setMessages((prev) => [
          ...prev,
          {
            role: 'assistant',
            content: res.answer,
            sourcePages: res.sourcePages || [],
            sources: res.sources || [],
            followUps: res.followUps || [],
            confidence: res.confidence,
            model: res.model || 'extractive',
            mode: 'rag',
          },
        ]);
      } else {
        const res = await agentsApi.run({
          documentId: selectedDocumentId,
          query: question,
          taskType: 'auto',
        });
        const r = res.result || {};
        setMessages((prev) => [
          ...prev,
          {
            role: 'assistant',
            content: r.answer || r.summary?.overview || 'Workflow completed.',
            sourcePages: r.sourcePages || [],
            verificationStatus: r.verificationStatus,
            confidenceScore: r.confidenceScore,
            model: r.model || 'extractive',
            executionPlan: res.executionPlan || [],
            agentLogs: res.agentLogs || [],
            totalDurationMs: res.totalDurationMs,
            mode: 'agent',
          },
        ]);
      }
    } catch (err) {
      setError(err.message);
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="max-w-5xl mx-auto h-[calc(100vh-8rem)] flex flex-col bg-white dark:bg-gradient-to-b dark:from-zinc-900/90 dark:to-black/95 border border-zinc-200 dark:border-red-950/50 rounded-2xl overflow-hidden">
      {/* Chat Header */}
      <div className="px-5 py-3.5 border-b border-zinc-200 dark:border-red-950/50 flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-3">
          <h1 className="font-semibold text-zinc-900 dark:text-white">AI Document Chat</h1>
          <select
            value={selectedDocumentId || ''}
            onChange={(e) => setSelectedDocumentId(e.target.value || null)}
            className="bg-zinc-100 dark:bg-zinc-900/90 border border-zinc-200 dark:border-zinc-800 rounded-lg px-2.5 py-1 text-xs font-medium max-w-[220px]"
          >
            {documents.length === 0 ? (
              <option value="">No PDFs uploaded</option>
            ) : (
              <>
                <option value="all">All documents — ask across every PDF</option>
                {documents.map((d) => (
                  <option key={d._id} value={d._id}>
                    {d.originalName}
                  </option>
                ))}
              </>
            )}
          </select>
        </div>

        {/* Mode Switcher */}
        <div className="flex items-center bg-zinc-100 dark:bg-zinc-900/90 p-1 rounded-xl text-xs font-medium">
          <button
            type="button"
            onClick={() => setMode('rag')}
            className={`px-3 py-1 rounded-lg transition-colors ${
              mode === 'rag'
                ? 'bg-white dark:bg-zinc-800 text-red-600 dark:text-rose-300 shadow-sm'
                : 'text-zinc-500 dark:text-zinc-400'
            }`}
          >
            Fast RAG
          </button>
          <button
            type="button"
            onClick={() => setMode('agent')}
            className={`px-3 py-1 rounded-lg flex items-center gap-1 transition-colors ${
              mode === 'agent'
                ? 'bg-white dark:bg-zinc-800 text-red-600 dark:text-rose-300 shadow-sm'
                : 'text-zinc-500 dark:text-zinc-400'
            }`}
          >
            <Sparkles className="w-3 h-3" />
            Multi-Agent
          </button>
        </div>
      </div>

      {/* Messages Area */}
      <div className="flex-1 p-5 overflow-y-auto space-y-4">
        {!hasSelection ? (
          <div className="h-full flex flex-col items-center justify-center text-center gap-2 text-sm text-zinc-500 dark:text-zinc-400 px-4">
            <Bot className="w-10 h-10 text-red-500/70" />
            <p className="font-medium text-zinc-800 dark:text-zinc-100">No PDF selected yet</p>
            <p>
              <Link to="/documents" className="text-red-600 dark:text-red-400 font-medium hover:underline">
                Upload a PDF
              </Link>{' '}
              first, then come back and ask it anything — answers cite the exact pages.
            </p>
          </div>
        ) : messages.length === 0 ? (
          <div className="h-full flex flex-col items-center justify-center text-center text-zinc-500 dark:text-zinc-400 max-w-md mx-auto">
            <Bot className="w-10 h-10 text-red-500 mb-3" />
            <p className="font-medium text-zinc-800 dark:text-zinc-200">
              {isAllDocs
                ? 'Ask anything across all your PDFs'
                : `Ask anything about ${selectedDoc.originalName}`}
            </p>
            <p className="text-xs mt-1">
              {isAllDocs
                ? 'Answers cite the document and page each fact came from.'
                : (selectedDoc.chunkCount || 0) === 0
                  ? 'Tip: Index this PDF in PDF Management first for semantic vector search.'
                  : `Indexed with ${selectedDoc.chunkCount} chunks. Answers include page citations.`}
            </p>
            <div className="flex flex-wrap justify-center gap-2 mt-4">
              {[
                'Summarise this document in simple words',
                'What are the key points?',
                'What should I study first?',
              ].map((q) => (
                <button
                  key={q}
                  type="button"
                  onClick={() => handleSend(null, q)}
                  className="px-3 py-1.5 rounded-full text-xs font-medium bg-red-500/10 text-red-600 dark:text-red-400 hover:bg-red-500/20"
                >
                  {q}
                </button>
              ))}
            </div>
          </div>
        ) : (
          messages.map((msg, idx) => (
            <div
              key={idx}
              className={`flex gap-3 ${msg.role === 'user' ? 'justify-end' : 'justify-start'}`}
            >
              {msg.role === 'assistant' && (
                <div className="w-8 h-8 rounded-xl bg-gradient-to-br from-red-600 via-rose-600 to-black text-white flex items-center justify-center shrink-0">
                  <Bot className="w-4 h-4" />
                </div>
              )}

              <div
                className={`max-w-[80%] rounded-2xl px-4 py-3 text-sm ${
                  msg.role === 'user'
                    ? 'bg-gradient-to-br from-red-600 via-rose-600 to-black text-white'
                    : 'bg-zinc-100 dark:bg-zinc-900/90 text-zinc-800 dark:text-zinc-100'
                }`}
              >
                <p className="whitespace-pre-wrap leading-relaxed">{msg.content}</p>

                {/* Citations & Agent Badges */}
                {msg.role === 'assistant' && (
                  <div className="mt-3 pt-2.5 border-t border-zinc-200/70 dark:border-red-950/40 space-y-2">
                    <div className="flex flex-wrap items-center gap-1.5 text-xs">
                      {msg.sourcePages?.length > 0 && (
                        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-red-500/10 text-red-600 dark:text-red-400 font-medium">
                          <BookOpen className="w-3 h-3" />
                          Pages: {msg.sourcePages.join(', ')}
                        </span>
                      )}
                      {msg.verificationStatus && (
                        <span className="px-2 py-0.5 rounded-md bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 font-medium">
                          {verificationWithConfidence(msg.verificationStatus, msg.confidenceScore)}
                        </span>
                      )}
                      {msg.confidence != null && !msg.verificationStatus && (
                        <span className="px-2 py-0.5 rounded-md bg-sky-500/10 text-sky-600 dark:text-sky-400 font-medium">
                          Confidence {Math.round(msg.confidence * 100)}%
                        </span>
                      )}
                      {msg.model && (
                        <span className="px-2 py-0.5 rounded-md bg-violet-500/10 text-violet-600 dark:text-violet-400 font-medium">
                          {msg.model === 'gemini' ? 'AI model' : 'Extractive — from your PDF'}
                        </span>
                      )}
                    </div>

                    {msg.mode === 'agent' && msg.agentLogs?.length > 0 && (
                      <div>
                        <button
                          type="button"
                          onClick={() =>
                            setExpandedAgents((prev) => ({ ...prev, [idx]: !prev[idx] }))
                          }
                          className="text-xs text-zinc-500 dark:text-zinc-400 hover:text-red-500 flex items-center gap-1"
                        >
                          {expandedAgents[idx] ? (
                            <ChevronUp className="w-3.5 h-3.5" />
                          ) : (
                            <ChevronDown className="w-3.5 h-3.5" />
                          )}
                          {expandedAgents[idx] ? 'Hide' : 'Show'} how the agents worked (
                          {msg.agentLogs.length} steps
                          {msg.totalDurationMs != null ? ` • ${msg.totalDurationMs}ms` : ''})
                        </button>
                        {expandedAgents[idx] && (
                          <div className="mt-2 space-y-1.5">
                            {msg.agentLogs.map((log, lIdx) => (
                              <div
                                key={lIdx}
                                className="p-2 rounded-lg bg-white dark:bg-gradient-to-b dark:from-zinc-900/90 dark:to-black/95 border border-zinc-200 dark:border-zinc-800 text-xs text-zinc-600 dark:text-zinc-300"
                              >
                                <span className="font-semibold text-red-500">
                                  {AGENT_LABELS[log.agentName] || log.agentName}
                                </span>
                                {' • '}
                                {describeLog(log)}
                                <span className="text-zinc-400"> ({log.durationMs}ms)</span>
                              </div>
                            ))}
                          </div>
                        )}
                      </div>
                    )}

                    {msg.followUps?.length > 0 && (
                      <div className="flex flex-wrap gap-1.5">
                        {msg.followUps.map((q, qIdx) => (
                          <button
                            key={qIdx}
                            type="button"
                            onClick={() => handleSend(null, q)}
                            className="px-2 py-1 rounded-full text-xs bg-red-500/10 text-red-600 dark:text-red-400 hover:bg-red-500/20 font-medium text-left"
                          >
                            {q}
                          </button>
                        ))}
                      </div>
                    )}

                    {msg.sources?.length > 0 && (
                      <div>
                        <button
                          type="button"
                          onClick={() => toggleSources(idx)}
                          className="text-xs text-zinc-500 dark:text-zinc-400 hover:text-red-500 flex items-center gap-1"
                        >
                          {expandedSources[idx] ? (
                            <ChevronUp className="w-3.5 h-3.5" />
                          ) : (
                            <ChevronDown className="w-3.5 h-3.5" />
                          )}
                          {expandedSources[idx] ? 'Hide' : 'Show'} {msg.sources.length} retrieved passage(s)
                        </button>
                        {expandedSources[idx] && (
                          <div className="mt-2 space-y-1.5">
                            {msg.sources.map((s, sIdx) => (
                              <div
                                key={sIdx}
                                className="p-2 rounded-lg bg-white dark:bg-gradient-to-b dark:from-zinc-900/90 dark:to-black/95 border border-zinc-200 dark:border-zinc-800 text-xs text-zinc-600 dark:text-zinc-300"
                              >
                                <span className="font-semibold text-red-500">
                                  {s.documentName ? `${s.documentName} — ` : ''}Page {s.pageNumber}:
                                </span>{' '}
                                {s.excerpt}
                              </div>
                            ))}
                          </div>
                        )}
                      </div>
                    )}
                  </div>
                )}
              </div>

              {msg.role === 'user' && (
                <div className="w-8 h-8 rounded-xl bg-zinc-200 dark:bg-zinc-800 text-zinc-700 dark:text-zinc-200 flex items-center justify-center shrink-0">
                  <User className="w-4 h-4" />
                </div>
              )}
            </div>
          ))
        )}

        <div ref={messagesEndRef} />
        {loading && (
          <div className="flex items-center gap-2 text-xs text-zinc-500 dark:text-zinc-400">
            <Loader2 className="w-4 h-4 animate-spin text-red-500" />
            {mode === 'rag' ? 'Searching PDF chunks & generating answer...' : 'Running LangGraph multi-agent pipeline...'}
          </div>
        )}
      </div>

      {error && (
        <div className="mx-5 mb-2 flex items-center gap-2 text-xs text-rose-600 dark:text-rose-400 bg-rose-50 dark:bg-rose-950/40 px-3 py-2 rounded-xl border border-rose-200 dark:border-rose-800">
          <AlertCircle className="w-4 h-4 shrink-0" />
          <span>{error}</span>
        </div>
      )}

      {/* Input Bar */}
      <form
        onSubmit={handleSend}
        className="p-4 border-t border-zinc-200 dark:border-red-950/50 flex items-center gap-3"
      >
        <input
          type="text"
          value={input}
          onChange={(e) => setInput(e.target.value)}
          disabled={!selectedDocumentId || loading}
          placeholder={
            selectedDocumentId
              ? 'Ask a question about this PDF...'
              : 'Select a PDF first...'
          }
          className="flex-1 px-4 py-2.5 rounded-xl bg-zinc-100 dark:bg-zinc-900/90 border border-zinc-200 dark:border-zinc-800 text-sm focus:outline-none focus:ring-2 focus:ring-red-500"
        />
        <button
          type="submit"
          disabled={!selectedDocumentId || !input.trim() || loading}
          className="px-4 py-2.5 rounded-xl bg-gradient-to-r from-red-600 via-rose-600 to-red-700 hover:from-red-500 hover:via-rose-500 hover:to-red-600 disabled:opacity-50 text-white text-sm font-medium flex items-center gap-2"
        >
          <Send className="w-4 h-4" />
          Send
        </button>
      </form>
    </div>
  );
}
