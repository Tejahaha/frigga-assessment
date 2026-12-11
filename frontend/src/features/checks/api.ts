import type { CheckResponse, ColumnOverride, Summary } from "../../../../backend/core/src/index.js";
import type { Operation, PreviewResult } from "../../../../backend/core/src/operations.js";
import type { Evaluation, EvaluationChoices } from "../../../../backend/core/src/evaluate.js";
import { appConfig } from "../../../../shared/app.config.js";
import { apiRequest } from "../../api/client.js";

export async function listChecks(): Promise<Summary[]> {
  const { runs } = await apiRequest<{ runs: Summary[] }>(appConfig.apiRoutes.checks);
  return runs;
}

export function createCheck(file: Blob, filename: string): Promise<CheckResponse> {
  const form = new FormData();
  form.append("file", file, filename);
  return apiRequest<CheckResponse>(appConfig.apiRoutes.checks, { method: "POST", body: form });
}

/** Rechecks the same bytes with the user's column settings. Saves nothing. */
export function previewCheck(file: Blob, filename: string, overrides: ColumnOverride[], operations: Operation[]): Promise<PreviewResult> {
  const form = new FormData();
  form.append("overrides", JSON.stringify(overrides));
  form.append("operations", JSON.stringify(operations));
  form.append("file", file, filename);
  return apiRequest<PreviewResult>(appConfig.apiRoutes.checksPreview, { method: "POST", body: form });
}

export function evaluateCheck(file: Blob, filename: string, overrides: ColumnOverride[], operations: Operation[], choices: EvaluationChoices, signal: AbortSignal): Promise<Evaluation> {
  const form = new FormData();
  form.append("overrides", JSON.stringify(overrides));
  form.append("operations", JSON.stringify(operations));
  form.append("choices", JSON.stringify(choices));
  form.append("file", file, filename);
  return apiRequest<Evaluation>(appConfig.apiRoutes.checksEvaluate, { method: "POST", body: form, signal });
}
