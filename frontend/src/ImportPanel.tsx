// Final step on the results page: pick ONE source, then import it to a new
// Google Sheet or download it. Both actions always use the selected source.
//
// The panel is keyed by run in Checker, so every new upload remounts it and the
// selection resets to Cleaned (or to nothing, when Cleaned is unavailable).
// Google tokens stay on the server; this component only sees "connected: yes/no".
import { useEffect, useRef, useState } from "react";
import { Button } from "./components/arc/button/button.js";
import { countUnsafeCells, exportCSV } from "../../backend/core/src/export.js";
import type { CheckResult, ColumnOverride } from "../../backend/core/src/index.js";
import { download } from "./download.js";
import { ApiError } from "./api/client.js";
import { getGoogleStatus, importToSheets } from "./features/import/api.js";
import { appConfig } from "../../shared/app.config.js";

/** One checked (or rejected-as-a-whole) upload. `original` holds the exact uploaded bytes. */
export type Run = {
  version: number;
  /** Bumped by every recheck, so the choice and import key reset with the new rows. */
  revision?: number;
  overrides?: ColumnOverride[];
  name: string;
  original: Blob;
  result?: CheckResult;
  failure?: string; // whole-file problem: the check could not produce row results
};

type Source = "cleaned" | "original";
type Status =
  | { kind: "idle" }
  | { kind: "connecting" }
  | { kind: "importing" }
  | { kind: "done"; url: string; rows: number }
  | { kind: "canceled" }
  | { kind: "error"; message: string; retry: boolean };

