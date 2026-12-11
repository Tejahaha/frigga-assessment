// HTTP layer. Routes:
//   GET  /api/health   process is up
//   GET  /api/ready    Mongo answers a ping
//   GET  /api/checks   latest run summaries (?limit=1..50, default 20)
//   POST /api/checks   multipart upload, field "file" -> full check result
//   POST /api/checks/preview   same file plus "overrides"; saves nothing
//   everything else    serves the built React app (frontend/dist)
// Every error leaves as { error: { code, message, requestId } }.
import express from "express";
import multer from "multer";
import { randomUUID } from "node:crypto";
import path from "node:path";
import { AppError, inspect, LIMITS, parseOverrides, type CheckResponse } from "../core/src/index.js";
import { parseOperations, replay } from "../core/src/operations.js";
import { evaluate, parseEvaluation } from "../core/src/evaluate.js";
import type { Repository } from "./repository.js";
import { googleRoutes, type GoogleConfig } from "./google.js";
import { gmailRoutes, type GmailConfig } from "./gmail.js";
import { rateLimit } from "./rateLimit.js";
import { appConfig } from "../../shared/app.config.js";

type Log = (entry: object) => void;

export function createApp(
  repo: Repository,
  log: Log = (entry) => console.log(JSON.stringify(entry)),
  google: GoogleConfig | null = null,
  gmail: GmailConfig | null = null,
) {
  const app = express();
  app.disable("x-powered-by");
  app.use(requestLogger(log));

  app.get(appConfig.apiRoutes.health, (_req, res) => res.json({ status: "ok" }));

  app.get(appConfig.apiRoutes.ready, async (_req, res) => {
    await fromDb(() => repo.ready());
    res.json({ status: "ready" });
  });

  app.get(appConfig.apiRoutes.checks, async (req, res) => {
    const raw = req.query.limit;
    const isPositiveInt = typeof raw === "string" && /^\d+$/.test(raw) && Number(raw) >= 1;
    if (raw !== undefined && !isPositiveInt)
      throw new AppError(400, "LIMIT", "Use a positive integer limit.");
    const limit = Math.min(Number(raw ?? appConfig.history.pageSize), appConfig.history.maximumPageSize);
    res.json({ runs: await fromDb(() => repo.history(limit)) });
  });

  app.post(appConfig.apiRoutes.checks, uploadOneFile, async (req, res) => {
    if (!req.file)
      throw new AppError(400, "FILE_REQUIRED", "Choose one CSV file in the file field.");
    const result = inspect(req.file.buffer);
    // Only counts are stored. Row values stay in this response only.
    const saved = result.counts.passed > 0 ? await fromDb(() =>
      repo.insert({
        templateVersion: result.templateVersion,
        counts: result.counts,
        errorCounts: result.errorCounts,
      }),
    ) : null;
    const response: CheckResponse = { ...result, saved };
    res.status(saved ? 201 : 200).json(response);
  });

  // Recheck with the user's column settings. Never touches the database.
  const allowPreview = rateLimit(appConfig.rateLimits.preview);
  app.post(appConfig.apiRoutes.checksPreview, (req, _res, next) => {
    // This private loopback app has no user accounts. The client IP is the preview identity.
    if (!allowPreview(req.ip ?? "loopback")) return next(new AppError(429, "RATE_LIMIT", "Too many previews. Wait a minute and try again."));
    next();
  }, uploadForPreview, (req, res) => {
    if (!req.file)
      throw new AppError(400, "FILE_REQUIRED", "Choose one CSV file in the file field.");
    if (Object.keys(req.body ?? {}).some((key) => key !== "overrides" && key !== "operations"))
      throw new AppError(400, "PREVIEW_FIELDS", "Send only column settings and fixes with the file.");
    res.json(replay(req.file.buffer, parseOverrides(req.body?.overrides), parseOperations(req.body?.operations)));
  });

  const allowEvaluation = rateLimit(appConfig.rateLimits.evaluate);
  app.post(appConfig.apiRoutes.checksEvaluate, (req, _res, next) => {
    if (!allowEvaluation(req.ip ?? "loopback"))
      return next(new AppError(429, "RATE_LIMIT", "Too many evaluations. Wait a minute and try again."));
    next();
  }, uploadForEvaluation, (req, res) => {
    if (!req.file) throw new AppError(400, "FILE_REQUIRED", "Choose one CSV file in the file field.");
    if (Object.keys(req.body ?? {}).some((key) => !["overrides", "operations", "choices"].includes(key)))
      throw new AppError(400, "EVALUATION_SETTINGS", "Send the file, column settings, fixes, and evaluation choices.");
    const choices = parseEvaluation(req.body?.choices);
    const operations = parseOperations(req.body?.operations);
    const workingCopy = replay(req.file.buffer, parseOverrides(req.body?.overrides), operations);
    res.json(evaluate(workingCopy, operations, choices));
  });

  app.use("/api", googleRoutes(google, appConfig));
  app.use("/api", gmailRoutes(gmail));

  app.use("/api", () => {
    throw new AppError(404, "NOT_FOUND", "API route not found.");
  });

  // Frontend: static files, and index.html for any other path (/, /check, ...).
  const publicRoot = path.resolve("frontend/dist");
  app.use(express.static(publicRoot));
  app.get("/{*path}", (_req, res, next) =>
    res.sendFile(path.join(publicRoot, "index.html"), (err) => {
      if (err) next(err);
    }),
  );

  app.use(errorHandler);
  return app;
}

