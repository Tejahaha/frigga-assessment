import { apiRoutes } from "../../shared/api/routes.js";
import type { CheckResponse, ColumnOverride, Summary } from "../../shared/csv/types.js";
import type { Operation, PreviewResult } from "../../shared/csv/types.js";

import { apiRequest } from "../../shared/api/client.js";

export type HistoryPage = { items: Summary[]; nextCursor: string | null };

export function listChecks(cursor?: string): Promise<HistoryPage> {
  return apiRequest<HistoryPage>(`${apiRoutes.checks}${cursor ? `?cursor=${cursor}` : ""}`);
}

/** One key per upload: a retry of the same request never saves a second summary. */
export function createCheck(file: Blob, filename: string, idempotencyKey: string = crypto.randomUUID()): Promise<CheckResponse> {
  const form = new FormData();
  form.append("file", file, filename);
  return apiRequest<CheckResponse>(apiRoutes.checks, { method: "POST", body: form, idempotencyKey });
}

/** Rechecks the same bytes with the user's column settings. Saves nothing. */
export function previewCheck(file: Blob, filename: string, overrides: ColumnOverride[], operations: Operation[]): Promise<PreviewResult> {
  const form = new FormData();
  form.append("overrides", JSON.stringify(overrides));
  form.append("operations", JSON.stringify(operations));
  form.append("file", file, filename);
  return apiRequest<PreviewResult>(apiRoutes.checksPreview, { method: "POST", body: form });
}
