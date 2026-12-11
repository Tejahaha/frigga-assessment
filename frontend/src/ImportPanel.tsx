// Final step on the results page: pick ONE source, then import it to a new
// Google Sheet or download it. Both actions always use the selected source.
//
// The panel is keyed by run in Checker, so every new upload remounts it and the
// selection resets to Cleaned (or to nothing, when Cleaned is unavailable).
// Google tokens stay on the server; this component only sees "connected: yes/no".
import { lazy, Suspense, useEffect, useMemo, useRef, useState } from "react";
import { Button } from "./components/arc/button/button.js";
import { countUnsafeCells, exportCSV, exportRows } from "../../backend/core/src/export.js";
import type { CheckResult, ColumnOverride } from "../../backend/core/src/index.js";
import type { Operation } from "../../backend/core/src/operations.js";
import { download } from "./download.js";
import { ApiError, openConsent } from "./api/client.js";
import { getGoogleStatus, importToSheets, retryImport } from "./features/import/api.js";
import { appConfig } from "../../shared/app.config.js";
import BrandIcon, { type Brand } from "./BrandIcon.js";
const ExcelGuide = lazy(() => import("./ExcelGuide.js"));

/** One checked upload. `original` holds the exact uploaded bytes. */
export type Run = {
  version: number;
  /** Bumped by every recheck, so the choice and import key reset with the new rows. */
  revision?: number;
  overrides?: ColumnOverride[];
  operations?: Operation[];
  /** Keep the original counts and formula warnings after fixes change the working copy. */
  originalResult?: CheckResult;
  name: string;
  original: Blob;
  result: CheckResult;
};

type Source = "cleaned" | "original";
type DownloadTarget = "csv" | "excel" | "airtable" | "notion";
type Confirmation = { kind: "import" } | { kind: "download"; target: DownloadTarget };

const guides = {
  excel: {
    action: "Download for Excel",
    product: "Excel",
    help: "https://support.microsoft.com/en-us/excel/keeping-leading-zeros-and-large-numbers",
    steps: [], // shown as pictures by ExcelGuide
  },
  airtable: {
    action: "Download CSV for Airtable",
    product: "Airtable",
    help: "https://support.airtable.com/articles/9412806945-importing-third-party-data-into-airtable",
    steps: [
      "Open your Airtable base and choose Add or import → CSV file.",
      "Select the downloaded CSV and choose Upload file.",
      "Choose to create a new table, then review headers and field types.",
      "Select Import.",
    ],
  },
  notion: {
    action: "Download CSV for Notion",
    product: "Notion",
    help: "https://www.notion.com/help/import-data-into-notion#csv",
    steps: [
      "In your Notion workspace, open Settings → Import and choose CSV.",
      "Upload the downloaded file.",
      "Choose a new or existing database and the import location.",
      "Match each CSV column to a property.",
    ],
  },
} as const;
const guidedTargets = ["excel", "airtable", "notion"] as const;

type Status =
  | { kind: "idle" }
  | { kind: "connecting" }
  | { kind: "importing" }
  | { kind: "done"; url: string; rows: number; opened: boolean }
  | { kind: "canceled" }
  | { kind: "error"; message: string; retry: boolean };

