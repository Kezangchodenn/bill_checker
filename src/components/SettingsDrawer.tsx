import { useState } from 'react';
import { ChevronDown, ChevronRight, Plus, RotateCcw, SlidersHorizontal, Trash2 } from 'lucide-react';
import { DEFAULT_CHECKER_CONFIG, type CheckerConfig } from '../types/billChecker';

interface SettingsDrawerProps {
  config: CheckerConfig;
  onChange: (next: CheckerConfig) => void;
}

export function SettingsDrawer({ config, onChange }: SettingsDrawerProps) {
  const [open, setOpen] = useState(false);
  const [newCode, setNewCode] = useState('');
  const [newBankName, setNewBankName] = useState('');

  const handleAddBankCode = () => {
    const code = newCode.trim().toUpperCase();
    const bankName = newBankName.trim();
    if (!code || !bankName) return;
    onChange({
      ...config,
      bankCodes: {
        ...config.bankCodes,
        [code]: bankName,
      },
    });
    setNewCode('');
    setNewBankName('');
  };

  const handleRemoveBankCode = (code: string) => {
    const next = { ...config.bankCodes };
    delete next[code];
    onChange({
      ...config,
      bankCodes: next,
    });
  };

  return (
    <div className="rounded-lg border border-slate-200 bg-white">
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        className="flex w-full items-center justify-between px-4 py-2.5 text-left text-xs font-medium text-slate-700 transition-colors hover:bg-slate-50"
      >
        <span className="flex items-center gap-2">
          <SlidersHorizontal className="h-3.5 w-3.5 text-slate-500" />
          <span>Matching Rules &amp; Bank Codes</span>
          <span className="font-mono text-[11px] text-slate-500 tabular-nums">
            · Own bank: {config.ownBankCode} · Tolerance: ±{config.amountTolerance} · Date soft diff:{' '}
            {config.dateSoftDays}d
          </span>
        </span>
        {open ? (
          <ChevronDown className="h-4 w-4 text-slate-400" />
        ) : (
          <ChevronRight className="h-4 w-4 text-slate-400" />
        )}
      </button>

      {open && (
        <div className="border-t border-slate-200 px-4 py-4 space-y-4">
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
            <div>
              <label
                htmlFor="own-bank-code"
                className="block text-xs font-medium text-slate-700 mb-1"
              >
                Own Bank Code
              </label>
              <input
                id="own-bank-code"
                type="text"
                value={config.ownBankCode}
                onChange={(e) =>
                  onChange({ ...config, ownBankCode: e.target.value.toUpperCase().slice(0, 12) })
                }
                placeholder="BOBL"
                className="w-full rounded-md border border-slate-300 bg-white px-3 py-1.5 font-mono text-xs text-slate-900 focus:border-teal-600 focus:outline-none"
              />
              <p className="mt-1 text-[11px] text-slate-500">
                Suffix after payee name for same-bank detection (e.g., BoBL).
              </p>
            </div>

            <div>
              <label
                htmlFor="amount-tolerance"
                className="block text-xs font-medium text-slate-700 mb-1"
              >
                Amount Tolerance
              </label>
              <input
                id="amount-tolerance"
                type="number"
                step="0.01"
                min="0"
                max="1000"
                value={config.amountTolerance}
                onChange={(e) => {
                  const val = Number.parseFloat(e.target.value);
                  onChange({
                    ...config,
                    amountTolerance: Number.isFinite(val) && val >= 0 ? val : 0.01,
                  });
                }}
                className="w-full rounded-md border border-slate-300 bg-white px-3 py-1.5 font-mono text-xs text-slate-900 tabular-nums focus:border-teal-600 focus:outline-none"
              />
              <p className="mt-1 text-[11px] text-slate-500">
                Max numeric difference allowed when matching amounts.
              </p>
            </div>

            <div>
              <label
                htmlFor="date-soft-days"
                className="block text-xs font-medium text-slate-700 mb-1"
              >
                Soft Date Window (Days)
              </label>
              <input
                id="date-soft-days"
                type="number"
                step="1"
                min="0"
                max="30"
                value={config.dateSoftDays}
                onChange={(e) => {
                  const val = Number.parseInt(e.target.value, 10);
                  onChange({
                    ...config,
                    dateSoftDays: Number.isInteger(val) && val >= 0 ? val : 2,
                  });
                }}
                className="w-full rounded-md border border-slate-300 bg-white px-3 py-1.5 font-mono text-xs text-slate-900 tabular-nums focus:border-teal-600 focus:outline-none"
              />
              <p className="mt-1 text-[11px] text-slate-500">
                Date drift within this range triggers CHECK instead of MISMATCH.
              </p>
            </div>
          </div>

          <div className="border-t border-slate-200 pt-3">
            <div className="flex items-center justify-between mb-2">
              <span className="text-xs font-medium text-slate-700">Configured Bank Codes</span>
              <button
                type="button"
                onClick={() => onChange(DEFAULT_CHECKER_CONFIG)}
                className="inline-flex items-center gap-1 text-xs font-medium text-slate-500 hover:text-slate-900"
              >
                <RotateCcw className="h-3 w-3" />
                Reset defaults
              </button>
            </div>

            <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-3">
              {Object.entries(config.bankCodes).map(([code, label]) => (
                <div
                  key={code}
                  className="flex items-center justify-between rounded border border-slate-200 bg-slate-50 px-2.5 py-1.5 text-xs"
                >
                  <div className="truncate">
                    <span className="font-mono font-semibold text-slate-900">{code}</span>
                    <span className="mx-1.5 text-slate-400">·</span>
                    <span className="text-slate-700">{label}</span>
                  </div>
                  <button
                    type="button"
                    onClick={() => handleRemoveBankCode(code)}
                    aria-label={`Remove ${code}`}
                    className="ml-2 text-slate-400 hover:text-red-600"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </button>
                </div>
              ))}
            </div>

            <div className="mt-3 flex flex-wrap items-center gap-2">
              <input
                type="text"
                value={newCode}
                onChange={(e) => setNewCode(e.target.value.toUpperCase().slice(0, 12))}
                placeholder="Code (e.g. BNBL)"
                className="w-32 rounded-md border border-slate-300 bg-white px-2.5 py-1.5 font-mono text-xs text-slate-900 focus:border-teal-600 focus:outline-none"
              />
              <input
                type="text"
                value={newBankName}
                onChange={(e) => setNewBankName(e.target.value)}
                placeholder="Bank name"
                className="min-w-[180px] flex-1 rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-xs text-slate-900 focus:border-teal-600 focus:outline-none"
              />
              <button
                type="button"
                onClick={handleAddBankCode}
                className="inline-flex items-center gap-1 rounded-md border border-slate-300 bg-slate-100 px-3 py-1.5 text-xs font-medium text-slate-800 hover:bg-slate-200"
              >
                <Plus className="h-3.5 w-3.5" />
                Add Bank
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
