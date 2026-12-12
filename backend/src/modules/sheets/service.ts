/**
 * Prepare CSV rows and write them to a new Google Sheet.
 *
 * Takes: Account grant, selected original/cleaned source, bytes and working-copy changes.
 * Returns: A queued import or a handler result with spreadsheet information.
 * Expected: Use RAW values; retry with the same stored spreadsheet id.
 */
import { gmailPolicy } from "../gmail/policy.js";
// Google Sheets import (drive.file scope). The request is checked now; the spreadsheet is written by a job.
// A job keeps the spreadsheet id as progress, so a retry writes into the same spreadsheet instead of a new one.
import { createHash } from "node:crypto";
import type { Settings } from "../../config.js";
import { AppError, exportRows, readRecords, type ColumnOverride } from "../../../core/src/index.js";
import { parseOverrides } from "../../../core/src/columns.js";
import { parseOperations, replay, type Operation } from "../../../core/src/operations.js";
import { AuthError, ConflictError, UnavailableError } from "../../lib/errors.js";
import type { Connections, SheetsGrant } from "../../lib/connections.js";
import type { JobRepository } from "../jobs/repository.js";
import type { JobHandler } from "../jobs/worker.js";

export const SHEETS_SCOPE = "https://www.googleapis.com/auth/drive.file";

type Source = "cleaned" | "original";

type ImportPayload = {
  source: Source;
  values: string[][];
};

class GoogleHttpError extends Error {
  constructor(public status: number) {
    super(`Google API ${status}`);
  }
}

/** Rows to send: the cleaned export dataset, or every parsed record of the original file. */
export function dataset(
  bytes: Uint8Array,
  source: Source,
  overrides: ColumnOverride[],
  operations: Operation[],
): string[][] {
  if (source === "original") {
    try {
      return readRecords(bytes);
    } catch (e) {
      if (e instanceof AppError) {
        throw new AppError(
          e.status,
          "ORIGINAL_UNAVAILABLE",
          `Direct import is unavailable: ${e.message} Download the original file instead.`,
        );
      }
      throw e;
    }
  }
  const result = replay(bytes, overrides, operations);
  if (!result.exportStatus.allowed) {
    throw new AppError(422, "CLEANED_UNAVAILABLE", "The cleaned CSV is unavailable for this file.");
  }
  return exportRows(result);
}