/** Adds X-Request-Id and logs one JSON line per request (never the body). */
function requestLogger(log: Log): express.RequestHandler {
  return (req, res, next) => {
    const start = performance.now();
    const requestId = randomUUID();
    res.locals.requestId = requestId;
    res.set("X-Request-Id", requestId);
    res.set("Cache-Control", "no-store");
    res.on("finish", () =>
      log({
        requestId,
        route: req.route?.path ?? "unmatched",
        status: res.statusCode,
        durationMs: Math.round(performance.now() - start),
      }),
    );
    next();
  };
}

/** Runs a database call; any failure becomes a 503 so Mongo details never leak. */
async function fromDb<T>(fn: () => Promise<T>): Promise<T> {
  try {
    return await fn();
  } catch {
    throw new AppError(
      503,
      "DB_UNAVAILABLE",
      "Could not record or load runs. The outcome may be unknown; check history before deliberately retrying.",
    );
  }
}

/**
 * Parses one in-memory file (never written to disk) plus up to `fields` text fields,
 * and turns every upload failure into an AppError.
 */
function upload(fields: number): express.RequestHandler {
  const parseBody = multer({
    storage: multer.memoryStorage(),
    limits: { fileSize: LIMITS.bytes, files: 1, fields, parts: fields + 2, fieldNameSize: 100, fieldSize: appConfig.csv.maxSettingsBytes },
  }).single("file");
  return (req, res, next) => parseBody(req, res, (error: unknown) => {
    if (!error) return next();
    if (error instanceof multer.MulterError) {
      const tooLarge = error.code === "LIMIT_FILE_SIZE";
      return next(
        new AppError(
          tooLarge ? 413 : 400,
          error.code,
          tooLarge ? appConfig.messages.fileSize(LIMITS.bytes / 1_048_576) : appConfig.messages.uploadParts,
        ),
      );
    }
    next(
      new AppError(
        400,
        "MALFORMED_MULTIPART",
        "Multipart upload is incomplete or missing its boundary.",
      ),
    );
  });
}
const uploadOneFile = upload(0);
const uploadForPreview = upload(2);
const uploadForEvaluation = upload(3);

// Express recognises error middleware by its four parameters, so `_next` must stay.
function errorHandler(
  err: unknown,
  _req: express.Request,
  res: express.Response,
  _next: express.NextFunction, // eslint-disable-line @typescript-eslint/no-unused-vars
) {
  const bodyError = err as { type?: string } | undefined;
  const safe =
    err instanceof AppError
      ? err
      : bodyError?.type === "entity.too.large"
        ? new AppError(413, "BODY_LIMIT", "Not sent. The message is too large.")
        : bodyError?.type === "entity.parse.failed"
          ? new AppError(400, "BAD_JSON", "Not sent. The message could not be read.")
      : new AppError(500, "INTERNAL", "An unexpected error occurred.");
  res.status(safe.status).json({
    error: { code: safe.code, message: safe.message, requestId: res.locals.requestId, details: safe.details },
  });
}
