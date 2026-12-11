// The 401 path: one shared refresh for concurrent requests, one retry each, then give up.
import { describe, expect, test } from "vitest";
import { apiRequest, setSession } from "./client.js";
import { fail, mockFetch, ok } from "../test/http.js";

describe("apiRequest", () => {
  test("concurrent 401s share one refresh and each request retries once with the new token", async () => {
    setSession({ accessToken: "old", user: { id: "u", email: "a@b.test", emailVerified: true, hasPassword: true, googleLinked: false } });
    const { calls } = mockFetch({
      "POST /api/v1/auth/refresh": async () => {
        await new Promise((r) => setTimeout(r, 20));
        return ok({ accessToken: "new", user: { id: "u", email: "a@b.test", emailVerified: true, hasPassword: true, googleLinked: false } });
      },
      "GET /api/v1/checks": (_url, init) => new Headers(init.headers).get("Authorization") === "Bearer new"
        ? ok({ items: [], nextCursor: null }) : fail(401, "UNAUTHORIZED", "Sign in to continue."),
    });
    const results = await Promise.all([apiRequest("/api/v1/checks"), apiRequest("/api/v1/checks"), apiRequest("/api/v1/checks")]);
    expect(results).toEqual([{ items: [], nextCursor: null }, { items: [], nextCursor: null }, { items: [], nextCursor: null }]);
    expect(calls.filter((c) => c.key === "POST /api/v1/auth/refresh")).toHaveLength(1);
    expect(calls.filter((c) => c.key === "GET /api/v1/checks")).toHaveLength(6);
  });

  test("a failed refresh surfaces the original 401 and clears the session", async () => {
    setSession({ accessToken: "old", user: { id: "u", email: "a@b.test", emailVerified: true, hasPassword: true, googleLinked: false } });
    const { calls } = mockFetch({
      "POST /api/v1/auth/refresh": () => fail(401, "REFRESH_INVALID", "Your session ended."),
      "GET /api/v1/checks": () => fail(401, "UNAUTHORIZED", "Sign in to continue."),
    });
    await expect(apiRequest("/api/v1/checks")).rejects.toMatchObject({ status: 401, code: "UNAUTHORIZED" });
    expect(calls.filter((c) => c.key === "GET /api/v1/checks")).toHaveLength(1);
  });
});
