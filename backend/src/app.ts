// HTTP layer. Routes:
//   GET  /api/health   process is up
//   GET  /api/ready    Mongo answers a ping
//   GET  /api/checks   latest run summaries (?limit=1..50, default 20)
//   POST /api/checks   multipart upload, field "file" -> full check result
//   everything else    serves the built React app (frontend/dist)
// Every error leaves as { error: { code, message, requestId } }.
import express from "express";
import multer from "multer";
import { randomUUID } from "node:crypto";
import path from "node:path";
import { AppError, inspect, LIMITS } from "../core/src/index.js";
import type { Repository } from "./repository.js";

type Log = (entry: object) => void;

export function createApp(
  repo: Repository,
  log: Log = (entry) => console.log(JSON.stringify(entry)),
) {
  const app = express();
  app.disable("x-powered-by");
  app.use(requestLogger(log));

  app.get("/api/health", (_req, res) => res.json({ status: "ok" }));

  app.get("/api/ready", async (_req, res) => {
    await fromDb(() => repo.ready());
    res.json({ status: "ready" });
  });

  app.get("/api/checks", async (req, res) => {
    const raw = req.query.limit;
    const isPositiveInt = typeof raw === "string" && /^\d+$/.test(raw) && Number(raw) >= 1;
    if (raw !== undefined && !isPositiveInt)
      throw new AppError(400, "LIMIT", "Use a positive integer limit.");
    const limit = Math.min(Number(raw ?? 20), 50);
    res.json({ runs: await fromDb(() => repo.history(limit)) });
  });

  app.post("/api/checks", uploadOneFile, async (req, res) => {
    if (!req.file)
      throw new AppError(400, "FILE_REQUIRED", "Choose one CSV file in the file field.");
    const result = inspect(req.file.buffer);
    // Only counts are stored. Row values stay in this response only.
    const summary = await fromDb(() =>
      repo.insert({
        templateVersion: result.templateVersion,
        counts: result.counts,
        errorCounts: result.errorCounts,
      }),
    );
    res.status(201).json({ ...result, ...summary });
  });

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

// Files are kept in memory, never written to disk.
const multerUpload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: LIMITS.bytes, files: 1, fields: 0, parts: 2, fieldNameSize: 100 },
}).single("file");

/** Parses the multipart body and turns every upload failure into an AppError. */
const uploadOneFile: express.RequestHandler = (req, res, next) =>
  multerUpload(req, res, (error: unknown) => {
    if (!error) return next();
    if (error instanceof multer.MulterError)
      return next(
        new AppError(
          error.code === "LIMIT_FILE_SIZE" ? 413 : 400,
          error.code,
          "Upload exactly one CSV file (up to 1 MiB), with no extra fields.",
        ),
      );
    next(
      new AppError(
        400,
        "MALFORMED_MULTIPART",
        "Multipart upload is incomplete or missing its boundary.",
      ),
    );
  });

// Express recognises error middleware by its four parameters, so `_next` must stay.
function errorHandler(
  err: unknown,
  _req: express.Request,
  res: express.Response,
  _next: express.NextFunction, // eslint-disable-line @typescript-eslint/no-unused-vars
) {
  const safe =
    err instanceof AppError
      ? err
      : new AppError(500, "INTERNAL", "An unexpected error occurred.");
  res.status(safe.status).json({
    error: { code: safe.code, message: safe.message, requestId: res.locals.requestId },
  });
}
