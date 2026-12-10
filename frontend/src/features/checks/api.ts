import type { CheckResult, ColumnOverride, Result, Summary } from "../../../../backend/core/src/index.js";
import { appConfig } from "../../../../shared/app.config.js";
import { apiRequest } from "../../api/client.js";

export async function listChecks(): Promise<Summary[]> {
  const { runs } = await apiRequest<{ runs: Summary[] }>(appConfig.apiRoutes.checks);
  return runs;
}

export function createCheck(file: File | Blob, filename: string): Promise<Result> {
  const form = new FormData();
  form.append("file", file, filename);
  return apiRequest<Result>(appConfig.apiRoutes.checks, { method: "POST", body: form });
}

/** Rechecks the same bytes with the user's column settings. Saves nothing. */
export function previewCheck(file: Blob, filename: string, overrides: ColumnOverride[]): Promise<CheckResult> {
  const form = new FormData();
  form.append("overrides", JSON.stringify(overrides));
  form.append("file", file, filename);
  return apiRequest<CheckResult>(appConfig.apiRoutes.checksPreview, { method: "POST", body: form });
}
