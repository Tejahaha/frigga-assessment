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
const records = (bytes: string | Buffer): string[][] => parse(bytes, { relax_column_count: true });
const issues = (r: ReturnType<typeof check>) =>
  r.rejected.flatMap((row) =>
    row.issues.map(({ position, code, originalRecord }) => ({
      record: row.record,
      position,
      code,
      ...(originalRecord ? { originalRecord } : {}),
    })),
  );
test("demo independent expected totals, exact records and export", () => {
  const result = inspect(readFileSync("backend/fixtures/demo.csv"));
  const expected = JSON.parse(readFileSync("backend/fixtures/demo.expected.json", "utf8"));
  assert.deepEqual(result.counts, expected.counts);
  assert.deepEqual(issues(result), expected.errors);
  assert.deepEqual(parse(exportCSV(result)), records(readFileSync("backend/fixtures/demo.csv")).slice(0, 98));
  assert.deepEqual(
    result.columns.map((c) => c.type),
    ["text", "text", "email", "number", "number", "date"],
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
    assert.deepEqual(r.headers, [" department ", "name", "email"]);
    assert.deepEqual(r.columns.map((c) => c.label), ["department", "name", "email"]);
    assert.deepEqual(parse(exportCSV(r))[1], [
      " R&D ",
      ' Zoë, "林"\nnext ',
      " a@example.test ",
    ]);
  }
});
test("empty, header-only, broken quotes, encodings, workbooks, delimiters and headerless fail whole file", () => {
  for (const s of ["", base]) fails(s, "EMPTY_CSV");
  fails(base + '"bad,email,D', "CSV_SYNTAX");
  fails(base + 'a"x,a@b.test,D', "CSV_SYNTAX");
  fails("PK\u0003\u0004rest", "EXCEL_FILE");
  fails("a;b;c\n1;2;3", "WRONG_DELIMITER");
  fails("a\tb\n1\t2", "WRONG_DELIMITER");
  for (const first of ["a@b.test,Ann", "2026-01-02,Ann", "1,2,3", ",,"]) fails(first + "\nx,y", "NO_HEADER");
  for (const bytes of [[0xff], [0xff, 0xfe, 0x61, 0], [0x61, 0, 0x2c, 0]])
    assert.throws(
      () => inspect(Buffer.from(bytes)),
      (e: unknown) => e instanceof AppError && e.code === "INVALID_UTF8",
    );
});
test("columns come from the header: duplicates and blanks are addressed by position", () => {
  const r = check("name,name,\nA,B,C\n");
  assert.deepEqual(r.columns.map((c) => c.label), ["name (column 1)", "name (column 2)", "Column 3"]);
  assert.deepEqual(r.headers, ["name", "name", ""]);
});
test("orders and employee files check with the same rules; shared email passes; leading zeros survive", () => {
  const orders = check(
    "order_id,quantity,unit_price,customer_email\n00017,2,9.50,a@b.test\n00018,1,3,a@b.test\n",
  );
  assert.equal(orders.counts.passed, 2);
  assert.equal(parse(exportCSV(orders))[1][0], "00017");
  const staff = check("Employee,Badge Code,Started\nAnn,007,2026-01-05\nBo,008,2025-11-30\n");
  assert.equal(staff.counts.passed, 2);
  assert.deepEqual(staff.columns.map((c) => c.type), ["text", "text", "text"]);
});
test("type needs five values at 90% agreement; known headers set it on small files", () => {
  const column = (head: string, values: string[]) => check(head + "\n" + values.join("\n") + "\n").columns[0];
  assert.equal(column("amount", ["1", "2", "3", "4"]).type, "text");
  assert.equal(column("amount", ["1", "2", "3", "4", "5"]).type, "number");
  assert.equal(column("amount", ["1", "2", "3", "4", "x"]).type, "text");
  assert.equal(column("amount", [..."123456789", "x"]).type, "number");
  assert.equal(column("amount", [..."123456789", "x"]).evidence, 9);
  assert.equal(column("amount", ["007", "2", "3", "4", "5"]).type, "text");
  assert.equal(column("zip code", ["1", "2", "3", "4", "5"]).type, "text");
  assert.equal(column("contactEmail", ["nope"]).type, "email");
  assert.equal(column("Email ID", [...Array(9).fill("a@b.test"), "nope"]).type, "email");
  assert.equal(column("Account Opened Date", Array(5).fill("2026-01-05")).type, "date");
  assert.equal(column("account balance", ["1", "2", "3", "4", "5"]).type, "text");
  assert.equal(column("Constructor", ["x"]).type, "text");
});
test("type conflicts name value, type and reason; the user can change the type and recheck", () => {
  const csv = Buffer.from("email,note\nbad,x\n");
  const [issue] = inspect(csv).rejected[0].issues;
  assert.deepEqual([issue.code, issue.position, issue.expected], ["TYPE_CONFLICT", 1, "email"]);
  assert.match(issue.message, /^"bad" is not a valid email: /);
  assert.equal(inspect(csv, [{ position: 1, type: "text" }]).counts.passed, 1);
  assert.throws(() => inspect(csv, [{ position: 3, required: true }]), AppError);
});
test("blank is only flagged until required; repeats are allowed until unique; exact duplicate rows are not", () => {
  const csv = Buffer.from("id,email\n1,a@b.test\n2,A@B.test\n,c@b.test\n1,a@b.test\n");
  const plain = inspect(csv);
  assert.deepEqual(issues(plain), [{ record: 5, position: null, code: "DUPLICATE_ROW", originalRecord: 2 }]);
  assert.equal(plain.columns[0].blank, 1);
  const strict = inspect(csv, [{ position: 1, required: true }, { position: 2, unique: true }]);
  assert.deepEqual(strict.rejected.map((r) => [r.record, r.issues.map((i) => i.code)]), [
    [3, ["DUPLICATE_VALUE"]],
    [4, ["REQUIRED"]],
    [5, ["DUPLICATE_ROW"]],
  ]);
});
test("ambiguous dates wait for the user to choose day/month order", () => {
  const csv = Buffer.from("date\n03/04/2026\n25/04/2026\n");
  const open = inspect(csv);
  assert.equal(open.columns[0].needsDateOrder, true);
  assert.equal(open.counts.passed, 2);
  const monthFirst = inspect(csv, [{ position: 1, dateOrder: "MDY" }]);
  assert.equal(monthFirst.columns[0].needsDateOrder, false);
  assert.deepEqual(monthFirst.rejected.map((r) => r.record), [3]);
  assert.equal(check("date\n25/04/2026\n").columns[0].dateOrder, "DMY");
  assert.equal(check("date\n31/02/2026\n").counts.rejected, 1);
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
test("signed numbers and +country phones pass the formula guard; formula-like text does not", () => {
  const status = (cell: string) => inspect(Buffer.from(stringify([["value"], [cell]]))).exportStatus.allowed;
  for (const safe of ["-12.50", "+3", "-.5", "+91 98765 43210", "+91-98765-43210", "+919876543210"])
    assert.equal(status(safe), true, safe);
  for (const risky of ["-12.50+A1", "-1e5", " -12.50", "-12.50\n", "+1-1", "+91 SUM(A1)", "+91 98765 43210)", "=1", "-A1", "@x"])
    assert.equal(status(risky), false, risky);
  const header = check("=cmd,b\n1,2\n");
  assert.deepEqual(header.exportStatus, { allowed: false, reasons: [{ record: 1, position: 1, code: "FORMULA_PREFIX" }] });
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
