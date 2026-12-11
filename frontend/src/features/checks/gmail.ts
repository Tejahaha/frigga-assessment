import { appConfig } from "../../../../shared/app.config.js";
import { apiRequest } from "../../api/client.js";

export type GmailStatus = { enabled: boolean; sender: string | null };
export type GmailDraft = { sender: string; to: string; subject: string; body: string; requestKey: string };

export function getGmailStatus(): Promise<GmailStatus> {
  return apiRequest(appConfig.apiRoutes.gmailStatus);
}

export function sendGmail(draft: GmailDraft): Promise<{ messageId: string }> {
  return apiRequest(appConfig.apiRoutes.gmailSend, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(draft),
  });
}

export function disconnectGmail(): Promise<{ disconnected: true; revoked: boolean }> {
  return apiRequest(appConfig.apiRoutes.gmailDisconnect, { method: "POST" });
}
