/**
 * Connect the HTTP boundary, feature services and storage.
 *
 * Takes: Settings, database, logger and optional test hooks.
 * Returns: The Express app, worker and feature service instances.
 * Expected: Mount security checks before feature routes and error handling last.
 */
import { jobPolicy } from "./modules/jobs/policy.js";
import { rateLimitPolicy } from "./middleware/rateLimit.policy.js";
// Composition root: builds every module from Settings and wires middleware in this order:
// requestId -> pino-http -> helmet -> CORS -> Origin check -> auth -> rate limit -> (per route: body limit,
// validate, idempotency) -> controller -> 404 -> error handler.
import express from "express";
import type { Settings } from "./config.js";
import type { Database } from "./db/connection.js";
import type { Logger } from "./lib/logger.js";
import { connections } from "./lib/connections.js";
import { requestId, httpLogger, securityHeaders, cors, originCheck } from "./middleware/http.js";
import { identify } from "./middleware/auth.js";
import { TokenBucket, windowLimit } from "./middleware/rateLimit.js";
import { errorHandler, notFound, ok } from "./middleware/errors.js";
import { createEmailSender, type Email } from "./services/email.js";
import { authRepository } from "./modules/auth/repository.js";
import { authService } from "./modules/auth/service.js";
import { authRoutes } from "./modules/auth/routes.js";
import { checkRepository } from "./modules/checks/repository.js";
import { checkService, evaluateHandler } from "./modules/checks/service.js";
import { checkRoutes } from "./modules/checks/routes.js";
import { jobRepository } from "./modules/jobs/repository.js";
import { createWorker, type WorkerOptions } from "./modules/jobs/worker.js";
import { jobRoutes } from "./modules/jobs/routes.js";
import { sheetsService } from "./modules/sheets/service.js";
import { sheetsRoutes } from "./modules/sheets/routes.js";
import { gmailService } from "./modules/gmail/service.js";
import { gmailRoutes } from "./modules/gmail/routes.js";
import { healthRoutes } from "./modules/health/routes.js";
import { docsRoutes } from "./modules/docs/routes.js";

export type AppDeps = {
  settings: Settings;
  db: Database;
  logger: Logger;
  /** Tests collect mail here instead of SMTP or the console. */
  emailSink?: (email: Email) => void;
  sentry?: boolean;
  /** Tests shorten backoff and polling. */
  jobs?: Partial<WorkerOptions>;
  now?: () => number;
  /** Tests raise limits they are not exercising. */
  rateLimits?: Partial<RateLimits>;
};

type Window = {
  limit: number;
  windowMs: number;
};

type Bucket = {
  burst: number;
  refillMs: number;
};

export type RateLimits = {
  auth: Window;
  refresh: Window;
  api: Window;
  uploads: Bucket;
  email: Bucket;
};

export function createApp({
  settings,
  db,
  logger,
  emailSink,
  sentry = false,
  jobs: jobOptions,
  now,
  rateLimits,
}: AppDeps) {
  const limits: RateLimits = {
    ...rateLimitPolicy,
    uploads: { ...rateLimitPolicy.uploads, burst: settings.uploadBurst },
    ...rateLimits,
  };
  const { models, connection } = db;
  const sendEmail = createEmailSender(settings, emailSink);
  const grants = connections(settings, models);
  const jobs = jobRepository(settings, models);
  const uploads = new TokenBucket(limits.uploads.burst, limits.uploads.refillMs, now);
  const emailBucket = new TokenBucket(limits.email.burst, limits.email.refillMs, now);
  const sheets = sheetsService(settings, grants, jobs);
  const gmail = gmailService(settings, grants);
  const auth = authService({
    settings,
    repo: authRepository(models),
    connection,
    sendEmail,
    logger,
    async onAccountDeleted(userId) {
      await jobs.deleteFilesForUser(userId);
      if (settings.gmail) {
        await gmail.disconnect(userId).catch(() => {});
      }
    },
  });
  const checks = checkService(checkRepository(models), jobs);
  const worker = createWorker(
    jobs,
    { evaluate: evaluateHandler, ...(settings.sheets ? { sheets_import: sheets.handler } : {}) },
    logger,
    { ...jobPolicy, ...jobOptions },
  );
  const app = express();
  app.disable("x-powered-by");
  app.set("trust proxy", settings.trustProxy);
  app.use(requestId(), httpLogger(logger), securityHeaders(settings), cors(settings));
  // Keep local cookies and OAuth callbacks on the configured browser origin.
  if (settings.env === "development") {
    app.use((req, res, next) => {
      if (req.method !== "GET" || !req.accepts("html")) {
        return next();
      }
      const canonical = new URL(settings.frontendOrigin);
      const host = req.get("host");
      const aliases = new Set(["localhost", "127.0.0.1"]);
      let requested: URL;
      try {
        requested = new URL(`http://${host}`);
      } catch {
        return next();
      }
      if (
        aliases.has(canonical.hostname) &&
        aliases.has(requested.hostname) &&
        requested.hostname !== canonical.hostname &&
        requested.port === canonical.port
      ) {
        return void res.redirect(302, canonical.origin + req.originalUrl);
      }
      next();
    });
  }
  app.use(healthRoutes(db));
  if (settings.env === "development") {
    app.use(docsRoutes());
  }
  const api = express.Router();
  api.use(
    originCheck(settings, logger),
    identify(settings, models),
    windowLimit("api", limits.api, logger),
  );
  api.get("/client-config", (_req, res) =>
    ok(res, {
      environment: settings.env,
      sentryDsn: settings.sentryFrontendDsn ?? null,
      googleLogin: !!settings.googleLogin,
    }),
  );
  api.use("/auth", authRoutes(settings, models, auth, logger, emailBucket, limits));
  api.use("/checks", checkRoutes(checks, models, logger, uploads));
  api.use("/jobs", jobRoutes(jobs));
  api.use(sheetsRoutes(settings, models, sheets, logger, uploads));
  api.use(gmailRoutes(settings, models, gmail, logger, emailBucket));
  api.use(notFound);
  app.use("/api/v1", api);
  app.use("/api", notFound);
  // This process serves the API only. The frontend has its own development/static server.
  app.use(notFound);
  app.use(errorHandler(logger, sentry));
  return { app, worker, services: { auth, checks, sheets, gmail, jobs } };
}
