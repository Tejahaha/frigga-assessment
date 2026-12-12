/**
 * Own the public API paths used by the server and browser.
 *
 * Takes: No runtime input.
 * Returns: A frozen apiRoutes map.
 * Expected: Use these paths for requests, route registration and OAuth callbacks.
 */
export const apiRoutes = Object.freeze({
  health: "/health",
  ready: "/ready",
  clientConfig: "/api/v1/client-config",
  signup: "/api/v1/auth/signup",
  login: "/api/v1/auth/login",
  refresh: "/api/v1/auth/refresh",
  logout: "/api/v1/auth/logout",
  logoutAll: "/api/v1/auth/logout-all",
  me: "/api/v1/auth/me",
  verifyEmail: "/api/v1/auth/verify-email",
  resendVerification: "/api/v1/auth/resend-verification",
  forgotPassword: "/api/v1/auth/forgot-password",
  resetPassword: "/api/v1/auth/reset-password",
  changePassword: "/api/v1/auth/change-password",
  deleteAccount: "/api/v1/auth/delete-account",
  googleLogin: "/api/v1/auth/google",
  googleLoginCallback: "/api/v1/auth/google/callback",
  checks: "/api/v1/checks",
  checksPreview: "/api/v1/checks/preview",
  checksEvaluate: "/api/v1/checks/evaluate",
  jobs: "/api/v1/jobs",
  googleStatus: "/api/v1/google/status",
  googleAuthorize: "/api/v1/google/authorize",
  googleCallback: "/api/v1/google/callback",
  googleDisconnect: "/api/v1/google/disconnect",
  imports: "/api/v1/imports",
  gmailStatus: "/api/v1/gmail/status",
  gmailAuthorize: "/api/v1/gmail/authorize",
  gmailCallback: "/api/v1/gmail/callback",
  gmailSend: "/api/v1/gmail/send",
  gmailDisconnect: "/api/v1/gmail/disconnect",
});
