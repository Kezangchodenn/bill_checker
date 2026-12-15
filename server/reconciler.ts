import type {
  CheckerConfig,
  ExtractedScreenshot,
  FlagItem,
  ReconcileResponse,
  ReconciledRow,
  ResultLevel,
  UnpaidInvoiceRow,
} from '../src/types/billChecker.ts';
import {
  amountsIn,
  dateDiffDays,
  datesIn,
  formatMoney,
  isKnown,
  nameRatio,
  parseAmount,
  parseDate,
} from './parsingHelpers.ts';

export interface StatementEntry {
  source: string;
  line: string;
}

export interface InvoiceRecord {
  file: string;
  text: string;
  totals: number[];
  allAmounts: number[];
  dates: string[];
  matched: boolean;
}

export const TOTAL_LINE_RE = /total|amount due|balance|net payable|grand|payable|amount/i;

function findStatementRow(
  info: ExtractedScreenshot,
  statement: StatementEntry[],
  config: CheckerConfig
): { index: number | null; how: 'Reference' | 'Amount+Date' | null } {
  const refs = new Set<string>();
  for (const val of [info.reference_no, info.rrn]) {
    if (isKnown(val)) {
      const compact = val.replace(/\s+/g, '');
      refs.add(compact);
      if (val.includes('-')) {
        const tail = val.split('-').pop()?.trim();
        if (tail) refs.add(tail.replace(/\s+/g, ''));
      }
    }
  }

  if (refs.size > 0) {
    for (let i = 0; i < statement.length; i += 1) {
      const flat = statement[i].line.replace(/\s+/g, '');
      for (const r of refs) {
        if (flat.includes(r)) {
          return { index: i, how: 'Reference' };
        }
      }
    }
  }

  const target = parseAmount(info.price);
  const d = parseDate(info.date);
  if (target !== null && d !== null) {
    for (let i = 0; i < statement.length; i += 1) {
      const windowText = statement
        .slice(Math.max(0, i - 1), i + 2)
        .map((x) => x.line)
        .join(' ');
      const lineAmounts = amountsIn(statement[i].line);
      const amountMatched = lineAmounts.some((a) => Math.abs(a - target) < config.amountTolerance);
      if (amountMatched && datesIn(windowText).includes(d)) {
        return { index: i, how: 'Amount+Date' };
      }
    }
  }

  return { index: null, how: null };
}

function checkStatement(
  info: ExtractedScreenshot,
  statement: StatementEntry[],
  flags: FlagItem[],
  config: CheckerConfig
): string {
  if (statement.length === 0) {
    return 'No statement loaded';
  }

  const { index, how } = findStatementRow(info, statement, config);
  if (index === null) {
    flags.push({ level: 'MISMATCH', message: 'NOT FOUND IN BANK STATEMENT' });
    return 'Not found';
  }

  const { source, line } = statement[index];
  const windowText = statement
    .slice(Math.max(0, index - 1), index + 2)
    .map((x) => x.line)
    .join(' ');

  if (how !== 'Reference') {
    flags.push({
      level: 'CHECK',
      message: 'Matched on amount+date only (no reference no. found) - verify',
    });
  }

  const target = parseAmount(info.price);
  const rowAmounts = amountsIn(line);
  if (
    target !== null &&
    !rowAmounts.some((a) => Math.abs(a - target) < config.amountTolerance)
  ) {
    const shownMatches = Array.from(new Set(line.match(/\d[\d,]*\.\d+/g) ?? [])).sort();
    flags.push({
      level: 'MISMATCH',
      message: `AMOUNT MISMATCH: screenshot ${formatMoney(target)} vs statement row ${
        shownMatches.join(', ') || 'n/a'
      }`,
    });
  }

  const d = parseDate(info.date);
  const sd = datesIn(windowText);
  if (d && sd.length > 0 && !sd.includes(d)) {
    const diff = Math.min(...sd.map((x) => dateDiffDays(d, x)));
    const firstStatementDate = [...new Set(sd)].sort()[0];
    flags.push({
      level: diff <= config.dateSoftDays ? 'CHECK' : 'MISMATCH',
      message: `DATE differs by ${diff} day(s): screenshot ${d} vs statement ${firstStatementDate}`,
    });
  }

  if (nameRatio(info.payee_clean, windowText) < 0.5) {
    flags.push({
      level: 'CHECK',
      message: 'Payee name not visible in statement row (may be truncated/masked)',
    });
  }

  return `${source}: ${line.slice(0, 90)}`;
}

