/**
 * Translate every HTTP outcome into a consistent JSON envelope.
 *
 * Takes: An error or success value, response and logger.
 * Returns: Success JSON or a safe status/code/message/request-id error response.
 * Expected: Hide unexpected error details; include retry timing for rate limits.
 */
// 404 and the single error handler. Every failure leaves as
// { success: false, error: { code, message, details?, requestId } }; stack traces stay in the logs.
import type express from "express";
import * as Sentry from "@sentry/node";
import {
  AppError,
  NotFoundError,
  PayloadTooLargeError,
  RateLimitError,
  UnavailableError,
  ValidationError,
} from "../lib/errors.js";
import { brief, type Logger } from "../lib/logger.js";

export const notFound: express.RequestHandler = (_req, _res, next) =>
  next(new NotFoundError("API route not found."));
const isDatabaseError = (error: unknown) => {
  const name =
    (
      error as {
        name?: string;
      }
    )?.name ?? "";
  return (
    /^Mongo|^MongooseServerSelectionError$|^DisconnectedError$/.test(name) ||
    /buffering timed out|Client must be connected|connection .* closed/i.test(
      String((error as Error)?.message),
    )
  );
};

/** Choose the public error without exposing an unexpected exception to the caller. */
function publicError(error: unknown): AppError {
  if (error instanceof AppError) {
    return error;
  }

  const parserType = (error as { type?: string })?.type;
  if (parserType === "entity.too.large") {
    return new PayloadTooLargeError("The request body is too large.", "BODY_LIMIT");
  }
  if (parserType === "entity.parse.failed") {
    return new ValidationError("The request body could not be read.", undefined, "BAD_JSON");
  }
  if (isDatabaseError(error)) {
    return new UnavailableError(
      "The database is unavailable. Try again shortly.",
      "DB_UNAVAILABLE",
    );
  }
  return new AppError(500, "INTERNAL", "An unexpected error occurred.");
}

export function errorHandler(logger: Logger, sentry: boolean): express.ErrorRequestHandler {
  // Express recognises error middleware by its four parameters.
  // eslint-disable-next-line @typescript-eslint/no-unused-vars -- Express requires four parameters.
  return (err, _req, res, _next) => {
    const safe = publicError(err);
    if (safe.status >= 500) {
      const logged =
        safe.code === "DB_UNAVAILABLE" && !(err instanceof AppError) ? brief(err) : err;
      logger.error(
        { err: logged, event: "request_error", requestId: res.locals.requestId, code: safe.code },
        "request error",
      );
      if (sentry && safe.status === 500) {
        Sentry.withScope((scope) => {
          scope.setTag("requestId", res.locals.requestId);
          if (res.locals.user?.id) {
            scope.setUser({ id: res.locals.user.id });
          }
          Sentry.captureException(err);
        });
      }
    }
    if (safe instanceof RateLimitError) {
      res.set("Retry-After", String(safe.retryAfterSeconds));
    }
    if (res.headersSent) {
      return;
    }
    res.status(safe.status).json({
      success: false,
      error: {
        code: safe.code,
        message: safe.message,
        ...(safe.details ? { details: safe.details } : {}),
        requestId: res.locals.requestId,
      },
    });
  };
}

/** Success envelope. */
export const ok = (res: express.Response, data: unknown, status = 200) =>
  res.status(status).json({ success: true, data });
