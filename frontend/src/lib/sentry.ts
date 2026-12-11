// Frontend Sentry, only when the server's client config names a DSN. Events carry no request
// bodies, URLs with query strings, or user details beyond the server's requestId tag.
import { appConfig } from "../../../shared/app.config.js";
import { apiRequest, serverErrors } from "../api/client.js";

export async function initSentry() {
  const config = await apiRequest<{ sentryDsn: string | null; environment: string }>(appConfig.apiRoutes.clientConfig).catch(() => null);
  if (!config?.sentryDsn) return;
  const Sentry = await import("@sentry/react");
  Sentry.init({
    dsn: config.sentryDsn,
    environment: config.environment,
    tracesSampleRate: 0,
    beforeSend(event) {
      if (event.request) event.request = { url: event.request.url?.split("?")[0] };
      delete event.user;
      return event;
    },
    beforeBreadcrumb: (crumb) => (["fetch", "xhr", "ui.input", "console"].includes(crumb.category ?? "") ? null : crumb),
  });
  serverErrors.report = (error) => Sentry.captureMessage(`API ${error.status} ${error.code ?? ""}`, { tags: { requestId: error.requestId } });
}
