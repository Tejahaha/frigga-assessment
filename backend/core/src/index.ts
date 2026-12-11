// CSV checking rules. Pure functions: no I/O, no database. Used by the API.
//
// inspect(bytes, overrides) runs these steps in order:
//   1. readRecords       bytes -> string[][]   (rejects workbooks, non-UTF-8, broken quoting, limits)
//   2. readHeaders       first record is the header (rejects headerless and non-comma files)
//   3. buildColumns      type, evidence and user settings per column (columns.ts)
//   4. checkRecord       per data row: WRONG_COLUMN_COUNT, DUPLICATE_ROW, REQUIRED, TYPE_CONFLICT, DUPLICATE_VALUE
//   5. Check export eligibility for ambiguous dates and spreadsheet formulas.
import { parse } from "csv-parse/sync";
import { AppError } from "./errors.js";
import { isFormulaRisk } from "./export.js";
import { buildColumns, EMAIL, isDate, matches, NUMBER, type Column, type ColumnOverride, type ColumnType } from "./columns.js";
import { appConfig } from "../../../shared/app.config.js";
export { AppError } from "./errors.js";
export { exportCSV, exportRows } from "./export.js";
export { parseOverrides, TYPES } from "./columns.js";
export type { Column, ColumnOverride, ColumnType, DateOrder } from "./columns.js";

export const LIMITS = {
  bytes: appConfig.csv.maxFileBytes,
  records: appConfig.csv.maxDataRecords,
  field: appConfig.csv.maxFieldCodePoints,
  columns: appConfig.csv.maxColumns,
};

export type Issue = {
  /** 1-based column position, or null when the whole row is at fault. */
  position: number | null;
  code: "WRONG_COLUMN_COUNT" | "DUPLICATE_ROW" | "REQUIRED" | "TYPE_CONFLICT" | "DUPLICATE_VALUE" | "INVALID_OPERAND";
  message: string;
  expected?: ColumnType;
  originalRecord?: number;
};
/** `record` is the 1-based line number in the file (header is record 1). */
export type Row = { record: number; cells: string[] };
export type Dataset = {
  headers: string[];
  rows: (Row & { originalWidth?: number; operationIssues?: Issue[] })[];
};
/** What is saved to history. Counts only, never row values or column names. */
export type Summary = {
  id: string;
  createdAt: string;
  templateVersion: string;
  counts: { total: number; passed: number; rejected: number };
  errorCounts: Record<string, number>;
};
/** One run of the rules. Exists only in the response and the browser session. */
export type CheckResult = Omit<Summary, "id" | "createdAt"> & {
  /** Header cells exactly as in the file. */
  headers: string[];
  columns: Column[];
  passing: Row[];
  rejected: (Row & { issues: Issue[] })[];
  exportStatus: {
    allowed: boolean;
    reasons: { record: number; position: number; code: "FORMULA_PREFIX" | "DATE_ORDER" }[];
  };
};
export type CheckResponse = CheckResult & { saved: Summary | null };

/** Every record of the file, unfiltered, exactly as the parser read it. */
export function readRecords(input: Uint8Array): string[][] {
  if (input.byteLength > LIMITS.bytes)
    throw new AppError(413, "FILE_LIMIT", appConfig.messages.fileTooLarge(LIMITS.bytes / 1_048_576));
  const records = parseRecords(decodeUtf8(input));
  checkLimits(records);
  return records;
}

export function inspect(input: Uint8Array, overrides: ColumnOverride[] = []): CheckResult {
  return checkDataset(readDataset(input), overrides);
}

export function readDataset(input: Uint8Array): Dataset {
  const records = readRecords(input);
  const headers = readHeaders(records[0]);
  return {
    headers,
    rows: records.slice(1).map((cells, i) => ({
      record: i + 2,
      cells,
      originalWidth: cells.length !== headers.length ? headers.length : undefined,
    })),
  };
}

export function checkDataset({ headers, rows }: Dataset, overrides: ColumnOverride[]): CheckResult {
  const columns = buildColumns(headers, rows.filter((row) => row.originalWidth === undefined).map((row) => row.cells), overrides);
  const passing: Row[] = [];
  const rejected: CheckResult["rejected"] = [];
  const errorCounts: Record<string, number> = {};
  const seen: Seen = { rows: new Map(), values: new Map() };

  rows.forEach(({ cells, record, originalWidth, operationIssues = [] }) => {
    const issues: Issue[] = originalWidth !== undefined
      ? [{ position: null, code: "WRONG_COLUMN_COUNT", message: `Expected ${originalWidth} cells, found ${cells.length}.` }]
      : checkRecord(cells, columns, seen, record, operationIssues);
    if (issues.length === 0) {
      passing.push({ record, cells });
      return;
    }
    rejected.push({ record, cells, issues });
    // Count each error code once per rejected record.
    for (const code of new Set(issues.map((issue) => issue.code)))
      errorCounts[code] = (errorCounts[code] ?? 0) + 1;
  });

  const reasons = [
    ...columns.filter((column) => column.needsDateOrder).map(({ position }) =>
      ({ record: 1, position, code: "DATE_ORDER" as const }),
    ),
    ...findFormulaCells([{ record: 1, cells: headers }, ...passing]),
  ];
  return {
    templateVersion: "2",
    headers,
    columns,
    counts: { total: rows.length, passed: passing.length, rejected: rejected.length },
    errorCounts,
    passing,
    rejected,
    exportStatus: { allowed: passing.length > 0 && reasons.length === 0, reasons },
  };
}

