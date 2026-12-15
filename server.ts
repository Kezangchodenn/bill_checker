import 'dotenv/config';
import fs from 'node:fs';
import path from 'node:path';
import express from 'express';
import ExcelJS from 'exceljs';
import multer from 'multer';
import { createServer as createViteServer } from 'vite';
import {
  DEFAULT_BANK_CODES,
  DEFAULT_CHECKER_CONFIG,
  type CheckerConfig,
  type ReconciledRow,
  type UnpaidInvoiceRow,
} from './src/types/billChecker.ts';
import { readDocumentLines } from './server/documentReader.ts';
import { amountsIn, datesIn } from './server/parsingHelpers.ts';
import {
  reconcileAll,
  TOTAL_LINE_RE,
  type InvoiceRecord,
  type StatementEntry,
} from './server/reconciler.ts';
import { extractScreenshotInfo } from './server/screenshotExtractor.ts';
import { isLocalModelReady, warmupQwenWorker } from './server/qwenClient.ts';

const PORT = 3000;
const MAX_FILE_SIZE_BYTES = 20 * 1024 * 1024;
const MAX_FILES_TOTAL = 100;

const IMG_EXTS = new Set(['.jpg', '.jpeg', '.png', '.webp', '.bmp']);
const DOC_EXTS = new Set(['.pdf', '.docx', '.xlsx', '.xls', '.csv', '.txt']);

const upload = multer({
  storage: multer.memoryStorage(),
  limits: {
    fileSize: MAX_FILE_SIZE_BYTES,
    files: MAX_FILES_TOTAL,
  },
});

function parseConfig(rawConfig: unknown): CheckerConfig {
  if (typeof rawConfig !== 'string' || !rawConfig.trim()) {
    return DEFAULT_CHECKER_CONFIG;
  }
  try {
    const parsed = JSON.parse(rawConfig) as Record<string, unknown>;
    const ownBankCode =
      typeof parsed.ownBankCode === 'string' && /^[A-Za-z0-9]{2,12}$/.test(parsed.ownBankCode.trim())
        ? parsed.ownBankCode.trim().toUpperCase()
        : DEFAULT_CHECKER_CONFIG.ownBankCode;

    const amountTolerance =
      typeof parsed.amountTolerance === 'number' &&
      Number.isFinite(parsed.amountTolerance) &&
      parsed.amountTolerance >= 0 &&
      parsed.amountTolerance <= 1000
        ? parsed.amountTolerance
        : DEFAULT_CHECKER_CONFIG.amountTolerance;

    const dateSoftDays =
      typeof parsed.dateSoftDays === 'number' &&
      Number.isInteger(parsed.dateSoftDays) &&
      parsed.dateSoftDays >= 0 &&
      parsed.dateSoftDays <= 30
        ? parsed.dateSoftDays
        : DEFAULT_CHECKER_CONFIG.dateSoftDays;

    const bankCodes: Record<string, string> = { ...DEFAULT_BANK_CODES };
    if (parsed.bankCodes && typeof parsed.bankCodes === 'object' && !Array.isArray(parsed.bankCodes)) {
      for (const [k, v] of Object.entries(parsed.bankCodes as Record<string, unknown>)) {
        const cleanCode = k.trim().toUpperCase();
        if (/^[A-Za-z0-9]{2,12}$/.test(cleanCode) && typeof v === 'string' && v.trim()) {
          bankCodes[cleanCode] = v.trim().slice(0, 80);
        }
      }
    }

    return {
      ownBankCode,
      bankCodes,
      amountTolerance,
      dateSoftDays,
    };
  } catch {
    return DEFAULT_CHECKER_CONFIG;
  }
}

function safeSpreadsheetText(value: unknown): string {
  const s = value === null || value === undefined ? '' : String(value);
  if (s.length > 1 && /^[=+@]/.test(s)) {
    return `'${s}`;
  }
  return s;
}

