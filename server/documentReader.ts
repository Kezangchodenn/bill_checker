import path from 'node:path';
import ExcelJS from 'exceljs';
import JSZip from 'jszip';
import * as pdfjsLib from 'pdfjs-dist/legacy/build/pdf.mjs';
import { transcribeDocumentOCR, transcribeScannedPdfOCR } from './qwenClient.ts';

interface WordItem {
  text: string;
  x: number;
  y: number;
}

function decodeXmlEntities(str: string): string {
  return str
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&#(\d+);/g, (_, dec) => String.fromCharCode(Number.parseInt(dec, 10)))
    .replace(/&#x([0-9a-fA-F]+);/g, (_, hex) => String.fromCharCode(Number.parseInt(hex, 16)));
}

function extractXmlTextRuns(xmlFragment: string): string {
  const withoutTables = xmlFragment;
  const parts: string[] = [];
  const tokenRe = /<w:t(?:\s+[^>]*)?>([\s\S]*?)<\/w:t>|<w:tab\s*\/>|<w:br(?:\s+[^>]*)?\/>/g;
  let match: RegExpExecArray | null;
  while ((match = tokenRe.exec(withoutTables)) !== null) {
    if (match[1] !== undefined) {
      parts.push(decodeXmlEntities(match[1]));
    } else if (match[0].startsWith('<w:tab')) {
      parts.push(' ');
    } else {
      parts.push('\n');
    }
  }
  return parts.join('').replace(/\s+/g, ' ').trim();
}

export async function docxLines(buffer: Buffer): Promise<string[]> {
  const zip = await JSZip.loadAsync(buffer);
  const docFile = zip.file('word/document.xml');
  if (!docFile) {
    throw new Error('Invalid .docx file: missing word/document.xml');
  }
  const xml = await docFile.async('string');
  const lines: string[] = [];

  const bodyMatch = xml.match(/<w:body[^>]*>([\s\S]*?)<\/w:body>/);
  const body = bodyMatch ? bodyMatch[1] : xml;

  const blockRe = /<w:tbl\b[^>]*>[\s\S]*?<\/w:tbl>|<w:p\b[^>]*>[\s\S]*?<\/w:p>/g;
  let block: RegExpExecArray | null;
  while ((block = blockRe.exec(body)) !== null) {
    const chunk = block[0];
    if (chunk.startsWith('<w:p')) {
      const text = extractXmlTextRuns(chunk);
      if (text) lines.push(text);
    } else if (chunk.startsWith('<w:tbl')) {
      const rowRe = /<w:tr\b[^>]*>([\s\S]*?)<\/w:tr>/g;
      let rowMatch: RegExpExecArray | null;
      while ((rowMatch = rowRe.exec(chunk)) !== null) {
        const cellRe = /<w:tc\b[^>]*>([\s\S]*?)<\/w:tc>/g;
        const cells: string[] = [];
        let cellMatch: RegExpExecArray | null;
        while ((cellMatch = cellRe.exec(rowMatch[1])) !== null) {
          const pRe = /<w:p\b[^>]*>[\s\S]*?<\/w:p>/g;
          const pTexts: string[] = [];
          let pMatch: RegExpExecArray | null;
          while ((pMatch = pRe.exec(cellMatch[1])) !== null) {
            const t = extractXmlTextRuns(pMatch[0]);
            if (t) pTexts.push(t);
          }
          const cellText = pTexts.join(' ').trim();
          if (cells.length === 0 || cellText !== cells[cells.length - 1]) {
            cells.push(cellText);
          }
        }
        const joined = cells.join(' | ').trim();
        if (joined) lines.push(joined);
      }
    }
  }

  return lines;
}

export async function pdfLines(buffer: Buffer): Promise<string[]> {
  const data = new Uint8Array(buffer);
  const standardFontsDir = path.resolve(process.cwd(), 'node_modules/pdfjs-dist/standard_fonts') + path.sep;
  const cmapsDir = path.resolve(process.cwd(), 'node_modules/pdfjs-dist/cmaps') + path.sep;
  const loadingTask = pdfjsLib.getDocument({
    data,
    verbosity: 0,
    useWorkerFetch: false,
    standardFontDataUrl: standardFontsDir,
    cMapUrl: cmapsDir,
    cMapPacked: true,
  });
  const pdf = await loadingTask.promise;
  const lines: string[] = [];
  let scannedPages = false;

  for (let pageNum = 1; pageNum <= pdf.numPages; pageNum += 1) {
    const page = await pdf.getPage(pageNum);
    const viewport = page.getViewport({ scale: 1 });
    const textContent = await page.getTextContent();
    const words: WordItem[] = [];

    for (const item of textContent.items) {
      if (!('str' in item)) continue;
      const raw = item.str.trim();
      if (!raw) continue;
      const tx = item.transform;
      const x = tx[4] ?? 0;
      const y = viewport.height - (tx[5] ?? 0);
      words.push({ text: raw, x, y });
    }

    const totalText = words.map((w) => w.text).join(' ');
    if (totalText.length < 30) {
      scannedPages = true;
      continue;
    }

    words.sort((a, b) => {
      if (Math.abs(a.y - b.y) <= 3) return a.x - b.x;
      return a.y - b.y;
    });

    let row: WordItem[] = [];
    let rowY: number | null = null;
    for (const w of words) {
      if (rowY === null || Math.abs(w.y - rowY) <= 3) {
        row.push(w);
        if (rowY === null) rowY = w.y;
      } else {
        row.sort((a, b) => a.x - b.x);
        lines.push(row.map((r) => r.text).join(' '));
        row = [w];
        rowY = w.y;
      }
    }
    if (row.length > 0) {
      row.sort((a, b) => a.x - b.x);
      lines.push(row.map((r) => r.text).join(' '));
    }
  }

  if (scannedPages && lines.join('').length < 30) {
    const ocrText = await transcribeScannedPdfOCR(buffer);
    return ocrText
      .split(/\r?\n/)
      .map((l) => l.trim())
      .filter(Boolean);
  }

  return lines;
}

function parseCsvRows(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = '';
  let inQuotes = false;

  for (let i = 0; i < text.length; i += 1) {
    const ch = text[i];
    if (inQuotes) {
      if (ch === '"') {
        if (text[i + 1] === '"') {
          cell += '"';
          i += 1;
        } else {
          inQuotes = false;
        }
      } else {
        cell += ch;
      }
    } else if (ch === '"') {
      inQuotes = true;
    } else if (ch === ',') {
      row.push(cell);
      cell = '';
    } else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && text[i + 1] === '\n') i += 1;
      row.push(cell);
      rows.push(row);
      row = [];
      cell = '';
    } else {
      cell += ch;
    }
  }
  if (cell.length > 0 || row.length > 0) {
    row.push(cell);
    rows.push(row);
  }
  return rows;
}

