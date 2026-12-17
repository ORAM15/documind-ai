import { useState, useEffect } from 'react';
import {
  Layers,
  Loader2,
  RotateCcw,
  Shuffle,
  CheckCircle2,
  XCircle,
  AlertCircle,
  RefreshCw,
} from 'lucide-react';
import { useAppStore } from '../store/index.js';
import DocumentPicker from '../components/DocumentPicker.jsx';

export default function FlashcardsPage() {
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

  const [generatedCards, setGeneratedCards] = useState(null);
  const [index, setIndex] = useState(0);
  const [flipped, setFlipped] = useState(false);
  const [known, setKnown] = useState({});
  const [unknown, setUnknown] = useState({});

  useEffect(() => {
    fetchRuns();
  }, [fetchRuns]);

  // Switching PDFs clears the deck, so you never study cards from the
  // wrong document. Only the last deck made for the selected PDF is reused.
  useEffect(() => {
    setGeneratedCards(null);
    resetDeck(null);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedDocumentId]);

  const latestRun = runs.find(
    (r) => r.documentId === selectedDocumentId && r.result?.flashcards?.length > 0
  );
  const cards = generatedCards ?? latestRun?.result?.flashcards ?? [];
  const card = cards[index];
  const done = cards.length > 0 && Object.keys(known).length + Object.keys(unknown).length >= cards.length;
  const knownCount = Object.keys(known).length;

  const resetDeck = (nextCards) => {
    setIndex(0);
    setFlipped(false);
    setKnown({});
    setUnknown({});
    if (nextCards) setGeneratedCards(nextCards);
  };

  const handleGenerate = async () => {
    if (!selectedDocumentId || agentRunning) return;
    resetDeck(null);
    const res = await runWorkflow({
      documentId: selectedDocumentId,
      query: 'Generate study flashcards',
      taskType: 'flashcards',
    });
    if (res?.result?.flashcards?.length) resetDeck(res.result.flashcards);
  };

  const mark = (isKnown) => {
    if (!card) return;
    if (isKnown) {
      setKnown((p) => ({ ...p, [index]: true }));
      setUnknown((p) => {
        const n = { ...p };
        delete n[index];
        return n;
      });
    } else {
      setUnknown((p) => ({ ...p, [index]: true }));
      setKnown((p) => {
        const n = { ...p };
        delete n[index];
        return n;
      });
    }
    setFlipped(false);
    setIndex((i) => Math.min(i + 1, cards.length - 1));
  };

  const shuffle = () => {
    const shuffled = [...cards].sort(() => Math.random() - 0.5);
    resetDeck(shuffled);
  };

  return (
    <div className="max-w-3xl mx-auto space-y-6">
      <div>
        <h1 className="text-2xl font-bold text-zinc-900 dark:text-white">Flashcards</h1>
        <p className="text-sm text-zinc-500 dark:text-zinc-400">
          Flip through study cards made only from your PDF. Mark what you know and review the rest.
        </p>
      </div>

      <div className="bg-white dark:bg-gradient-to-b dark:from-zinc-900/90 dark:to-black/95 border border-zinc-200 dark:border-red-950/50 rounded-2xl p-5 space-y-4">
        <DocumentPicker
          documents={documents}
          value={selectedDocumentId}
          onChange={setSelectedDocumentId}
          label="Choose a PDF for these flashcards"
        />
        <button
          type="button"
          onClick={handleGenerate}
          disabled={!selectedDocumentId || agentRunning}
          className="px-5 py-2.5 rounded-xl bg-gradient-to-r from-red-600 via-rose-600 to-red-700 hover:from-red-500 hover:via-rose-500 hover:to-red-600 disabled:opacity-50 text-white text-sm font-medium flex items-center justify-center gap-2"
        >
          {agentRunning ? <Loader2 className="w-4 h-4 animate-spin" /> : <Layers className="w-4 h-4" />}
          {agentRunning ? 'Generating cards...' : 'Generate Flashcards'}
        </button>
      </div>

      {agentError && (
        <div className="flex items-center gap-2 text-xs text-rose-600 dark:text-rose-400 bg-rose-50 dark:bg-rose-950/40 px-3 py-2 rounded-xl border border-rose-200 dark:border-rose-800">
          <AlertCircle className="w-4 h-4 shrink-0" />
          <span>{agentError}</span>
        </div>
      )}

      {cards.length === 0 ? (
        <div className="bg-white dark:bg-gradient-to-b dark:from-zinc-900/90 dark:to-black/95 border border-zinc-200 dark:border-red-950/50 rounded-2xl p-10 text-center text-sm text-zinc-500 dark:text-zinc-400">
          <Layers className="w-9 h-9 mx-auto text-red-500/70 mb-2" />
          <p className="font-medium text-zinc-800 dark:text-zinc-100">No flashcards yet</p>
          <p className="mt-1">Pick a PDF above and click &quot;Generate Flashcards&quot; — then flip
            each card and mark what you know.</p>
        </div>
      ) : done ? (
        <div className="bg-white dark:bg-gradient-to-b dark:from-zinc-900/90 dark:to-black/95 border border-zinc-200 dark:border-red-950/50 rounded-2xl p-10 text-center space-y-4">
          <p className="text-2xl font-bold text-zinc-900 dark:text-white">
            {knownCount} / {cards.length} known
          </p>
          <p className="text-sm text-zinc-500 dark:text-zinc-400">
            {knownCount === cards.length
              ? 'You know them all. Nice work.'
              : `Review the ${Object.keys(unknown).length} card${Object.keys(unknown).length === 1 ? '' : 's'} you marked as still learning.`}
          </p>
          <div className="flex justify-center gap-3">
            <button
              type="button"
              onClick={() => resetDeck()}
              className="px-4 py-2 rounded-xl bg-gradient-to-r from-red-600 via-rose-600 to-red-700 text-white text-sm font-medium flex items-center gap-2"
            >
              <RotateCcw className="w-4 h-4" />
              Study again
            </button>
            <button
              type="button"
              onClick={shuffle}
              className="px-4 py-2 rounded-xl border border-zinc-200 dark:border-zinc-800 text-sm font-medium flex items-center gap-2"
            >
              <Shuffle className="w-4 h-4" />
              Shuffle
            </button>
          </div>
        </div>
      ) : (
        <div className="space-y-4">
          <div className="flex items-center justify-between text-xs text-zinc-500 dark:text-zinc-400">
            <span>
              Card {index + 1} of {cards.length} • {knownCount} known
            </span>
            <button type="button" onClick={shuffle} className="flex items-center gap-1 hover:text-zinc-800 dark:hover:text-zinc-100">
              <Shuffle className="w-3.5 h-3.5" />
              Shuffle
            </button>
          </div>

          <div className="w-full h-2 rounded-full bg-zinc-200 dark:bg-zinc-800 overflow-hidden">
            <div
              className="h-full bg-gradient-to-r from-red-600 to-rose-500 transition-all"
              style={{ width: `${((Object.keys(known).length + Object.keys(unknown).length) / cards.length) * 100}%` }}
            />
          </div>

          <button
            type="button"
            onClick={() => setFlipped((f) => !f)}
            className="w-full text-left min-h-[220px] bg-white dark:bg-gradient-to-b dark:from-zinc-900/90 dark:to-black/95 border border-zinc-200 dark:border-red-950/50 rounded-2xl p-6 flex flex-col justify-between hover:border-red-400 dark:hover:border-red-500 transition-all"
          >
            <div key={`${index}-${flipped}`} className="flip-in">
              <p className="text-[11px] uppercase tracking-wider text-red-600 dark:text-red-400 font-semibold">
                {flipped ? 'Answer' : 'Question'} • Page {card.page || 1}
              </p>
              <p className="mt-3 text-base font-medium text-zinc-900 dark:text-white leading-relaxed">
                {flipped ? card.back : card.front}
              </p>
            </div>
            <p className="text-xs text-zinc-400 mt-6">
              {flipped ? 'Tap to see the question again' : 'Tap to reveal the answer'}
            </p>
          </button>

          <div className="grid grid-cols-2 gap-3">
            <button
              type="button"
              onClick={() => mark(false)}
              className="py-3 rounded-xl border border-rose-300 dark:border-rose-800 bg-rose-50 dark:bg-rose-950/40 text-rose-700 dark:text-rose-300 text-sm font-medium flex items-center justify-center gap-2"
            >
              <XCircle className="w-4 h-4" />
              Still learning
            </button>
            <button
              type="button"
              onClick={() => mark(true)}
              className="py-3 rounded-xl bg-gradient-to-r from-emerald-600 to-emerald-500 text-white text-sm font-medium flex items-center justify-center gap-2"
            >
              <CheckCircle2 className="w-4 h-4" />
              I know this
            </button>
          </div>

          <button
            type="button"
            onClick={() => resetDeck()}
            className="w-full py-2 text-xs text-zinc-500 dark:text-zinc-400 flex items-center justify-center gap-1.5 hover:text-zinc-800 dark:hover:text-zinc-100"
          >
            <RefreshCw className="w-3.5 h-3.5" />
            Restart deck
          </button>
        </div>
      )}
    </div>
  );
}
