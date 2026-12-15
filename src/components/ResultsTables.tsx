import { useState } from 'react';
import { AlertTriangle, CheckCircle2, ChevronDown, ChevronRight, XCircle } from 'lucide-react';
import type { ReconciledRow, ResultLevel, UnpaidInvoiceRow } from '../types/billChecker';

interface ResultsTablesProps {
  rows: ReconciledRow[];
  unpaidInvoices: UnpaidInvoiceRow[];
  statementPreview: Array<{ source: string; line: string }>;
  statementLinesCount: number;
  invoicesCount: number;
}

function resultCellClass(result: ResultLevel): string {
  if (result === 'OK') return 'bg-emerald-100 text-emerald-900';
  if (result === 'CHECK') return 'bg-amber-100 text-amber-900';
  return 'bg-red-100 text-red-900';
}

function ResultIcon({ result }: { result: ResultLevel }) {
  if (result === 'OK') return <CheckCircle2 className="h-3.5 w-3.5 text-emerald-700" />;
  if (result === 'CHECK') return <AlertTriangle className="h-3.5 w-3.5 text-amber-700" />;
  return <XCircle className="h-3.5 w-3.5 text-red-700" />;
}

export function ResultsTables({
  rows,
  unpaidInvoices,
  statementPreview,
  statementLinesCount,
  invoicesCount,
}: ResultsTablesProps) {
  const [showStatementPeek, setShowStatementPeek] = useState(false);

  return (
    <div className="space-y-8">
      <section id="summary" className="scroll-mt-20">
        <div className="mb-3 flex items-baseline justify-between">
          <div>
            <h2 className="text-base font-semibold text-slate-900">Summary Report</h2>
            <p className="text-xs text-slate-500">
              Structured ledger matching exported columns in bill_check_report.xlsx
            </p>
          </div>
          <span className="font-mono text-xs text-slate-500 tabular-nums">
            {rows.length} row{rows.length === 1 ? '' : 's'}
          </span>
        </div>

        <div className="overflow-hidden rounded-lg border border-slate-200 bg-white">
          <div className="overflow-x-auto">
            <table className="w-full border-collapse text-left text-xs">
              <thead>
                <tr className="border-b border-slate-200 bg-slate-50 text-[11px] font-semibold uppercase tracking-wider text-slate-600">
                  <th className="whitespace-nowrap px-3 py-2.5">File</th>
                  <th className="whitespace-nowrap px-3 py-2.5">Result</th>
                  <th className="whitespace-nowrap px-3 py-2.5">Payee</th>
                  <th className="whitespace-nowrap px-3 py-2.5 text-right">Amount</th>
                  <th className="whitespace-nowrap px-3 py-2.5">Category</th>
                  <th className="whitespace-nowrap px-3 py-2.5">Status</th>
                  <th className="whitespace-nowrap px-3 py-2.5">Transfer Type</th>
                  <th className="whitespace-nowrap px-3 py-2.5">Beneficiary Bank</th>
                  <th className="whitespace-nowrap px-3 py-2.5">Date</th>
                  <th className="whitespace-nowrap px-3 py-2.5">Reference No</th>
                  <th className="whitespace-nowrap px-3 py-2.5">RRN</th>
                  <th className="whitespace-nowrap px-3 py-2.5">Statement Match</th>
                  <th className="whitespace-nowrap px-3 py-2.5">Invoice Match</th>
                  <th className="whitespace-nowrap px-3 py-2.5">Flags</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200">
                {rows.length === 0 ? (
                  <tr>
                    <td colSpan={14} className="px-4 py-8 text-center text-slate-500">
                      No rows match the active filter.
                    </td>
                  </tr>
                ) : (
                  rows.map((r, idx) => (
                    <tr
                      key={`${r.file}-${idx}`}
                      className="transition-colors hover:bg-slate-50/90"
                    >
                      <td className="max-w-[160px] truncate px-3 py-2.5 font-mono text-[11px] text-slate-800">
                        {r.file}
                      </td>
                      <td className={`whitespace-nowrap px-3 py-2.5 font-mono font-semibold ${resultCellClass(r.result)}`}>
                        <span className="inline-flex items-center gap-1.5">
                          <ResultIcon result={r.result} />
                          {r.result}
                        </span>
                      </td>
                      <td className="max-w-[180px] truncate px-3 py-2.5 font-medium text-slate-900">
                        {r.name}
                      </td>
                      <td className="whitespace-nowrap px-3 py-2.5 text-right font-mono font-medium text-slate-900 tabular-nums">
                        {r.price}
                      </td>
                      <td className="max-w-[120px] truncate px-3 py-2.5 text-slate-700">
                        {r.category}
                      </td>
                      <td className="whitespace-nowrap px-3 py-2.5 text-slate-700">{r.status}</td>
                      <td className="whitespace-nowrap px-3 py-2.5 text-slate-700">
                        {r.bank_transfer_type}
                      </td>
                      <td className="max-w-[160px] truncate px-3 py-2.5 text-slate-700">
                        {r.beneficiary_bank}
                      </td>
                      <td className="whitespace-nowrap px-3 py-2.5 font-mono text-[11px] text-slate-700 tabular-nums">
                        {r.date}
                      </td>
                      <td className="whitespace-nowrap px-3 py-2.5 font-mono text-[11px] text-slate-700 tabular-nums">
                        {r.reference_no}
                      </td>
                      <td className="whitespace-nowrap px-3 py-2.5 font-mono text-[11px] text-slate-700 tabular-nums">
                        {r.rrn}
                      </td>
                      <td className="max-w-[240px] truncate px-3 py-2.5 font-mono text-[11px] text-slate-600">
                        {r.statement_match}
                      </td>
                      <td className="max-w-[180px] truncate px-3 py-2.5 font-mono text-[11px] text-slate-700">
                        {r.invoice_match}
                      </td>
                      <td className="min-w-[260px] px-3 py-2.5 text-[11px] text-slate-700">
                        {r.flags}
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </div>
      </section>

      <section id="unmatched" className="scroll-mt-20">
        <div className="mb-3 flex items-baseline justify-between">
          <div>
            <h2 className="text-base font-semibold text-slate-900">Unmatched Invoices</h2>
            <p className="text-xs text-slate-500">
              Invoices with no matching payment screenshot
            </p>
          </div>
          <span className="font-mono text-xs text-slate-500 tabular-nums">
            {unpaidInvoices.length} unmatched · {invoicesCount} total
          </span>
        </div>

        <div className="overflow-hidden rounded-lg border border-slate-200 bg-white">
          {invoicesCount === 0 ? (
            <div className="px-4 py-6 text-xs text-slate-500">
              No invoice files were uploaded in this run.
            </div>
          ) : unpaidInvoices.length === 0 ? (
            <div className="flex items-center gap-2 px-4 py-5 text-xs font-medium text-emerald-800 bg-emerald-50/40">
              <CheckCircle2 className="h-4 w-4 text-emerald-600" />
              Every uploaded invoice matched at least one payment screenshot.
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full border-collapse text-left text-xs">
                <thead>
                  <tr className="border-b border-slate-200 bg-slate-50 text-[11px] font-semibold uppercase tracking-wider text-slate-600">
                    <th className="px-4 py-2.5">Invoice File</th>
                    <th className="px-4 py-2.5">Amounts Detected</th>
                    <th className="px-4 py-2.5">Flag</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200">
                  {unpaidInvoices.map((inv, idx) => (
                    <tr key={`${inv.invoice_file}-${idx}`} className="hover:bg-slate-50">
                      <td className="px-4 py-2.5 font-mono font-medium text-slate-900">
                        {inv.invoice_file}
                      </td>
                      <td className="px-4 py-2.5 font-mono text-slate-700 tabular-nums">
                        {inv.amounts_on_invoice || 'n/a'}
                      </td>
                      <td className="px-4 py-2.5 text-red-700">{inv.flag}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      </section>

      {statementPreview.length > 0 && (
        <section className="rounded-lg border border-slate-200 bg-white">
          <button
            type="button"
            onClick={() => setShowStatementPeek((v) => !v)}
            className="flex w-full items-center justify-between px-4 py-3 text-left text-xs font-medium text-slate-700 hover:bg-slate-50"
          >
            <span className="flex items-center gap-2">
              {showStatementPeek ? (
                <ChevronDown className="h-4 w-4 text-slate-400" />
              ) : (
                <ChevronRight className="h-4 w-4 text-slate-400" />
              )}
              <span>Bank Statement Parse Preview</span>
              <span className="font-mono text-[11px] text-slate-500 tabular-nums">
                · First {statementPreview.length} of {statementLinesCount} parsed rows
              </span>
            </span>
          </button>

          {showStatementPeek && (
            <div className="border-t border-slate-200 overflow-x-auto">
              <table className="w-full border-collapse text-left text-xs">
                <thead>
                  <tr className="border-b border-slate-200 bg-slate-50 text-[11px] font-semibold uppercase tracking-wider text-slate-600">
                    <th className="px-4 py-2">Source</th>
                    <th className="px-4 py-2">Parsed Line</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {statementPreview.map((item, idx) => (
                    <tr key={`${item.source}-${idx}`}>
                      <td className="whitespace-nowrap px-4 py-2 font-mono text-[11px] text-slate-500">
                        {item.source}
                      </td>
                      <td className="px-4 py-2 font-mono text-[11px] text-slate-800">
                        {item.line}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>
      )}
    </div>
  );
}
