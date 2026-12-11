// Google Sheets import. OAuth (drive.file scope) and the Sheets API, server-side only.
//
// Tokens and import jobs live in this process's memory, keyed by an httpOnly
// session cookie. Nothing here is written to Mongo, disk or logs, and the
// browser never sees a token. A server restart simply means "sign in again".
//
//   GET  /api/google/status    { configured, connected }
//   GET  /api/google/start     redirects to Google consent (opened in a popup)
//   GET  /api/google/callback  exchanges the code, tells the opener via BroadcastChannel
//   POST /api/imports          multipart file + source + expectedRows + requestKey [+ overrides]
import express from "express";
import multer from "multer";
import { createHash, randomUUID } from "node:crypto";
import { AppError, exportRows, LIMITS, parseOverrides, readRecords, type ColumnOverride } from "../core/src/index.js";
import { parseOperations, replay, type Operation } from "../core/src/operations.js";
import type { AppConfig } from "../../shared/app.config.js";
import { appConfig } from "../../shared/app.config.js";

export const SCOPE = "https://www.googleapis.com/auth/drive.file";

export type GoogleConfig = {
  clientId: string;
  clientSecret: string;
  redirectUri: string;
  authUrl: string;
  tokenUrl: string;
  sheetsUrl: string;
  fetch?: typeof fetch; // tests inject a stub
};

/** Reads GOOGLE_* env vars. Returns null (feature off) unless all three are set. */
export function googleConfigFromEnv(env: NodeJS.ProcessEnv, port: number): GoogleConfig | null {
  const { GOOGLE_CLIENT_ID: clientId, GOOGLE_CLIENT_SECRET: clientSecret } = env;
  if (!clientId || !clientSecret) return null;
  // Test-only: point every Google endpoint at a local stub server.
  const stub = env.GOOGLE_TEST_STUB_ORIGIN;
  if (stub && !/^http:\/\/127\.0\.0\.1:\d+$/.test(stub))
    throw new Error("Invalid environment: GOOGLE_TEST_STUB_ORIGIN must be http://127.0.0.1:<port>.");
  return {
    clientId,
    clientSecret,
    redirectUri: env.GOOGLE_REDIRECT_URI ?? `http://127.0.0.1:${port}${appConfig.apiRoutes.googleCallback}`,
    authUrl: stub ? `${stub}/auth` : "https://accounts.google.com/o/oauth2/v2/auth",
    tokenUrl: stub ? `${stub}/token` : "https://oauth2.googleapis.com/token",
    sheetsUrl: stub ? `${stub}/sheets` : "https://sheets.googleapis.com",
  };
}

type Job = {
  source: Source;
  rows: number;
  /** Column settings the import was confirmed with; the same key may not switch them. */
  settings: string;
  datasetHash: string;
  busy: boolean;
  spreadsheetId?: string;
  spreadsheetUrl?: string;
  written: boolean;
};
type Session = {
  state?: string;
  token?: string;
  expiresAt?: number;
  jobs: Map<string, Job>;
  touched: number;
};
type Source = "cleaned" | "original";

const COOKIE = "preflight_sid";
const SESSION_TTL = appConfig.googleSession.idleRetentionMs;

const importUpload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: LIMITS.bytes, files: 1, fields: 6, parts: 7, fieldNameSize: 100, fieldSize: appConfig.csv.maxSettingsBytes },
}).single("file");

