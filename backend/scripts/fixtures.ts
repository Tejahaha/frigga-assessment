import { writeFileSync, mkdirSync } from "node:fs";
import { stringify } from "csv-stringify/sync";
export function synthetic(n: number) {
  return stringify([
    ["name", "email", "department"],
    ...Array.from({ length: n }, (_, i) => [
      `Person ${i + 1}`,
      `person${i + 1}@example.test`,
      "Research",
    ]),
  ]);
}
mkdirSync("backend/fixtures", { recursive: true });
const rows = Array.from({ length: 100 }, (_, i) => [
  `Person ${i + 1}`,
  `person${i + 1}@example.test`,
  "Research",
]);
rows[97][0] = " ";
rows[98][1] = "missing-at";
rows[99][1] = " PERSON1@EXAMPLE.TEST ";
writeFileSync(
  "backend/fixtures/demo.csv",
  stringify([["name", "email", "department"], ...rows]),
);
writeFileSync(
  "backend/fixtures/demo.expected.json",
  JSON.stringify(
    {
      counts: { total: 100, passed: 97, rejected: 3 },
      errors: [
        { record: 99, field: "name", code: "REQUIRED" },
        { record: 100, field: "email", code: "EMAIL_FORMAT" },
        {
          record: 101,
          field: "email",
          code: "DUPLICATE_EMAIL",
          originalRecord: 2,
        },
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
