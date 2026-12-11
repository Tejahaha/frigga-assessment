import { test } from "vitest";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { parse } from "csv-parse/sync";
import { stringify } from "csv-stringify/sync";
import {
  inspect,
  exportCSV,
  AppError,
  LIMITS,
} from "../../core/src/index.js";
import { parseOperations, replay, type Operation } from "../../core/src/operations.js";
import { findContacts } from "../../core/src/contact.js";
import { evaluate, type EvaluationChoices } from "../../core/src/evaluate.js";
const check = (s: string) => inspect(Buffer.from(s));
const base = "name,email,department\n";
test("paired folds are deterministic and detect a real interaction without reporting a benefit for unrelated data", () => {
  const csv = Buffer.from("x,y,interaction,binary,linear,order_id\n" + Array.from({ length: 100 }, (_, i) => {
    const x = i % 10 - 5, y = Math.floor(i / 10) - 5;
    return [x, y, x * y * 2, Number(x * y > 0), 5 * x + 10, `ID-${i}`].join(",");
  }).join("\n"));
  const ops: Operation[] = [{ kind: "multiply", left: 1, right: 2, name: "product" }];
  const result = replay(csv, [], ops);
  const regression: EvaluationChoices = { candidate: 7, target: 3, task: "regression", excluded: [4, 5], independent: false };
  const first = evaluate(result, ops, regression);
  assert.deepEqual(evaluate(result, ops, regression), first);
  assert.equal(first.eligibleRows, 100);
  assert.deepEqual(first.baselineFeatures, [1, 2]);
  assert.equal(first.verdict, "improved");
  assert.ok(first.enhanced < first.baseline * 0.2);
  assert.equal(first.folds.reduce((sum, fold) => sum + fold.rows, 0), 100);
  const classifier = evaluate(result, ops, { ...regression, target: 4, task: "classification", excluded: [3, 5] });
  assert.equal(classifier.metric, "Balanced accuracy");
  assert.ok(classifier.enhanced > classifier.baseline + 0.1);
  assert.equal(classifier.verdict, "improved");
  const unrelated = evaluate(result, ops, { ...regression, target: 5, excluded: [3, 4] });
  assert.ok(unrelated.enhanced >= unrelated.baseline * 0.95);
  assert.notEqual(unrelated.verdict, "improved");
  const fallback = evaluate(result, ops, { ...regression, excluded: [1, 2, 4, 5] });
  assert.deepEqual(fallback.baselineFeatures, []);
  assert.ok(fallback.enhanced < fallback.baseline);
});

