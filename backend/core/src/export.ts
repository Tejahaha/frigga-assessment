import { stringify } from "csv-stringify/browser/esm/sync";
import { AppError } from "./errors.js";
import type { Result } from "./index.js";

// A cell is unsafe to open in a spreadsheet if, after leading spaces, it starts with
// = + - @ (formula) or a tab/CR/LF (can hide a formula on the next line).
export const FORMULA_PREFIX = /^\s*[=+@\-\t\r\n]/u;

type Exportable = Pick<Result, "headers" | "passing" | "exportStatus">;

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
  return rows.reduce((n, row) => n + row.cells.filter((cell) => FORMULA_PREFIX.test(cell)).length, 0);
}
