import type { Result, Summary } from "../../../../backend/core/src/index.js";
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
