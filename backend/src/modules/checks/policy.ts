/**
 * CSV check and history policy.
 *
 * Takes: No runtime input.
 * Returns: Frozen, browser-safe limits and timing defaults.
 * Expected: Edit these values once; do not copy them into callers.
 */
export const historyPolicy = Object.freeze({ pageSize: 20, maximumPageSize: 50 });
