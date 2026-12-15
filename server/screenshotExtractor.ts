import path from 'node:path';
import type { CheckerConfig, ExtractedScreenshot } from '../src/types/billChecker.ts';
import { extractScreenshotStructured, transcribeImageOCR } from './qwenClient.ts';

const FIELDS = [
  'title',
  'name',
  'price',
  'category',
  'status',
  'date',
  'payment_type',
  'reference_no',
  'rrn',
  'from_account',
  'to_account',
] as const;

type BaseField = (typeof FIELDS)[number];

const NAME_LABELS = ['beneficiary name', 'beneficiary', 'paid to', 'payee', 'receiver', 'to'];
const PURPOSE_LABELS = [
  'purpose/bill qr',
  'purpose',
  'remarks',
  'remark',
  'note',
  'narration',
  'description',
];
const AMOUNT_LABELS = ['amount', 'amt', 'total'];
const JRNL_LABELS = [
  'jrnl no',
  'jrnl. no',
  'journal no',
  'ref no',
  'reference no',
  'transaction id',
  'invoice no',
];
const RRN_LABELS = ['rrno', 'rrn'];
const FROM_LABELS = ['from account no', 'from account', 'from a/c', 'from ac'];
const TO_ACC_LABELS = ['to account no', 'to account'];

const BAD_NAMES = new Set([
  '',
  'unknown',
  'mbob',
  'mobile banking',
  'bob',
  'mbob mobile banking',
  'bank of bhutan',
]);

function normLabel(s: string): string {
  return s.toLowerCase().replace(/[^a-z/ ]/g, '').trim();
}

function parseLabelValues(text: string): { lines: string[]; pairs: Record<string, string> } {
  const lines = text
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);
  const pairs: Record<string, string> = {};

  for (let i = 0; i < lines.length; i += 1) {
    const l = lines[i];
    const m = l.match(/^([A-Za-z][A-Za-z/.\s]{0,30}?)\s*:\s*(.*)$/);
    if (!m) continue;

    const label = normLabel(m[1]);
    let val = m[2].trim().replace(/^:+/, '').trim();
    let nxt = i + 1 < lines.length ? lines[i + 1] : '';
    let plainNext = Boolean(nxt) && !nxt.includes(':');

    if (!val && plainNext) {
      val = nxt;
      nxt = i + 2 < lines.length ? lines[i + 2] : '';
      plainNext = Boolean(nxt) && !nxt.includes(':');
    }

    if (NAME_LABELS.includes(label) && plainNext && /^[A-Za-z .,'-]+$/.test(nxt)) {
      val = `${val} ${nxt}`.trim();
    }

    if (val && !(label in pairs)) {
      pairs[label] = val;
    }
  }

  return { lines, pairs };
}

function first(pairs: Record<string, string>, aliases: string[]): string | undefined {
  for (const a of aliases) {
    if (a in pairs) return pairs[a];
  }
  return undefined;
}

function ruleExtract(text: string): Partial<Record<BaseField, string>> {
  const { lines, pairs } = parseLabelValues(text);
  const out: Partial<Record<BaseField, string>> = {};

  const name = first(pairs, NAME_LABELS);
  const price = first(pairs, AMOUNT_LABELS);
  const category = first(pairs, PURPOSE_LABELS);
  const paymentType = first(pairs, ['payment type']);
  const refNo = first(pairs, JRNL_LABELS);
  const rrn = first(pairs, RRN_LABELS);
  const fromAcc = first(pairs, FROM_LABELS);
  const toAcc = first(pairs, TO_ACC_LABELS);

  if (name) out.name = name;
  if (price) out.price = price;
  if (category) out.category = category;
  if (paymentType) out.payment_type = paymentType;
  if (refNo) out.reference_no = refNo;
  if (rrn) out.rrn = rrn;
  if (fromAcc) out.from_account = fromAcc;
  if (toAcc) out.to_account = toAcc;

  const d = first(pairs, ['date']);
  const t = first(pairs, ['time']);
  if (d) {
    out.date = t && !d.includes(t) ? `${d} ${t}` : d;
  }

  const head = lines
    .slice(0, 15)
    .filter((l) => !l.includes(':') && /transfer|transaction|success|fail|pending/i.test(l));
  if (head.length > 0) {
    out.title = head.join(' ');
  }

  return out;
}

