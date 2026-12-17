import { useEffect } from 'react';
import { Link } from 'react-router-dom';
import { FileText } from 'lucide-react';

/**
 * Shared "choose one of your uploaded PDFs" dropdown.
 * Used on every feature page (Quiz, Flashcards, Agents, Reports) so the
 * user can always see and change which PDF the feature runs on.
 */
export default function DocumentPicker({
  documents,
  value,
  onChange,
  label = 'Choose a PDF',
}) {
  // 'all' is Chat's cross-document mode — it is not a real document, so
  // feature pages must never send it as a documentId. Normalise it to the
  // first uploaded PDF as soon as this picker appears.
  useEffect(() => {
    if (value === 'all' && documents?.length > 0) {
      onChange(documents[0]._id);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [value, documents]);
  if (!documents || documents.length === 0) {
    return (
      <div className="bg-white dark:bg-gradient-to-b dark:from-zinc-900/90 dark:to-black/95 border border-zinc-200 dark:border-red-950/50 rounded-2xl p-5 text-sm text-zinc-600 dark:text-zinc-300 flex items-center gap-2">
        <FileText className="w-4 h-4 text-red-500 shrink-0" />
        <span>
          No PDFs uploaded yet.{' '}
          <Link to="/documents" className="text-red-600 dark:text-red-400 font-medium hover:underline">
            Upload a PDF first
          </Link>{' '}
          to use this feature.
        </span>
      </div>
    );
  }

  return (
    <div>
      <label className="block text-xs font-medium text-zinc-600 dark:text-zinc-300 mb-1.5">
        {label}
      </label>
      <select
        value={value === 'all' ? '' : value || ''}
        onChange={(e) => onChange(e.target.value || null)}
        className="w-full px-3.5 py-2.5 rounded-xl bg-zinc-50 dark:bg-zinc-900/90 border border-zinc-200 dark:border-zinc-800 text-sm focus:outline-none focus:ring-2 focus:ring-red-500"
      >
        <option value="">Select a PDF…</option>
        {documents.map((d) => (
          <option key={d._id} value={d._id}>
            {d.originalName}
          </option>
        ))}
      </select>
    </div>
  );
}