export const PENDING_CONSENT = "preflight-google-consent-pending";
const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`;

export default function ImportPanel({ run, locked = false, emailVerified, onBusyChange, onCleanedHandoff }: {
  run: Run;
  /** A recheck is replacing these rows: no action may start on them. */
  locked?: boolean;
  emailVerified: boolean;
  onBusyChange?: (busy: boolean) => void;
  onCleanedHandoff: () => void;
}) {
  const result = run.result;
  const cleanedProblem = result.exportStatus.reasons.some(({ code }) => code === "DATE_ORDER")
      ? "Choose a date order in Column rules to make a cleaned CSV."
      : result.counts.passed === 0
      ? "No rows passed the checks, so there is nothing to clean."
      : !result.exportStatus.allowed
        ? "Possible spreadsheet formulas listed above block the cleaned CSV."
        : "";
  const [source, setSource] = useState<Source | null>(cleanedProblem ? null : "cleaned");
  const [google, setGoogle] = useState<{ configured: boolean; connected: boolean } | null>(null);
  const [googleError, setGoogleError] = useState(false);
  const [googleRequest, setGoogleRequest] = useState(0);
  const [status, setStatus] = useState<Status>({ kind: "idle" });
  const [confirming, setConfirming] = useState<Confirmation | null>(null);
  const [lastDownload, setLastDownload] = useState<{ target: DownloadTarget; count: number } | null>(null);

  const dialog = useRef<HTMLDialogElement>(null);
  const pending = useRef(false); // blocks a second click before React re-renders
  const requestKey = useRef<string | null>(null); // one Idempotency-Key per import; a retry reuses it
  const failedJob = useRef<string | null>(null); // a failed import job keeps its spreadsheet; Retry requeues it
  const cancelConsent = useRef<(() => void) | null>(null);
  const sheetTab = useRef<Window | null>(null); // opened on click; becomes the new sheet
  const mounted = useRef(true);
  const guideTriggers = useRef<Partial<Record<DownloadTarget, HTMLButtonElement>>>({});

  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      cancelConsent.current?.();
    };
  }, []);
  useEffect(() => {
    let current = true;
    getGoogleStatus()
      .then((body) => { if (current) setGoogle(body); })
      .catch(() => { if (current) setGoogleError(true); });
    return () => { current = false; };
  }, [googleRequest]);

  useEffect(() => {
    if (confirming) dialog.current?.showModal();
    else dialog.current?.close();
  }, [confirming]);

  const originalResult = run.originalResult ?? result;
  const total = originalResult.counts.total;
  const passed = result.counts.passed;
  const flagged = originalResult.counts.rejected;
  const rows = source === "cleaned" ? passed : total;
  const unsafeCells = useMemo(() => countUnsafeCells([{ cells: originalResult.headers }, ...originalResult.passing, ...originalResult.rejected]), [originalResult]);
  const busy = status.kind === "connecting" || status.kind === "importing";
  useEffect(() => {
    onBusyChange?.(busy);
    return () => onBusyChange?.(false);
  }, [busy, onBusyChange]);
  const importProblem = google && !google.configured
      ? "Google Sheets import is not set up on this server. Download the selected CSV instead."
      : "";

  function choose(next: Source) {
    setSource(next);
    requestKey.current = null; // a different source is a different import
    failedJob.current = null;
    setStatus({ kind: "idle" });
    setLastDownload(null);
  }

  function saveCsv(target: DownloadTarget) {
    const name = source === "cleaned" ? "preflight-passing.csv" : run.name;
    if (source === "cleaned" && result.exportStatus.allowed) {
      download(exportCSV(result), name);
      onCleanedHandoff();
    }
    else if (source === "original") download(run.original, name);
    else return;
    setLastDownload((previous) => ({ target, count: (previous?.count ?? 0) + 1 }));
  }

  function downloadSelected(target: DownloadTarget) {
    if (!source || locked || pending.current) return;
    if (source === "original" && unsafeCells > 0)
      setConfirming({ kind: "download", target });
    else saveCsv(target);
  }

  /**
   * Must run inside the click handler: browsers only open a tab during a user gesture.
   * That one tab is where Google sign-in happens (when needed) and where the new sheet opens,
   * so the user never has to click a second link.
   */
  function beginImport() {
    setConfirming(null);
    if (pending.current || locked || !emailVerified || !source || !google?.configured) return;
    pending.current = true;
    const tab = window.open("about:blank", "_blank");
    if (!tab) {
      pending.current = false;
      setStatus({ kind: "error", retry: false, message: "Your browser blocked the new tab. Allow pop-ups for this site, then try again." });
      return;
    }
    tab.document.title = "Creating your Google Sheet…";
    tab.document.body.innerHTML = '<p style="font:16px system-ui;margin:3rem;text-align:center">Creating your Google Sheet: it opens in this tab.</p>';
    sheetTab.current = tab;
    void runImport(source, google.connected ? null : tab);
  }

  /**
   * Sends the sheet tab to `url`, or closes it. Covers both the tab we still hold and the consent page.
   * Returns whether there was a tab. After Google sign-in the handle reads as closed even though the
   * tab is open (opener policy), so "closed" cannot be trusted; the fallback link covers a closed tab.
   */
  function finishTab(url: string | null): boolean {
    const tab = sheetTab.current;
    sheetTab.current = null;
    const channel = new BroadcastChannel("preflight-google");
    channel.postMessage(url ? { open: url } : "close");
    channel.close();
    try {
      if (url) tab?.location.replace(url);
      else tab?.close();
    } catch {
      // After Google sign-in the handle can be cut off; the consent page handles the message instead.
    }
    return !!tab;
  }

  async function runImport(chosen: Source, popup: Window | null) {
    try {
      if (popup) {
        setStatus({ kind: "connecting" });
        sessionStorage.setItem(PENDING_CONSENT, "1"); // a flag only, never rows or tokens
        const consent = waitForConsent(popup);
        try {
          await openConsent(appConfig.apiRoutes.googleAuthorize, popup);
        } catch (error) {
          cancelConsent.current?.();
          await consent;
          sessionStorage.removeItem(PENDING_CONSENT);
          finishTab(null);
          if (mounted.current) setStatus({ kind: "error", retry: false, message: error instanceof ApiError ? error.message : "Google sign-in could not start." });
          return;
        }
        const outcome = await consent;
        sessionStorage.removeItem(PENDING_CONSENT);
        // A new upload or Remove unmounts this panel: that run is gone, so send nothing.
        if (!mounted.current) return;
        if (outcome !== "connected") {
          finishTab(null);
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
      if (run.overrides?.length) form.append("overrides", JSON.stringify(run.overrides));
      form.append("file", run.original, run.name);
      try {
        const body = failedJob.current ? await retryImport(failedJob.current) : await importToSheets(form, requestKey.current, chosen === "cleaned"
          ? { rows: exportRows(result), operations: run.operations ?? [] }
          : undefined);
        failedJob.current = null;
        const url = String(body.spreadsheetUrl);
        const opened = /^https:\/\//.test(url) && finishTab(url);
        if (!mounted.current) return;
        setStatus({ kind: "done", url, rows: Number(body.rows), opened });
        if (chosen === "cleaned") onCleanedHandoff();
        return;
      } catch (error) {
        finishTab(null);
        if (!mounted.current) return;
        if (error instanceof ApiError) {
          if (error.status === 401) setGoogle({ configured: true, connected: false });
          const created = !!error.details && "spreadsheetCreated" in error.details && error.details.spreadsheetCreated === true;
          const jobId = error.details && "jobId" in error.details ? String(error.details.jobId) : null;
          failedJob.current = created || error.code === "GOOGLE_AUTH_REQUIRED" ? jobId : null;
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
  const guide = lastDownload && lastDownload.target !== "csv" ? guides[lastDownload.target] : null;
  const downloadDisabled = !source || busy || locked;
  function closeGuide() {
    if (lastDownload) guideTriggers.current[lastDownload.target]?.focus();
    setLastDownload(null);
  }

  return (
    <section className="import-step mb-6" aria-label="Send or download">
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
              {cleanedProblem ? `Unavailable. ${cleanedProblem}` : `${plural(passed, "passing row")} · ${total - passed} excluded.`}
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
              Includes all {plural(total, "row")}, including {plural(flagged, "flagged row")}.
            </span>
          </span>
        </label>
      </fieldset>
      {source === "original" && unsafeCells > 0 && (
        <p className="notice">
          {plural(unsafeCells, "cell")} could run as spreadsheet formulas. The original is not
          sanitized; if you open it in a spreadsheet, import every column as text.
        </p>
      )}
      <p className="export-caveat muted">Passing validation helps prepare the CSV. The destination may apply its own rules.</p>
      <div className="export-actions">
        <Button variant="primary" onClick={() => downloadSelected("csv")} disabled={downloadDisabled}>
          Download CSV
        </Button>
        <Button
          variant="secondary"
          aria-haspopup="dialog"
          onClick={() => setConfirming({ kind: "import" })}
          aria-disabled={busy || status.kind === "done"}
          aria-busy={busy}
          disabled={!source || !emailVerified || !google?.configured || locked}
        >
          <BrandIcon brand="sheets" />
          {status.kind === "importing" ? "Importing…" : "Create Google Sheet"}
        </Button>
      </div>
      {importProblem && <p className="muted">{importProblem}</p>}
      {!emailVerified && <p className="muted">Verify your email to create a Sheet. <a className="text-app-primary-strong underline" href="/account#verify-title" target="_blank" rel="noreferrer">Open account settings</a></p>}
      {googleError ? <p className="muted">Google Sheets availability couldn’t be checked. <button className="inline-action" type="button" onClick={() => {
        setGoogleError(false);
        setGoogleRequest((request) => request + 1);
      }}>Retry status check</button></p> : !google && <p role="status" className="muted">Checking Google Sheets availability…</p>}
      <ImportStatus status={status} onCancel={() => cancelConsent.current?.()} onRetry={beginImport} />
      <div className="export-guides" role="group" aria-label="Download and view destination instructions">
        {guidedTargets.map((target) => (
          <Button key={target} ref={(element) => { if (element) guideTriggers.current[target] = element; }}
            variant="secondary" onClick={() => downloadSelected(target)} disabled={downloadDisabled}>
            <BrandIcon brand={target satisfies Brand} />
            {guides[target].action}
          </Button>
        ))}
      </div>
      <div role="status" aria-live="polite" aria-atomic="true" className="mt-3 text-sm">
        {lastDownload && <p key={lastDownload.count}>CSV downloaded{guide ? ` for ${guide.product}` : ""}</p>}
      </div>
      {guide?.product === "Excel" && <Suspense fallback={<p role="status">Loading Excel instructions…</p>}>
        <ExcelGuide fileName={source === "original" ? run.name : "preflight-passing.csv"} onClose={closeGuide} />
      </Suspense>}
      {guide && guide.product !== "Excel" && (
        <section aria-labelledby="destination-help" className="mt-3 rounded-app-control border border-app-border bg-app-surface-raised p-4 text-sm">
          <h4 id="destination-help" className="font-medium">Continue in {guide.product}</h4>
          <ol className="mt-2 list-decimal space-y-1 pl-5">
            {guide.steps.map((step) => <li key={step}>{step}</li>)}
          </ol>
          <a href={guide.help} target="_blank" rel="noreferrer" className="mt-3 inline-block underline">Official {guide.product} instructions</a>
          <div><Button variant="ghost" onClick={closeGuide}>Close guide</Button></div>
        </section>
      )}

      <dialog ref={dialog} className="confirm-dialog max-w-[min(480px,calc(100vw-32px))] rounded-[20px] border border-app-border bg-app-surface p-7 text-app-text shadow-[var(--inspection-shadow)]" onClose={() => setConfirming(null)} aria-labelledby="confirm-title">
        {confirming?.kind === "import" && (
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
            {source === "original" && unsafeCells > 0 && (
              <p className="warning">
                {plural(unsafeCells, "cell")} could run as spreadsheet formulas when opened in other apps. Google Sheets receives these values as text.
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
        {confirming?.kind === "download" && (
          <>
            <h3 id="confirm-title">Download the unsanitized original?</h3>
            <p className="warning">
              {plural(unsafeCells, "cell")} start with =, +, -, @ or a control character and could run as spreadsheet formulas.{" "}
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
                  saveCsv(confirming.target);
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
          <p className="flex items-center gap-2">
            <BrandIcon brand="sheets" />
            {status.opened ? "Your new Google Sheet opened in another tab" : "Your new Google Sheet is ready"}: {plural(status.rows, "data row")} plus the header.
          </p>
          {/^https:\/\//.test(status.url) && (
            <a className="open-sheet text-sm text-app-primary-strong underline" href={status.url} target="_blank" rel="noopener noreferrer">
              {status.opened ? "Tab closed? Open it again" : "Open Google Sheet"}
            </a>
          )}
        </>
      )}
    </div>
  );
}