test("evaluation refuses leakage and small data and asks about repeated IDs", () => {
  const csv = Buffer.from("x,y,outcome,person_id\n" + Array.from({ length: 60 }, (_, i) =>
    [i + 1, (i % 5) + 1, i + 3, `P-${i % 9}`].join(",")).join("\n"));
  const ops: Operation[] = [
    { kind: "multiply", left: 1, right: 3, name: "leaked" },
    { kind: "multiply", left: 2, right: 5, name: "transitive_leak" },
    { kind: "multiply", left: 1, right: 2, name: "candidate" },
  ];
  const result = replay(csv, [], ops);
  const choices: EvaluationChoices = { candidate: 7, target: 3, task: "regression", excluded: [], independent: false };
  assert.throws(() => evaluate(result, ops, { ...choices, candidate: 6 }), /uses the target/);
  assert.throws(() => evaluate(result, ops, choices), (error: unknown) =>
    error instanceof AppError && error.code === "INDEPENDENCE_CONFIRMATION");
  const evaluated = evaluate(result, ops, { ...choices, independent: true });
  assert.deepEqual(evaluated.baselineFeatures, [1, 2]);
  assert.equal(evaluated.dropped.filter(({ reason }) => reason === "Derived from the target").length, 2);
  const small = replay(Buffer.from("x,y,outcome,person_id\n1,2,4,p\n2,3,5,q"), [], ops);
  assert.throws(() => evaluate(small, ops, choices), /At least 50/);
  const flat = replay(Buffer.from("x,y,outcome,person_id\n" + Array.from({ length: 60 }, (_, i) => [0, i, i + 1, `ID-${i}`].join(",")).join("\n")),
    [], [{ kind: "multiply", left: 1, right: 2, name: "flat" }]);
  assert.throws(() => evaluate(flat, [{ kind: "multiply", left: 1, right: 2, name: "flat" }], { ...choices, candidate: 5 }), /no numeric variation/);
});
test("only actionable contacts on the rejected row are offered", () => {
  const row = {
    record: 2,
    cells: ["00123456789", "a@example.test", "bad", "234 567 8901", "+44 20 7946 0958", "b@example.test"],
    issues: [{ position: 3, code: "TYPE_CONFLICT" as const, message: "Invalid date" }],
  };
  const columns = ["order_id", "email", "date", "mobile", "contact", "other_email"].map((originalLabel) => ({ originalLabel, type: "text" as const }));
  assert.deepEqual(findContacts(row, columns, ""), { emails: ["a@example.test", "b@example.test"], phones: ["+442079460958"] });
  assert.deepEqual(findContacts(row, columns, "+1").phones, ["+12345678901", "+442079460958"]);
  assert.deepEqual(findContacts({
    ...row, issues: [{ position: null, code: "WRONG_COLUMN_COUNT", message: "Wrong width" }],
  }, columns, "+1").phones, ["+442079460958"]);
  assert.deepEqual(findContacts({ ...row, cells: ["foo;bar@example.test", "+441234567890", "+12025550123"] }, [
    { originalLabel: "contact", type: "text" },
    { originalLabel: "postal", type: "text" },
    { originalLabel: "quantity", type: "number" },
  ], ""), { emails: [], phones: [] });
});
test("fixes replay in order and undo reconstructs the prior table without changing record numbers", () => {
  const input = Buffer.from("id,date,price,quantity,notes\n001,25/04/2026,0.1,3,\n001,25/04/2026,0.1,3,\n002,26/04/2026,-1.25,2,Keep\n003,27/04/2026,1,2,Extra,cell\n");
  const operations: Operation[] = [
    { kind: "align_dates", position: 2 },
    { kind: "remove_duplicates", position: null },
    { kind: "fill_blanks", position: 5, value: "reviewed" },
    { kind: "multiply", left: 3, right: 4, name: "total" },
    { kind: "fill_blanks", position: 6, value: "0" },
  ];
  const result = replay(input, [], operations);
  assert.deepEqual(result.effects.map(({ affectedRows }) => affectedRows), [3, 1, 1, 2, 0]);
  assert.deepEqual(result.removed, [3]);
  assert.deepEqual(result.passing, [
    { record: 2, cells: ["001", "2026-04-25", "0.1", "3", "reviewed", "0.3"] },
    { record: 4, cells: ["002", "2026-04-26", "-1.25", "2", "Keep", "-2.5"] },
  ]);
  assert.deepEqual(result.rejected[0].issues.map(({ code }) => code), ["WRONG_COLUMN_COUNT"]);
  assert.deepEqual(result.rejected[0].cells, ["003", "27/04/2026", "1", "2", "Extra", "cell"]);
  const undone = replay(input, [], operations.slice(0, 3));
  assert.deepEqual(undone.headers, ["id", "date", "price", "quantity", "notes"]);
  assert.deepEqual(undone.passing.map(({ cells }) => cells), result.passing.map(({ cells }) => cells.slice(0, -1)));
});
test("fixes refuse unsafe names and fills, invalid sequences, and malformed settings", () => {
  const input = Buffer.from("date,email,price,quantity\n03/04/2026,a@example.test,broken,2\n25/04/2026,A@example.test,,3\n");
  const invalid = (operation: Operation, message: RegExp) =>
    assert.throws(() => replay(input, [], [operation]), message);
  invalid({ kind: "align_dates", position: 1 }, /Fix 1: Choose a date order/);
  invalid({ kind: "remove_duplicates", position: 2 }, /Mark that column unique/);
  invalid({ kind: "fill_blanks", position: 3, value: "=1+1" }, /spreadsheet formula/);
  invalid({ kind: "multiply", left: 3, right: 4, name: "@risk" }, /spreadsheet formula/);
  invalid({ kind: "multiply", left: 3, right: 4, name: " PRICE " }, /unique column/);
  invalid({ kind: "fill_blanks", position: 5, value: "0" }, /no longer exists/);
  assert.throws(() => parseOperations('[{"kind":"remove_duplicates","position":"1"}]'), /Fix 1/);
  assert.throws(() => parseOperations(JSON.stringify(Array(51).fill({ kind: "remove_duplicates", position: null }))), /at most 50/);
  const product = replay(input, [], [{ kind: "multiply", left: 3, right: 4, name: "total" }]);
  assert.equal(product.rejected[0].issues[0].code, "INVALID_OPERAND");
  assert.equal(product.rejected[0].issues[0].position, 3);
  assert.equal(product.passing[0].cells[4], "");
  const known = replay(input, [{ position: 2, unique: true }, { position: 1, dateOrder: "DMY" }], [{ kind: "remove_duplicates", position: 2 }]);
  assert.deepEqual(known.removed, [3]);
});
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
test("empty, header-only, unclosed quotes, encodings, workbooks and headerless fail whole file", () => {
  for (const s of ["", base, "\n\n\n"]) fails(s, "EMPTY_CSV");
  fails(base + '"bad,email,D', "CSV_SYNTAX");
  fails("PK\u0003\u0004rest", "EXCEL_FILE");
  for (const first of ["a@b.test,Ann", "2026-01-02,Ann", "1,2,3", ",,"]) fails(first + "\nx,y", "NO_HEADER");
  for (const bytes of [[0xff], [0xff, 0xfe, 0x61, 0], [0x61, 0, 0x2c, 0]])
    assert.throws(
      () => inspect(Buffer.from(bytes)),
      (e: unknown) => e instanceof AppError && e.code === "INVALID_UTF8",
    );
});
test("file errors name the cause; other delimiters and stray quotes are read, with a notice", () => {
  const message = (s: string) => { try { inspect(Buffer.from(s)); return ""; } catch (e) { return (e as Error).message; } };
  assert.match(message(""), /empty \(0 bytes\)/);
  assert.match(message("\n\n"), /only blank lines/);
  assert.match(message("a,b,c\n"), /Only a header row was found \(3 columns\)/);
  assert.match(message('a,b\n1,2\n"x,3\n4,5\n'), /^Line 3 opens a quote/);
  for (const [text, name] of [["a;b\n1;2", "semicolons"], ["a\tb\n1\t2", "tabs"], ["a|b\n1|2", "pipes"]]) {
    const r = check(text);
    assert.deepEqual(r.headers, ["a", "b"]);
    assert.equal(r.counts.passed, 1);
    assert.match(r.notices[0], new RegExp(name));
  }
  const stray = check('name,email\nAl"ice,a@b.test\n');
  assert.deepEqual(stray.passing[0].cells, ['Al"ice', "a@b.test"]);
  assert.match(stray.notices[0], /line 2/);
  const width = check("name,email,dept\nA,a@b.test\nB,b@b.test,D,extra\nC,c@b.test,E\n\nD,d@b.test,F\n").rejected.map((r) => r.issues[0].message);
  assert.deepEqual(width, [
    "Has 2 of the header's 3 columns. Missing: dept.",
    'Has 4 values, but the header has 3 columns (name, email, dept). Extra value with no column: "extra".',
    "Blank line inside the data.",
  ]);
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
  assert.deepEqual(open.exportStatus, {
    allowed: false,
    reasons: [{ record: 1, position: 1, code: "DATE_ORDER" }],
  });
  const monthFirst = inspect(csv, [{ position: 1, dateOrder: "MDY" }]);
  assert.equal(monthFirst.columns[0].needsDateOrder, false);
  assert.equal(monthFirst.exportStatus.allowed, true);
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
