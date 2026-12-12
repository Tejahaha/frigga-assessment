/**
 * Attach request metadata and enforce browser HTTP protections.
 *
 * Takes: Settings/logger, then each HTTP request and response.
 * Returns: Request ids, logs, security headers, CORS and origin decisions.
 * Expected: Only the configured frontend origin may perform state-changing requests.
 */
// Request plumbing in spec order: request id -> pino-http -> helmet -> CORS -> Origin check.
import { randomBytes, randomUUID } from "node:crypto";
import type express from "express";
import helmet from "helmet";
import { pinoHttp } from "pino-http";
import type { Settings } from "../config.js";
import type { Logger } from "../lib/logger.js";
import { ForbiddenError } from "../lib/errors.js";

export function requestId(): express.RequestHandler {
  return (req, res, next) => {
    const id = randomUUID();
    res.locals.requestId = id;
    res.locals.cspNonce = randomBytes(16).toString("base64");
    res.set("X-Request-Id", id);
    res.set("Cache-Control", "no-store");
    next();
  };
}

/** One line per request: requestId, route, status, duration, userId. Never the body, query string or headers. */
export function httpLogger(logger: Logger): express.RequestHandler {
  return pinoHttp({
    logger,
    genReqId: (_req, res) => (res as express.Response).locals.requestId,
    customProps: (req, res) => ({
      requestId: (res as express.Response).locals.requestId,
      route: (req as express.Request).route?.path
        ? `${(req as express.Request).baseUrl}${(req as express.Request).route.path}`
        : "unmatched",
      userId: (res as express.Response).locals.user?.id,
    }),
    serializers: {
      req: (req) => ({ method: req.method, path: String(req.url).split("?")[0] }),
      res: (res) => ({ statusCode: res.statusCode }),
    },
    customLogLevel: (_req, res, error) =>
      error || res.statusCode >= 500 ? "error" : res.statusCode >= 400 ? "warn" : "info",
    customSuccessMessage: () => "request completed",
    customErrorMessage: () => "request failed",
    customAttributeKeys: { responseTime: "durationMs" },
    quietReqLogger: true,
  }) as unknown as express.RequestHandler;
}

export function securityHeaders(settings: Settings): express.RequestHandler {
  const sentry = [settings.sentryDsn, settings.sentryFrontendDsn]
    .filter(Boolean)
    .map((dsn) => new URL(dsn!).origin);
  return helmet({
    contentSecurityPolicy: {
      useDefaults: false,
      directives: {
        defaultSrc: ["'self'"],
        scriptSrc: [
          "'self'",
          (_req, res) => `'nonce-${(res as express.Response).locals.cspNonce}'`,
        ],
        // React and motion set style attributes; no stylesheet is injected from elsewhere.
        styleSrc: ["'self'", "'unsafe-inline'"],
        imgSrc: ["'self'", "data:", "blob:"],
        fontSrc: ["'self'", "data:"],
        connectSrc: ["'self'", ...sentry],
        objectSrc: ["'none'"],
        baseUri: ["'self'"],
        formAction: ["'self'"],
        frameAncestors: ["'none'"],
        ...(settings.env === "production" ? { upgradeInsecureRequests: [] } : {}),
      },
    },
    // OAuth popups must keep their opener only within this origin.
    crossOriginOpenerPolicy: { policy: "same-origin-allow-popups" },
    strictTransportSecurity: settings.env === "production",
  });
}

/** CORS for the one configured frontend origin, with credentials (the refresh cookie). */
export function cors(settings: Settings): express.RequestHandler {
  return (req, res, next) => {
    const origin = req.get("origin");
    res.vary("Origin");
    if (origin === settings.frontendOrigin) {
      res.set("Access-Control-Allow-Origin", origin);
      res.set("Access-Control-Allow-Credentials", "true");
      res.set("Access-Control-Expose-Headers", "X-Request-Id, Retry-After");
      if (req.method === "OPTIONS") {
        res.set("Access-Control-Allow-Methods", "GET, POST, DELETE");
        res.set("Access-Control-Allow-Headers", "Authorization, Content-Type, Idempotency-Key");
        res.set("Access-Control-Max-Age", "600");
        return void res.sendStatus(204);
      }
    }
    next();
  };
}

/** CSRF defence with the SameSite=Strict cookie: state-changing requests must come from the frontend origin. */
export function originCheck(settings: Settings, logger: Logger): express.RequestHandler {
  return (req, res, next) => {
    if (["GET", "HEAD", "OPTIONS"].includes(req.method)) {
      return next();
    }
    let origin = req.get("origin");
    if (!origin) {
      try {
        origin = new URL(req.get("referer") ?? "").origin;
      } catch {
        origin = undefined;
      }
    }
    if (origin === settings.frontendOrigin) {
      return next();
    }
    logger.warn(
      { event: "origin_rejected", requestId: res.locals.requestId, path: req.path },
      "origin rejected",
    );
    next(new ForbiddenError("This action must start in AnyCSV.", "ORIGIN"));
  };
}
