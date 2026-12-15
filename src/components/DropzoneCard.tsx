import { useRef, useState, type ChangeEvent, type DragEvent, type ReactNode } from 'react';
import { FileText, Image as ImageIcon, Upload, X } from 'lucide-react';

export interface UploadedEntry {
  id: string;
  file: File;
  previewUrl?: string;
}

interface DropzoneCardProps {
  title: string;
  subtitle: string;
  accept: string;
  acceptedExtensions: string[];
  entries: UploadedEntry[];
  isImageBucket?: boolean;
  requiredLabel?: string;
  icon: ReactNode;
  onAddFiles: (files: FileList | File[]) => void;
  onRemoveEntry: (id: string) => void;
  onClearAll: () => void;
}

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

export function DropzoneCard({
  title,
  subtitle,
  accept,
  acceptedExtensions,
  entries,
  isImageBucket = false,
  requiredLabel,
  icon,
  onAddFiles,
  onRemoveEntry,
  onClearAll,
}: DropzoneCardProps) {
  const inputRef = useRef<HTMLInputElement | null>(null);
  const [isDragging, setIsDragging] = useState(false);

  const handleDragOver = (e: DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    e.stopPropagation();
    if (!isDragging) setIsDragging(true);
  };

  const handleDragLeave = (e: DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    e.stopPropagation();
    setIsDragging(false);
  };

  const handleDrop = (e: DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    e.stopPropagation();
    setIsDragging(false);
    if (e.dataTransfer.files && e.dataTransfer.files.length > 0) {
      onAddFiles(e.dataTransfer.files);
    }
  };

  const handleChange = (e: ChangeEvent<HTMLInputElement>) => {
    if (e.target.files && e.target.files.length > 0) {
      onAddFiles(e.target.files);
      e.target.value = '';
    }
  };

  return (
    <div className="flex flex-col rounded-lg border border-slate-200 bg-white">
      <div className="flex items-start justify-between border-b border-slate-200 px-4 py-3">
        <div className="flex items-center gap-2.5">
          <div className="flex h-8 w-8 items-center justify-center rounded-md border border-slate-200 bg-slate-50 text-slate-700">
            {icon}
          </div>
          <div>
            <div className="flex items-center gap-2">
              <h3 className="text-sm font-semibold text-slate-900">{title}</h3>
              {requiredLabel && (
                <span className="text-xs font-medium text-teal-700">· {requiredLabel}</span>
              )}
            </div>
            <p className="text-xs text-slate-500">{subtitle}</p>
          </div>
        </div>
        {entries.length > 0 && (
          <button
            type="button"
            onClick={onClearAll}
            className="text-xs font-medium text-slate-500 transition-colors hover:text-slate-900"
          >
            Clear ({entries.length})
          </button>
        )}
      </div>

      <div className="p-4 flex-1 flex flex-col gap-3">
        <div
          role="button"
          tabIndex={0}
          onClick={() => inputRef.current?.click()}
          onKeyDown={(e) => {
            if (e.key === 'Enter' || e.key === ' ') {
              e.preventDefault();
              inputRef.current?.click();
            }
          }}
          onDragOver={handleDragOver}
          onDragLeave={handleDragLeave}
          onDrop={handleDrop}
          className={`flex cursor-pointer flex-col items-center justify-center rounded-md border border-dashed px-4 py-5 text-center transition-colors ${
            isDragging
              ? 'border-teal-600 bg-teal-50/60'
              : 'border-slate-300 bg-slate-50/50 hover:border-slate-400 hover:bg-slate-50'
          }`}
        >
          <Upload className="mb-2 h-5 w-5 text-slate-500" />
          <p className="text-xs font-medium text-slate-700">
            Drop files here or <span className="text-teal-700 underline underline-offset-2">browse</span>
          </p>
          <p className="mt-1 font-mono text-[11px] text-slate-500">
            {acceptedExtensions.join(' · ')}
          </p>
          <input
            ref={inputRef}
            type="file"
            multiple
            accept={accept}
            onChange={handleChange}
            className="hidden"
          />
        </div>

        {entries.length > 0 && (
          <ul className="max-h-48 space-y-1.5 overflow-y-auto pr-1">
            {entries.map((entry) => (
              <li
                key={entry.id}
                className="flex items-center justify-between gap-2 rounded-md border border-slate-200 bg-slate-50/70 px-2.5 py-1.5"
              >
                <div className="flex min-w-0 items-center gap-2.5">
                  {isImageBucket && entry.previewUrl ? (
                    <img
                      src={entry.previewUrl}
                      alt={entry.file.name}
                      className="h-8 w-8 shrink-0 rounded border border-slate-200 object-cover bg-white"
                    />
                  ) : isImageBucket ? (
                    <ImageIcon className="h-4 w-4 shrink-0 text-slate-500" />
                  ) : (
                    <FileText className="h-4 w-4 shrink-0 text-slate-500" />
                  )}
                  <div className="min-w-0">
                    <p className="truncate text-xs font-medium text-slate-800">{entry.file.name}</p>
                    <p className="font-mono text-[11px] text-slate-500 tabular-nums">
                      {formatBytes(entry.file.size)}
                    </p>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => onRemoveEntry(entry.id)}
                  aria-label={`Remove ${entry.file.name}`}
                  className="shrink-0 rounded p-1 text-slate-400 transition-colors hover:bg-slate-200/70 hover:text-slate-700"
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              </li>
            ))}
          </ul>
        )}
      </div>
    </div>
  );
}
