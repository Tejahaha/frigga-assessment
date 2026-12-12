import { apiRoutes } from "./routes.js";
// The one browser API boundary. The access token lives only in this module's memory; the refresh
// token is an HttpOnly cookie the browser sends to /api/v1/auth. On a 401 the client refreshes once
// (all concurrent 401s share that one refresh) and retries the request once.


export class ApiError extends Error {
  constructor(public readonly status: number, message: string, public readonly details?: object, public readonly code?: string, public readonly requestId?: string) {
    super(message);
    this.name = "ApiError";
  }
}

export type User = { id: string; email: string; emailVerified: boolean; hasPassword: boolean; googleLinked: boolean };
export type Session = { accessToken: string; user: User };

let accessToken: string | null = null;
let refreshing: Promise<Session | null> | null = null;
// Goes up on every sign-in, sign-out or refresh, so a late response can tell that it is out of date.
let sessionRevision = 0;
const listeners = new Set<(user: User | null) => void>();

export const onSessionChange = (listener: (user: User | null) => void) => {
  listeners.add(listener);
  return () => void listeners.delete(listener);
};
export function setSession(session: Session | null) {
  sessionRevision += 1;
  accessToken = session?.accessToken ?? null;
  listeners.forEach((listener) => listener(session?.user ?? null));
}

/** Set by the Sentry module when it is enabled; receives the server's requestId for 5xx answers. */
export const serverErrors: { report?: (error: ApiError) => void } = {};

async function parse<T>(response: Response): Promise<T> {
  const body = await response.json().catch(() => ({}));
  if (!response.ok || body.success === false) {
    const error = new ApiError(response.status, body.error?.message ?? "Request failed.", body.error?.details, body.error?.code, body.error?.requestId);
    if (response.status >= 500) serverErrors.report?.(error);
    throw error;
  }
  return body.data as T;
}

/** One cookie change at a time across tabs: refresh and sign-out must not overlap. */
async function withSessionLock<T>(run: () => Promise<T>): Promise<T> {
  return navigator.locks ? await navigator.locks.request("preflight-refresh", run) : await run();
}

/**
 * Exchanges the refresh cookie for a new access token. One refresh at a time per tab, and across tabs
 * through a Web Lock: rotation makes the old cookie invalid, so two parallel refreshes would look like theft.
 * A result that arrives after the session changed is dropped, so it cannot undo a sign-out or replace a newer login.
 */
export function refreshSession(): Promise<Session | null> {
  refreshing ??= (async () => {
    const startedAt = sessionRevision;
    const apply = (session: Session | null) => {
      if (sessionRevision !== startedAt) return null;
      setSession(session);
      return session;
    };
    const run = async () => {
      const response = await fetch(apiRoutes.refresh, { method: "POST", credentials: "same-origin" });
      if (!response.ok) return null;
      return parse<Session>(response);
    };
    try {
      return apply(await withSessionLock(run));
    } catch {
      return apply(null);
    } finally {
      refreshing = null;
    }
  })();
  return refreshing;
}

/** Signs out after any running refresh, so the server ends the newest session. Signs out here even if the request fails. */
export async function endSession(): Promise<void> {
  await refreshing;
  await withSessionLock(() => apiRequest(apiRoutes.logout, { method: "POST" })).catch(() => {});
  setSession(null);
}

export async function apiRequest<T>(path: string, init: RequestInit & { idempotencyKey?: string } = {}, retried = false): Promise<T> {
  const { idempotencyKey, ...rest } = init;
  const headers = new Headers(rest.headers);
  if (accessToken) headers.set("Authorization", `Bearer ${accessToken}`);
  if (idempotencyKey) headers.set("Idempotency-Key", idempotencyKey);
  const response = await fetch(path, { credentials: "same-origin", ...rest, headers });
  if (response.status === 401 && !retried && !path.startsWith("/api/v1/auth/")) {
    const session = await refreshSession();
    if (session) return apiRequest<T>(path, init, true);
  }
  return parse<T>(response);
}

/** Polls a job until it finishes; a failed job throws its stored error. */
export async function waitForJob<T>(jobId: string, signal?: AbortSignal): Promise<T> {
  for (let delay = 300; ; delay = Math.min(delay * 1.5, 2_000)) {
    const job = await apiRequest<{ status: string; result: T; error: { status: number; code: string; message: string; details?: object } | null }>(
      `${apiRoutes.jobs}/${jobId}`, { signal });
    if (job.status === "succeeded") return job.result;
    if (job.status === "failed") throw new ApiError(job.error?.status ?? 500, job.error?.message ?? "The job failed.", { ...job.error?.details, jobId }, job.error?.code);
    await new Promise((resolve, reject) => {
      const timer = setTimeout(resolve, delay);
      signal?.addEventListener("abort", () => { clearTimeout(timer); reject(signal.reason); }, { once: true });
    });
  }
}

/** Opens a popup during the click, then points it at the Google URL the server returns. */
export async function openConsent(path: string, popup: Window): Promise<void> {
  try {
    const { url } = await apiRequest<{ url: string }>(path, { method: "POST" });
    popup.location.replace(url);
  } catch (error) {
    popup.close();
    throw error;
  }
}
