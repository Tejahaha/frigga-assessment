/**
 * Turn checked rows into downloadable CSV.
 *
 * Takes: A check result or cells to examine for spreadsheet formulas.
 * Returns: Cleaned/rejected CSV text, export rows, or a formula-risk decision.
 * Expected: Block unsafe exports; keep the original header and unchanged cell values.
 */
import { stringify } from "csv-stringify/browser/esm/sync";
import { AppError } from "../../shared/csv/errors.js";
import type { CheckResult } from "../../shared/csv/types.js";

// A cell is unsafe to open in a spreadsheet if, after leading spaces, it starts with
// = + - @ (formula) or a tab/CR/LF (can hide a formula on the next line).
const FORMULA_PREFIX = /^\s*[=+@\-\t\r\n]/u;
// Two narrow exceptions, matched against the WHOLE cell: a signed number, and a +country phone number.
const SIGNED_NUMBER = /^[+-](\d+(\.\d+)?|\.\d+)$/;
const COUNTRY_PHONE = /^\+\d{1,3}[ -]?\d+(?:[ -]\d+)*$/;

export function isFormulaRisk(cell: string): boolean {
  if (!FORMULA_PREFIX.test(cell) || SIGNED_NUMBER.test(cell)) {
    return false;
  }
  const digits = cell.replace(/\D/g, "").length;
  return !(COUNTRY_PHONE.test(cell) && digits >= 8 && digits <= 15);
}

type Exportable = Pick<CheckResult, "headers" | "passing" | "exportStatus">;

/** The cleaned dataset: header plus passing rows, original values and order. Shared by download and Sheets import. */
export function exportRows(result: Exportable): string[][] {
  if (!result.exportStatus.allowed) {
    throw new AppError(422, "EXPORT_BLOCKED", "Download is blocked.");
  }
  return [result.headers, ...result.passing.map((row) => row.cells)];
}

export function exportCSV(result: Exportable): string {
  return stringify(exportRows(result), { record_delimiter: "\r\n" });
}

/** Only the rejected rows, values unchanged, with a last column that says what is wrong with each. */
export function rejectedCSV({
  headers,
  rejected,
}: Pick<CheckResult, "headers" | "rejected">): string {
  // Rows can be shorter or longer than the header; pad everything so "Problem" lines up.
  const width = Math.max(headers.length, ...rejected.map((row) => row.cells.length));
  const pad = (cells: string[], filler: (index: number) => string) =>
    Array.from({ length: width }, (_, i) => cells[i] ?? filler(i));
  const rows = [
    [...pad(headers, (i) => `Extra value ${i - headers.length + 1}`), "Problem"],
    ...rejected.map((row) => [
      ...pad(row.cells, () => ""),
      row.issues.map((issue) => issue.message).join(" "),
    ]),
  ];
  if (rows.some((row) => row.some(isFormulaRisk))) {
    throw new AppError(
      422,
      "EXPORT_BLOCKED",
      "A rejected row may contain a spreadsheet formula, so this download is blocked. The original CSV is still available under Send or download.",
    );
  }
  return stringify(rows, { record_delimiter: "\r\n" });
}

/** Number of cells (any row, passing or rejected) that a spreadsheet could run as a formula. */
export function countUnsafeCells(
  rows: {
    cells: string[];
  }[],
): number {
  return rows.reduce((n, row) => n + row.cells.filter(isFormulaRisk).length, 0);
}