function parseJsonFallback(raw: string): Record<BaseField, string> {
  const result = {} as Record<BaseField, string>;
  for (const k of FIELDS) {
    result[k] = 'Unknown';
  }

  const match = raw.match(/\{[\s\S]*\}/);
  if (!match) return result;

  try {
    const parsed = JSON.parse(match[0]) as Record<string, unknown>;
    for (const k of FIELDS) {
      const val = parsed[k];
      const str = val !== null && val !== undefined ? String(val).trim() : '';
      result[k] = str || 'Unknown';
    }
  } catch {
    return result;
  }

  return result;
}

function detectBank(
  base: Record<BaseField, string>,
  rawOcr: string,
  filename: string,
  config: CheckerConfig
): ExtractedScreenshot {
  const title = base.title.toLowerCase();
  const name = base.name;
  const ownCode = config.ownBankCode.trim().toUpperCase() || 'BOBL';
  const m = name.match(/,\s*([A-Za-z]{3,6})\.?\s*$/);
  const code = m ? m[1].toUpperCase() : null;

  const payeeClean = m ? name.slice(0, m.index).trim() : name;
  let beneficiaryBank = code ? config.bankCodes[code] ?? code : 'Unknown';
  let bankTransferType = 'Unknown';

  if (title.includes('other bank')) {
    bankTransferType = 'Other Bank';
  } else if (code === ownCode) {
    bankTransferType = ownCode === 'BOBL' ? 'Same Bank (BoB)' : `Same Bank (${ownCode})`;
    beneficiaryBank = config.bankCodes[ownCode] ?? ownCode;
  } else if (code) {
    bankTransferType = 'Other Bank';
  } else if (/within bank|own bank|same bank|bob to bob|own account/i.test(title)) {
    bankTransferType = ownCode === 'BOBL' ? 'Same Bank (BoB)' : `Same Bank (${ownCode})`;
  }

  let status = base.status;
  if (/success|paid|complet/i.test(title)) {
    status = 'Paid';
  } else if (/fail|pending|declin|unsuccess/i.test(title)) {
    status = 'Unpaid';
  }

  return {
    file: path.basename(filename),
    ...base,
    status,
    payee_clean: payeeClean,
    beneficiary_bank: beneficiaryBank,
    bank_transfer_type: bankTransferType,
    raw_ocr: rawOcr,
  };
}

export async function extractScreenshotInfo(
  buffer: Buffer,
  filename: string,
  mimeType: string,
  config: CheckerConfig
): Promise<ExtractedScreenshot> {
  const ext = path.extname(filename).toLowerCase();
  const resolvedMime =
    mimeType && mimeType.startsWith('image/')
      ? mimeType
      : `image/${ext === '.jpg' ? 'jpeg' : ext.slice(1) || 'png'}`;

  const ocr = await transcribeImageOCR(buffer, resolvedMime);
  const rule = ruleExtract(ocr);

  const needsFallback =
    !rule.name ||
    !rule.price ||
    (!rule.reference_no && !rule.rrn) ||
    !rule.date ||
    !rule.title;

  const info: Record<BaseField, string> = needsFallback
    ? parseJsonFallback(await extractScreenshotStructured(buffer, resolvedMime))
    : ({
        title: 'Unknown',
        name: 'Unknown',
        price: 'Unknown',
        category: 'Other',
        status: 'Unknown',
        date: 'Unknown',
        payment_type: 'Unknown',
        reference_no: 'Unknown',
        rrn: 'Unknown',
        from_account: 'Unknown',
        to_account: 'Unknown',
      } satisfies Record<BaseField, string>);

  for (const k of FIELDS) {
    const rv = rule[k];
    if (rv) info[k] = rv;
  }

  const nameLower = info.name.trim().toLowerCase();
  const ptLower = info.payment_type.trim().toLowerCase();
  if (BAD_NAMES.has(nameLower) || (ptLower && nameLower === ptLower)) {
    info.name = 'Unknown';
  }

  if (!rule.category) {
    const cat = info.category.trim();
    const catLower = cat.toLowerCase();
    info.category = !cat || catLower === 'unknown' || (ptLower && catLower === ptLower) ? 'Other' : cat;
  }

  return detectBank(info, ocr, filename, config);
}
