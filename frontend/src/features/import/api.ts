import { appConfig } from "../../../../shared/app.config.js";
import { apiRequest } from "../../api/client.js";
import type { Operation } from "../../../../backend/core/src/operations.js";

export type GoogleStatus = { configured: boolean; connected: boolean };
export type ImportReceipt = { spreadsheetUrl: string; rows: number; source: "cleaned" | "original" };
export function getGoogleStatus(): Promise<GoogleStatus> {
  return apiRequest(appConfig.apiRoutes.googleStatus);
}
export async function importToSheets(form: FormData, cleaned?: { rows: string[][]; operations: Operation[] }): Promise<ImportReceipt> {
  if (cleaned) {
    const bytes = new TextEncoder().encode(JSON.stringify(cleaned.rows));
    const digest = await crypto.subtle.digest("SHA-256", bytes);
    const hash = Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, "0")).join("");
    form.append("datasetHash", hash);
    if (cleaned.operations.length) form.append("operations", JSON.stringify(cleaned.operations));
  }
  return apiRequest(appConfig.apiRoutes.imports, { method: "POST", body: form });
}