function checkInvoice(
  info: ExtractedScreenshot,
  invoices: InvoiceRecord[],
  flags: FlagItem[],
  config: CheckerConfig
): string {
  if (invoices.length === 0) {
    return 'No invoices loaded';
  }

  const target = parseAmount(info.price);
  let best: InvoiceRecord | null = null;
  let bestScore = -1;
  let bestAmOk = false;
  let bestNr = 0;

  for (const inv of invoices) {
    const amTotal =
      target !== null && inv.totals.some((a) => Math.abs(a - target) < config.amountTolerance);
    const amAny =
      target !== null &&
      inv.allAmounts.some((a) => Math.abs(a - target) < config.amountTolerance);
    const nr = nameRatio(info.payee_clean, inv.text);
    const score = 2 * Number(amTotal) + Number(amAny) + nr;
    if (score > bestScore) {
      best = inv;
      bestScore = score;
      bestAmOk = amTotal || amAny;
      bestNr = nr;
    }
  }

  if (!best) {
    flags.push({ level: 'MISMATCH', message: 'NO MATCHING INVOICE (amount and payee not found)' });
    return 'Not found';
  }

  if (bestAmOk) {
    best.matched = true;
    if (bestNr < 0.5) {
      flags.push({
        level: 'CHECK',
        message: `Amount matches invoice ${best.file} but payee name not on invoice`,
      });
    }
    return best.file;
  }

  if (bestNr >= 0.5) {
    best.matched = true;
    const uniqueTotals = [...new Set(best.totals)].sort((a, b) => a - b).slice(0, 4);
    const tot = uniqueTotals.map((t) => formatMoney(t)).join(', ') || 'n/a';
    const paidStr = target !== null ? formatMoney(target) : 'n/a';
    flags.push({
      level: 'MISMATCH',
      message: `AMOUNT MISMATCH vs invoice ${best.file}: paid ${paidStr}, invoice shows ${tot}`,
    });
    return best.file;
  }

  flags.push({ level: 'MISMATCH', message: 'NO MATCHING INVOICE (amount and payee not found)' });
  return 'Not found';
}

export function reconcileAll(
  shots: ExtractedScreenshot[],
  statement: StatementEntry[],
  invoices: InvoiceRecord[],
  config: CheckerConfig,
  warnings: string[]
): ReconcileResponse {
  const seenRefs = new Map<string, string[]>();
  for (const s of shots) {
    if (isKnown(s.reference_no)) {
      const arr = seenRefs.get(s.reference_no) ?? [];
      arr.push(s.file);
      seenRefs.set(s.reference_no, arr);
    }
  }

  const rows: ReconciledRow[] = [];
  let okCount = 0;
  let checkCount = 0;
  let mismatchCount = 0;

  for (const s of shots) {
    const flags: FlagItem[] = [];

    if (s.status !== 'Paid') {
      flags.push({ level: 'MISMATCH', message: `STATUS is '${s.status}', not Paid` });
    }

    if (['', 'unknown'].includes(s.payee_clean.trim().toLowerCase())) {
      flags.push({ level: 'CHECK', message: 'Payee name could not be read - check screenshot' });
    }

    if (isKnown(s.reference_no)) {
      const filesWithRef = seenRefs.get(s.reference_no) ?? [];
      if (filesWithRef.length > 1) {
        flags.push({
          level: 'MISMATCH',
          message: `DUPLICATE screenshot (same ref in ${filesWithRef.join(', ')})`,
        });
      }
    }

    const st = checkStatement(s, statement, flags, config);
    const inv = checkInvoice(s, invoices, flags, config);

    let level: ResultLevel = 'OK';
    if (flags.some((f) => f.level === 'MISMATCH')) {
      level = 'MISMATCH';
      mismatchCount += 1;
    } else if (flags.length > 0) {
      level = 'CHECK';
      checkCount += 1;
    } else {
      okCount += 1;
    }

    rows.push({
      file: s.file,
      result: level,
      name: s.payee_clean,
      price: s.price,
      category: s.category,
      status: s.status,
      bank_transfer_type: s.bank_transfer_type,
      beneficiary_bank: s.beneficiary_bank,
      date: s.date,
      reference_no: s.reference_no,
      rrn: s.rrn,
      from_account: s.from_account,
      to_account: s.to_account,
      payment_type: s.payment_type,
      statement_match: st,
      invoice_match: inv,
      flags: flags.map((f) => `[${f.level}] ${f.message}`).join(' | ') || '-',
      flag_items: flags,
      raw_ocr: s.raw_ocr,
    });
  }

  const unpaidInvoices: UnpaidInvoiceRow[] = invoices
    .filter((inv) => !inv.matched)
    .map((inv) => {
      const uniqueTotals = [...new Set(inv.totals)].sort((a, b) => a - b).slice(0, 5);
      return {
        invoice_file: inv.file,
        amounts_on_invoice: uniqueTotals.map((t) => formatMoney(t)).join(', '),
        flag: '[MISMATCH] No payment screenshot matches this invoice',
      };
    });

  return {
    rows,
    unpaidInvoices,
    summary: {
      totalScreenshots: rows.length,
      okCount,
      checkCount,
      mismatchCount,
      statementLinesCount: statement.length,
      invoicesCount: invoices.length,
      unpaidInvoicesCount: unpaidInvoices.length,
    },
    statementPreview: statement.slice(0, 10),
    warnings,
  };
}
