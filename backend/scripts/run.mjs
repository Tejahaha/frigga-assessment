import { spawnSync } from "node:child_process";
import path from "node:path";
import { mkdirSync } from "node:fs";
const temp = path.resolve(".runtime");
mkdirSync(temp, { recursive: true });
mkdirSync("evidence", { recursive: true });
const env = {
  ...process.env,
  TEMP: temp,
  TMP: temp,
  PLAYWRIGHT_BROWSERS_PATH: path.resolve(".cache/playwright"),
  MONGOMS_DOWNLOAD_DIR: path.resolve(".cache/mongodb"),
};
const compile = spawnSync(
  process.execPath,
  ["node_modules/typescript/bin/tsc", "-p", "tsconfig.tests.json"],
  { env, stdio: "inherit" },
);
if (compile.status !== 0) process.exit(compile.status ?? 1);
const tasks = {
  mongo: [".runtime/compiled/backend/scripts/local-mongo.js"],
  unit: [
    "--test",
    ".runtime/compiled/backend/tests/unit.test.js",
    ".runtime/compiled/backend/tests/env.test.js",
  ],
  integration: [
    "--test",
    ".runtime/compiled/backend/tests/integration.test.js",
    ".runtime/compiled/backend/tests/startup.test.js",
    ".runtime/compiled/backend/tests/import.test.js",
  ],
  e2e: [".runtime/compiled/backend/scripts/e2e.js"],
  import: [".runtime/compiled/backend/scripts/import-e2e.js"],
  measure: [".runtime/compiled/backend/scripts/measure.js"],
  fixtures: [".runtime/compiled/backend/scripts/fixtures.js"],
};
if (!tasks[process.argv[2]]) throw new Error("Unknown task");
const result = spawnSync(process.execPath, tasks[process.argv[2]], {
  env,
  stdio: "inherit",
});
process.exit(result.status ?? 1);