export const PENDING_CONSENT = "preflight-google-consent-pending";
const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`;

export default function ImportPanel({ run, locked = false, onBusyChange }: {
  run: Run;
  /** A recheck is replacing these rows: no action may start on them. */
  locked?: boolean;
  onBusyChange?: (busy: boolean) => void;
}) {
  const result = run.result;
  const cleanedProblem = !result
    ? `The file could not be checked: ${run.failure}`
    : result.counts.passed === 0
      ? "No rows passed the checks, so there is nothing to clean."
      : !result.exportStatus.allowed
        ? "Some passing cells could run as spreadsheet formulas (listed above), so the cleaned CSV is blocked."
        : "";
  const [source, setSource] = useState<Source | null>(cleanedProblem ? null : "cleaned");
  const [google, setGoogle] = useState<{ configured: boolean; connected: boolean } | null>(null);
  const [status, setStatus] = useState<Status>({ kind: "idle" });
  const [confirming, setConfirming] = useState<"import" | "download" | null>(null);

  const dialog = useRef<HTMLDialogElement>(null);
  const pending = useRef(false); // blocks a second click before React re-renders
  const requestKey = useRef<string | null>(null); // one key per import; a retry reuses it
  const cancelConsent = useRef<(() => void) | null>(null);
  const mounted = useRef(true);

  useEffect(() => {
    mounted.current = true;
    getGoogleStatus()
      .then((body) => mounted.current && setGoogle(body))
      .catch(() => mounted.current && setGoogle({ configured: false, connected: false }));
    return () => {
      mounted.current = false;
      cancelConsent.current?.();
    };
  }, []);

  useEffect(() => {
    if (confirming) dialog.current?.showModal();
    else dialog.current?.close();
  }, [confirming]);

  const total = result?.counts.total ?? 0;
  const passed = result?.counts.passed ?? 0;
  const flagged = result?.counts.rejected ?? 0;
  const rows = source === "cleaned" ? passed : total;
  const unsafeCells = result ? countUnsafeCells([{ cells: result.headers }, ...result.passing, ...result.rejected]) : 0;
  const busy = status.kind === "connecting" || status.kind === "importing";
  useEffect(() => {
    onBusyChange?.(busy);
    return () => onBusyChange?.(false);
  }, [busy, onBusyChange]);
  const importProblem = !result
    ? `Direct import is unavailable: ${run.failure} You can still download the original file unchanged.`
    : google && !google.configured
      ? "Google Sheets import is not set up on this server. Download the selected CSV instead."
      : "";

  function choose(next: Source) {
    setSource(next);
    requestKey.current = null; // a different source is a different import
    setStatus({ kind: "idle" });
  }

  function downloadSelected() {
    if (source === "cleaned" && result) download(exportCSV(result), "preflight-passing.csv");
    else if (source === "original") {
      if (unsafeCells > 0 || !result) setConfirming("download");
      else download(run.original, run.name);
    }
  }

  /** Must run inside the click handler: browsers only allow pop-ups opened by a user gesture. */
  function beginImport() {
    setConfirming(null);
    if (pending.current || !source || !result || !google?.configured) return;
    pending.current = true;
    let popup: Window | null = null;
    if (!google.connected) {
      popup = window.open(appConfig.apiRoutes.googleStart, "preflight-google", "popup,width=520,height=680");
      if (!popup) {
        pending.current = false;
        setStatus({ kind: "error", retry: false, message: "Your browser blocked the Google sign-in window. Allow pop-ups for this site, then import again." });
        return;
      }
    }
    void runImport(source, popup);
  }

  async function runImport(chosen: Source, popup: Window | null) {
    try {
      if (popup) {
        setStatus({ kind: "connecting" });
        sessionStorage.setItem(PENDING_CONSENT, "1"); // a flag only, never rows or tokens
        const outcome = await waitForConsent(popup);
        sessionStorage.removeItem(PENDING_CONSENT);
        // A new upload or Remove unmounts this panel: that run is gone, so send nothing.
        if (!mounted.current) return;
        if (outcome !== "connected") {
          setStatus(
            outcome === "canceled"
              ? { kind: "canceled" }
              : { kind: "error", retry: false, message: "Google sign-in did not complete. Nothing was imported." },
          );
          return;
        }
        setGoogle({ configured: true, connected: true });
      }
      setStatus({ kind: "importing" });
      requestKey.current ??= crypto.randomUUID();
      const form = new FormData();
      form.append("source", chosen);
      form.append("expectedRows", String(chosen === "cleaned" ? passed : total));
      form.append("requestKey", requestKey.current);
      if (run.overrides?.length) form.append("overrides", JSON.stringify(run.overrides));
      form.append("file", run.original, run.name);
      try {
        const body = await importToSheets(form);
        if (!mounted.current) return;
        setStatus({ kind: "done", url: String(body.spreadsheetUrl), rows: Number(body.rows) });
        return;
      } catch (error) {
        if (!mounted.current) return;
        if (error instanceof ApiError) {
          if (error.status === 401) setGoogle({ configured: true, connected: false });
          const created = !!error.details && "spreadsheetCreated" in error.details && error.details.spreadsheetCreated === true;
          if (!created && error.status !== 401) requestKey.current = null;
          setStatus({ kind: "error", retry: created || error.status === 401, message: error.message });
        } else {
          setStatus({ kind: "error", retry: true, message: "Connection failed, so the import outcome is unknown. Retry uses the same import and will not create a second spreadsheet." });
        }
        return;
      }
    } finally {
      pending.current = false;
    }
  }

  function waitForConsent(popup: Window): Promise<string> {
    return new Promise((resolve) => {
      // The callback page broadcasts on this channel; Google's pages may cut the opener link.
      const channel = new BroadcastChannel("preflight-google");
      const finish = (outcome: string) => {
        channel.close();
        cancelConsent.current = null;
        if (outcome === "canceled") popup.close();
        resolve(outcome);
      };
      channel.onmessage = (event) => finish(String(event.data));
      cancelConsent.current = () => finish("canceled");
    });
  }

  const sourceLabel = source === "cleaned" ? "Cleaned CSV (recommended)" : "Original CSV";

  return (
    <section className="import-step mt-2 mb-6 border-t border-app-border pt-6" aria-labelledby="import-title">
      <h3 id="import-title">Import or download</h3>
      <fieldset className="source-choice m-0 mb-4 grid min-w-0 gap-2 border-0 p-0" disabled={busy}>
        <legend>Which CSV?</legend>
        <label className="source-option flex cursor-pointer items-start gap-3 rounded-[12px] border border-app-border px-4 py-[14px] text-[length:var(--text-sm)]">
          <input
            type="radio"
            name="import-source"
            value="cleaned"
            checked={source === "cleaned"}
            disabled={!!cleanedProblem}
            onChange={() => choose("cleaned")}
          />
          <span>
            <strong>Cleaned CSV (recommended)</strong>
            <span>
              {cleanedProblem ? `Unavailable. ${cleanedProblem}` : `${plural(passed, "passing row")} · ${flagged} excluded.`}
            </span>
          </span>
        </label>
        <label className="source-option flex cursor-pointer items-start gap-3 rounded-[12px] border border-app-border px-4 py-[14px] text-[length:var(--text-sm)]">
          <input
            type="radio"
            name="import-source"
            value="original"
            checked={source === "original"}
            onChange={() => choose("original")}
          />
          <span>
            <strong>Original CSV</strong>
            <span>
              {result
                ? `Includes all ${plural(total, "row")}, including ${plural(flagged, "flagged row")}.`
                : "The file you uploaded, unchanged. It has not been checked."}
            </span>
          </span>
        </label>
      </fieldset>
      {cleanedProblem && !source && (
        <p className="notice">Cleaned CSV is unavailable. To continue with every row, select Original CSV yourself.</p>
      )}
      {source === "original" && (unsafeCells > 0 || !result) && (
        <p className="notice">
          {result ? `${plural(unsafeCells, "cell")} could run as spreadsheet formulas.` : "This file could not be checked."} The original is not
          sanitized; if you open it in a spreadsheet, import every column as text.
        </p>
      )}
      <div className="import-actions mb-4 flex flex-wrap gap-3">
        <Button
          variant="primary"
          onClick={() => setConfirming("import")}
          disabled={!source || !result || !google?.configured || busy || locked || status.kind === "done"}
        >
          {status.kind === "importing" ? "Importing…" : "Import to Google Sheets"}
        </Button>
        <Button variant="secondary" onClick={downloadSelected} disabled={!source || busy || locked}>
          Download selected CSV
        </Button>
      </div>
      {importProblem && <p className="muted">{importProblem}</p>}
      <p className="muted">
        Using Excel? Download the selected CSV, then in Excel choose Data → From Text/CSV.
      </p>
      <ImportStatus
        status={status}
        onCancel={() => cancelConsent.current?.()}
        onRetry={beginImport}
      />

      <dialog ref={dialog} className="confirm-dialog max-w-[min(480px,calc(100vw-32px))] rounded-[20px] border border-app-border bg-app-surface p-7 text-app-text shadow-[var(--inspection-shadow)]" onClose={() => setConfirming(null)} aria-labelledby="confirm-title">
        {confirming === "import" && (
          <>
            <h3 id="confirm-title">Create a new Google Sheet?</h3>
            <dl>
              <dt>Source</dt>
              <dd>{sourceLabel}</dd>
              <dt>Rows</dt>
              <dd>
                {plural(rows, "data row")} plus 1 header row
              </dd>
            </dl>
            {source === "original" && flagged > 0 && (
              <p className="warning">
                Includes {plural(flagged, "flagged row")} that failed the checks. They will be imported as they are.
              </p>
            )}
            <p>This creates a NEW spreadsheet in your Google Drive. No existing spreadsheet is changed or appended to.</p>
            <div className="import-actions mb-4 flex flex-wrap gap-3">
              <Button variant="secondary" onClick={() => setConfirming(null)}>
                Cancel
              </Button>
              <Button variant="primary" onClick={beginImport}>
                Create new Google Sheet
              </Button>
            </div>
          </>
        )}
        {confirming === "download" && (
          <>
            <h3 id="confirm-title">Download the unsanitized original?</h3>
            <p className="warning">
              {result
                ? `${plural(unsafeCells, "cell")} start with =, +, -, @ or a control character and could run as spreadsheet formulas.`
                : "This file could not be checked, so it may contain cells that run as spreadsheet formulas."}{" "}
              The original has not been sanitized. If you open it in a spreadsheet, import every column as text.
            </p>
            <div className="import-actions mb-4 flex flex-wrap gap-3">
              <Button variant="secondary" onClick={() => setConfirming(null)}>
                Cancel
              </Button>
              <Button
                variant="primary"
                onClick={() => {
                  setConfirming(null);
                  download(run.original, run.name);
                }}
              >
                Download original
              </Button>
            </div>
          </>
        )}
      </dialog>
    </section>
  );
}

function ImportStatus({ status, onCancel, onRetry }: { status: Status; onCancel: () => void; onRetry: () => void }) {
  if (status.kind === "idle") return null;
  if (status.kind === "error")
    return (
      <div className="error" role="alert">
        <p>{status.message}</p>
        {status.retry && (
          <Button variant="secondary" onClick={onRetry}>
            Retry import
          </Button>
        )}
      </div>
    );
  return (
    <div className="import-status mt-3 grid justify-items-start gap-2 text-[length:var(--text-sm)]" role="status" aria-live="polite">
      {status.kind === "connecting" && (
        <>
          <p>Waiting for Google sign-in in the pop-up window…</p>
          <Button variant="ghost" onClick={onCancel}>
            Cancel sign-in
          </Button>
        </>
      )}
      {status.kind === "importing" && <p>Creating a new spreadsheet and writing rows…</p>}
      {status.kind === "canceled" && <p>Google sign-in was canceled. Nothing was imported. Download still works.</p>}
      {status.kind === "done" && (
        <>
          <p>All {plural(status.rows, "data row")} and the header were written to a new Google Sheet.</p>
          {/^https?:\/\//.test(status.url) && (
            <a className="open-sheet font-medium text-app-primary-strong" href={status.url} target="_blank" rel="noopener noreferrer">
              Open Google Sheet
            </a>
          )}
        </>
      )}
    </div>
  );
}
