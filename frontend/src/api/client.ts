export class ApiError extends Error {
  constructor(public readonly status: number, message: string, public readonly details?: object, public readonly code?: string) {
    super(message);
    this.name = "ApiError";
  }
}

/** The one browser API boundary: same-origin URL, cookie credentials and JSON errors. */
export async function apiRequest<T>(path: string, init: RequestInit = {}): Promise<T> {
  const response = await fetch(path, { credentials: "same-origin", ...init });
  const body = await response.json().catch(() => ({}));
  if (!response.ok) throw new ApiError(response.status, body.error?.message ?? "Request failed.", body.error?.details, body.error?.code);
  return body as T;
}