function formatCellValue(value: ExcelJS.CellValue): string {
  if (value === null || value === undefined) return '';
  if (value instanceof Date) {
    const y = value.getUTCFullYear();
    const m = String(value.getUTCMonth() + 1).padStart(2, '0');
    const d = String(value.getUTCDate()).padStart(2, '0');
    return `${y}-${m}-${d}`;
  }
  if (typeof value === 'object') {
    if ('richText' in value && Array.isArray(value.richText)) {
      return value.richText.map((r) => r.text).join('').trim();
    }
    if ('result' in value && value.result !== undefined) {
      return formatCellValue(value.result as ExcelJS.CellValue);
    }
    if ('text' in value && typeof value.text === 'string') {
      return value.text.trim();
    }
    if ('hyperlink' in value && typeof value.hyperlink === 'string') {
      return value.hyperlink.trim();
    }
    return '';
  }
  return String(value).trim();
}

function parseHtmlTableLines(html: string): string[] {
  const lines: string[] = [];
  const trRe = /<tr[^>]*>([\s\S]*?)<\/tr>/gi;
  let tr: RegExpExecArray | null;
  while ((tr = trRe.exec(html)) !== null) {
    const cells: string[] = [];
    const tdRe = /<t[dh][^>]*>([\s\S]*?)<\/t[dh]>/gi;
    let td: RegExpExecArray | null;
    while ((td = tdRe.exec(tr[1])) !== null) {
      const clean = decodeXmlEntities(td[1].replace(/<[^>]+>/g, ' '))
        .replace(/\s+/g, ' ')
        .trim();
      if (clean) cells.push(clean);
    }
    if (cells.length > 0) lines.push(cells.join(' | '));
  }
  return lines;
}

export async function tableLines(buffer: Buffer, filename: string): Promise<string[]> {
  const ext = path.extname(filename).toLowerCase();
  if (ext === '.csv') {
    const text = buffer.toString('utf8');
    const rows = parseCsvRows(text);
    return rows
      .map((r) => r.map((v) => v.trim()).filter(Boolean).join(' | '))
      .filter(Boolean);
  }

  if (ext === '.xls') {
    const headerHex = buffer.subarray(0, 4).toString('hex').toLowerCase();
    if (headerHex === 'd0cf11e0') {
      throw new Error(
        `Legacy binary .xls format (${filename}) is not directly supported. Please save it as .xlsx or .csv and re-upload.`
      );
    }
    const asText = buffer.toString('utf8');
    if (/<tr[\s>]/i.test(asText)) {
      return parseHtmlTableLines(asText);
    }
    return asText
      .split(/\r?\n/)
      .map((line) =>
        line
          .split(/\t|,/)
          .map((v) => v.trim())
          .filter(Boolean)
          .join(' | ')
      )
      .filter(Boolean);
  }

  const workbook = new ExcelJS.Workbook();
  const copy = new Uint8Array(buffer.byteLength);
  copy.set(buffer);
  await workbook.xlsx.load(copy.buffer);
  const lines: string[] = [];
  workbook.eachSheet((worksheet) => {
    worksheet.eachRow((row) => {
      const cells: string[] = [];
      row.eachCell({ includeEmpty: false }, (cell) => {
        const txt = formatCellValue(cell.value);
        if (txt) cells.push(txt);
      });
      if (cells.length > 0) {
        lines.push(cells.join(' | '));
      }
    });
  });
  return lines;
}

export async function readDocumentLines(
  buffer: Buffer,
  filename: string,
  mimeType: string
): Promise<string[]> {
  const ext = path.extname(filename).toLowerCase();
  let lines: string[];

  if (ext === '.pdf') {
    lines = await pdfLines(buffer);
  } else if (ext === '.docx') {
    lines = await docxLines(buffer);
  } else if (ext === '.csv' || ext === '.xlsx' || ext === '.xls') {
    lines = await tableLines(buffer, filename);
  } else if (ext === '.txt') {
    lines = buffer.toString('utf8').split(/\r?\n/);
  } else if (ext === '.jpg' || ext === '.jpeg' || ext === '.png' || ext === '.webp' || ext === '.bmp') {
    const resolvedMime = mimeType || `image/${ext === '.jpg' ? 'jpeg' : ext.slice(1)}`;
    const text = await transcribeDocumentOCR(buffer, resolvedMime);
    lines = text.split(/\r?\n/);
  } else {
    throw new Error(`Unsupported file type: ${filename} (for .doc please save as .docx)`);
  }

  return lines.map((l) => l.trim()).filter(Boolean);
}
