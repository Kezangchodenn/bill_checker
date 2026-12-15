import { useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Maximize2,
  XCircle,
} from 'lucide-react';
import type { ReconciledRow, ResultLevel } from '../types/billChecker';

interface InspectionCardProps {
  row: ReconciledRow;
  previewUrl?: string;
  onZoom: (url: string, filename: string) => void;
}

function ResultIndicator({ result }: { result: ResultLevel }) {
  if (result === 'OK') {
    return (
      <span className="inline-flex items-center gap-1.5 font-mono text-xs font-semibold text-emerald-700">
        <CheckCircle2 className="h-4 w-4 text-emerald-600" />
        OK
      </span>
    );
  }
  if (result === 'CHECK') {
    return (
      <span className="inline-flex items-center gap-1.5 font-mono text-xs font-semibold text-amber-700">
        <AlertTriangle className="h-4 w-4 text-amber-600" />
        CHECK
      </span>
    );
  }
  return (
    <span className="inline-flex items-center gap-1.5 font-mono text-xs font-semibold text-red-700">
      <XCircle className="h-4 w-4 text-red-600" />
      MISMATCH
    </span>
  );
}

export function InspectionCard({ row, previewUrl, onZoom }: InspectionCardProps) {
  const [showOcr, setShowOcr] = useState(false);

  const headerAccent =
    row.result === 'OK'
      ? 'bg-emerald-50/70 border-b border-emerald-200'
      : row.result === 'CHECK'
        ? 'bg-amber-50/70 border-b border-amber-200'
        : 'bg-red-50/70 border-b border-red-200';

  const details: Array<{ label: string; value: string; mono?: boolean }> = [
    { label: 'Name', value: row.name },
    { label: 'Price', value: row.price, mono: true },
    { label: 'Category', value: row.category },
    { label: 'Transfer type', value: row.bank_transfer_type },
    { label: 'Beneficiary bank', value: row.beneficiary_bank },
    { label: 'Date', value: row.date, mono: true },
    { label: 'Journal no', value: row.reference_no, mono: true },
    { label: 'RRN', value: row.rrn, mono: true },
    { label: 'Status', value: row.status },
    { label: 'Invoice match', value: row.invoice_match },
    { label: 'Statement match', value: row.statement_match },
  ];

  return (
    <article className="overflow-hidden rounded-lg border border-slate-200 bg-white">
      <div className={`flex flex-wrap items-center justify-between gap-2 px-4 py-2.5 ${headerAccent}`}>
        <div className="flex items-center gap-3 min-w-0">
          <ResultIndicator result={row.result} />
          <span className="text-slate-300">|</span>
          <h4 className="truncate font-mono text-xs font-medium text-slate-800">{row.file}</h4>
        </div>
        <span className="font-mono text-xs font-semibold text-slate-900 tabular-nums">
          {row.price}
        </span>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-12">
        <div className="flex flex-col items-center justify-center border-b border-slate-200 bg-slate-100/70 p-4 lg:col-span-4 lg:border-b-0 lg:border-r">
          {previewUrl ? (
            <div className="group relative w-full max-w-[260px]">
              <img
                src={previewUrl}
                alt={row.file}
                onClick={() => onZoom(previewUrl, row.file)}
                className="mx-auto max-h-80 w-auto cursor-zoom-in rounded border border-slate-200 bg-white object-contain"
              />
              <button
                type="button"
                onClick={() => onZoom(previewUrl, row.file)}
                aria-label={`Zoom ${row.file}`}
                className="absolute right-2 top-2 rounded border border-slate-200 bg-white/90 p-1.5 text-slate-700 opacity-0 transition-opacity group-hover:opacity-100"
              >
                <Maximize2 className="h-3.5 w-3.5" />
              </button>
            </div>
          ) : (
            <p className="text-xs text-slate-500">Preview unavailable</p>
          )}
        </div>

        <div className="flex flex-col justify-between p-4 lg:col-span-8">
          <dl className="grid grid-cols-1 gap-x-6 gap-y-2 sm:grid-cols-2">
            {details.map((item) => (
              <div
                key={item.label}
                className="flex flex-col border-b border-slate-100 pb-1.5 last:border-b-0 sm:last:border-b"
              >
                <dt className="text-[11px] font-medium uppercase tracking-wide text-slate-500">
                  {item.label}
                </dt>
                <dd
                  className={`mt-0.5 break-words text-xs text-slate-900 ${
                    item.mono ? 'font-mono tabular-nums' : 'font-medium'
                  }`}
                >
                  {item.value || 'Unknown'}
                </dd>
              </div>
            ))}
          </dl>

          <div className="mt-4 border-t border-slate-200 pt-3">
            <p className="mb-2 text-[11px] font-semibold uppercase tracking-wide text-slate-500">
              Verification Flags
            </p>
            {row.flag_items.length === 0 ? (
              <div className="flex items-center gap-2 rounded-md border border-emerald-200 bg-emerald-50/70 px-3 py-2 text-xs text-emerald-800">
                <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-600" />
                <span>All checked fields agree across screenshot, statement, and invoice.</span>
              </div>
            ) : (
              <ul className="space-y-1.5">
                {row.flag_items.map((flag, idx) => (
                  <li
                    key={`${flag.level}-${idx}`}
                    className={`flex items-start gap-2 rounded-md border px-3 py-2 text-xs ${
                      flag.level === 'MISMATCH'
                        ? 'border-red-200 bg-red-50/70 text-red-900'
                        : 'border-amber-200 bg-amber-50/70 text-amber-900'
                    }`}
                  >
                    {flag.level === 'MISMATCH' ? (
                      <XCircle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-red-600" />
                    ) : (
                      <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-amber-600" />
                    )}
                    <span>
                      <strong className="font-mono font-semibold">[{flag.level}]</strong>{' '}
                      {flag.message}
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </div>

          {row.raw_ocr && (
            <div className="mt-3 pt-2">
              <button
                type="button"
                onClick={() => setShowOcr((v) => !v)}
                className="inline-flex items-center gap-1 text-xs font-medium text-slate-500 hover:text-slate-900"
              >
                {showOcr ? (
                  <ChevronDown className="h-3.5 w-3.5" />
                ) : (
                  <ChevronRight className="h-3.5 w-3.5" />
                )}
                Raw OCR transcription
              </button>
              {showOcr && (
                <pre className="mt-2 max-h-48 overflow-auto rounded-md border border-slate-200 bg-slate-50 p-3 font-mono text-[11px] leading-relaxed text-slate-700 whitespace-pre-wrap">
                  {row.raw_ocr}
                </pre>
              )}
            </div>
          )}
        </div>
      </div>
    </article>
  );
}
