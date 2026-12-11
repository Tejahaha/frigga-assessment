import { spawnSync } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";
mkdirSync("evidence", { recursive: true });
mkdirSync(".runtime", { recursive: true });
const npm = process.env.npm_execpath;
if (!npm) throw new Error("Run through npm run verify");
const results = [];
for (const task of [
  "lint",
  "typecheck",
  "test:unit",
  "test:frontend",
  "test:integration",
  "build",
  "test:e2e",
  "test:import",
  "test:ui",
  "test:hero",
  "test:ghost",
  "smoke",
  "measure",
]) {
  const startedAt = new Date().toISOString(),
    begin = performance.now();
  const result = spawnSync(process.execPath, [npm, "run", task], {
    encoding: "utf8",
    env: {
      ...process.env,
      TEMP: path.resolve(".runtime"),
      TMP: path.resolve(".runtime"),
    },
  });
  const evidence = `evidence/final-${task.replaceAll(":", "-")}.log`;
  writeFileSync(evidence, (result.stdout ?? "") + (result.stderr ?? ""));
  const row = {
    command: `npm run ${task}`,
    startedAt,
    exitCode: result.status ?? 1,
    wallMs: Math.round(performance.now() - begin),
    evidence,
  };
  results.push(row);
  writeFileSync("evidence/final-gate.json", JSON.stringify(results, null, 2));
  console.log(
    `${row.exitCode === 0 ? "PASS" : "FAIL"} ${row.command} (${row.wallMs}ms) -> ${evidence}`,
  );
  if (row.exitCode !== 0) process.exit(row.exitCode);
}