async function createApp() {
  const app = express();
  app.set('etag', false);
  app.use(express.json({ limit: '10mb' }));

  app.get('/favicon.ico', (_req, res) => {
    res.status(204).end();
  });

  const uploadFields = upload.fields([
    { name: 'screenshots', maxCount: 60 },
    { name: 'statements', maxCount: 20 },
    { name: 'invoices', maxCount: 60 },
  ]);

  const jobProgress = new Map<string, string>();

  app.get('/api/reconcile-status', (req, res) => {
    res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate');
    const rawId = typeof req.query.jobId === 'string' ? req.query.jobId.trim() : '';
    const stage = rawId ? jobProgress.get(rawId) ?? null : null;
    res.json({ stage, modelReady: isLocalModelReady() });
  });

  app.post('/api/reconcile', (req, res) => {
    req.setTimeout(0);
    res.setTimeout(0);
    const rawJobId = req.header('x-job-id')?.trim() ?? '';
    const jobId = /^[A-Za-z0-9_-]{4,48}$/.test(rawJobId) ? rawJobId : '';
    const setStage = (msg: string) => {
      if (jobId) jobProgress.set(jobId, msg);
    };
    setStage('Uploading files...');
    uploadFields(req, res, async (uploadErr) => {
      if (uploadErr) {
        res.status(400).json({ error: uploadErr.message || 'File upload failed.' });
        return;
      }

      try {
        const files = (req.files ?? {}) as Record<string, Express.Multer.File[]>;
        const screenshotFiles = files.screenshots ?? [];
        const statementFiles = files.statements ?? [];
        const invoiceFiles = files.invoices ?? [];

        if (screenshotFiles.length === 0) {
          res.status(400).json({ error: 'Upload at least one payment screenshot to reconcile.' });
          return;
        }

        for (const f of screenshotFiles) {
          const ext = path.extname(f.originalname).toLowerCase();
          if (!IMG_EXTS.has(ext)) {
            res.status(400).json({
              error: `Unsupported screenshot format "${path.basename(f.originalname)}". Allowed: .jpg, .jpeg, .png, .webp, .bmp`,
            });
            return;
          }
        }

        for (const f of statementFiles) {
          const ext = path.extname(f.originalname).toLowerCase();
          if (!DOC_EXTS.has(ext)) {
            res.status(400).json({
              error: `Unsupported statement format "${path.basename(f.originalname)}". Allowed: .pdf, .docx, .xlsx, .xls, .csv, .txt`,
            });
            return;
          }
        }

        for (const f of invoiceFiles) {
          const ext = path.extname(f.originalname).toLowerCase();
          if (!DOC_EXTS.has(ext) && !IMG_EXTS.has(ext)) {
            res.status(400).json({
              error: `Unsupported invoice format "${path.basename(f.originalname)}". Allowed: .pdf, .docx, .xlsx, .xls, .csv, .txt, or image`,
            });
            return;
          }
        }

        const config = parseConfig(req.body?.config);
        const warnings: string[] = [];

        setStage(`Reading ${statementFiles.length} bank statement file(s)...`);
        const statement: StatementEntry[] = [];
        for (const f of statementFiles) {
          const safeName = path.basename(f.originalname);
          const lines = await readDocumentLines(f.buffer, safeName, f.mimetype);
          for (const line of lines) {
            statement.push({ source: safeName, line });
          }
        }

        setStage(`Reading ${invoiceFiles.length} invoice file(s)...`);
        const invoices: InvoiceRecord[] = [];
        for (const f of invoiceFiles) {
          const safeName = path.basename(f.originalname);
          const lines = await readDocumentLines(f.buffer, safeName, f.mimetype);
          const text = lines.join('\n');
          const totals: number[] = [];
          for (const l of lines) {
            if (TOTAL_LINE_RE.test(l)) {
              totals.push(...amountsIn(l));
            }
          }
          invoices.push({
            file: safeName,
            text,
            totals,
            allAmounts: amountsIn(text),
            dates: datesIn(text),
            matched: false,
          });
        }

        const shots = [];
        for (let idx = 0; idx < screenshotFiles.length; idx += 1) {
          const f = screenshotFiles[idx];
          const safeName = path.basename(f.originalname);
          setStage(
            isLocalModelReady()
              ? `Reading screenshot ${idx + 1} of ${screenshotFiles.length}: ${safeName}`
              : `Loading Qwen2-VL-2B-Instruct and reading screenshot ${idx + 1} of ${screenshotFiles.length}: ${safeName}`
          );
          const extracted = await extractScreenshotInfo(f.buffer, safeName, f.mimetype, config);
          shots.push(extracted);
        }

        setStage('Comparing screenshots against statement and invoices...');
        if (statementFiles.length === 0) {
          warnings.push('No bank statement uploaded; statement checks were skipped.');
        }
        if (invoiceFiles.length === 0) {
          warnings.push('No invoices uploaded; invoice checks were skipped.');
        }

        const result = reconcileAll(shots, statement, invoices, config, warnings);
        res.json(result);
      } catch (err) {
        const message = err instanceof Error ? err.message : 'Unexpected server error during reconciliation.';
        console.error('[Bill Checker] /api/reconcile error:', message);
        res.status(422).json({ error: message });
      } finally {
        if (jobId) jobProgress.delete(jobId);
      }
    });
  });

  app.post('/api/export-excel', async (req, res) => {
    try {
      const body = req.body as {
        rows?: ReconciledRow[];
        unpaidInvoices?: UnpaidInvoiceRow[];
      };

      if (!body || !Array.isArray(body.rows) || !Array.isArray(body.unpaidInvoices)) {
        res.status(400).json({ error: 'Invalid report payload for Excel export.' });
        return;
      }

      const workbook = new ExcelJS.Workbook();
      workbook.creator = 'Bill Checker';
      workbook.created = new Date();

      const sheetShots = workbook.addWorksheet('Screenshots');
      const shotColumns: Array<{ header: string; key: keyof ReconciledRow; width: number }> = [
        { header: 'file', key: 'file', width: 28 },
        { header: 'result', key: 'result', width: 14 },
        { header: 'name', key: 'name', width: 26 },
        { header: 'price', key: 'price', width: 16 },
        { header: 'category', key: 'category', width: 18 },
        { header: 'status', key: 'status', width: 12 },
        { header: 'bank_transfer_type', key: 'bank_transfer_type', width: 18 },
        { header: 'beneficiary_bank', key: 'beneficiary_bank', width: 24 },
        { header: 'date', key: 'date', width: 22 },
        { header: 'reference_no', key: 'reference_no', width: 18 },
        { header: 'rrn', key: 'rrn', width: 18 },
        { header: 'statement_match', key: 'statement_match', width: 42 },
        { header: 'invoice_match', key: 'invoice_match', width: 26 },
        { header: 'flags', key: 'flags', width: 52 },
      ];

      sheetShots.columns = shotColumns;
      sheetShots.getRow(1).font = { bold: true };

      const resultFill: Record<string, string> = {
        OK: 'FFC8F7C5',
        CHECK: 'FFFFE9A8',
        MISMATCH: 'FFFFB3B3',
      };

      for (const r of body.rows) {
        const addedRow = sheetShots.addRow({
          file: safeSpreadsheetText(r.file),
          result: safeSpreadsheetText(r.result),
          name: safeSpreadsheetText(r.name),
          price: safeSpreadsheetText(r.price),
          category: safeSpreadsheetText(r.category),
          status: safeSpreadsheetText(r.status),
          bank_transfer_type: safeSpreadsheetText(r.bank_transfer_type),
          beneficiary_bank: safeSpreadsheetText(r.beneficiary_bank),
          date: safeSpreadsheetText(r.date),
          reference_no: safeSpreadsheetText(r.reference_no),
          rrn: safeSpreadsheetText(r.rrn),
          statement_match: safeSpreadsheetText(r.statement_match),
          invoice_match: safeSpreadsheetText(r.invoice_match),
          flags: safeSpreadsheetText(r.flags),
        });

        const fillHex = resultFill[r.result];
        if (fillHex) {
          const resultCell = addedRow.getCell('result');
          resultCell.fill = {
            type: 'pattern',
            pattern: 'solid',
            fgColor: { argb: fillHex },
          };
          resultCell.font = { bold: true };
        }
      }

      const sheetUnpaid = workbook.addWorksheet('Unmatched invoices');
      sheetUnpaid.columns = [
        { header: 'invoice_file', key: 'invoice_file', width: 32 },
        { header: 'amounts_on_invoice', key: 'amounts_on_invoice', width: 28 },
        { header: 'flag', key: 'flag', width: 52 },
      ];
      sheetUnpaid.getRow(1).font = { bold: true };

      for (const inv of body.unpaidInvoices) {
        sheetUnpaid.addRow({
          invoice_file: safeSpreadsheetText(inv.invoice_file),
          amounts_on_invoice: safeSpreadsheetText(inv.amounts_on_invoice),
          flag: safeSpreadsheetText(inv.flag),
        });
      }

      const buffer = await workbook.xlsx.writeBuffer();
      res.setHeader(
        'Content-Type',
        'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
      );
      res.setHeader('Content-Disposition', 'attachment; filename="bill_check_report.xlsx"');
      res.send(Buffer.from(buffer));
    } catch {
      res.status(500).json({ error: 'Failed to generate Excel report.' });
    }
  });

  if (process.env.NODE_ENV !== 'production') {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.resolve(process.cwd(), 'dist');
    if (fs.existsSync(distPath)) {
      app.use(express.static(distPath));
      app.get('*', (_req, res) => {
        res.sendFile(path.join(distPath, 'index.html'));
      });
    }
  }

  const server = app.listen(PORT, '0.0.0.0', () => {
    console.log(`Bill Checker server listening on http://0.0.0.0:${PORT}`);
    warmupQwenWorker();
  });
  server.requestTimeout = 0;
}

createApp().catch((err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});