function decodeUtf8(input: Uint8Array): string {
  const startsWith = (...bytes: number[]) => bytes.every((byte, i) => input[i] === byte);
  // .xlsx is a zip archive; .xls is an OLE compound file.
  if (startsWith(0x50, 0x4b, 0x03, 0x04) || startsWith(0xd0, 0xcf, 0x11, 0xe0))
    throw new AppError(422, "EXCEL_FILE", appConfig.messages.excelFile);
  const wrongEncoding = new AppError(422, "INVALID_UTF8", appConfig.messages.invalidUtf8);
  let text: string;
  try {
    text = new TextDecoder("utf-8", { fatal: true }).decode(input);
  } catch {
    throw wrongEncoding;
  }
  // UTF-16 without a byte-order mark decodes "successfully" but is full of NULs.
  if (text.includes("\0")) throw wrongEncoding;
  return text;
}

function parseRecords(text: string): string[][] {
  try {
    return parse(text, {
      bom: true,
      relax_column_count: true, // wrong column counts become row issues, not a file error
      skip_empty_lines: false,
      max_record_size: LIMITS.bytes,
    });
  } catch {
    throw new AppError(422, "CSV_SYNTAX", appConfig.messages.csvSyntax);
  }
}

function checkLimits(records: string[][]) {
  if (records.length < 2) throw new AppError(422, "EMPTY_CSV", appConfig.messages.emptyCsv);
  if (records.length - 1 > LIMITS.records)
    throw new AppError(413, "RECORD_LIMIT", appConfig.messages.tooManyRecords(LIMITS.records));
  if (records[0].length > LIMITS.columns)
    throw new AppError(413, "COLUMN_LIMIT", appConfig.messages.tooManyColumns(LIMITS.columns));
  // Array.from counts characters (code points), not UTF-16 units.
  const tooLong = (cell: string) => Array.from(cell).length > LIMITS.field;
  if (records.some((row) => row.some(tooLong)))
    throw new AppError(413, "FIELD_LIMIT", appConfig.messages.fieldTooLong(LIMITS.field));
}

function readHeaders(header: string[]): string[] {
  if (header.length === 1 && /[;\t|]/.test(header[0]))
    throw new AppError(422, "WRONG_DELIMITER", appConfig.messages.otherDelimiter);
  // ponytail: heuristic. A headerless file made only of free text cannot be told apart from a header.
  const names = header.map((cell) => cell.trim()).filter(Boolean);
  const looksLikeData =
    names.length === 0 ||
    names.some((name) => EMAIL.test(name) || isDate(name)) ||
    names.every((name) => NUMBER.test(name));
  if (looksLikeData) throw new AppError(422, "NO_HEADER", appConfig.messages.noHeader);
  return header;
}

type Seen = {
  /** whole row -> first record with exactly these cells */
  rows: Map<string, number>;
  /** column position and value -> first passing record, for unique columns */
  values: Map<string, number>;
};

/** Returns the issues for one data row, and remembers what it saw. */
function checkRecord(cells: string[], columns: Column[], seen: Seen, record: number, operationIssues: Issue[]): Issue[] {
  const issues = [...operationIssues];
  const rowKey = JSON.stringify(cells);
  const first = seen.rows.get(rowKey);
  if (first === undefined) seen.rows.set(rowKey, record);
  else
    issues.push({ position: null, code: "DUPLICATE_ROW", message: `Same as record ${first} in every cell.`, originalRecord: first });

  for (const column of columns) {
    const value = cells[column.position - 1].trim();
    if (!value) {
      if (column.required)
        issues.push({ position: column.position, code: "REQUIRED", message: `${column.label} is required.` });
    } else if (!matches(column.type, value, column.dateOrder))
      issues.push({ position: column.position, code: "TYPE_CONFLICT", message: typeConflict(column, value), expected: column.type });
  }
  // Only otherwise valid rows reserve a unique value, so a rejected row never blocks a good one.
  return issues.length ? issues : checkUnique(cells, columns, seen, record);
}

function checkUnique(cells: string[], columns: Column[], seen: Seen, record: number): Issue[] {
  const keys: string[] = [];
  const issues: Issue[] = [];
  for (const column of columns.filter((c) => c.unique)) {
    const value = cells[column.position - 1].trim();
    if (!value) continue;
    const key = JSON.stringify([column.position, column.type === "email" ? value.toLowerCase() : value]);
    const original = seen.values.get(key);
    if (original === undefined) keys.push(key);
    else
      issues.push({
        position: column.position,
        code: "DUPLICATE_VALUE",
        message: `${column.label} already used by passing record ${original}.`,
        originalRecord: original,
      });
  }
  if (!issues.length) for (const key of keys) seen.values.set(key, record);
  return issues;
}

const REASONS: Record<ColumnType, string> = {
  text: "",
  number: "use digits with an optional sign and decimal point",
  email: "it needs a name, @ and a dotted domain",
  date: "use a real date as YYYY-MM-DD or in the chosen day/month order",
};

function typeConflict(column: Column, value: string): string {
  const shown = value.length > 60 ? `${value.slice(0, 60)}…` : value;
  return `"${shown}" is not a valid ${column.type}: ${REASONS[column.type]}.`;
}

function findFormulaCells(rows: Row[]) {
  return rows.flatMap((row) =>
    row.cells.flatMap((cell, i) =>
      isFormulaRisk(cell) ? [{ record: row.record, position: i + 1, code: "FORMULA_PREFIX" as const }] : [],
    ),
  );
}

export type Result = Summary & CheckResult;
