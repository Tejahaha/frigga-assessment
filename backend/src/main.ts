/**
 * Start the application and stop the owned resources.
 *
 * Takes: Validated process environment and process shutdown/error signals.
 * Returns: A listening HTTP server, database connection and background worker.
 * Expected: Start the worker after migrations; close resources on shutdown.
 */
// Server entry: validate env (exit with a clear message), connect Mongo in the background, listen,
// run the job worker, and stop cleanly on SIGINT/SIGTERM or a fatal error.
import { readSettings } from "./config.js";
import { createLogger } from "./lib/logger.js";
import { initSentry } from "./lib/sentry.js";
import { openDatabase } from "./db/connection.js";
import { createApp } from "./app.js";

let settings;
try {
  settings = readSettings(process.env, (message) => console.warn(message));
} catch (error) {
  console.error((error as Error).message);
  process.exit(1);
}
const logger = createLogger(settings);
const sentry = initSentry(settings);
const db = openDatabase(settings.mongoUri, settings.mongoDb, logger);
const { app, worker } = createApp({ settings, db, logger, sentry });
let stopping = false;
void db.started.then(() => {
  if (!stopping) {
    worker.start();
  }
});
const server = app.listen(settings.port, settings.host, () =>
  logger.info({ event: "listening", host: settings.host, port: settings.port }, "listening"),
);
server.requestTimeout = 30000;
server.headersTimeout = 10000;

async function stop(code: number) {
  if (stopping) {
    return;
  }
  stopping = true;
  logger.info({ event: "shutdown" }, "shutting down");
  const force = setTimeout(() => process.exit(code || 1), 15000);
  force.unref();
  await new Promise<void>((resolve) => server.close(() => resolve()));
  await worker.stop();
  await db.close();
  logger.flush();
  process.exitCode = code;
}

const requestStop = (code: number) => () =>
  void stop(code).catch(() => {
    process.exitCode = 1;
  });
process.on("SIGTERM", requestStop(0));
process.on("SIGINT", requestStop(0));
process.on("unhandledRejection", (reason) => {
  logger.error({ err: reason, event: "unhandled_rejection" }, "unhandled rejection");
  requestStop(1)();
});
process.on("uncaughtException", (error) => {
  logger.fatal({ err: error, event: "uncaught_exception" }, "uncaught exception");
  requestStop(1)();
});
