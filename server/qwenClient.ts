import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

const DEFAULT_MODEL_ID = 'Qwen/Qwen2-VL-2B-Instruct';

export const SCREENSHOT_OCR_PROMPT =
  'Transcribe ALL the text in this image exactly as printed, from top to bottom. ' +
  "Write every label/value row on ONE line in the form 'Label : value'. " +
  'If a label or a value wraps onto two lines, join them into one line. ' +
  'Do not summarize, translate or skip anything.';

export const SCREENSHOT_JSON_PROMPT = `You read mobile-banking payment screenshots. Extract the fields below and return ONLY valid JSON.

{
  "title": "", "name": "", "price": "", "category": "", "status": "", "date": "",
  "payment_type": "", "reference_no": "", "rrn": "", "from_account": "", "to_account": ""
}

IMPORTANT RULES
1. name = the person/business who RECEIVED the money. It is the value on the row labelled
   "Beneficiary Name", "To", "Paid to", "Payee" or "Receiver". Copy the FULL value, joining wrapped lines
   (e.g. "TASHI" + "CHOGAY,BoBL." -> "TASHI CHOGAY,BoBL.").
2. name is NEVER the logo or app name (mBOB, "Mobile Banking", BoB, Bank of Bhutan), never the heading,
   and never the Payment Type (e.g. "Personal Transfer").
3. category = the value on the row labelled "Purpose", "Purpose/Bill QR", "Remarks", "Note", "Narration" or
   "Description", copied EXACTLY (e.g. "Jk"). It is NEVER the Payment Type. If no such row exists use "Other".
4. price = the value on the row "Amount", "Amt" or "Total", exactly as printed (e.g. "Nu. 1,500.00").
5. date = the Date value plus the Time value if Time is a separate row.
6. title = the big green heading text.
7. status = "Paid" if the heading says successful/success/completed, "Unpaid" if failed/pending, else "Unknown".
8. reference_no = "Jrnl. No" value. rrn = "RRNO" value. Use "Unknown" for anything not visible.

EXAMPLES OF ROW -> FIELD
  "To : TASHI CHOGAY,BoBL."             -> name = "TASHI CHOGAY,BoBL."
  "Beneficiary Name : Sujal Chuwan"      -> name = "Sujal Chuwan"
  "Purpose/Bill QR : Jk"                 -> category = "Jk"
  "Payment Type : Personal Transfer"     -> payment_type = "Personal Transfer"  (NOT the name, NOT the category)

Return only the JSON, no explanation.`;

const DOCUMENT_OCR_PROMPT =
  "Transcribe all text in this image line by line, keeping table rows on one line with cells separated by ' | '.";

type BackendMode = 'local' | 'hf_api' | 'openai_compat';

interface WorkerResponse {
  id: string | number | null;
  ok: boolean;
  text?: string;
  error?: string;
}

interface PendingJob {
  resolve: (text: string) => void;
  reject: (err: Error) => void;
}

let workerProc: ChildProcessWithoutNullStreams | null = null;
let stdoutBuffer = '';
let stderrTail = '';
let jobCounter = 0;
let workerQueue: Promise<unknown> = Promise.resolve();
let modelReady = false;
const pendingJobs = new Map<string, PendingJob>();

function getModelId(): string {
  return process.env.QWEN_MODEL_ID?.trim() || DEFAULT_MODEL_ID;
}

function getBackendMode(): BackendMode {
  const explicit = process.env.QWEN_BACKEND?.trim().toLowerCase();
  if (explicit === 'local' || explicit === 'hf_api' || explicit === 'openai_compat') {
    return explicit;
  }
  if (process.env.QWEN_ENDPOINT_URL?.trim()) {
    return 'openai_compat';
  }
  return 'local';
}

function resolvePythonBin(): string {
  const custom = process.env.QWEN_PYTHON_BIN?.trim();
  if (custom) return custom;

  const envDirs = [process.env.VIRTUAL_ENV?.trim(), process.env.CONDA_PREFIX?.trim()].filter(
    (v): v is string => Boolean(v)
  );

  const candidates: string[] = [];
  for (const dir of envDirs) {
    candidates.push(path.join(dir, 'bin', 'python'));
    candidates.push(path.join(dir, 'Scripts', 'python.exe'));
    candidates.push(path.join(dir, 'python.exe'));
  }

  candidates.push(
    path.resolve(process.cwd(), '.venv', 'bin', 'python'),
    path.resolve(process.cwd(), '.venv', 'Scripts', 'python.exe'),
    path.resolve(process.cwd(), 'venv', 'bin', 'python'),
    path.resolve(process.cwd(), 'venv', 'Scripts', 'python.exe')
  );

  for (const candidate of candidates) {
    if (fs.existsSync(candidate)) {
      return candidate;
    }
  }
  return process.platform === 'win32' ? 'python' : 'python3';
}

