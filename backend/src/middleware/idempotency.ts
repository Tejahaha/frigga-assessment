/**
 * Recognize retries without performing the same action twice.
 *
 * Takes: Models/logger, then account, Idempotency-Key, request fields and file bytes.
 * Returns: A claimed resource id, a replayed response or a conflict/validation error.
 * Expected: Reuse only a matching request; store a request hash instead of uploaded values.
 */
import { idempotencyKeySchema } from "./schemas.js";
// Idempotency-Key (UUID) for uploads, imports and sends. One record per user and key, claimed atomically.
//   same key + same request, finished   -> the stored response (or the controller's replay)
//   same key + different request        -> 409 IDEMPOTENCY_KEY_REUSED
//   same key while the first still runs -> 409 IDEMPOTENCY_IN_PROGRESS
//   same key after a failure            -> runs again with the same resourceId, so work is not duplicated
import { createHash } from "node:crypto";
import type express from "express";
import { Types } from "mongoose";
import type { Models } from "../db/models.js";
import { ConflictError, ValidationError } from "../lib/errors.js";
import type { Logger } from "../lib/logger.js";

const TTL_MS = 86400000;

/** Hash of route, fields and file bytes: enough to tell requests apart, nothing reversible stored. */
function requestHash(req: express.Request) {
  const hash = createHash("sha256")
    .update(req.baseUrl + req.path)
    .update("\0");
  const body = req.body && typeof req.body === "object" ? req.body : {};
  hash.update(
    JSON.stringify(
      Object.keys(body)
        .sort()
        .map((key) => [key, body[key]]),
    ),
  );
  if (req.file) {
    hash.update("\0").update(req.file.buffer);
  }
  return hash.digest("hex");
}

export function idempotent(models: Models, logger: Logger): express.RequestHandler {
  return async (req, res, next) => {
    try {
      const parsed = idempotencyKeySchema.safeParse(req.get("idempotency-key"));
      if (!parsed.success) {
        throw new ValidationError(
          "Send an Idempotency-Key header with a UUID.",
          undefined,
          "IDEMPOTENCY_KEY",
        );
      }
      const userId = res.locals.user.id,
        key = parsed.data,
        hash = requestHash(req);
      const filter = { userId, key };
      let existing = null;
      try {
        // The upsert claims the key; `returnDocument: "before"` returns null exactly when this request inserted it.
        existing = await models.IdempotencyKey.findOneAndUpdate(
          filter,
          {
            $setOnInsert: {
              route: req.baseUrl + req.path,
              requestHash: hash,
              status: "in_progress",
              resourceId: new Types.ObjectId(),
              response: null,
              expiresAt: new Date(Date.now() + TTL_MS),
            },
          },
          { upsert: true, returnDocument: "before" },
        ).lean();
      } catch (error) {
        if (
          (
            error as {
              code?: number;
            }
          ).code !== 11000
        ) {
          throw error;
        }
        existing = await models.IdempotencyKey.findOne(filter).lean(); // lost a simultaneous upsert
      }
      if (existing) {
        if (existing.requestHash !== hash) {
          throw new ConflictError(
            "This Idempotency-Key was used for a different request.",
            "IDEMPOTENCY_KEY_REUSED",
          );
        }
        if (existing.status === "done") {
          const stored = existing.response as {
            status: number;
            body?: unknown;
            replay?: unknown;
          };
          res.set("Idempotent-Replayed", "true");
          if (stored.body !== undefined) {
            return void res.status(stored.status).json(stored.body);
          }
          res.locals.replay = stored.replay;
          res.locals.resourceId = String(existing.resourceId);
          return next();
        }
        const reclaimed =
          existing.status === "failed" &&
          (await models.IdempotencyKey.findOneAndUpdate(
            { ...filter, status: "failed" },
            { $set: { status: "in_progress" } },
            { returnDocument: "after" },
          ).lean());
        if (!reclaimed) {
          throw new ConflictError(
            "This request is already in progress.",
            "IDEMPOTENCY_IN_PROGRESS",
          );
        }
      }
      const record =
        existing ?? (await models.IdempotencyKey.findOne(filter, { resourceId: 1 }).lean());
      res.locals.resourceId = String(record!.resourceId);
      // Settle the record before the response leaves, so an immediate retry sees the outcome.
      const json = res.json.bind(res);
      res.json = ((body: unknown) => {
        const settled = res.statusCode < 400 || res.locals.idempotencyFinal === true;
        const replay = res.locals.idempotencyRecord;
        const response =
          replay !== undefined
            ? { status: res.statusCode, replay }
            : { status: res.statusCode, body };
        models.IdempotencyKey.updateOne(filter, {
          $set: settled ? { status: "done", response } : { status: "failed" },
        }).then(
          () => json(body),
          (error: unknown) => {
            logger.error(
              { err: error, event: "idempotency_write_failed", requestId: res.locals.requestId },
              "idempotency record not saved",
            );
            json(body);
          },
        );
        return res;
      }) as express.Response["json"];
      next();
    } catch (error) {
      next(error);
    }
  };
}
