/**
 * Start the backend in watch mode using TypeScript and Node.
 * Takes: backend/.env and the TypeScript source tree.
 * Produces: compiled files in dist/ and a restarting API process.
 * Expected: stop both owned child processes when this command stops.
 */
import { spawn, spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const compiler = fileURLToPath(new URL("./node_modules/typescript/bin/tsc", import.meta.url));
const firstBuild = spawnSync(process.execPath, [compiler, "-p", "tsconfig.build.json"], {
  stdio: "inherit",
});
if (firstBuild.status !== 0) {
  process.exit(firstBuild.status ?? 1);
}

const children = [
  spawn(
    process.execPath,
    [compiler, "-p", "tsconfig.build.json", "--watch", "--preserveWatchOutput"],
    {
      stdio: "inherit",
    },
  ),
  spawn(process.execPath, ["--watch", "--env-file-if-exists=.env", "dist/src/main.js"], {
    stdio: "inherit",
  }),
];

let stopping = false;
function stop(exitCode = 0) {
  if (stopping) {
    return;
  }
  stopping = true;
  process.exitCode = exitCode;
  for (const child of children) {
    if (child.exitCode === null && child.signalCode === null) {
      child.kill();
    }
  }
}

for (const child of children) {
  child.once("error", (error) => {
    console.error(error.message);
    stop(1);
  });
  child.once("exit", (code) => {
    if (!stopping) {
      stop(code ?? 1);
    }
  });
}
process.once("SIGINT", () => stop());
process.once("SIGTERM", () => stop());