function formatWorkerStartupError(rawErr: string, code?: number | null, signal?: string | null): string {
  if (/No module named '(torch|transformers|PIL|fitz|accelerate)'/i.test(rawErr)) {
    return (
      `Local ${getModelId()} Python dependencies are not installed (${rawErr.trim()}). ` +
      'Run `pip install -r requirements.txt` in your VS Code Python environment.'
    );
  }
  if (/ENOENT/i.test(rawErr)) {
    return (
      'Python executable not found for local Qwen2-VL-2B-Instruct inference. ' +
      'Install Python 3.10+ and run `pip install -r requirements.txt`, or set QWEN_PYTHON_BIN in .env.'
    );
  }
  const isOom = signal === 'SIGKILL' || code === 137 || code === -9 || code === 3221225477;
  if (isOom) {
    const tail = rawErr.trim() ? ` Last output: ${rawErr.trim().split(/\r?\n/).slice(-3).join(' | ')}` : '';
    return (
      `Python worker crashed or ran out of memory while loading ${getModelId()} (code=${code ?? 'null'}, signal=${signal ?? 'none'}). ` +
      `Ensure \`accelerate\` is installed (\`pip install accelerate\`) and close heavy apps to free ~5 GB RAM.${tail}`
    );
  }
  const exitMeta = code !== undefined || signal ? ` [code=${code ?? 'null'}, signal=${signal ?? 'none'}]` : '';
  return `Qwen2-VL-2B-Instruct worker error${exitMeta}: ${rawErr.trim() || 'Process exited unexpectedly.'}`;
}

function ensureWorker(): ChildProcessWithoutNullStreams {
  if (workerProc && !workerProc.killed && workerProc.exitCode === null) {
    return workerProc;
  }

  const pythonBin = resolvePythonBin();
  const scriptPath = path.resolve(process.cwd(), 'python', 'qwen_worker.py');
  if (!fs.existsSync(scriptPath)) {
    throw new Error(`Missing local Qwen worker script at ${scriptPath}`);
  }

  stderrTail = '';
  stdoutBuffer = '';
  modelReady = false;

  const proc = spawn(pythonBin, [scriptPath], {
    stdio: ['pipe', 'pipe', 'pipe'],
    env: {
      ...process.env,
      PYTHONUNBUFFERED: '1',
    },
  });

  proc.stdout.setEncoding('utf8');
  proc.stdout.on('data', (chunk: string) => {
    stdoutBuffer += chunk;
    let newlineIdx = stdoutBuffer.indexOf('\n');
    while (newlineIdx !== -1) {
      const line = stdoutBuffer.slice(0, newlineIdx).trim();
      stdoutBuffer = stdoutBuffer.slice(newlineIdx + 1);
      if (line) {
        try {
          const msg = JSON.parse(line) as WorkerResponse;
          const jobKey = msg.id !== null && msg.id !== undefined ? String(msg.id) : '';
          const pending = pendingJobs.get(jobKey);
          if (pending) {
            pendingJobs.delete(jobKey);
            if (msg.ok) {
              if (msg.text !== 'not_cached') {
                modelReady = true;
              }
              pending.resolve(msg.text ?? '');
            } else {
              pending.reject(new Error(msg.error || 'Qwen2-VL-2B-Instruct inference failed.'));
            }
          }
        } catch {
          stdoutBuffer = stdoutBuffer.trimStart();
        }
      }
      newlineIdx = stdoutBuffer.indexOf('\n');
    }
  });

  proc.stderr.setEncoding('utf8');
  proc.stderr.on('data', (chunk: string) => {
    stderrTail = (stderrTail + chunk).slice(-4000);
    process.stderr.write(chunk);
  });

  proc.on('error', (err) => {
    modelReady = false;
    const formatted = formatWorkerStartupError(err.message);
    for (const [id, job] of pendingJobs.entries()) {
      pendingJobs.delete(id);
      job.reject(new Error(formatted));
    }
    workerProc = null;
  });

  proc.on('exit', (code, signal) => {
    modelReady = false;
    if (pendingJobs.size > 0) {
      const reason = formatWorkerStartupError(stderrTail, code, signal);
      for (const [id, job] of pendingJobs.entries()) {
        pendingJobs.delete(id);
        job.reject(new Error(reason));
      }
    }
    workerProc = null;
  });

  workerProc = proc;
  return proc;
}

