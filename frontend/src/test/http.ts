import { vi } from "vitest";

type Route = (url: string, init: RequestInit) => Response | Promise<Response>;
export const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
export const ok = (data: unknown, status = 200) => json(status, { success: true, data });
export const fail = (status: number, code: string, message: string, details?: object) =>
  json(status, { success: false, error: { code, message, details, requestId: "req-1" } });

/** Replaces fetch with a router keyed by "METHOD path". Unknown routes answer 404. */
export function mockFetch(routes: Record<string, Route>) {
  const calls: { key: string; init: RequestInit }[] = [];
  const spy = vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init = {}) => {
    const url = String(input), key = `${init.method ?? "GET"} ${url.split("?")[0]}`;
    calls.push({ key, init });
    const route = routes[key];
    return route ? route(url, init) : fail(404, "NOT_FOUND", "Not found");
  });
  return { calls, spy };
}
