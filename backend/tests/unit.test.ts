import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { parse } from "csv-parse/sync";
import { stringify } from "csv-stringify/sync";
import {
  inspect,
  exportCSV,
  AppError,
  LIMITS,
} from "../core/src/index.js";
const check = (s: string) => inspect(Buffer.from(s));
const base = "name,email,department\n";
test("an additional trailing blank is a real rejected record, unlike a terminator", () => {
  assert.deepEqual(check(base + "A,a@b.test,D\n\n").counts, {
    total: 2,
    passed: 1,
    rejected: 1,
  });
  assert.deepEqual(check(base + "\n").counts, {
    total: 1,
    passed: 0,
    rejected: 1,
  });
});
const fails = (s: string, code: string) =>
  assert.throws(
    () => check(s),
    (e: unknown) => e instanceof AppError && e.code === code,
  );
test("demo independent expected totals, exact records and export", () => {
  const result = inspect(readFileSync("backend/fixtures/demo.csv"));
  const expected = JSON.parse(
    readFileSync("backend/fixtures/demo.expected.json", "utf8"),
  );
  assert.deepEqual(result.counts, expected.counts);
  assert.deepEqual(
    result.rejected.flatMap((r) =>
      r.issues.map(({ field, code, originalRecord }) => ({
        record: r.record,
        field,
        code,
        ...(originalRecord ? { originalRecord } : {}),
      })),
    ),
    expected.errors,
  );
  assert.deepEqual(
    parse(exportCSV(result)),
    parse(readFileSync("backend/fixtures/demo.csv")).slice(0, 98),
  );
});
test("BOM LF CRLF trimmed reordered headers, commas quotes newline Unicode preserve values", () => {
  for (const nl of ["\n", "\r\n"]) {
    const csv =
      "\uFEFF" +
      stringify(
        [
          [" department ", "name", "email"],
          [" R&D ", ' Zoë, "林"\nnext ', " a@example.test "],
        ],
        { record_delimiter: nl },
      );
    const r = check(csv);
    assert.equal(r.counts.passed, 1);
    assert.deepEqual(r.headers, ["department", "name", "email"]);
    assert.deepEqual(parse(exportCSV(r))[1], [
      " R&D ",
      ' Zoë, "林"\nnext ',
      " a@example.test ",
    ]);
  }
});
test("headers, empty/header-only, invalid quotes and UTF8 fail whole file", () => {
  for (const head of [
    "name,email",
    "name,email,email",
    "name,email,other",
    "Name,email,department",
  ])
    fails(head + "\nA,a@b.test,D", "HEADERS");
  for (const s of ["", base]) fails(s, "EMPTY_CSV");
  fails(base + '"bad,email,D', "CSV_SYNTAX");
  fails(base + 'a"x,a@b.test,D', "CSV_SYNTAX");
  assert.throws(
    () => inspect(Buffer.from([0xff])),
    (e: unknown) => e instanceof AppError && e.code === "INVALID_UTF8",
  );
});
test("wrong widths and internal blanks are record rejections; final newline terminates", () => {
  const r = check(base + "A,a@b.test,D\n\nB,b@b.test\nC,c@b.test,D,extra\n");
  assert.deepEqual(r.counts, { total: 4, passed: 1, rejected: 3 });
  assert.deepEqual(
    r.rejected.map((r) => r.record),
    [3, 4, 5],
  );
  assert.ok(r.rejected.every((r) => r.issues[0].code === "WRONG_COLUMN_COUNT"));
});
test("invalid first occurrence, first passing reservation, case and trim duplicates", () => {
  const r = check(base + ", A@x.test ,D\nB,a@x.test,D\nC, A@X.TEST ,D\n");
  assert.deepEqual(r.counts, { total: 3, passed: 1, rejected: 2 });
  assert.equal(r.rejected[1].issues[0].originalRecord, 3);
});
test("missing email suppresses format; all independent issues; all reject", () => {
  const r = check(base + " , , \nA,bad, \n");
  assert.equal(r.counts.rejected, 2);
  assert.equal(r.rejected[0].issues.length, 3);
  assert.deepEqual(
    r.rejected[1].issues.map((i) => i.code),
    ["REQUIRED", "EMAIL_FORMAT"],
  );
  assert.equal(check(base + "A,typo@exampl.test,D").counts.passed, 1);
});
test("formula guards original passing cells; rejected cells cannot block export", () => {
  for (const prefix of [
    "=",
    "+",
    "-",
    "@",
    "\t",
    "\r",
    "\n",
    "  =",
    " \t@",
    " \tx",
    " \rx",
    " \nx",
  ]) {
    const r = check(
      stringify([
        ["name", "email", "department"],
        [prefix + "x", "a@b.test", "D"],
      ]),
    );
    assert.equal(r.counts.passed, 1);
    assert.equal(r.exportStatus.allowed, false);
    assert.equal(r.passing[0].cells[0], prefix + "x");
    assert.throws(() => exportCSV(r));
  }
  const r = check(base + "A,a@b.test,D\n=bad,invalid,D\n");
  assert.equal(r.exportStatus.allowed, true);
  assert.equal(parse(exportCSV(r)).length, 2);
  assert.equal(check(base + ",bad,D").exportStatus.allowed, false);
});
test("record limit inclusive with quoted newlines; beyond rejected", () => {
  const row = '"A\nB",a@b.test,D\n';
  assert.equal(check(base + row.repeat(5000)).counts.total, 5000);
  fails(base + row.repeat(5001), "RECORD_LIMIT");
});
test("field limit counts Unicode code points, inclusive", () => {
  assert.equal(
    check(base + "😀".repeat(4096) + ",a@b.test,D").counts.passed,
    1,
  );
  fails(base + "a".repeat(4097) + ",a@b.test,D", "FIELD_LIMIT");
});
test("byte limit inclusive independent of record/cell limits", () => {
  const rows = Array.from({ length: 300 }, (_, i) => [
    "x".repeat(3400),
    `p${i}@x.test`,
    "D",
  ]);
  let csv = stringify([["name", "email", "department"], ...rows]);
  const gap = LIMITS.bytes - Buffer.byteLength(csv); // distribute padding to stay under field cap
  for (let i = 0, left = gap; left > 0; i++) {
    const add = Math.min(600, left);
    rows[i][0] += "x".repeat(add);
    left -= add;
  }
  csv = stringify([["name", "email", "department"], ...rows]);
  assert.equal(Buffer.byteLength(csv), LIMITS.bytes);
  assert.equal(check(csv).counts.passed, 300);
  fails(csv + "x", "FILE_LIMIT");
});
