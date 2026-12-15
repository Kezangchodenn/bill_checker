import { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  AlertTriangle,
  CheckCircle2,
  Download,
  FileCheck2,
  FileSpreadsheet,
  Image as ImageIcon,
  Loader2,
  Play,
  Receipt,
  Search,
  X,
  XCircle,
} from 'lucide-react';
import { DropzoneCard, type UploadedEntry } from './components/DropzoneCard';
import { InspectionCard } from './components/InspectionCard';
import { ResultsTables } from './components/ResultsTables';
import { SettingsDrawer } from './components/SettingsDrawer';
import {
  DEFAULT_CHECKER_CONFIG,
  type CheckerConfig,
  type ReconcileResponse,
  type ResultLevel,
} from './types/billChecker';

type FilterTab = 'ALL' | ResultLevel;

const SCREENSHOT_EXTS = ['.jpg', '.jpeg', '.png', '.webp', '.bmp'];
const STATEMENT_EXTS = ['.pdf', '.docx', '.xlsx', '.xls', '.csv', '.txt'];
const INVOICE_EXTS = ['.pdf', '.docx', '.xlsx', '.xls', '.csv', '.txt', '.jpg', '.jpeg', '.png', '.webp'];

function hasAllowedExt(filename: string, allowed: string[]): boolean {
  const dot = filename.lastIndexOf('.');
  if (dot < 0) return false;
  return allowed.includes(filename.slice(dot).toLowerCase());
}

function makeId(): string {
  return `${Date.now()}-${Math.random().toString(36).slice(2, 9)}`;
}

