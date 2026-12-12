/**
 * CSV check and history policy.
 *
 * Takes: No runtime input.
 * Returns: Frozen, browser-safe limits and timing defaults.
 * Expected: Keep these browser hints compatible with the server contract.
 */
export const historyPolicy = Object.freeze({ pageSize: 20, maximumPageSize: 50 });
