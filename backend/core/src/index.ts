// CSV checking rules. Pure functions: no I/O, no database. Used by the API.
//
// inspect(bytes) runs these steps in order:
//   1. decodeUtf8      bytes -> text           (rejects non-UTF-8)
//   2. parseRecords    text  -> string[][]     (rejects broken quoting)
//   3. checkLimits     size / record / field limits
//   4. readHeaders     header must be name,email,department in any order
//   5. checkRecord     per data row: REQUIRED, EMAIL_FORMAT, DUPLICATE_EMAIL, WRONG_COLUMN_COUNT
//   6. findFormulaCells  passing cells that a spreadsheet would run as a formula block export
import { parse } from "csv-parse/sync";
import { AppError } from "./errors.js";
import { FORMULA_PREFIX } from "./export.js";
import { appConfig } from "../../../shared/app.config.js";
export { AppError } from "./errors.js";
export { exportCSV, exportRows } from "./export.js";

export const FIELDS = Object.keys(appConfig.csv.columns) as readonly (keyof typeof appConfig.csv.columns)[];
export type Field = (typeof FIELDS)[number];
export const LIMITS = {
  bytes: appConfig.csv.maxFileBytes,
  records: appConfig.csv.maxDataRecords,
  field: appConfig.csv.maxFieldCodePoints,
};

export type Issue = {
  field: Field | "record";
  code: "REQUIRED" | "EMAIL_FORMAT" | "DUPLICATE_EMAIL" | "WRONG_COLUMN_COUNT";
  message: string;
  originalRecord?: number;
};
/** `record` is the 1-based line number in the file (header is record 1). */
export type Row = { record: number; cells: string[] };
/** What is saved to history. Counts only, never row values. */
export type Summary = {
  id: string;
  createdAt: string;
  templateVersion: string;
  counts: { total: number; passed: number; rejected: number };
  errorCounts: Record<string, number>;
};
export type Result = Summary & {
  headers: Field[];
  passing: Row[];
  rejected: (Row & { issues: Issue[] })[];
  exportStatus: {
    allowed: boolean;
    reasons: { record: number; field: Field; code: "FORMULA_PREFIX" }[];
  };
};

const EMAIL = new RegExp(appConfig.csv.columns.email.format, "u");

/** Steps 1-3: every record of the file, unfiltered, exactly as the parser read it. */
export function readRecords(input: Uint8Array): string[][] {
  if (input.byteLength > LIMITS.bytes)
    throw new AppError(413, "FILE_LIMIT", appConfig.messages.fileTooLarge(LIMITS.bytes / 1_048_576));
  const records = parseRecords(decodeUtf8(input));
  checkLimits(records);
  return records;
}

export function inspect(input: Uint8Array): Omit<Result, "id" | "createdAt"> {
  const records = readRecords(input);
  const headers = readHeaders(records[0]);

  const passing: Row[] = [];
  const rejected: Result["rejected"] = [];
  const errorCounts: Record<string, number> = {};
  // lower-cased email -> record number of the first passing row that used it
  const seenEmails = new Map<string, number>();

  records.slice(1).forEach((cells, i) => {
    const record = i + 2; // +1 for 1-based, +1 for the header line
    const issues = checkRecord(cells, headers, seenEmails, record);
    if (issues.length === 0) {
      passing.push({ record, cells });
      return;
    }
    rejected.push({ record, cells, issues });
    // Count each error code once per rejected record.
    for (const code of new Set(issues.map((issue) => issue.code)))
      errorCounts[code] = (errorCounts[code] ?? 0) + 1;
  });

  const reasons = findFormulaCells(passing, headers);
  return {
    templateVersion: "1",
    headers,
    counts: {
      total: records.length - 1,
      passed: passing.length,
      rejected: rejected.length,
    },
    errorCounts,
    passing,
    rejected,
    exportStatus: {
      allowed: passing.length > 0 && reasons.length === 0,
      reasons,
    },
  };
}

function decodeUtf8(input: Uint8Array): string {
  try {
    return new TextDecoder("utf-8", { fatal: true }).decode(input);
  } catch {
    throw new AppError(422, "INVALID_UTF8", appConfig.messages.invalidUtf8);
  }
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
    throw new AppError(
      422,
      "CSV_SYNTAX",
      appConfig.messages.csvSyntax,
    );
  }
}

function checkLimits(records: string[][]) {
  if (records.length < 2)
    throw new AppError(
      422,
      "EMPTY_CSV",
      appConfig.messages.emptyCsv,
    );
  if (records.length - 1 > LIMITS.records)
    throw new AppError(413, "RECORD_LIMIT", appConfig.messages.tooManyRecords(LIMITS.records));
  // Array.from counts characters (code points), not UTF-16 units.
  const tooLong = (cell: string) => Array.from(cell).length > LIMITS.field;
  if (records.some((row) => row.some(tooLong)))
    throw new AppError(
      413,
      "FIELD_LIMIT",
      appConfig.messages.fieldTooLong(LIMITS.field),
    );
}

function readHeaders(firstRow: string[]): Field[] {
  const header = firstRow.map((s) => s.trim());
  const valid =
    header.length === FIELDS.length &&
    new Set(header).size === FIELDS.length &&
    header.every((h) => FIELDS.includes(h as Field));
  if (!valid)
    throw new AppError(
      422,
      "HEADERS",
      appConfig.messages.requiredHeaders,
    );
  return header as Field[];
}

/** Returns the issues for one data row. Records a new passing email in `seenEmails`. */
function checkRecord(
  cells: string[],
  headers: Field[],
  seenEmails: Map<string, number>,
  record: number,
): Issue[] {
  if (cells.length !== FIELDS.length)
    return [
      {
        field: "record",
        code: "WRONG_COLUMN_COUNT",
        message: "This record must have exactly three fields.",
      },
    ];

  const value = (field: Field) => cells[headers.indexOf(field)].trim();
  const issues = FIELDS.flatMap((field) => validateRequired(field, value(field)));
  const email = value("email");
  issues.push(...validateEmail(email));
  if (issues.length) return issues;

  return detectDuplicateEmail(email, seenEmails, record);
}

/** Required-field rule. Whitespace only remains missing after the caller trims values. */
function validateRequired(field: Field, value: string): Issue[] {
  return value ? [] : [{ field, code: "REQUIRED", message: `Enter ${field}.` }];
}

/** Shape-only email rule; it does not attempt a deliverability check. */
function validateEmail(email: string): Issue[] {
  return email && !EMAIL.test(email)
    ? [{ field: "email", code: "EMAIL_FORMAT", message: "Use an email with a local part and dotted domain." }]
    : [];
}

/** Duplicate rule runs only after local rules pass, so rejected rows never reserve addresses. */
function detectDuplicateEmail(email: string, seenEmails: Map<string, number>, record: number): Issue[] {
  const key = email.toLowerCase();
  const originalRecord = seenEmails.get(key);
  if (originalRecord !== undefined)
    return [{ field: "email", code: "DUPLICATE_EMAIL", message: `Already used by passing record ${originalRecord}.`, originalRecord }];
  seenEmails.set(key, record);
  return [];
}

function findFormulaCells(passing: Row[], headers: Field[]) {
  return passing.flatMap((row) =>
    row.cells
      .map((cell, i) => ({ cell, field: headers[i] }))
      .filter(({ cell }) => FORMULA_PREFIX.test(cell))
      .map(({ field }) => ({
        record: row.record,
        field,
        code: "FORMULA_PREFIX" as const,
      })),
  );
}
