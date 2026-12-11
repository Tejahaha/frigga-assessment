import type { CheckResponse, ColumnOverride, Summary } from "../../../../backend/core/src/index.js";
import type { Operation, PreviewResult } from "../../../../backend/core/src/operations.js";
import type { Evaluation, EvaluationChoices } from "../../../../backend/core/src/evaluate.js";
import { appConfig } from "../../../../shared/app.config.js";
import { apiRequest, waitForJob } from "../../api/client.js";

export type HistoryPage = { items: Summary[]; nextCursor: string | null };

export function listChecks(cursor?: string): Promise<HistoryPage> {
  return apiRequest<HistoryPage>(`${appConfig.apiRoutes.checks}${cursor ? `?cursor=${cursor}` : ""}`);
}

/** One key per upload: a retry of the same request never saves a second summary. */
export function createCheck(file: Blob, filename: string, idempotencyKey: string = crypto.randomUUID()): Promise<CheckResponse> {
  const form = new FormData();
  form.append("file", file, filename);
  return apiRequest<CheckResponse>(appConfig.apiRoutes.checks, { method: "POST", body: form, idempotencyKey });
}

/** Rechecks the same bytes with the user's column settings. Saves nothing. */
export function previewCheck(file: Blob, filename: string, overrides: ColumnOverride[], operations: Operation[]): Promise<PreviewResult> {
  const form = new FormData();
  form.append("overrides", JSON.stringify(overrides));
  form.append("operations", JSON.stringify(operations));
  form.append("file", file, filename);
  return apiRequest<PreviewResult>(appConfig.apiRoutes.checksPreview, { method: "POST", body: form });
}

/** Queues the comparison as a job and polls it. */
export async function evaluateCheck(file: Blob, filename: string, overrides: ColumnOverride[], operations: Operation[], choices: EvaluationChoices, signal: AbortSignal): Promise<Evaluation> {
  const form = new FormData();
  form.append("overrides", JSON.stringify(overrides));
  form.append("operations", JSON.stringify(operations));
  form.append("choices", JSON.stringify(choices));
  form.append("file", file, filename);
  const { jobId } = await apiRequest<{ jobId: string }>(appConfig.apiRoutes.checksEvaluate, { method: "POST", body: form, signal });
  return waitForJob<Evaluation>(jobId, signal);
}
