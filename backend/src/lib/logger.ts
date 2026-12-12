/**
 * Create the logger and safe database-error summaries.
 *
 * Takes: Settings and an optional log destination, or an error to summarize.
 * Returns: A configured logger or a short error description.
 * Expected: Redact known credential, contact and CSV-value fields.
 */
// One pino logger. JSON in production; pino-pretty in development only.
// Redaction is by path: credentials, contact details and any field that could hold CSV values or email bodies.
import pino, { type DestinationStream, type Logger } from "pino";
import type { Settings } from "../config.js";

export const REDACT = [
  "req.headers.authorization",
  "req.headers.cookie",
  'res.headers["set-cookie"]',
  "*.password",
  "*.currentPassword",
  "*.newPassword",
  "*.token",
  "*.accessToken",
  "*.refreshToken",
  "*.access_token",
  "*.refresh_token",
  "*.id_token",
  "*.secret",
  "*.clientSecret",
  "*.email",
  "*.to",
  "*.sender",
  "*.phone",
  "*.subject",
  "*.body",
  "*.cells",
  "*.rows",
  "*.values",
];

export function createLogger(
  settings: Pick<Settings, "env" | "logLevel">,
  destination?: DestinationStream,
): Logger {
  const options: pino.LoggerOptions = {
    level: settings.env === "test" && !destination ? "silent" : settings.logLevel,
    redact: { paths: REDACT, censor: "[redacted]" },
    base: undefined,
    timestamp: pino.stdTimeFunctions.isoTime,
    formatters: { level: (label) => ({ level: label }) },
  };
  if (destination) {
    return pino(options, destination);
  }
  if (settings.env === "development") {
    return pino({
      ...options,
      transport: {
        target: "pino-pretty",
        options: { translateTime: "SYS:HH:MM:ss", ignore: "pid,hostname" },
      },
    });
  }
  return pino(options);
}

export type { Logger };
/** Driver errors carry the whole cluster topology; name and message are enough to act on. */
export const brief = (error: unknown) => ({
  name: (error as Error)?.name,
  message: String((error as Error)?.message).slice(0, 300),
});