export function sheetsService(settings: Settings, grants: Connections, jobs: JobRepository) {
  const notConfigured = () =>
    new UnavailableError(
      "Google Sheets import is not set up on this server. Download the selected CSV instead.",
      "GOOGLE_NOT_CONFIGURED",
    );
  const connected = (grant: SheetsGrant | null) => !!grant && grant.expiresAt > Date.now() + 60000;
  async function sheets(token: string, path: string, method: string, body: unknown) {
    const response = await settings.fetch(settings.google.sheetsUrl + path, {
      method,
      redirect: "error",
      signal: AbortSignal.timeout(gmailPolicy.timeoutMs),
      headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
    if (!response.ok) {
      throw new GoogleHttpError(response.status);
    }
    return response.json();
  }
  return {
    notConfigured,
    async status(userId: string) {
      return {
        configured: !!settings.sheets,
        connected: !!settings.sheets && connected(await grants.load<SheetsGrant>(userId, "sheets")),
      };
    },
    async saveToken(userId: string, tokens: Record<string, unknown>) {
      if (
        typeof tokens.access_token !== "string" ||
        !String(tokens.scope ?? "")
          .split(" ")
          .includes(SHEETS_SCOPE)
      ) {
        throw new Error("Token exchange failed");
      }
      await grants.save(userId, "sheets", {
        accessToken: tokens.access_token,
        expiresAt: Date.now() + (Number(tokens.expires_in) || 3600) * 1000,
      } satisfies SheetsGrant);
    },
    disconnect: (userId: string) => grants.remove(userId, "sheets"),
    /** Checks everything that can be checked without Google, then queues the write. */
    async queue(
      userId: string,
      bytes: Buffer,
      fields: {
        source: Source;
        expectedRows: string;
        datasetHash?: string;
        overrides?: string;
        operations?: string;
      },
      jobId: string,
    ) {
      if (!settings.sheets) {
        throw notConfigured();
      }
      if (!connected(await grants.load<SheetsGrant>(userId, "sheets"))) {
        throw new AuthError("Connect your Google account to continue.", "GOOGLE_AUTH_REQUIRED");
      }
      const overrides = parseOverrides(fields.overrides);
      const operations = fields.source === "cleaned" ? parseOperations(fields.operations) : [];
      const values = dataset(bytes, fields.source, overrides, operations);
      const hash = createHash("sha256").update(JSON.stringify(values), "utf8").digest("hex");
      if (fields.datasetHash !== undefined && fields.datasetHash !== hash) {
        throw new ConflictError(
          "The rows or columns changed after the preview. Recheck before importing.",
          "DATASET_CHANGED",
        );
      }
      // The user confirmed an exact count; refuse anything else rather than import a different file.
      if (values.length - 1 !== Number(fields.expectedRows)) {
        throw new ConflictError(
          "The file no longer matches the checked upload. Re-upload it and run the check again.",
          "ROWS_CHANGED",
        );
      }
      return jobs.create(
        userId,
        "sheets_import",
        { source: fields.source, values } satisfies ImportPayload,
        jobId as never,
      );
    },
    handler: {
      async run({ job, payload, saveProgress }) {
        const { source, values } = payload as ImportPayload;
        const userId = String(job.userId);
        const grant = await grants.load<SheetsGrant>(userId, "sheets");
        const progress = {
          ...(job.progress as {
            spreadsheetId?: string;
            spreadsheetUrl?: string;
          } | null),
        };
        const authLost = async () => {
          await grants.remove(userId, "sheets");
          return new AuthError(
            "Your Google sign-in expired. Connect again, then retry the import.",
            "GOOGLE_AUTH_REQUIRED",
            progress.spreadsheetId ? { spreadsheetCreated: true } : undefined,
          );
        };
        if (!connected(grant)) {
          throw await authLost();
        }
        if (!progress.spreadsheetId) {
          try {
            const columns = Math.max(1, ...values.map((row) => row.length));
            const stamp = new Date().toISOString().slice(0, 16).replace("T", " ");
            const body = await sheets(grant!.accessToken, "/v4/spreadsheets", "POST", {
              properties: { title: `AnyCSV ${source} import ${stamp}` },
              // The grid must fit every row: values.update does not grow the sheet.
              sheets: [
                {
                  properties: {
                    title: "Data",
                    gridProperties: { rowCount: values.length, columnCount: columns },
                  },
                },
              ],
            });
            if (typeof body.spreadsheetId !== "string") {
              throw new Error("No spreadsheet ID");
            }
            progress.spreadsheetId = body.spreadsheetId;
            progress.spreadsheetUrl = String(
              body.spreadsheetUrl ??
                `https://docs.google.com/spreadsheets/d/${body.spreadsheetId}/edit`,
            );
            await saveProgress(progress);
          } catch (e) {
            if (e instanceof GoogleHttpError && e.status === 401) {
              throw await authLost();
            }
            throw new AppError(
              502,
              "GOOGLE_CREATE_FAILED",
              "Google did not create the spreadsheet. Nothing was imported. Check your Google Drive, then try again.",
            );
          }
        }
        // A values update is idempotent (same range, same values): the job's own retries re-run it safely.
        try {
          // RAW: Google stores each string as typed. "00123" stays text, "=1+1" is not a formula.
          const body = await sheets(
            grant!.accessToken,
            `/v4/spreadsheets/${encodeURIComponent(progress.spreadsheetId!)}/values/Data!A1?valueInputOption=RAW`,
            "PUT",
            { range: "Data!A1", majorDimension: "ROWS", values },
          );
          // Rows made only of empty strings may not count as "updated", so accept a count in that range.
          const nonBlank = values.filter((row) => row.some((cell) => cell !== "")).length;
          if (!(body.updatedRows >= nonBlank && body.updatedRows <= values.length)) {
            throw new Error("Partial write");
          }
          return { spreadsheetUrl: progress.spreadsheetUrl, rows: values.length - 1, source };
        } catch (e) {
          if (e instanceof GoogleHttpError && e.status === 401) {
            throw await authLost();
          }
          throw new AppError(
            502,
            "GOOGLE_WRITE_FAILED",
            "A new spreadsheet was created, but its rows were not written. Retry to write them into the same spreadsheet.",
            { spreadsheetCreated: true },
          );
        }
      },
    } satisfies JobHandler,
  };
}

export type SheetsService = ReturnType<typeof sheetsService>;
