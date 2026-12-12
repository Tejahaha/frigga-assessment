/**
 * Give expected HTTP failures a stable status and code.
 *
 * Takes: A failure message and optional code/details or retry delay.
 * Returns: Typed AppError instances and readable retry text.
 * Expected: The error middleware is responsible for turning these into JSON.
 */
// Typed errors. Each carries the HTTP status and a stable code; the error handler turns them into
// { success: false, error: { code, message, details?, requestId } }. Anything else becomes a generic 500.
import { AppError } from "../../core/src/errors.js";

export { AppError };

export class ValidationError extends AppError {
  constructor(message = "Check the request and try again.", details?: object, code = "VALIDATION") {
    super(400, code, message, details);
  }
}

export class AuthError extends AppError {
  constructor(message = "Sign in to continue.", code = "UNAUTHORIZED", details?: object) {
    super(401, code, message, details);
  }
}

export class ForbiddenError extends AppError {
  constructor(message = "You cannot do this.", code = "FORBIDDEN") {
    super(403, code, message);
  }
}

export class NotFoundError extends AppError {
  constructor(message = "Not found.", code = "NOT_FOUND") {
    super(404, code, message);
  }
}

export class ConflictError extends AppError {
  constructor(message: string, code = "CONFLICT", details?: object) {
    super(409, code, message, details);
  }
}

/** "40 seconds" or "3 minutes": the wait a person can act on. */
export const waitText = (seconds: number) =>
  seconds < 90 ? `${seconds} seconds` : `${Math.ceil(seconds / 60)} minutes`;

export class RateLimitError extends AppError {
  constructor(
    public retryAfterSeconds: number,
    message = `Too many requests. Try again in ${waitText(retryAfterSeconds)}.`,
  ) {
    super(429, "RATE_LIMIT", message, { retryAfterSeconds });
  }
}

export class PayloadTooLargeError extends AppError {
  constructor(message: string, code = "PAYLOAD_TOO_LARGE") {
    super(413, code, message);
  }
}

/** A dependency (Mongo, Google, SMTP) failed; the message never includes its details. */
export class UnavailableError extends AppError {
  constructor(message: string, code = "UNAVAILABLE", details?: object) {
    super(503, code, message, details);
  }
}
