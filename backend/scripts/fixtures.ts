// Fictional orders data. `npm run fixtures` rewrites the committed fixtures and the served demo.
import { writeFileSync, mkdirSync } from "node:fs";
import { stringify } from "csv-stringify/sync";

const HEADER = ["order_id", "product", "contact_email", "quantity", "unit_price", "order_date"];
const PRODUCTS = ["Desk lamp", "Notebook", "Cable", "Chair mat"];
const PRICES = ["12.50", "3.20", "7.00", "24.99"];

/** Several orders share one buyer on purpose: repeated emails are fine unless a column is marked unique. */
const order = (i: number) => [
  String(i + 1).padStart(6, "0"),
  PRODUCTS[i % 4],
  `buyer${(i % 20) + 1}@example.test`,
  String((i % 5) + 1),
  PRICES[i % 4],
  `2026-11-${String((i % 28) + 1).padStart(2, "0")}`,
];
const orders = (n: number) => Array.from({ length: n }, (_, i) => order(i));

export function synthetic(n: number) {
  return stringify([HEADER, ...orders(n)]);
}

mkdirSync("backend/fixtures", { recursive: true });
const rows = orders(100);
rows[97] = rows[97].slice(0, 5); // record 99: one cell short
rows[98][2] = "missing-at"; // record 100: not an email
rows[99] = [...rows[0]]; // record 101: exact copy of record 2
const demo = stringify([HEADER, ...rows]);
writeFileSync("backend/fixtures/demo.csv", demo);
writeFileSync("frontend/public/demo.csv", demo);
writeFileSync(
  "backend/fixtures/demo.expected.json",
  JSON.stringify(
    {
      counts: { total: 100, passed: 97, rejected: 3 },
      errors: [
        { record: 99, position: null, code: "WRONG_COLUMN_COUNT" },
        { record: 100, position: 3, code: "TYPE_CONFLICT" },
        { record: 101, position: null, code: "DUPLICATE_ROW", originalRecord: 2 },
      ],
    },
    null,
    2,
  ),
);
writeFileSync(
  "backend/fixtures/export-blocked.csv",
  "name,email,department\n=1+1,fiction@example.test,Research\n",
);
writeFileSync(
  "backend/fixtures/malformed.csv",
  'name,email,department\n"unclosed,fiction@example.test,Research',
);
