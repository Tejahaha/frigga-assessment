/**
 * Background job policy.
 *
 * Takes: No runtime input.
 * Returns: Frozen, browser-safe limits and timing defaults.
 * Expected: Edit these values once; do not copy them into callers.
 */
export const jobPolicy = Object.freeze({
  concurrency: 2,
  maxAttempts: 3,
  backoffMs: 2_000,
  lockMs: 60_000,
  pollMs: 500,
  retentionMs: 3_600_000,
});