export default function App() {
  const [screenshots, setScreenshots] = useState<UploadedEntry[]>([]);
  const [statements, setStatements] = useState<UploadedEntry[]>([]);
  const [invoices, setInvoices] = useState<UploadedEntry[]>([]);
  const [config, setConfig] = useState<CheckerConfig>(DEFAULT_CHECKER_CONFIG);

  const [isRunning, setIsRunning] = useState(false);
  const [runStage, setRunStage] = useState<string | null>(null);
  const [isExporting, setIsExporting] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [results, setResults] = useState<ReconcileResponse | null>(null);

  const [filterTab, setFilterTab] = useState<FilterTab>('ALL');
  const [searchQuery, setSearchQuery] = useState('');
  const [zoomedImage, setZoomedImage] = useState<{ url: string; filename: string } | null>(null);

  const objectUrlsRef = useRef<Set<string>>(new Set());

  useEffect(() => {
    const urls = objectUrlsRef.current;
    return () => {
      urls.forEach((url) => URL.revokeObjectURL(url));
      urls.clear();
    };
  }, []);

  useEffect(() => {
    if (!zoomedImage) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setZoomedImage(null);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [zoomedImage]);

  const addScreenshots = (files: FileList | File[]) => {
    setErrorMsg(null);
    const rejected: string[] = [];
    const added: UploadedEntry[] = [];

    for (const file of Array.from(files)) {
      if (!hasAllowedExt(file.name, SCREENSHOT_EXTS)) {
        rejected.push(file.name);
        continue;
      }
      const previewUrl = URL.createObjectURL(file);
      objectUrlsRef.current.add(previewUrl);
      added.push({ id: makeId(), file, previewUrl });
    }

    if (rejected.length > 0) {
      setErrorMsg(
        `Skipped unsupported screenshot file(s): ${rejected.join(', ')}. Allowed: ${SCREENSHOT_EXTS.join(', ')}`
      );
    }
    if (added.length > 0) {
      setScreenshots((prev) => [...prev, ...added]);
    }
  };

  const addStatements = (files: FileList | File[]) => {
    setErrorMsg(null);
    const rejected: string[] = [];
    const added: UploadedEntry[] = [];

    for (const file of Array.from(files)) {
      if (!hasAllowedExt(file.name, STATEMENT_EXTS)) {
        rejected.push(file.name);
        continue;
      }
      added.push({ id: makeId(), file });
    }

    if (rejected.length > 0) {
      setErrorMsg(
        `Skipped unsupported statement file(s): ${rejected.join(', ')}. Allowed: ${STATEMENT_EXTS.join(', ')}`
      );
    }
    if (added.length > 0) {
      setStatements((prev) => [...prev, ...added]);
    }
  };

  const addInvoices = (files: FileList | File[]) => {
    setErrorMsg(null);
    const rejected: string[] = [];
    const added: UploadedEntry[] = [];

    for (const file of Array.from(files)) {
      if (!hasAllowedExt(file.name, INVOICE_EXTS)) {
        rejected.push(file.name);
        continue;
      }
      added.push({ id: makeId(), file });
    }

    if (rejected.length > 0) {
      setErrorMsg(
        `Skipped unsupported invoice file(s): ${rejected.join(', ')}. Allowed: ${INVOICE_EXTS.join(', ')}`
      );
    }
    if (added.length > 0) {
      setInvoices((prev) => [...prev, ...added]);
    }
  };

  const removeScreenshot = (id: string) => {
    setScreenshots((prev) => {
      const target = prev.find((item) => item.id === id);
      if (target?.previewUrl) {
        URL.revokeObjectURL(target.previewUrl);
        objectUrlsRef.current.delete(target.previewUrl);
      }
      return prev.filter((item) => item.id !== id);
    });
  };

  const clearScreenshots = () => {
    screenshots.forEach((item) => {
      if (item.previewUrl) {
        URL.revokeObjectURL(item.previewUrl);
        objectUrlsRef.current.delete(item.previewUrl);
      }
    });
    setScreenshots([]);
  };

  const handleRunCheck = async () => {
    if (screenshots.length === 0) {
      setErrorMsg('Please upload at least one payment screenshot before running the check.');
      return;
    }

    const jobId = makeId();
    setIsRunning(true);
    setRunStage('Uploading files...');
    setErrorMsg(null);

    let pollingActive = true;
    let pollTimeout: number | undefined;
    const pollAbort = new AbortController();

    const pollStatus = async () => {
      if (!pollingActive) return;
      try {
        const res = await fetch(
          `/api/reconcile-status?jobId=${encodeURIComponent(jobId)}&_t=${Date.now()}`,
          {
            cache: 'no-store',
            signal: pollAbort.signal,
          }
        );
        if (res.ok && pollingActive) {
          const data = (await res.json()) as { stage?: string | null };
          if (data.stage) setRunStage(data.stage);
        }
      } catch {
      } finally {
        if (pollingActive) {
          pollTimeout = window.setTimeout(() => {
            void pollStatus();
          }, 1500);
        }
      }
    };

    pollTimeout = window.setTimeout(() => {
      void pollStatus();
    }, 1000);

    try {
      const formData = new FormData();
      for (const item of screenshots) {
        formData.append('screenshots', item.file);
      }
      for (const item of statements) {
        formData.append('statements', item.file);
      }
      for (const item of invoices) {
        formData.append('invoices', item.file);
      }
      formData.append('config', JSON.stringify(config));

      const response = await fetch('/api/reconcile', {
        method: 'POST',
        headers: {
          'x-job-id': jobId,
        },
        body: formData,
      });

      const payload = (await response.json().catch(() => ({}))) as ReconcileResponse & {
        error?: string;
      };
      if (!response.ok) {
        const message = payload.error || `Reconciliation failed (HTTP ${response.status}).`;
        console.error('Reconciliation error:', message);
        throw new Error(message);
      }

      setResults(payload);
      setFilterTab('ALL');
      setSearchQuery('');

      requestAnimationFrame(() => {
        const el = document.getElementById('results-section');
        if (el) {
          el.scrollIntoView({ behavior: 'smooth', block: 'start' });
        }
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Unable to process uploaded files.';
      setErrorMsg(msg);
      requestAnimationFrame(() => {
        const el = document.getElementById('upload');
        if (el) {
          el.scrollIntoView({ behavior: 'smooth', block: 'start' });
        }
      });
    } finally {
      pollingActive = false;
      if (pollTimeout !== undefined) {
        window.clearTimeout(pollTimeout);
      }
      pollAbort.abort();
      setIsRunning(false);
      setRunStage(null);
    }
  };

  const handleExportExcel = async () => {
    if (!results) return;
    setIsExporting(true);
    setErrorMsg(null);

    try {
      const response = await fetch('/api/export-excel', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          rows: results.rows,
          unpaidInvoices: results.unpaidInvoices,
        }),
      });

      if (!response.ok) {
        const payload = (await response.json().catch(() => ({}))) as { error?: string };
        throw new Error(payload.error || 'Failed to generate Excel workbook.');
      }

      const blob = await response.blob();
      const url = URL.createObjectURL(blob);
      const anchor = document.createElement('a');
      anchor.href = url;
      anchor.download = 'bill_check_report.xlsx';
      document.body.appendChild(anchor);
      anchor.click();
      anchor.remove();
      URL.revokeObjectURL(url);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Excel export failed.');
    } finally {
      setIsExporting(false);
    }
  };

  const previewUrlByFilename = useMemo(() => {
    const map = new Map<string, string>();
    for (const s of screenshots) {
      if (s.previewUrl && !map.has(s.file.name)) {
        map.set(s.file.name, s.previewUrl);
      }
    }
    return map;
  }, [screenshots]);

  const filteredRows = useMemo(() => {
    if (!results) return [];
    const q = searchQuery.trim().toLowerCase();
    return results.rows.filter((row) => {
      if (filterTab !== 'ALL' && row.result !== filterTab) return false;
      if (!q) return true;
      const haystack = [
        row.file,
        row.name,
        row.price,
        row.category,
        row.beneficiary_bank,
        row.reference_no,
        row.rrn,
        row.invoice_match,
        row.flags,
      ]
        .join(' ')
        .toLowerCase();
      return haystack.includes(q);
    });
  }, [results, filterTab, searchQuery]);

  return (
    <div className="min-h-screen bg-slate-50 text-slate-900">
      <header className="sticky top-0 z-30 border-b border-slate-200 bg-white/95 backdrop-blur-sm">
        <div className="mx-auto flex h-14 max-w-7xl items-center justify-between gap-4 px-4 sm:px-6">
          <div className="flex items-center gap-6">
            <a href="#upload" className="flex items-center gap-2 whitespace-nowrap">
              <div className="flex h-7 w-7 items-center justify-center rounded-md bg-slate-900 text-white">
                <FileCheck2 className="h-4 w-4" />
              </div>
              <span className="font-display text-sm font-bold tracking-tight text-slate-900">
                Bill Checker
              </span>
            </a>

            <nav className="hidden items-center gap-5 text-xs font-medium text-slate-600 md:flex">
              <a href="#upload" className="whitespace-nowrap transition-colors hover:text-slate-900">
                Upload
              </a>
              {results && (
                <>
                  <a
                    href="#inspection"
                    className="whitespace-nowrap transition-colors hover:text-slate-900"
                  >
                    Audit Cards
                  </a>
                  <a
                    href="#summary"
                    className="whitespace-nowrap transition-colors hover:text-slate-900"
                  >
                    Summary Table
                  </a>
                  <a
                    href="#unmatched"
                    className="whitespace-nowrap transition-colors hover:text-slate-900"
                  >
                    Unmatched Invoices
                  </a>
                </>
              )}
            </nav>
          </div>

          <div className="flex items-center gap-2.5 shrink-0">
            {results && (
              <button
                type="button"
                onClick={handleExportExcel}
                disabled={isExporting}
                className="inline-flex items-center gap-1.5 whitespace-nowrap rounded-md border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-800 transition-colors hover:bg-slate-50 disabled:opacity-50"
              >
                {isExporting ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                ) : (
                  <Download className="h-3.5 w-3.5" />
                )}
                Export Excel
              </button>
            )}
            <button
              type="button"
              onClick={handleRunCheck}
              disabled={isRunning || screenshots.length === 0}
              className="inline-flex items-center gap-1.5 whitespace-nowrap rounded-md bg-slate-900 px-3.5 py-1.5 text-xs font-semibold text-white transition-colors hover:bg-slate-800 disabled:cursor-not-allowed disabled:bg-slate-300"
            >
              {isRunning ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <Play className="h-3.5 w-3.5" />
              )}
              {isRunning ? 'Reconciling...' : 'Run Bill Check'}
            </button>
          </div>
        </div>
      </header>

      <main className="mx-auto max-w-7xl space-y-8 px-4 py-6 sm:px-6 sm:py-8">
        <section id="upload" className="scroll-mt-20 space-y-4">
          <div className="flex flex-col gap-1 sm:flex-row sm:items-end sm:justify-between">
            <div>
              <h1 className="font-display text-xl font-semibold tracking-tight text-slate-900">
                Payment Reconciliation Workspace
              </h1>
              <p className="text-sm text-slate-600">
                Upload payment screenshots, bank statements, and invoices to extract transaction fields, verify bank transfers, and flag mismatches.
              </p>
            </div>
            <p className="font-mono text-xs text-slate-500 tabular-nums shrink-0">
              {screenshots.length} screenshot{screenshots.length === 1 ? '' : 's'} ·{' '}
              {statements.length} statement{statements.length === 1 ? '' : 's'} · {invoices.length}{' '}
              invoice{invoices.length === 1 ? '' : 's'}
            </p>
          </div>

          {errorMsg && (
            <div
              role="alert"
              className="flex items-start justify-between gap-3 rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-xs text-red-900"
            >
              <div className="flex items-start gap-2.5">
                <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-red-600" />
                <span>{errorMsg}</span>
              </div>
              <button
                type="button"
                onClick={() => setErrorMsg(null)}
                aria-label="Dismiss error"
                className="text-red-500 hover:text-red-800"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
          )}

          <div className="grid grid-cols-1 gap-4 lg:grid-cols-3">
            <DropzoneCard
              title="Payment Screenshots"
              subtitle="Mobile banking receipts & transfer slips"
              accept=".jpg,.jpeg,.png,.webp,.bmp"
              acceptedExtensions={['.jpg', '.png', '.webp', '.bmp']}
              entries={screenshots}
              isImageBucket
              requiredLabel="Required"
              icon={<ImageIcon className="h-4 w-4" />}
              onAddFiles={addScreenshots}
              onRemoveEntry={removeScreenshot}
              onClearAll={clearScreenshots}
            />

            <DropzoneCard
              title="Bank Statements"
              subtitle="Account statements for reference & amount lookup"
              accept=".pdf,.docx,.xlsx,.xls,.csv,.txt"
              acceptedExtensions={['.pdf', '.docx', '.xlsx', '.csv', '.txt']}
              entries={statements}
              icon={<FileSpreadsheet className="h-4 w-4" />}
              onAddFiles={addStatements}
              onRemoveEntry={(id) =>
                setStatements((prev) => prev.filter((item) => item.id !== id))
              }
              onClearAll={() => setStatements([])}
            />

            <DropzoneCard
              title="Invoices"
              subtitle="Supplier bills & receipts to verify against payments"
              accept=".pdf,.docx,.xlsx,.xls,.csv,.txt,.jpg,.jpeg,.png,.webp"
              acceptedExtensions={['.pdf', '.docx', '.xlsx', '.csv', 'image']}
              entries={invoices}
              icon={<Receipt className="h-4 w-4" />}
              onAddFiles={addInvoices}
              onRemoveEntry={(id) =>
                setInvoices((prev) => prev.filter((item) => item.id !== id))
              }
              onClearAll={() => setInvoices([])}
            />
          </div>

          <SettingsDrawer config={config} onChange={setConfig} />
        </section>

        {isRunning && (
          <section className="space-y-4 rounded-lg border border-slate-200 bg-white p-6">
            <div className="flex items-center gap-3">
              <Loader2 className="h-5 w-5 animate-spin text-teal-700" />
              <div>
                <h2 className="text-sm font-semibold text-slate-900">
                  {runStage || 'Analyzing screenshots and reconciling documents...'}
                </h2>
                <p className="text-xs text-slate-500">
                  Running local Qwen2-VL-2B-Instruct OCR, bank code classification, statement matching, and invoice comparison.
                </p>
              </div>
            </div>
            <div className="grid grid-cols-2 gap-3 sm:grid-cols-5">
              {Array.from({ length: 5 }).map((_, i) => (
                <div
                  key={i}
                  className="h-16 animate-pulse rounded-md border border-slate-200 bg-slate-100"
                />
              ))}
            </div>
            <div className="h-48 animate-pulse rounded-md border border-slate-200 bg-slate-100" />
          </section>
        )}

        {!isRunning && !results && (
          <section className="rounded-lg border border-slate-200 bg-white px-6 py-10 text-center">
            <div className="mx-auto flex h-10 w-10 items-center justify-center rounded-lg border border-slate-200 bg-slate-50 text-slate-600">
              <FileCheck2 className="h-5 w-5" />
            </div>
            <h2 className="mt-3 text-sm font-semibold text-slate-900">
              Ready to reconcile your payment records
            </h2>
            <p className="mx-auto mt-1 max-w-lg text-xs text-slate-500">
              Add one or more payment screenshots above along with your bank statement and invoices, then run the check to inspect side-by-side results and export an Excel report.
            </p>
            <div className="mt-4">
              <button
                type="button"
                onClick={handleRunCheck}
                disabled={screenshots.length === 0}
                className="inline-flex items-center gap-1.5 rounded-md bg-slate-900 px-4 py-2 text-xs font-semibold text-white transition-colors hover:bg-slate-800 disabled:cursor-not-allowed disabled:bg-slate-300"
              >
                <Play className="h-3.5 w-3.5" />
                Run Bill Check
              </button>
            </div>
          </section>
        )}

        {!isRunning && results && (
          <section id="results-section" className="space-y-8 scroll-mt-20">
            {results.warnings.length > 0 && (
              <div className="space-y-2">
                {results.warnings.map((w, idx) => (
                  <div
                    key={idx}
                    className="flex items-center gap-2 rounded-lg border border-amber-200 bg-amber-50 px-4 py-2.5 text-xs text-amber-900"
                  >
                    <AlertTriangle className="h-4 w-4 shrink-0 text-amber-600" />
                    <span>{w}</span>
                  </div>
                ))}
              </div>
            )}

            <div className="grid grid-cols-2 divide-y divide-slate-200 overflow-hidden rounded-lg border border-slate-200 bg-white sm:grid-cols-5 sm:divide-x sm:divide-y-0">
              <div className="px-4 py-3">
                <p className="text-[11px] font-medium uppercase tracking-wide text-slate-500">
                  Screenshots
                </p>
                <p className="mt-1 font-mono text-2xl font-semibold text-slate-900 tabular-nums">
                  {results.summary.totalScreenshots}
                </p>
              </div>
              <div className="px-4 py-3">
                <p className="flex items-center gap-1.5 text-[11px] font-medium uppercase tracking-wide text-emerald-700">
                  <CheckCircle2 className="h-3.5 w-3.5" />
                  OK
                </p>
                <p className="mt-1 font-mono text-2xl font-semibold text-emerald-700 tabular-nums">
                  {results.summary.okCount}
                </p>
              </div>
              <div className="px-4 py-3">
                <p className="flex items-center gap-1.5 text-[11px] font-medium uppercase tracking-wide text-amber-700">
                  <AlertTriangle className="h-3.5 w-3.5" />
                  Check
                </p>
                <p className="mt-1 font-mono text-2xl font-semibold text-amber-700 tabular-nums">
                  {results.summary.checkCount}
                </p>
              </div>
              <div className="px-4 py-3">
                <p className="flex items-center gap-1.5 text-[11px] font-medium uppercase tracking-wide text-red-700">
                  <XCircle className="h-3.5 w-3.5" />
                  Mismatch
                </p>
                <p className="mt-1 font-mono text-2xl font-semibold text-red-700 tabular-nums">
                  {results.summary.mismatchCount}
                </p>
              </div>
              <div className="col-span-2 px-4 py-3 sm:col-span-1">
                <p className="text-[11px] font-medium uppercase tracking-wide text-slate-500">
                  Unmatched Invoices
                </p>
                <p className="mt-1 font-mono text-2xl font-semibold text-slate-900 tabular-nums">
                  {results.summary.unpaidInvoicesCount}
                </p>
              </div>
            </div>

            <div className="flex flex-col gap-3 rounded-lg border border-slate-200 bg-white p-3 sm:flex-row sm:items-center sm:justify-between">
              <div className="flex flex-wrap items-center gap-1">
                {(
                  [
                    { key: 'ALL', label: `All (${results.summary.totalScreenshots})` },
                    { key: 'MISMATCH', label: `Mismatch (${results.summary.mismatchCount})` },
                    { key: 'CHECK', label: `Check (${results.summary.checkCount})` },
                    { key: 'OK', label: `OK (${results.summary.okCount})` },
                  ] as const
                ).map((tab) => (
                  <button
                    key={tab.key}
                    type="button"
                    onClick={() => setFilterTab(tab.key)}
                    className={`rounded-md px-3 py-1.5 text-xs font-medium transition-colors tabular-nums ${
                      filterTab === tab.key
                        ? 'bg-slate-900 text-white'
                        : 'text-slate-600 hover:bg-slate-100 hover:text-slate-900'
                    }`}
                  >
                    {tab.label}
                  </button>
                ))}
              </div>

              <div className="relative w-full sm:w-72">
                <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" />
                <input
                  type="search"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder="Filter payee, ref no, bank, or flag..."
                  className="w-full rounded-md border border-slate-300 bg-white py-1.5 pl-8 pr-3 text-xs text-slate-900 placeholder:text-slate-400 focus:border-teal-600 focus:outline-none"
                />
              </div>
            </div>

            <section id="inspection" className="scroll-mt-20 space-y-4">
              <div className="flex items-baseline justify-between">
                <div>
                  <h2 className="text-base font-semibold text-slate-900">
                    Side-by-Side Screenshot Audit
                  </h2>
                  <p className="text-xs text-slate-500">
                    Each payment screenshot paired with extracted fields, bank transfer classification, and flags
                  </p>
                </div>
                <span className="font-mono text-xs text-slate-500 tabular-nums">
                  Showing {filteredRows.length} of {results.rows.length}
                </span>
              </div>

              {filteredRows.length === 0 ? (
                <div className="rounded-lg border border-slate-200 bg-white px-4 py-8 text-center text-xs text-slate-500">
                  No screenshots match the current filter or search query.
                </div>
              ) : (
                <div className="space-y-4">
                  {filteredRows.map((row, idx) => (
                    <InspectionCard
                      key={`${row.file}-${idx}`}
                      row={row}
                      previewUrl={previewUrlByFilename.get(row.file)}
                      onZoom={(url, filename) => setZoomedImage({ url, filename })}
                    />
                  ))}
                </div>
              )}
            </section>

            <ResultsTables
              rows={filteredRows}
              unpaidInvoices={results.unpaidInvoices}
              statementPreview={results.statementPreview}
              statementLinesCount={results.summary.statementLinesCount}
              invoicesCount={results.summary.invoicesCount}
            />
          </section>
        )}
      </main>

      {zoomedImage && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label={zoomedImage.filename}
          onClick={() => setZoomedImage(null)}
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/80 p-4"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="relative max-h-[92vh] max-w-4xl overflow-hidden rounded-lg border border-slate-700 bg-slate-900"
          >
            <div className="flex items-center justify-between border-b border-slate-800 px-4 py-2.5 text-xs text-slate-200">
              <span className="font-mono">{zoomedImage.filename}</span>
              <button
                type="button"
                onClick={() => setZoomedImage(null)}
                aria-label="Close zoom preview"
                className="rounded p-1 text-slate-400 hover:bg-slate-800 hover:text-white"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <div className="flex items-center justify-center bg-slate-950 p-4">
              <img
                src={zoomedImage.url}
                alt={zoomedImage.filename}
                className="max-h-[80vh] w-auto object-contain"
              />
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
