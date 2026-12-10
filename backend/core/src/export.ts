import { stringify } from "csv-stringify/browser/esm/sync";
import { AppError } from "./errors.js";
import type { CheckResult } from "./index.js";

// A cell is unsafe to open in a spreadsheet if, after leading spaces, it starts with
// = + - @ (formula) or a tab/CR/LF (can hide a formula on the next line).
const FORMULA_PREFIX = /^\s*[=+@\-\t\r\n]/u;
// Two narrow exceptions, matched against the WHOLE cell: a signed number, and a +country phone number.
const SIGNED_NUMBER = /^[+-](\d+(\.\d+)?|\.\d+)$/;
const COUNTRY_PHONE = /^\+\d{1,3}[ -]?\d+(?:[ -]\d+)*$/;

export function isFormulaRisk(cell: string): boolean {
  if (!FORMULA_PREFIX.test(cell) || SIGNED_NUMBER.test(cell)) return false;
  const digits = cell.replace(/\D/g, "").length;
  return !(COUNTRY_PHONE.test(cell) && digits >= 8 && digits <= 15);
}

type Exportable = Pick<CheckResult, "headers" | "passing" | "exportStatus">;

/** The cleaned dataset: header plus passing rows, original values and order. Shared by download and Sheets import. */
export function exportRows(result: Exportable): string[][] {
  if (!result.exportStatus.allowed)
    throw new AppError(422, "EXPORT_BLOCKED", "Download is blocked.");
  return [result.headers, ...result.passing.map((row) => row.cells)];
}

export function exportCSV(result: Exportable): string {
  return stringify(exportRows(result), { record_delimiter: "\r\n" });
}

/** Number of cells (any row, passing or rejected) that a spreadsheet could run as a formula. */
export function countUnsafeCells(rows: { cells: string[] }[]): number {
  return rows.reduce((n, row) => n + row.cells.filter(isFormulaRisk).length, 0);
}
