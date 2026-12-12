/**
 * Gmail send policy.
 *
 * Takes: No runtime input.
 * Returns: Frozen, browser-safe limits and timing defaults.
 * Expected: Keep these browser hints compatible with the server contract.
 */
export const gmailPolicy = Object.freeze({
  subjectLength: 200,
  bodyLength: 8_000,
  composeUrlLength: 1_800,
  timeoutMs: 10_000,
});
