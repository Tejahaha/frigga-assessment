/**
 * CSV checking, from uploaded bytes to a complete result.
 *
 * Takes: CSV bytes and optional column rules.
 * Returns: Headers, column types, passing/rejected rows, counts and export eligibility.
 * Expected: Keep original cell values and row order; throw AppError for whole-file problems.
 */
import { csvPolicy, csvMessages } from "./csv.policy.js";
// CSV checking rules. Pure functions: no I/O, no database. Used by the API.
//
// inspect(bytes, overrides) runs these steps in order:
//   1. readFile          bytes -> records + notices (read.ts: encoding, delimiter, quotes; then limits)
//   2. readHeaders       first record is the header (rejects headerless files)
//   3. buildColumns      type, evidence and user settings per column (columns.ts)
//   4. checkRecord       per data row: WRONG_COLUMN_COUNT, DUPLICATE_ROW, REQUIRED, TYPE_CONFLICT, DUPLICATE_VALUE
//   5. Check export eligibility for ambiguous dates and spreadsheet formulas.
import { AppError } from "./errors.js";
import { decodeUtf8, explainTooShort, parseText, type Notice } from "./read.js";
import { isFormulaRisk } from "./export.js";
import {
  buildColumns,
  EMAIL,
  isDate,
  matches,
  NUMBER,
  type Column,
  type ColumnOverride,
  type ColumnType,
} from "./columns.js";

export { AppError } from "./errors.js";
export { exportCSV, exportRows } from "./export.js";
export { parseOverrides, TYPES } from "./columns.js";
export type { Column, ColumnOverride, ColumnType, DateOrder } from "./columns.js";
export const LIMITS = {
  bytes: csvPolicy.maxFileBytes,
  records: csvPolicy.maxDataRecords,
  field: csvPolicy.maxFieldCodePoints,
  columns: csvPolicy.maxColumns,
};

export type Issue = {
  /** 1-based column position, or null when the whole row is at fault. */
  position: number | null;
  code:
    | "WRONG_COLUMN_COUNT"
    | "DUPLICATE_ROW"
    | "REQUIRED"
    | "TYPE_CONFLICT"
    | "DUPLICATE_VALUE"
    | "INVALID_OPERAND";
  message: string;
  expected?: ColumnType;
  originalRecord?: number;
};

/** `record` is the 1-based line number in the file (header is record 1). */
export type Row = {
  record: number;
  cells: string[];
};

export type Dataset = {
  headers: string[];
  /** Things the reader fixed on the user's behalf (another delimiter, stray quotes). */
  notices: Notice[];
  rows: (Row & {
    originalWidth?: number;
    operationIssues?: Issue[];
  })[];
};

/** What is saved to history. Counts only, never row values or column names. */
export type Summary = {
  id: string;
  createdAt: string;
  templateVersion: string;
  counts: {
    total: number;
    passed: number;
    rejected: number;
  };
  errorCounts: Record<string, number>;
};

/** One run of the rules. Exists only in the response and the browser session. */
export type CheckResult = Omit<Summary, "id" | "createdAt"> & {
  /** Header cells exactly as in the file. */
  headers: string[];
  columns: Column[];
  passing: Row[];
  rejected: (Row & {
    issues: Issue[];
  })[];
  notices: Notice[];
  exportStatus: {
    allowed: boolean;
    reasons: {
      record: number;
      position: number;
      code: "FORMULA_PREFIX" | "DATE_ORDER";
    }[];
  };
};

export type CheckResponse = CheckResult & {
  saved: Summary | null;
};

/** Every record of the file, unfiltered, exactly as the parser read it, plus what the reader repaired. */
export function readFile(input: Uint8Array): {
  records: string[][];
  notices: Notice[];
} {
  if (input.byteLength > LIMITS.bytes) {
    throw new AppError(413, "FILE_LIMIT", csvMessages.fileTooLarge(LIMITS.bytes / 1048576));
  }
  const text = decodeUtf8(input);
  const { records, notices } = parseText(text);
  if (records.length < 2 || text.trim() === "") {
    throw explainTooShort(text, records);
  }
  checkLimits(records);
  return { records, notices };
}

export const readRecords = (input: Uint8Array) => readFile(input).records;

export function inspect(input: Uint8Array, overrides: ColumnOverride[] = []): CheckResult {
  return checkDataset(readDataset(input), overrides);
}

export function readDataset(input: Uint8Array): Dataset {
  const { records, notices } = readFile(input);
  const headers = readHeaders(records[0]);
  return {
    headers,
    notices,
    rows: records.slice(1).map((cells, i) => ({
      record: i + 2,
      cells,
      originalWidth: cells.length !== headers.length ? headers.length : undefined,
    })),
  };
}

