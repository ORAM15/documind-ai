import { useState, useEffect } from 'react';
import {
  GraduationCap,
  Loader2,
  CheckCircle2,
  XCircle,
  RotateCcw,
  AlertCircle,
} from 'lucide-react';
import { useAppStore } from '../store/index.js';

export default function QuizPage() {
  const {
    documents,
    selectedDocumentId,
    runs,
    agentRunning,
    agentError,
    runWorkflow,
    fetchRuns,
  } = useAppStore();

  const [prompt, setPrompt] = useState('Generate 5 multiple choice study questions');
  const [generatedQuestions, setGeneratedQuestions] = useState(null);
  const [answers, setAnswers] = useState({});
  const [submitted, setSubmitted] = useState(false);

  useEffect(() => {
    fetchRuns();
  }, [fetchRuns]);

  const latestQuizRun = runs.find((r) => r.result?.quizQuestions?.length > 0);
  const questions = generatedQuestions ?? latestQuizRun?.result?.quizQuestions ?? [];

  const handleGenerate = async (e) => {
    e.preventDefault();
    if (!selectedDocumentId || !prompt.trim()) return;
    setSubmitted(false);
    setAnswers({});

    const res = await runWorkflow({
      documentId: selectedDocumentId,
      query: prompt.trim(),
      taskType: 'quiz',
    });

    if (res?.result?.quizQuestions) {
      setGeneratedQuestions(res.result.quizQuestions);
    }
  };

  const mcqQuestions = questions.filter((q) => q.type !== 'short_answer');
  const score = mcqQuestions.reduce((acc, q) => {
    const qIdx = questions.indexOf(q);
    return answers[qIdx] === q.correctAnswer ? acc + 1 : acc;
  }, 0);

  const selectedDoc = documents.find((d) => d._id === selectedDocumentId);

  return (
    <div className="max-w-4xl mx-auto space-y-6">
      <div>
        <h1 className="text-2xl font-bold text-zinc-900 dark:text-white">Quiz & Study Tools</h1>
        <p className="text-sm text-zinc-500 dark:text-zinc-400">
          Generate grounded MCQs and study questions from your PDF and test your understanding.
        </p>
      </div>

      <form
        onSubmit={handleGenerate}
        className="bg-white dark:bg-gradient-to-b dark:from-zinc-900/90 dark:to-black/95 border border-zinc-200 dark:border-red-950/50 rounded-2xl p-5 flex flex-col sm:flex-row gap-3"
      >
        <input
          type="text"
          required
          value={prompt}
          onChange={(e) => setPrompt(e.target.value)}
          placeholder="e.g., Generate 5 medium difficulty MCQs"
          className="flex-1 px-4 py-2.5 rounded-xl bg-zinc-50 dark:bg-zinc-900/90 border border-zinc-200 dark:border-zinc-800 text-sm focus:outline-none focus:ring-2 focus:ring-red-500"
        />
        <button
          type="submit"
          disabled={!selectedDocumentId || agentRunning}
          className="px-5 py-2.5 rounded-xl bg-gradient-to-r from-red-600 via-rose-600 to-red-700 hover:from-red-500 hover:via-rose-500 hover:to-red-600 disabled:opacity-50 text-white text-sm font-medium flex items-center justify-center gap-2"
        >
          {agentRunning ? <Loader2 className="w-4 h-4 animate-spin" /> : <GraduationCap className="w-4 h-4" />}
          {agentRunning ? 'Generating Quiz...' : 'Generate Quiz'}
        </button>
      </form>

      {selectedDoc && (
        <p className="text-xs text-zinc-500 dark:text-zinc-400">
          Active PDF: <span className="font-medium text-zinc-700 dark:text-zinc-200">{selectedDoc.originalName}</span>
        </p>
      )}

      {agentError && (
        <div className="flex items-center gap-2 text-xs text-rose-600 dark:text-rose-400 bg-rose-50 dark:bg-rose-950/40 px-3 py-2 rounded-xl border border-rose-200 dark:border-rose-800">
          <AlertCircle className="w-4 h-4 shrink-0" />
          <span>{agentError}</span>
        </div>
      )}

      {questions.length === 0 ? (
        <div className="bg-white dark:bg-gradient-to-b dark:from-zinc-900/90 dark:to-black/95 border border-zinc-200 dark:border-red-950/50 rounded-2xl p-10 text-center text-sm text-zinc-500 dark:text-zinc-400">
          No study questions generated yet. Click &quot;Generate Quiz&quot; above.
        </div>
      ) : (
        <div className="space-y-4">
          {submitted && (
            <div className="p-4 rounded-2xl bg-gradient-to-br from-red-600 via-rose-600 to-black text-white flex items-center justify-between">
              <div>
                <p className="text-xs uppercase tracking-wider opacity-80">Quiz Score</p>
                <p className="text-2xl font-bold">
                  {score} / {mcqQuestions.length || questions.length} (
                  {Math.round((score / Math.max(1, mcqQuestions.length || questions.length)) * 100)}%)
                </p>
              </div>
              <button
                type="button"
                onClick={() => {
                  setSubmitted(false);
                  setAnswers({});
                }}
                className="px-3.5 py-2 rounded-xl bg-white/15 hover:bg-white/25 text-xs font-medium flex items-center gap-1.5"
              >
                <RotateCcw className="w-3.5 h-3.5" />
                Retake
              </button>
            </div>
          )}

          {questions.map((q, idx) => {
            const selected = answers[idx];
            const isCorrect = selected === q.correctAnswer;

            return (
              <div
                key={idx}
                className="bg-white dark:bg-gradient-to-b dark:from-zinc-900/90 dark:to-black/95 border border-zinc-200 dark:border-red-950/50 rounded-2xl p-5 space-y-3"
              >
                <div className="flex items-start justify-between gap-2">
                  <p className="font-medium text-zinc-900 dark:text-white text-sm">
                    {idx + 1}. {q.question}
                  </p>
                  <div className="flex items-center gap-1.5 shrink-0 text-[11px]">
                    <span className="px-2 py-0.5 rounded bg-zinc-100 dark:bg-zinc-900/90 text-zinc-600 dark:text-zinc-300 capitalize">
                      {q.difficulty || 'medium'}
                    </span>
                    <span className="px-2 py-0.5 rounded bg-red-500/10 text-red-600 dark:text-red-400">
                      Page {q.sourcePage || 1}
                    </span>
                  </div>
                </div>

                {q.options?.length > 0 ? (
                  <div className="space-y-2">
                    {q.options.map((opt, oIdx) => {
                      const chosen = selected === opt;
                      const showRight = submitted && opt === q.correctAnswer;
                      const showWrong = submitted && chosen && opt !== q.correctAnswer;

                      return (
                        <button
                          key={oIdx}
                          type="button"
                          disabled={submitted}
                          onClick={() => setAnswers((prev) => ({ ...prev, [idx]: opt }))}
                          className={`w-full text-left px-3.5 py-2.5 rounded-xl border text-sm flex items-center justify-between transition-all ${
                            showRight
                              ? 'border-emerald-500 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300'
                              : showWrong
                                ? 'border-rose-500 bg-rose-500/10 text-rose-700 dark:text-rose-300'
                                : chosen
                                  ? 'border-red-500 bg-red-50 dark:bg-red-950/80/40 text-indigo-700 dark:text-rose-300'
                                  : 'border-zinc-200 dark:border-zinc-800 hover:bg-zinc-50 dark:hover:bg-red-950/30/60'
                          }`}
                        >
                          <span>{opt}</span>
                          {showRight && <CheckCircle2 className="w-4 h-4 text-emerald-500" />}
                          {showWrong && <XCircle className="w-4 h-4 text-rose-500" />}
                        </button>
                      );
                    })}
                  </div>
                ) : (
                  <input
                    type="text"
                    disabled={submitted}
                    value={selected || ''}
                    onChange={(e) => setAnswers((prev) => ({ ...prev, [idx]: e.target.value }))}
                    placeholder="Type your answer..."
                    className="w-full px-3.5 py-2 rounded-xl bg-zinc-50 dark:bg-zinc-900/90 border border-zinc-200 dark:border-zinc-800 text-sm"
                  />
                )}

                {submitted && (
                  <div
                    className={`p-3 rounded-xl text-xs ${
                      isCorrect
                        ? 'bg-emerald-50 dark:bg-emerald-950/30 text-emerald-700 dark:text-emerald-300'
                        : 'bg-zinc-50 dark:bg-zinc-900/80 text-zinc-600 dark:text-zinc-300'
                    }`}
                  >
                    <p className="font-semibold">Correct Answer: {q.correctAnswer}</p>
                    {q.explanation && <p className="mt-1">{q.explanation}</p>}
                  </div>
                )}
              </div>
            );
          })}

          {!submitted && (
            <button
              type="button"
              onClick={() => setSubmitted(true)}
              className="w-full py-3 rounded-xl bg-gradient-to-r from-red-600 via-rose-600 to-red-700 hover:from-red-500 hover:via-rose-500 hover:to-red-600 text-white font-medium text-sm shadow-md shadow-red-600/25"
            >
              Submit Quiz & Calculate Score
            </button>
          )}
        </div>
      )}
    </div>
  );
}
