const NUM_RE = /\d{1,3}(?:,\d{3})+(?:\.\d+)?|\d+(?:\.\d+)?/g;
const DATE_RE =
  /\b\d{4}-\d{1,2}-\d{1,2}\b|\b\d{1,2}[-/.]\d{1,2}[-/.]\d{2,4}\b|\b\d{1,2}[ \-][A-Za-z]{3,9}[ ,\-]+\d{2,4}\b/g;

const MONTHS: Record<string, number> = {
  jan: 1,
  january: 1,
  feb: 2,
  february: 2,
  mar: 3,
  march: 3,
  apr: 4,
  april: 4,
  may: 5,
  jun: 6,
  june: 6,
  jul: 7,
  july: 7,
  aug: 8,
  august: 8,
  sep: 9,
  sept: 9,
  september: 9,
  oct: 10,
  october: 10,
  nov: 11,
  november: 11,
  dec: 12,
  december: 12,
};

function isValidCalendarDate(year: number, month: number, day: number): boolean {
  if (year < 1900 || year > 2100 || month < 1 || month > 12 || day < 1 || day > 31) {
    return false;
  }
  const dt = new Date(Date.UTC(year, month - 1, day));
  return (
    dt.getUTCFullYear() === year &&
    dt.getUTCMonth() === month - 1 &&
    dt.getUTCDate() === day
  );
}

function normalizeYear(y: number): number {
  if (y >= 100) return y;
  return y <= 69 ? 2000 + y : 1900 + y;
}

function formatIsoDate(year: number, month: number, day: number): string {
  const yyyy = String(year).padStart(4, '0');
  const mm = String(month).padStart(2, '0');
  const dd = String(day).padStart(2, '0');
  return `${yyyy}-${mm}-${dd}`;
}

export function amountsIn(text: string): number[] {
  const matches = text.match(NUM_RE);
  if (!matches) return [];
  const out: number[] = [];
  for (const token of matches) {
    const val = Number.parseFloat(token.replace(/,/g, ''));
    if (Number.isFinite(val)) {
      out.push(val);
    }
  }
  return out;
}

export function parseAmount(s: unknown): number | null {
  if (s === null || s === undefined) return null;
  const arr = amountsIn(String(s));
  return arr.length > 0 ? arr[0] : null;
}

export function formatMoney(n: number): string {
  return n.toLocaleString('en-US', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
}

export function parseDate(input: unknown): string | null {
  if (input === null || input === undefined) return null;
  const s = String(input).trim();
  if (!s) return null;

  const isoMatch = s.match(/\b(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})\b/);
  if (isoMatch) {
    const y = Number.parseInt(isoMatch[1], 10);
    const m = Number.parseInt(isoMatch[2], 10);
    const d = Number.parseInt(isoMatch[3], 10);
    if (isValidCalendarDate(y, m, d)) {
      return formatIsoDate(y, m, d);
    }
  }

  const dmyTextMatch = s.match(/\b(\d{1,2})[ \-,]+([A-Za-z]{3,9})[ ,\-]+(\d{2,4})\b/);
  if (dmyTextMatch) {
    const d = Number.parseInt(dmyTextMatch[1], 10);
    const m = MONTHS[dmyTextMatch[2].toLowerCase()];
    const y = normalizeYear(Number.parseInt(dmyTextMatch[3], 10));
    if (m && isValidCalendarDate(y, m, d)) {
      return formatIsoDate(y, m, d);
    }
  }

  const mdyTextMatch = s.match(/\b([A-Za-z]{3,9})[ \-]+(\d{1,2})[ ,\-]+(\d{2,4})\b/);
  if (mdyTextMatch) {
    const m = MONTHS[mdyTextMatch[1].toLowerCase()];
    const d = Number.parseInt(mdyTextMatch[2], 10);
    const y = normalizeYear(Number.parseInt(mdyTextMatch[3], 10));
    if (m && isValidCalendarDate(y, m, d)) {
      return formatIsoDate(y, m, d);
    }
  }

  const numMatch = s.match(/\b(\d{1,2})[-/.](\d{1,2})[-/.](\d{2,4})\b/);
  if (numMatch) {
    const p1 = Number.parseInt(numMatch[1], 10);
    const p2 = Number.parseInt(numMatch[2], 10);
    const y = normalizeYear(Number.parseInt(numMatch[3], 10));
    if (isValidCalendarDate(y, p2, p1)) {
      return formatIsoDate(y, p2, p1);
    }
    if (isValidCalendarDate(y, p1, p2)) {
      return formatIsoDate(y, p1, p2);
    }
  }

  const fallback = Date.parse(s);
  if (!Number.isNaN(fallback)) {
    const dt = new Date(fallback);
    const y = dt.getUTCFullYear();
    if (y >= 1900 && y <= 2100) {
      return formatIsoDate(y, dt.getUTCMonth() + 1, dt.getUTCDate());
    }
  }

  return null;
}

export function datesIn(text: string): string[] {
  const matches = text.match(DATE_RE);
  if (!matches) return [];
  const out: string[] = [];
  for (const m of matches) {
    const d = parseDate(m);
    if (d) out.push(d);
  }
  return out;
}

export function dateDiffDays(isoA: string, isoB: string): number {
  const [ya, ma, da] = isoA.split('-').map(Number);
  const [yb, mb, db] = isoB.split('-').map(Number);
  const ta = Date.UTC(ya, ma - 1, da);
  const tb = Date.UTC(yb, mb - 1, db);
  return Math.round(Math.abs(ta - tb) / 86_400_000);
}

export function nameTokens(name: string): string[] {
  const matches = String(name).toLowerCase().match(/[a-z]+/g);
  if (!matches) return [];
  return matches.filter((t) => t.length >= 3);
}

export function nameRatio(name: string, text: string): number {
  const toks = nameTokens(name);
  if (toks.length === 0) return 1.0;
  const low = text.toLowerCase();
  let hits = 0;
  for (const t of toks) {
    if (low.includes(t)) hits += 1;
  }
  return hits / toks.length;
}

export function isKnown(v: unknown): boolean {
  if (v === null || v === undefined) return false;
  const s = String(v).trim().toLowerCase();
  return s !== '' && s !== 'unknown' && s !== 'none' && s !== 'n/a';
}