export function checkDataset(
  { headers, rows, notices }: Dataset,
  overrides: ColumnOverride[],
): CheckResult {
  const columns = buildColumns(
    headers,
    rows.filter((row) => row.originalWidth === undefined).map((row) => row.cells),
    overrides,
  );
  const passing: Row[] = [];
  const rejected: CheckResult["rejected"] = [];
  const errorCounts: Record<string, number> = {};
  const seen: Seen = { rows: new Map(), values: new Map() };
  rows.forEach(({ cells, record, originalWidth, operationIssues = [] }) => {
    const issues: Issue[] =
      originalWidth !== undefined
        ? [{ position: null, code: "WRONG_COLUMN_COUNT", message: explainWidth(headers, cells) }]
        : checkRecord(cells, columns, seen, record, operationIssues);
    if (issues.length === 0) {
      passing.push({ record, cells });
      return;
    }
    rejected.push({ record, cells, issues });
    // Count each error code once per rejected record.
    for (const code of new Set(issues.map((issue) => issue.code))) {
      errorCounts[code] = (errorCounts[code] ?? 0) + 1;
    }
  });
  const reasons = [
    ...columns
      .filter((column) => column.needsDateOrder)
      .map(({ position }) => ({ record: 1, position, code: "DATE_ORDER" as const })),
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
    notices,
    exportStatus: { allowed: passing.length > 0 && reasons.length === 0, reasons },
  };
}

function checkLimits(records: string[][]) {
  if (records.length - 1 > LIMITS.records) {
    throw new AppError(413, "RECORD_LIMIT", csvMessages.tooManyRecords(LIMITS.records));
  }
  if (records[0].length > LIMITS.columns) {
    throw new AppError(413, "COLUMN_LIMIT", csvMessages.tooManyColumns(LIMITS.columns));
  }
  // Array.from counts characters (code points), not UTF-16 units.
  const tooLong = (cell: string) => Array.from(cell).length > LIMITS.field;
  if (records.some((row) => row.some(tooLong))) {
    throw new AppError(413, "FIELD_LIMIT", csvMessages.fieldTooLong(LIMITS.field));
  }
}

/** Names what is missing or extra, measured against the header (which defines the columns). */
function explainWidth(headers: string[], cells: string[]): string {
  const name = (position: number) => headers[position]?.trim() || `column ${position + 1}`;
  if (cells.length === 1 && cells[0] === "") {
    return "Blank line inside the data.";
  }
  if (cells.length < headers.length) {
    const missing = headers.slice(cells.length).map((_, i) => name(cells.length + i));
    return `Has ${cells.length} of the header's ${headers.length} columns. Missing: ${missing.join(", ")}.`;
  }
  const extra = cells.slice(headers.length).map((value) => `"${value}"`);
  return `Has ${cells.length} values, but the header has ${headers.length} columns (${headers.map((_, i) => name(i)).join(", ")}). Extra value${extra.length > 1 ? "s" : ""} with no column: ${extra.join(", ")}.`;
}

function readHeaders(header: string[]): string[] {
  // Design note: heuristic. A headerless file made only of free text cannot be told apart from a header.
  const names = header.map((cell) => cell.trim()).filter(Boolean);
  const looksLikeData =
    names.length === 0 ||
    names.some((name) => EMAIL.test(name) || isDate(name)) ||
    names.every((name) => NUMBER.test(name));
  if (looksLikeData) {
    throw new AppError(422, "NO_HEADER", csvMessages.noHeader);
  }
  return header;
}

type Seen = {
  /** whole row -> first record with exactly these cells */
  rows: Map<string, number>;
  /** column position and value -> first passing record, for unique columns */
  values: Map<string, number>;
};

/** Returns the issues for one data row, and remembers what it saw. */
function checkRecord(
  cells: string[],
  columns: Column[],
  seen: Seen,
  record: number,
  operationIssues: Issue[],
): Issue[] {
  const issues = [...operationIssues];
  const rowKey = JSON.stringify(cells);
  const first = seen.rows.get(rowKey);
  if (first === undefined) {
    seen.rows.set(rowKey, record);
  } else {
    issues.push({
      position: null,
      code: "DUPLICATE_ROW",
      message: `Same as record ${first} in every cell.`,
      originalRecord: first,
    });
  }
  for (const column of columns) {
    const value = cells[column.position - 1].trim();
    if (!value) {
      if (column.required) {
        issues.push({
          position: column.position,
          code: "REQUIRED",
          message: `${column.label} is required.`,
        });
      }
    } else if (!matches(column.type, value, column.dateOrder)) {
      issues.push({
        position: column.position,
        code: "TYPE_CONFLICT",
        message: typeConflict(column, value),
        expected: column.type,
      });
    }
  }
  // Only otherwise valid rows reserve a unique value, so a rejected row never blocks a good one.
  return issues.length ? issues : checkUnique(cells, columns, seen, record);
}

function checkUnique(cells: string[], columns: Column[], seen: Seen, record: number): Issue[] {
  const keys: string[] = [];
  const issues: Issue[] = [];
  for (const column of columns.filter((c) => c.unique)) {
    const value = cells[column.position - 1].trim();
    if (!value) {
      continue;
    }
    const key = JSON.stringify([
      column.position,
      column.type === "email" ? value.toLowerCase() : value,
    ]);
    const original = seen.values.get(key);
    if (original === undefined) {
      keys.push(key);
    } else {
      issues.push({
        position: column.position,
        code: "DUPLICATE_VALUE",
        message: `${column.label} already used by passing record ${original}.`,
        originalRecord: original,
      });
    }
  }
  if (!issues.length) {
    for (const key of keys) {
      seen.values.set(key, record);
    }
  }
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
      isFormulaRisk(cell)
        ? [{ record: row.record, position: i + 1, code: "FORMULA_PREFIX" as const }]
        : [],
    ),
  );
}
