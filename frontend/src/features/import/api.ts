import { appConfig } from "../../../../shared/app.config.js";
import { apiRequest } from "../../api/client.js";

export type GoogleStatus = { configured: boolean; connected: boolean };
export type ImportReceipt = { spreadsheetUrl: string; rows: number; source: "cleaned" | "original" };
export function getGoogleStatus(): Promise<GoogleStatus> {
  return apiRequest(appConfig.apiRoutes.googleStatus);
}
export function importToSheets(form: FormData): Promise<ImportReceipt> {
  return apiRequest(appConfig.apiRoutes.imports, { method: "POST", body: form });
}