function runLocalWorkerJob(payload: {
  action: 'warmup' | 'image' | 'pdf_ocr';
  only_if_cached?: boolean;
  data_base64?: string;
  prompt?: string;
  max_new_tokens?: number;
}): Promise<string> {
  const next = workerQueue.then(
    () =>
      new Promise<string>((resolve, reject) => {
        let proc: ChildProcessWithoutNullStreams;
        try {
          proc = ensureWorker();
        } catch (err) {
          reject(err instanceof Error ? err : new Error(String(err)));
          return;
        }

        jobCounter += 1;
        const id = String(jobCounter);
        pendingJobs.set(id, { resolve, reject });
        const line = JSON.stringify({ id, ...payload }) + '\n';
        proc.stdin.write(line, 'utf8', (writeErr) => {
          if (writeErr) {
            const pending = pendingJobs.get(id);
            if (pending) {
              pendingJobs.delete(id);
              pending.reject(new Error(formatWorkerStartupError(writeErr.message)));
            }
          }
        });
      })
  );

  workerQueue = next.catch(() => undefined);
  return next;
}

export function isLocalModelReady(): boolean {
  return modelReady;
}

export function warmupQwenWorker(): void {
  if (getBackendMode() !== 'local') return;
  void runLocalWorkerJob({ action: 'warmup', only_if_cached: true }).catch(() => undefined);
}

async function runOpenAICompatChat(
  endpointUrl: string,
  apiKey: string | undefined,
  buffer: Buffer,
  mimeType: string,
  prompt: string,
  maxTokens: number
): Promise<string> {
  const dataUrl = `data:${mimeType};base64,${buffer.toString('base64')}`;
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
  };
  if (apiKey) {
    headers.Authorization = `Bearer ${apiKey}`;
  }

  const response = await fetch(endpointUrl, {
    method: 'POST',
    headers,
    body: JSON.stringify({
      model: getModelId(),
      max_tokens: maxTokens,
      temperature: 0,
      messages: [
        {
          role: 'user',
          content: [
            { type: 'image_url', image_url: { url: dataUrl } },
            { type: 'text', text: prompt },
          ],
        },
      ],
    }),
  });

  const payload = (await response.json().catch(() => ({}))) as {
    choices?: Array<{ message?: { content?: string } }>;
    error?: { message?: string } | string;
  };

  if (!response.ok) {
    const errText =
      typeof payload.error === 'string'
        ? payload.error
        : payload.error?.message || `HTTP ${response.status} from ${endpointUrl}`;
    throw new Error(`Qwen2-VL-2B-Instruct endpoint error: ${errText}`);
  }

  return payload.choices?.[0]?.message?.content ?? '';
}

async function runVisionPrompt(
  buffer: Buffer,
  mimeType: string,
  prompt: string,
  maxNewTokens: number
): Promise<string> {
  const mode = getBackendMode();

  if (mode === 'local') {
    return runLocalWorkerJob({
      action: 'image',
      data_base64: buffer.toString('base64'),
      prompt,
      max_new_tokens: maxNewTokens,
    });
  }

  if (mode === 'hf_api') {
    const token = process.env.HF_TOKEN?.trim();
    if (!token) {
      throw new Error('HF_TOKEN is required when QWEN_BACKEND=hf_api.');
    }
    const url =
      process.env.QWEN_ENDPOINT_URL?.trim() ||
      'https://router.huggingface.co/v1/chat/completions';
    return runOpenAICompatChat(url, token, buffer, mimeType, prompt, maxNewTokens);
  }

  const endpointUrl = process.env.QWEN_ENDPOINT_URL?.trim();
  if (!endpointUrl) {
    throw new Error('QWEN_ENDPOINT_URL is required when QWEN_BACKEND=openai_compat.');
  }
  return runOpenAICompatChat(
    endpointUrl,
    process.env.QWEN_API_KEY?.trim() || process.env.HF_TOKEN?.trim(),
    buffer,
    mimeType,
    prompt,
    maxNewTokens
  );
}

export async function transcribeImageOCR(buffer: Buffer, mimeType: string): Promise<string> {
  return runVisionPrompt(buffer, mimeType, SCREENSHOT_OCR_PROMPT, 260);
}

export async function extractScreenshotStructured(
  buffer: Buffer,
  mimeType: string
): Promise<string> {
  return runVisionPrompt(buffer, mimeType, SCREENSHOT_JSON_PROMPT, 220);
}

export async function transcribeDocumentOCR(buffer: Buffer, mimeType: string): Promise<string> {
  return runVisionPrompt(buffer, mimeType, DOCUMENT_OCR_PROMPT, 900);
}

export async function transcribeScannedPdfOCR(buffer: Buffer): Promise<string> {
  const mode = getBackendMode();
  if (mode !== 'local') {
    throw new Error(
      'Scanned PDFs require local Python Qwen2-VL-2B-Instruct worker (PyMuPDF page rendering). Export the PDF with selectable text or run with QWEN_BACKEND=local.'
    );
  }
  return runLocalWorkerJob({
    action: 'pdf_ocr',
    data_base64: buffer.toString('base64'),
    prompt: DOCUMENT_OCR_PROMPT,
    max_new_tokens: 900,
  });
}
