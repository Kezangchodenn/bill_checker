export type ResultLevel = 'OK' | 'CHECK' | 'MISMATCH';

export interface CheckerConfig {
  ownBankCode: string;
  bankCodes: Record<string, string>;
  amountTolerance: number;
  dateSoftDays: number;
}

export const DEFAULT_BANK_CODES: Record<string, string> = {
  BOBL: 'Bank of Bhutan',
  BNBL: 'Bhutan National Bank',
  DPNB: 'Druk PNB Bank',
  BDBL: 'Bhutan Development Bank',
  TBL: 'T Bank',
  TBANK: 'T Bank',
  DKBL: 'DK Bank',
};

export const CATEGORIES = [
  'Food',
  'Groceries',
  'Shopping',
  'Travel',
  'Transport',
  'Utilities',
  'Rent',
  'Entertainment',
  'Health',
  'Education',
  'Subscription',
  'Other',
] as const;

export const DEFAULT_CHECKER_CONFIG: CheckerConfig = {
  ownBankCode: 'BOBL',
  bankCodes: DEFAULT_BANK_CODES,
  amountTolerance: 0.01,
  dateSoftDays: 2,
};

export interface ExtractedScreenshot {
  file: string;
  title: string;
  name: string;
  payee_clean: string;
  price: string;
  category: string;
  status: string;
  date: string;
  payment_type: string;
  reference_no: string;
  rrn: string;
  from_account: string;
  to_account: string;
  beneficiary_bank: string;
  bank_transfer_type: string;
  raw_ocr: string;
}

export interface FlagItem {
  level: 'CHECK' | 'MISMATCH';
  message: string;
}

export interface ReconciledRow {
  file: string;
  result: ResultLevel;
  name: string;
  price: string;
  category: string;
  status: string;
  bank_transfer_type: string;
  beneficiary_bank: string;
  date: string;
  reference_no: string;
  rrn: string;
  from_account: string;
  to_account: string;
  payment_type: string;
  statement_match: string;
  invoice_match: string;
  flags: string;
  flag_items: FlagItem[];
  raw_ocr: string;
}

export interface UnpaidInvoiceRow {
  invoice_file: string;
  amounts_on_invoice: string;
  flag: string;
}

export interface ReconcileSummary {
  totalScreenshots: number;
  okCount: number;
  checkCount: number;
  mismatchCount: number;
  statementLinesCount: number;
  invoicesCount: number;
  unpaidInvoicesCount: number;
}

export interface ReconcileResponse {
  rows: ReconciledRow[];
  unpaidInvoices: UnpaidInvoiceRow[];
  summary: ReconcileSummary;
  statementPreview: Array<{ source: string; line: string }>;
  warnings: string[];
}
