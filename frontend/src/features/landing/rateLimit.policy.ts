/**
 * Own request-rate limits and token-bucket refill settings.
 *
 * Takes: No runtime input.
 * Returns: Frozen rateLimitPolicy values.
 * Expected: These values describe server limits in the UI; they do not enforce server rate limits.
 */
export const rateLimitPolicy = Object.freeze({
  auth: Object.freeze({ limit: 20, windowMs: 300_000 }), // failed attempts per IP
  refresh: Object.freeze({ limit: 30, windowMs: 900_000 }),
  api: Object.freeze({ limit: 100, windowMs: 60_000 }),
  /** Uploads, previews, evaluations and imports share one bucket per user. */
  uploads: Object.freeze({ burst: 10, refillMs: 6_000 }),
  /** Outgoing email (Gmail sends, verification and reset mail) per signed-in account, otherwise per IP. */
  email: Object.freeze({ burst: 5, refillMs: 30_000 }),
});
