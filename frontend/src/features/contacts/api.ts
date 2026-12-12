import { apiRoutes } from "../../shared/api/routes.js";
import { apiRequest } from "../../shared/api/client.js";

export type GmailStatus = { enabled: boolean; sender: string | null };
export type GmailDraft = { sender: string; to: string; subject: string; body: string };

export function getGmailStatus(): Promise<GmailStatus> {
  return apiRequest(apiRoutes.gmailStatus);
}

export function sendGmail(draft: GmailDraft, idempotencyKey: string): Promise<{ messageId: string }> {
  return apiRequest(apiRoutes.gmailSend, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(draft),
    idempotencyKey,
  });
}

export function disconnectGmail(): Promise<{ disconnected: true; revoked: boolean }> {
  return apiRequest(apiRoutes.gmailDisconnect, { method: "POST" });
}
