import { useState, useEffect } from 'react';
import { CheckCircle2, XCircle, RotateCcw } from 'lucide-react';

/**
 * A real, interactive quiz. The correct answer is NEVER shown until the
 * user has answered and pressed Submit — before that, every option looks
 * the same. After submit: correct picks turn green, wrong picks turn red,
 * the correct answer and explanation are revealed, and a score is shown.
 * Short-answer questions are not scored; the correct answer is shown after
 * submit so the user can compare.
 */
export default function InteractiveQuiz({ questions }) {
  const [answers, setAnswers] = useState({});
  const [submitted, setSubmitted] = useState(false);

  // Fresh questions (a new generation, or a different PDF) = a fresh quiz.
  useEffect(() => {
    setAnswers({});
    setSubmitted(false);
  }, [questions]);

  const mcqQuestions = questions.filter((q) => q.type !== 'short_answer');
  const score = mcqQuestions.reduce((acc, q) => {
    const qIdx = questions.indexOf(q);
    return answers[qIdx] === q.correctAnswer ? acc + 1 : acc;
  }, 0);
  const answeredCount = mcqQuestions.filter((q) => answers[questions.indexOf(q)] !== undefined).length;

  if (!questions || questions.length === 0) return null;

  return (
    <div className="space-y-4">
      {submitted && (
        <div className="p-4 rounded-2xl bg-gradient-to-br from-red-600 via-rose-600 to-black text-white flex items-center justify-between gap-3">
          <div>
            <p className="text-xs uppercase tracking-wider opacity-80">Quiz Score</p>
            {mcqQuestions.length > 0 ? (
              <p className="text-2xl font-bold">
                {score} / {mcqQuestions.length} (
                {Math.round((score / Math.max(1, mcqQuestions.length)) * 100)}%)
              </p>
            ) : (
              <p className="text-lg font-bold">Review your answers below</p>
            )}
            {questions.length - mcqQuestions.length > 0 && (
              <p className="text-xs opacity-80 mt-1">
                Short-answer questions are not scored — compare yours with the correct answer below.
              </p>
            )}
          </div>
          <button
            type="button"
            onClick={() => {
              setSubmitted(false);
              setAnswers({});
            }}
            className="px-3.5 py-2 rounded-xl bg-white/15 hover:bg-white/25 text-xs font-medium flex items-center gap-1.5 shrink-0"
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
                  // Answers are revealed ONLY after submit.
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
                      {showRight && <CheckCircle2 className="w-4 h-4 text-emerald-500 shrink-0" />}
                      {showWrong && <XCircle className="w-4 h-4 text-rose-500 shrink-0" />}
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
                  q.type === 'short_answer'
                    ? 'bg-zinc-50 dark:bg-zinc-900/80 text-zinc-600 dark:text-zinc-300'
                    : isCorrect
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
          disabled={mcqQuestions.length > 0 && answeredCount < mcqQuestions.length}
          className="w-full py-3 rounded-xl bg-gradient-to-r from-red-600 via-rose-600 to-red-700 hover:from-red-500 hover:via-rose-500 hover:to-red-600 disabled:opacity-50 text-white font-medium text-sm shadow-md shadow-red-600/25"
        >
          {mcqQuestions.length > 0 && answeredCount < mcqQuestions.length
            ? `Answer all questions to submit (${answeredCount}/${mcqQuestions.length} answered)`
            : 'Submit Quiz & Calculate Score'}
        </button>
      )}
    </div>
  );
}