export function googleRoutes(config: GoogleConfig | null, settings: AppConfig = appConfig) {
  const router = express.Router();
  // ponytail: in-memory sessions for one private local instance; a shared store if this ever runs multi-process.
  const sessions = new Map<string, Session>();
  const call = config?.fetch ?? fetch;

  function session(req: express.Request, res: express.Response, create: boolean): Session | undefined {
    const now = Date.now();
    for (const [id, s] of sessions) if (now - s.touched > SESSION_TTL) sessions.delete(id);
    const id = /(?:^|;\s*)preflight_sid=([\w-]+)/.exec(req.headers.cookie ?? "")?.[1];
    let s = id ? sessions.get(id) : undefined;
    if (!s && create) {
      const newId = randomUUID();
      s = { jobs: new Map(), touched: now };
      sessions.set(newId, s);
      res.cookie(COOKIE, newId, { httpOnly: true, sameSite: "lax", path: "/api" });
    }
    if (s) s.touched = now;
    return s;
  }
  const connected = (s?: Session) => !!s?.token && (s.expiresAt ?? 0) > Date.now() + 60_000;

  router.get(settings.apiRoutes.googleStatus.replace(/^\/api/, ""), (req, res) => {
    res.json({ configured: !!config, connected: !!config && connected(session(req, res, false)) });
  });

  router.get(settings.apiRoutes.googleStart.replace(/^\/api/, ""), (req, res) => {
    if (!config) throw new AppError(503, "GOOGLE_NOT_CONFIGURED", "Google Sheets import is not set up on this server.");
    const s = session(req, res, true)!;
    s.state = randomUUID();
    const url = new URL(config.authUrl);
    url.search = new URLSearchParams({
      client_id: config.clientId,
      redirect_uri: config.redirectUri,
      response_type: "code",
      scope: SCOPE,
      state: s.state,
      access_type: "online",
      prompt: "consent",
    }).toString();
    res.redirect(302, url.toString());
  });

  router.get(settings.apiRoutes.googleCallback.replace(/^\/api/, ""), async (req, res) => {
    const s = session(req, res, false);
    const { code, state, error } = req.query;
    let outcome: "connected" | "canceled" | "failed" = "failed";
    if (config && s?.state && state === s.state) {
      s.state = undefined;
      if (error === "access_denied") outcome = "canceled";
      else if (typeof code === "string") {
        try {
          const token = await exchangeCode(code);
          s.token = token.access_token;
          s.expiresAt = Date.now() + token.expires_in * 1000;
          outcome = "connected";
        } catch {
          outcome = "failed";
        }
      }
    } else if (error === "access_denied") outcome = "canceled";
    // The outcome is one of three fixed words; nothing from the request is echoed.
    res
      .type("html")
      .send(
        `<!doctype html><meta charset="utf-8"><title>Google sign-in</title><p>You can close this window.</p>` +
          `<script>new BroadcastChannel("preflight-google").postMessage(${JSON.stringify(outcome)});window.close();</script>`,
      );
  });

  router.post(settings.apiRoutes.imports.replace(/^\/api/, ""), (req, res, next) =>
    importUpload(req, res, (error: unknown) =>
      error
        ? next(new AppError(error instanceof multer.MulterError && error.code === "LIMIT_FILE_SIZE" ? 413 : 400, "IMPORT_UPLOAD", "Send one CSV file with source, expectedRows and requestKey."))
        : next(),
    ),
  );
  router.post(settings.apiRoutes.imports.replace(/^\/api/, ""), async (req, res) => {
    if (!config) throw new AppError(503, "GOOGLE_NOT_CONFIGURED", "Google Sheets import is not set up on this server. Download the selected CSV instead.");
    const { source, expectedRows, requestKey, datasetHash } = req.body ?? {};
    if (!req.file || (source !== "cleaned" && source !== "original") || !/^\d+$/.test(expectedRows ?? "") || !/^[\w-]{8,64}$/.test(requestKey ?? ""))
      throw new AppError(400, "IMPORT_REQUEST", "Send one CSV file with source, expectedRows and requestKey.");
    const s = session(req, res, false);
    if (!s || !connected(s)) throw new AppError(401, "GOOGLE_AUTH_REQUIRED", "Connect your Google account to continue.");

    const overrides = parseOverrides(req.body.overrides);
    const operations = source === "cleaned" ? parseOperations(req.body.operations) : [];
    const settings = JSON.stringify([overrides, operations]);
    const values = dataset(req.file.buffer, source, overrides, operations);
    const hash = createHash("sha256").update(JSON.stringify(values), "utf8").digest("hex");
    if (datasetHash !== undefined && datasetHash !== hash)
      throw new AppError(409, "DATASET_CHANGED", "The rows or columns changed after the preview. Recheck before importing.");
    // The user confirmed an exact count; refuse anything else rather than import a different file.
    if (values.length - 1 !== Number(expectedRows))
      throw new AppError(409, "ROWS_CHANGED", "The file no longer matches the checked upload. Re-upload it and run the check again.");

    let job = s.jobs.get(requestKey);
    if (job && (job.source !== source || job.rows !== values.length - 1 || job.settings !== settings || job.datasetHash !== hash))
      throw new AppError(409, "IMPORT_KEY_REUSED", "This import was started for a different source. Start a new import.");
    if (job?.busy) throw new AppError(409, "IMPORT_IN_PROGRESS", "This import is already running.");
    if (job?.written) return res.status(200).json(done(job));
    if (!job) s.jobs.set(requestKey, (job = { source, rows: values.length - 1, settings, datasetHash: hash, busy: false, written: false }));

    job.busy = true;
    try {
      if (!job.spreadsheetId) {
        try {
          const created = await createSpreadsheet(s, source, values);
          job.spreadsheetId = created.spreadsheetId;
          job.spreadsheetUrl = created.spreadsheetUrl;
        } catch (e) {
          s.jobs.delete(requestKey); // nothing was created that we know of; a retry may create
          throw googleError(e, s, "GOOGLE_CREATE_FAILED", "Google did not create the spreadsheet. Nothing was imported. Check your Google Drive, then try again.");
        }
      }
      // A values update is idempotent (same range, same values), so one immediate retry is safe.
      let lastError: unknown;
      for (let attempt = 0; attempt < 2 && !job.written; attempt++) {
        try {
          await writeValues(s, job.spreadsheetId!, values);
          job.written = true;
        } catch (e) {
          lastError = e;
          if (e instanceof GoogleHttpError && e.status === 401) break;
        }
      }
      if (!job.written)
        throw googleError(lastError, s, "GOOGLE_WRITE_FAILED", "A new spreadsheet was created, but its rows were not written. Retry to write them into the same spreadsheet.", { spreadsheetCreated: true });
      res.status(201).json(done(job));
    } finally {
      job.busy = false;
    }
  });

  function done(job: Job) {
    return { spreadsheetUrl: job.spreadsheetUrl, rows: job.rows, source: job.source };
  }

  async function exchangeCode(code: string): Promise<{ access_token: string; expires_in: number }> {
    const response = await call(config!.tokenUrl, {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        code,
        client_id: config!.clientId,
        client_secret: config!.clientSecret,
        redirect_uri: config!.redirectUri,
        grant_type: "authorization_code",
      }),
    });
    const body = await response.json();
    if (!response.ok || typeof body.access_token !== "string" || !String(body.scope ?? "").split(" ").includes(SCOPE))
      throw new Error("Token exchange failed");
    return { access_token: body.access_token, expires_in: Number(body.expires_in) || 3600 };
  }

  async function sheets(s: Session, path: string, method: string, body: unknown) {
    const response = await call(config!.sheetsUrl + path, {
      method,
      headers: { Authorization: `Bearer ${s.token}`, "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
    if (!response.ok) throw new GoogleHttpError(response.status);
    return response.json();
  }

  async function createSpreadsheet(s: Session, source: Source, values: string[][]) {
    const columns = Math.max(1, ...values.map((row) => row.length));
    const stamp = new Date().toISOString().slice(0, 16).replace("T", " ");
    const body = await sheets(s, "/v4/spreadsheets", "POST", {
      properties: { title: `CSV Preflight ${source === "cleaned" ? "cleaned" : "original"} import ${stamp}` },
      // The grid must fit every row: values.update does not grow the sheet.
      sheets: [{ properties: { title: "Data", gridProperties: { rowCount: values.length, columnCount: columns } } }],
    });
    if (typeof body.spreadsheetId !== "string") throw new Error("No spreadsheet ID");
    return { spreadsheetId: body.spreadsheetId as string, spreadsheetUrl: String(body.spreadsheetUrl ?? `https://docs.google.com/spreadsheets/d/${body.spreadsheetId}/edit`) };
  }

  async function writeValues(s: Session, id: string, values: string[][]) {
    // RAW: Google stores each string as typed. "00123" stays text, "=1+1" is not a formula.
    const body = await sheets(s, `/v4/spreadsheets/${encodeURIComponent(id)}/values/Data!A1?valueInputOption=RAW`, "PUT", {
      range: "Data!A1",
      majorDimension: "ROWS",
      values,
    });
    // Rows made only of empty strings may not count as "updated", so accept a count in that range.
    const nonBlank = values.filter((row) => row.some((cell) => cell !== "")).length;
    if (!(body.updatedRows >= nonBlank && body.updatedRows <= values.length)) throw new Error("Partial write");
  }
  // ponytail: one values.update request (≤ 1 MiB of CSV); chunk it if limits ever grow past the Sheets request size.

  function googleError(e: unknown, s: Session, code: string, message: string, details?: object) {
    if (e instanceof GoogleHttpError && e.status === 401) {
      s.token = undefined;
      return new AppError(401, "GOOGLE_AUTH_REQUIRED", "Your Google sign-in expired. Connect again to continue.", details);
    }
    return new AppError(502, code, message, details);
  }

  return router;
}

/** Rows to send: the cleaned export dataset, or every parsed record of the original file. */
function dataset(bytes: Uint8Array, source: Source, overrides: ColumnOverride[], operations: Operation[]): string[][] {
  if (source === "original") {
    try {
      return readRecords(bytes);
    } catch (e) {
      if (e instanceof AppError)
        throw new AppError(e.status, "ORIGINAL_UNAVAILABLE", `Direct import is unavailable: ${e.message} Download the original file instead.`);
      throw e;
    }
  }
  const result = replay(bytes, overrides, operations);
  if (!result.exportStatus.allowed)
    throw new AppError(422, "CLEANED_UNAVAILABLE", "The cleaned CSV is unavailable for this file.");
  return exportRows(result);
}

class GoogleHttpError extends Error {
  constructor(public status: number) {
    super(`Google API ${status}`);
  }
}
