// Upload, results and error states of the checker page, with the API mocked at fetch.
import { describe, expect, test } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { inspect } from "../../backend/core/src/index.js";
import Checker from "./Checker.js";
import { fail, mockFetch, ok } from "./test/http.js";

const csv = "name,email,department\nAda,ada@example.test,R&D\nBob,not-an-email,Ops\n";
const choose = (content: string, name = "people.csv") => {
  const input = screen.getByLabelText("Choose a CSV file") as HTMLInputElement;
  fireEvent.change(input, { target: { files: [new File([content], name, { type: "text/csv" })] } });
  fireEvent.click(screen.getByRole("button", { name: "Run check" }));
};
const baseRoutes = {
  "GET /api/v1/checks": () => ok({ items: [], nextCursor: null }),
  "GET /api/v1/google/status": () => ok({ configured: false, connected: false }),
};

describe("Checker", () => {
  test("uploads with an Idempotency-Key and shows counts and rejected records", async () => {
    const result = inspect(Buffer.from(csv));
    const { calls } = mockFetch({
      ...baseRoutes,
      "POST /api/v1/checks": () => ok({ ...result, saved: { id: "a".repeat(24), createdAt: new Date().toISOString(), templateVersion: result.templateVersion, counts: result.counts, errorCounts: result.errorCounts } }, 201),
    });
    render(<Checker />);
    choose(csv);
    await screen.findByText("Check results");
    await waitFor(() => expect(screen.getByLabelText("Record counts").textContent).toMatch(/2\s*Total\s*1\s*Passed\s*1\s*Rejected/));
    expect(screen.getAllByText(/Record 3|^3$/).length).toBeGreaterThan(0);
    const upload = calls.find((c) => c.key === "POST /api/v1/checks")!;
    expect(new Headers(upload.init.headers).get("Idempotency-Key")).toMatch(/^[0-9a-f-]{36}$/);
    expect(document.getElementById("check-status")!.textContent).toMatch(/2 records checked. 1 passed. 1 rejected./);
  });

  test("shows only the server's message for a rejected file: no export step, no extra warnings", async () => {
    mockFetch({ ...baseRoutes, "POST /api/v1/checks": () => fail(422, "INVALID_UTF8", "Use a UTF-8 CSV file.") });
    render(<Checker />);
    choose("\xff\xfe");
    expect((await screen.findByRole("alert")).textContent).toBe("Use a UTF-8 CSV file.");
    expect(screen.queryByText("Which CSV?")).toBeNull();
  });

  test("a network failure says the outcome is unknown", async () => {
    mockFetch({ ...baseRoutes, "POST /api/v1/checks": () => { throw new TypeError("Failed to fetch"); } });
    render(<Checker />);
    choose(csv);
    expect((await screen.findByRole("alert")).textContent).toMatch(/outcome is unknown/);
  });

  test("files over the size limit are refused before upload", async () => {
    const { calls } = mockFetch(baseRoutes);
    render(<Checker />);
    choose("x".repeat(1_048_577));
    expect((await screen.findByRole("alert")).textContent).toMatch(/File exceeds 1 MiB/);
    expect(calls.some((c) => c.key === "POST /api/v1/checks")).toBe(false);
  });

  test("history failure is shown without blocking checks", async () => {
    mockFetch({ ...baseRoutes, "GET /api/v1/checks": () => fail(503, "DB_UNAVAILABLE", "The database is unavailable.") });
    render(<Checker />);
    expect(await screen.findByText(/History is unavailable/)).toBeTruthy();
    expect(screen.getByLabelText("Choose a CSV file")).toBeTruthy();
  });
});
