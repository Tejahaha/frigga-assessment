// Every story's sample runs through the real rules, so the counts its steps promise stay true.
import { afterEach, describe, expect, test } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { inspect, type ColumnOverride } from "../../backend/core/src/index.js";
import { rejectedCSV } from "../../backend/core/src/export.js";
import { findContacts } from "../../backend/core/src/contact.js";
import { replay } from "../../backend/core/src/operations.js";
import Checker from "./Checker.js";
import { fromTemplate, toTemplate } from "./RuleTemplates.js";
import { findStory, stories } from "./stories.js";
import { mockFetch, ok } from "./test/http.js";

const me = "visitor@example.test";
const bytes = (id: string) => Buffer.from(findStory(id)!.csv(me));
const counts = (total: number, passed: number) => ({ total, passed, rejected: total - passed });
const rules: ColumnOverride[] = [{ position: 4, required: true }, { position: 2, unique: true }];

describe("story samples", () => {
  test("find: three different problems, and the rejected file names each", () => {
    const result = inspect(bytes("find"));
    expect(result.counts).toEqual(counts(12, 9));
    expect(result.errorCounts).toEqual({ TYPE_CONFLICT: 1, DUPLICATE_ROW: 1, WRONG_COLUMN_COUNT: 1 });
    const [header, ...rows] = rejectedCSV(result).trim().split("\r\n");
    expect(header).toBe("Candidate Name,Email Address,Job,Applied On,Recruiter,Problem");
    expect(rows).toHaveLength(3);
    expect(rows[1]).toMatch(/Same as record 2 in every cell\.$/);
    expect(rows[2]).toMatch(/2026-11-08,,Has 4 of the header's 5 columns/);
  });

  test("rules: passes until the two rules are on; the template carries them to a reordered file", () => {
    expect(inspect(bytes("rules")).counts).toEqual(counts(10, 10));
    const result = inspect(bytes("rules"), rules);
    expect(result.counts).toEqual(counts(10, 8));
    expect(result.rejected.map((row) => row.record)).toEqual([6, 9]);
    const template = toTemplate("Hiring import", result.columns, rules);
    const other = inspect(Buffer.from("email address ,Name\na@b.test,Ada\n")).columns;
    expect(fromTemplate(template, other)).toEqual({ overrides: [{ position: 1, unique: true }], missing: ["Applied On"] });
  });

  test("fix: blocked until the date order is chosen, then every fix in the steps works", () => {
    const before = inspect(bytes("fix"));
    expect(before.notices[0]).toMatch(/semicolon/i);
    expect(before.exportStatus).toMatchObject({ allowed: false, reasons: [{ code: "DATE_ORDER" }] });
    const after = replay(bytes("fix"), [{ position: 3, dateOrder: "DMY" }], [
      { kind: "align_dates", position: 3 },
      { kind: "remove_duplicates", position: null },
      { kind: "fill_blanks", position: 4, value: "Unassigned" },
    ]);
    expect(after.effects.map((effect) => effect.affectedRows)).toEqual([10, 1, 2]);
    expect(after.counts).toEqual(counts(9, 9));
    expect(after.passing[0].cells[2]).toBe("2026-11-03");
    expect(after.exportStatus.allowed).toBe(true);
  });

  test("ask: the only contact offered is the visitor", () => {
    const result = inspect(bytes("ask"));
    expect(result.counts).toEqual(counts(10, 9));
    expect(findContacts(result.rejected[0], result.columns, "").emails).toEqual([me]);
  });

  test("send: exportable, with leading zeros kept", () => {
    const result = inspect(bytes("send"));
    expect(result.counts).toEqual(counts(10, 9));
    expect(result.exportStatus.allowed).toBe(true);
    expect(result.passing[0].cells[0]).toBe("00123");
  });
});

test("rejected rows: longer rows keep their extra values, formulas block the file", () => {
  expect(rejectedCSV(inspect(Buffer.from("name,team\nAda,Ops\nBob,Ops,late\n"))))
    .toMatch(/^name,team,Extra value 1,Problem\r\nBob,Ops,late,/);
  expect(() => rejectedCSV(inspect(Buffer.from("name,team\nAda,Ops\n=1+1\n")))).toThrow(/spreadsheet formula/);
});

describe("story guide", () => {
  afterEach(() => history.replaceState(null, "", "/"));

  test("a story link loads and checks its sample, walks every step and ends at the visitor's own file", async () => {
    history.replaceState(null, "", "/check?story=find");
    const result = inspect(bytes("find"));
    const { calls } = mockFetch({
      "GET /api/v1/checks": () => ok({ items: [], nextCursor: null }),
      "GET /api/v1/google/status": () => ok({ configured: false, connected: false }),
      "POST /api/v1/checks": () => ok({ ...result, saved: null }, 201),
    });
    render(<Checker userEmail={me} />);
    await screen.findByText(/We checked all 12 rows/);
    expect(calls.filter((call) => call.key === "POST /api/v1/checks")).toHaveLength(1);
    for (const step of stories[0].steps) {
      expect(document.querySelector("[data-story-target]")).toBe(document.querySelector(step.target));
      expect(document.querySelector(step.target)).not.toBeNull();
      fireEvent.click(screen.getByRole("button", { name: /^(Next|Finish)$/ }));
    }
    fireEvent.click(screen.getByRole("button", { name: "Use my own CSV" }));
    await waitFor(() => expect(location.search).toBe(""));
    expect(screen.queryByLabelText("Record counts")).toBeNull();
  });
});
