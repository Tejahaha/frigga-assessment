/**
 * Account and session policy.
 *
 * Takes: No runtime input.
 * Returns: Frozen, browser-safe limits and timing defaults.
 * Expected: Keep these browser hints compatible with the server contract.
 */
export const authPolicy = Object.freeze({
  passwordMinLength: 10,
  passwordMaxLength: 200,
  accessTokenMs: 900_000,
  refreshTokenMs: 604_800_000,
  verifyTokenMs: 86_400_000,
  resetTokenMs: 1_800_000,
  oauthStateMs: 600_000,
  lockout: Object.freeze({ failures: 10, windowMs: 900_000, waitMs: 300_000 }), // wrong passwords per account
});
