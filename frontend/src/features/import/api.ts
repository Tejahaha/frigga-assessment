import { appConfig } from "../../../../shared/app.config.js";
import { apiRequest, waitForJob } from "../../api/client.js";
import type { Operation } from "../../../../backend/core/src/operations.js";

export type GoogleStatus = { configured: boolean; connected: boolean };
export type ImportReceipt = { spreadsheetUrl: string; rows: number; source: "cleaned" | "original" };
export function getGoogleStatus(): Promise<GoogleStatus> {
  return apiRequest(appConfig.apiRoutes.googleStatus);
}
/** Queues the import under `idempotencyKey` (a retry reuses it) and waits for the job. */
export async function importToSheets(form: FormData, idempotencyKey: string, cleaned?: { rows: string[][]; operations: Operation[] }): Promise<ImportReceipt> {
  if (cleaned) {
    const bytes = new TextEncoder().encode(JSON.stringify(cleaned.rows));
    const digest = await crypto.subtle.digest("SHA-256", bytes);
    const hash = Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, "0")).join("");
    form.append("datasetHash", hash);
    if (cleaned.operations.length) form.append("operations", JSON.stringify(cleaned.operations));
  }
  const { jobId } = await apiRequest<{ jobId: string }>(appConfig.apiRoutes.imports, { method: "POST", body: form, idempotencyKey });
  return waitForJob<ImportReceipt>(jobId);
}
/** Requeues a failed import job; it keeps the spreadsheet it already created. */
export async function retryImport(jobId: string): Promise<ImportReceipt> {
  await apiRequest(`${appConfig.apiRoutes.jobs}/${jobId}/retry`, { method: "POST" });
  return waitForJob<ImportReceipt>(jobId);
}
