/**
 * Initialize optional error reporting.
 *
 * Takes: Validated deployment settings.
 * Returns: Whether server error reporting is enabled.
 * Expected: Do not send request bodies or account contact details in reports.
 */
// Sentry for unexpected server errors. Off without SENTRY_DSN. Requests are scrubbed before sending:
// no headers, cookies, query strings or bodies; the user is reduced to an id.
import * as Sentry from "@sentry/node";
import type { Settings } from "../config.js";

export function initSentry(settings: Settings): boolean {
  if (!settings.sentryDsn) {
    return false;
  }
  Sentry.init({
    dsn: settings.sentryDsn,
    environment: settings.env,
    tracesSampleRate: 0,
    beforeSend(event) {
      if (event.request) {
        event.request = { method: event.request.method, url: event.request.url?.split("?")[0] };
      }
      if (event.user) {
        event.user = event.user.id ? { id: event.user.id } : undefined;
      }
      delete event.extra;
      return event;
    },
    beforeBreadcrumb: (breadcrumb) =>
      breadcrumb.category === "http" || breadcrumb.category === "console" ? null : breadcrumb,
  });
  return true;
}
