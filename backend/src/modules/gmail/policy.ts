/**
 * Gmail send policy.
 *
 * Takes: No runtime input.
 * Returns: Frozen, browser-safe limits and timing defaults.
 * Expected: Edit these values once; do not copy them into callers.
 */
export const gmailPolicy = Object.freeze({
  subjectLength: 200,
  bodyLength: 8_000,
  composeUrlLength: 1_800,
  timeoutMs: 10_000,
});
