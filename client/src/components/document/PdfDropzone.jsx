import { useState, useRef } from 'react';
import { UploadCloud, FileText, Loader2, AlertCircle, CheckCircle2 } from 'lucide-react';
import { useAppStore } from '../../store/index.js';

export default function PdfDropzone({ onUploaded }) {
  const [dragging, setDragging] = useState(false);
  const [localError, setLocalError] = useState('');
  const [successMsg, setSuccessMsg] = useState('');
  const inputRef = useRef(null);

  const { uploadDocuments, docsLoading } = useAppStore();

  const handleFiles = async (fileList) => {
    setLocalError('');
    setSuccessMsg('');
    const files = Array.from(fileList || []);
    if (files.length === 0) return;

    const invalid = files.find((f) => f.type !== 'application/pdf' && !f.name.toLowerCase().endsWith('.pdf'));
    if (invalid) {
      setLocalError(`"${invalid.name}" is not a PDF file.`);
      return;
    }

    const oversized = files.find((f) => f.size > 4 * 1024 * 1024);
    if (oversized) {
      setLocalError(`"${oversized.name}" exceeds the 4 MB file limit for the free demo hosting.`);
      return;
    }

    const ok = await uploadDocuments(files);
    if (ok) {
      setSuccessMsg(`Uploaded ${files.length} PDF${files.length > 1 ? 's' : ''} successfully.`);
      if (onUploaded) onUploaded();
    }
  };

  return (
    <div className="space-y-3">
      <div
        onDragOver={(e) => {
          e.preventDefault();
          setDragging(true);
        }}
        onDragLeave={() => setDragging(false)}
        onDrop={(e) => {
          e.preventDefault();
          setDragging(false);
          handleFiles(e.dataTransfer.files);
        }}
        onClick={() => inputRef.current?.click()}
        className={`cursor-pointer border-2 border-dashed rounded-2xl p-6 text-center transition-all ${
          dragging
            ? 'border-red-500 bg-red-50/80 dark:bg-red-950/35'
            : 'border-zinc-300 dark:border-zinc-800 hover:border-red-400 dark:hover:border-red-500 bg-white dark:bg-gradient-to-b dark:from-zinc-900/90 dark:to-black/95'
        }`}
      >
        <input
          ref={inputRef}
          type="file"
          accept="application/pdf,.pdf"
          multiple
          className="hidden"
          onChange={(e) => {
            handleFiles(e.target.files);
            e.target.value = '';
          }}
        />
        <div className="flex flex-col items-center gap-2">
          <div className="w-11 h-11 rounded-xl bg-red-50 dark:bg-red-950/60 text-red-600 dark:text-red-400 flex items-center justify-center">
            {docsLoading ? <Loader2 className="w-5 h-5 animate-spin" /> : <UploadCloud className="w-5 h-5" />}
          </div>
          <p className="text-sm font-semibold text-zinc-800 dark:text-zinc-100">
            {docsLoading ? 'Uploading & extracting PDF text...' : 'Drop PDFs here or click to browse'}
          </p>
          <p className="text-xs text-zinc-500 dark:text-zinc-400 flex items-center gap-1.5">
            <FileText className="w-3.5 h-3.5" />
            Supports multiple PDFs up to 4 MB each
          </p>
        </div>
      </div>

      {localError && (
        <div className="flex items-center gap-2 text-xs text-rose-600 dark:text-rose-400 bg-rose-50 dark:bg-rose-950/40 px-3 py-2 rounded-xl border border-rose-200 dark:border-rose-800">
          <AlertCircle className="w-4 h-4 shrink-0" />
          <span>{localError}</span>
        </div>
      )}

      {successMsg && (
        <div className="flex items-center gap-2 text-xs text-emerald-600 dark:text-emerald-400 bg-emerald-50 dark:bg-emerald-950/40 px-3 py-2 rounded-xl border border-emerald-200 dark:border-emerald-800">
          <CheckCircle2 className="w-4 h-4 shrink-0" />
          <span>{successMsg}</span>
        </div>
      )}
    </div>
  );
}
