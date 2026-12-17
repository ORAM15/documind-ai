import { useState, useEffect } from 'react';
import { GraduationCap, Loader2, AlertCircle } from 'lucide-react';
import { useAppStore } from '../store/index.js';
import DocumentPicker from '../components/DocumentPicker.jsx';
import InteractiveQuiz from '../components/InteractiveQuiz.jsx';

export default function QuizPage() {
  const {
    documents,
    selectedDocumentId,
    setSelectedDocumentId,
    runs,
    agentRunning,
    agentError,
    runWorkflow,
    fetchRuns,
  } = useAppStore();

  const [prompt, setPrompt] = useState('Generate 5 multiple choice study questions');
  const [generatedQuestions, setGeneratedQuestions] = useState(null);
  const [generatedForDocId, setGeneratedForDocId] = useState(null);

  useEffect(() => {
    fetchRuns();
  }, [fetchRuns]);

  // A new quiz belongs to the PDF it was generated from. Switching PDFs
  // clears it, so you never answer questions about the wrong document.
  useEffect(() => {
    setGeneratedQuestions(null);
    setGeneratedForDocId(null);
  }, [selectedDocumentId]);

  // Only reuse the last quiz if it was made for the PDF now selected.
  const latestQuizRun = runs.find(
    (r) => r.documentId === selectedDocumentId && r.result?.quizQuestions?.length > 0
  );
  const questions = generatedQuestions ?? latestQuizRun?.result?.quizQuestions ?? [];
  const questionsDocId = generatedForDocId ?? latestQuizRun?.documentId ?? null;
  const questionsDoc = documents.find((d) => d._id === questionsDocId);

  const handleGenerate = async (e) => {
    e.preventDefault();
    if (!selectedDocumentId || !prompt.trim()) return;
    setGeneratedQuestions(null);
    setGeneratedForDocId(null);

    const res = await runWorkflow({
      documentId: selectedDocumentId,
      query: prompt.trim(),
      taskType: 'quiz',
    });

    if (res?.result?.quizQuestions) {
      setGeneratedQuestions(res.result.quizQuestions);
      setGeneratedForDocId(selectedDocumentId);
    }
  };

  return (
    <div className="max-w-4xl mx-auto space-y-6">
      <div>
        <h1 className="text-2xl font-bold text-zinc-900 dark:text-white">Quiz & Study Tools</h1>
        <p className="text-sm text-zinc-500 dark:text-zinc-400">
          Pick one of your PDFs, generate grounded MCQs from it, answer them yourself,
          then submit to see your score — the answers stay hidden until you submit.
        </p>
      </div>

      <div className="bg-white dark:bg-gradient-to-b dark:from-zinc-900/90 dark:to-black/95 border border-zinc-200 dark:border-red-950/50 rounded-2xl p-5 space-y-4">
        <DocumentPicker
          documents={documents}
          value={selectedDocumentId}
          onChange={setSelectedDocumentId}
          label="Choose a PDF for this quiz"
        />

        <form onSubmit={handleGenerate} className="flex flex-col sm:flex-row gap-3">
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
      </div>

      {agentError && (
        <div className="flex items-center gap-2 text-xs text-rose-600 dark:text-rose-400 bg-rose-50 dark:bg-rose-950/40 px-3 py-2 rounded-xl border border-rose-200 dark:border-rose-800">
          <AlertCircle className="w-4 h-4 shrink-0" />
          <span>{agentError}</span>
        </div>
      )}

      {questions.length === 0 ? (
        <div className="bg-white dark:bg-gradient-to-b dark:from-zinc-900/90 dark:to-black/95 border border-zinc-200 dark:border-red-950/50 rounded-2xl p-10 text-center text-sm text-zinc-500 dark:text-zinc-400">
          <GraduationCap className="w-9 h-9 mx-auto text-red-500/70 mb-2" />
          <p className="font-medium text-zinc-800 dark:text-zinc-100">No quiz yet for this PDF</p>
          <p className="mt-1">Pick a PDF above and click &quot;Generate Quiz&quot; — questions come
            only from that document, and answers stay hidden until you submit.</p>
        </div>
      ) : (
        <div className="space-y-4">
          {questionsDoc && (
            <p className="text-xs text-zinc-500 dark:text-zinc-400">
              Questions from:{' '}
              <span className="font-medium text-zinc-700 dark:text-zinc-200">{questionsDoc.originalName}</span>
            </p>
          )}
          <InteractiveQuiz questions={questions} />
        </div>
      )}
    </div>
  );
}
