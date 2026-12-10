import { stringify } from "csv-stringify/browser/esm/sync";
import { AppError } from "./errors.js";
import type { Result } from "./index.js";
export function exportCSV(
  result: Pick<Result, "headers" | "passing" | "exportStatus">,
): string {
  if (!result.exportStatus.allowed)
    throw new AppError(422, "EXPORT_BLOCKED", "Download is blocked.");
  return stringify(
    [result.headers, ...result.passing.map((row) => row.cells)],
    { record_delimiter: "\r\n" },
  );
}
