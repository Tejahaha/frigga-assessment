// The /check page. Flow:
//   pick file -> POST /api/checks -> show counts, issues, download button
//   history (GET /api/checks) loads on mount and after every check.
// The server never stores rows, so the result lives only in this component's state.
import React, { useEffect, useLayoutEffect, useRef, useState } from "react";
import { FileCheck2, ListChecks } from "lucide-react";
import { Button } from "./components/arc/button/button.js";
import {
  SortableDataTable,
  type DataColumn,
  type SortState,
} from "./components/arc/sortable-data-table/sortable-data-table.js";
import type { CheckResult, ColumnOverride, Issue, Summary } from "../../backend/core/src/index.js";
import ColumnPanel from "./ColumnPanel.js";
import { downloadDemo } from "./download.js";
import ImportPanel, { PENDING_CONSENT, type Run } from "./ImportPanel.js";
import { ApiError } from "./api/client.js";
import { createCheck, previewCheck } from "./features/checks/api.js";
import { useCheckHistory } from "./features/checks/useCheckHistory.js";
import { appConfig } from "../../shared/app.config.js";

const MAX_BYTES = appConfig.csv.maxFileBytes;
const PAGE_SIZE = appConfig.history.pageSize;

type IssueRow = { id: string; record: number; field: string; message: string };

const issueColumns: DataColumn<IssueRow>[] = [
  { key: "record", label: "Record", numeric: true, width: 90 },
  { key: "field", label: "Column", width: 140 },
  { key: "message", label: "What to correct", sortable: false },
];

const REASON_LABELS: Record<Issue["code"], string> = {
  WRONG_COLUMN_COUNT: "Column count",
  DUPLICATE_ROW: "Duplicate row",
  REQUIRED: "Missing required value",
  TYPE_CONFLICT: "Type conflict",
  DUPLICATE_VALUE: "Repeated unique value",
  INVALID_OPERAND: "Invalid operand",
};

const columnName = (result: CheckResult, position: number | null) =>
  position === null ? "Whole row" : result.columns[position - 1].label;

/** One row per issue (a record can have several), filtered by code and sorted. */
function toIssueRows(result: CheckResult | null, filter: string, sort: SortState): IssueRow[] {
  if (!result) return [];
  const rows = result.rejected
    .filter((r) => !filter || r.issues.some((i) => i.code === filter))
    .flatMap((r) =>
      r.issues.map((issue, i) => ({
        id: `${r.record}-${i}`,
        record: r.record,
        field: columnName(result, issue.position),
        message: issue.message,
      })),
    );
  const key = sort.key as keyof IssueRow;
  return rows.sort((a, b) => {
    const compared =
      key === "record"
        ? a.record - b.record
        : String(a[key]).localeCompare(String(b[key]), "en", { numeric: true });
    // Ties fall back to record order.
    return (sort.direction === "asc" ? compared : -compared) || a.record - b.record;
  });
}

/** Screen-reader announcement (and visible "checking" text while busy). */
function outcomeText(busy: boolean, error: string, result: CheckResult | null) {
  if (busy) return "Reading records and saving the summary.";
  if (error) return error;
  if (!result) return "";
  const { total, passed, rejected } = result.counts;
  const blocked = result.exportStatus.reasons.length
    ? " Export blocked: possible spreadsheet formulas."
    : "";
  return `${total} records checked. ${passed} passed. ${rejected} rejected.${blocked}`;
}

export default function Checker() {
  const [file, setFile] = useState<File | null>(null);
  const [result, setResult] = useState<CheckResult | null>(null);
  const [rechecking, setRechecking] = useState(false);
  const [importing, setImporting] = useState(false);
  // The uploaded bytes plus their outcome, kept in memory only for the final import/download step.
  const [run, setRun] = useState<Run | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const { runs, error: historyError, refresh: loadHistory } = useCheckHistory();
  const [filter, setFilter] = useState("");
  const [page, setPage] = useState(0);
  const [pickerExpanded, setPickerExpanded] = useState(true);
  const [sort, setSort] = useState<SortState>({ key: "record", direction: "asc" });

  const resultHeading = useRef<HTMLHeadingElement>(null);
  const input = useRef<HTMLInputElement>(null);
  // Bumped whenever the file changes, so a slow response for an old file is ignored.
  const fileVersion = useRef(0);
  // Blocks double submits even before React re-renders with busy=true.
  const pending = useRef(false);
  // Only a fresh upload moves focus to the results; a recheck leaves the user where they are.
  const focusResults = useRef(false);

  // After a successful check: collapse the picker and move focus to the results.
  useLayoutEffect(() => {
    if (focusResults.current && result?.exportStatus.allowed) {
      focusResults.current = false;
      setPickerExpanded(false);
      resultHeading.current?.focus({ preventScroll: true });
    }
  }, [result]);

  useEffect(() => {
    // Only a flag survives a reload, never the upload: ask for it again.
    if (sessionStorage.getItem(PENDING_CONSENT)) {
      sessionStorage.removeItem(PENDING_CONSENT);
      setError("The page reloaded during Google sign-in, so the upload is no longer available. Re-upload the file and run the check again.");
    }
  }, []);

  function chooseFile(next: File | null) {
    fileVersion.current++;
    setPickerExpanded(true);
    setFile(next);
    setResult(null);
    const oversize = !!next && next.size > MAX_BYTES;
    setError(oversize ? appConfig.messages.fileSize(MAX_BYTES / 1_048_576) : "");
    // Too large to check: only the unchanged original can be downloaded.
    setRun(oversize ? { version: fileVersion.current, name: next.name, original: next, failure: "The file exceeds 1 MiB." } : null);
    setFilter("");
    setPage(0);
  }

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (!file || pending.current || file.size > MAX_BYTES) return;
    pending.current = true;
    setBusy(true);
    setError("");
    setResult(null);
    setRun(null);
    const requestVersion = fileVersion.current;
    let original: Blob | undefined;
    try {
      // Snapshot the exact bytes: the check, the original download and the import all use these.
      original = new Blob([await file.arrayBuffer()], { type: file.type || "text/csv" });
      const report = await createCheck(original, file.name);
      if (requestVersion === fileVersion.current) {
        focusResults.current = true;
        setResult(report);
        setRun({ version: requestVersion, name: file.name, original, result: report });
        setPage(0);
      }
      void loadHistory();
    } catch (e) {
      if (requestVersion !== fileVersion.current) return;
      // TypeError = network failure: the server may or may not have saved the run.
      if (e instanceof TypeError)
        setError("Connection failed. The outcome is unknown; check history before deliberately retrying.");
      else if (!original) setError("The file could not be read. Choose it again.");
      else setError(e instanceof Error ? e.message : "Check failed.");
      // The file itself was rejected (unreadable, unsupported, over a limit): offer the original only.
      if (original && e instanceof ApiError && (e.status === 413 || e.status === 422))
        setRun({ version: requestVersion, name: file.name, original, failure: e.message });
    } finally {
      pending.current = false;
      setBusy(false);
    }
  }

  async function recheck(overrides: ColumnOverride[]) {
    if (!run?.result || pending.current) return;
    pending.current = true;
    setRechecking(true);
    setError("");
    try {
      const report = await previewCheck(run.original, run.name, overrides);
      if (run.version !== fileVersion.current) return;
      setResult(report);
      setRun({ ...run, result: report, overrides, revision: (run.revision ?? 0) + 1 });
      setFilter("");
      setPage(0);
    } catch (e) {
      if (run.version !== fileVersion.current) return;
      setError(e instanceof ApiError ? e.message : "Recheck failed. Nothing was saved or changed; try again.");
    } finally {
      pending.current = false;
      setRechecking(false);
    }
  }

  const issueRows = toIssueRows(result, filter, sort);

  return (
    <main className="checker page-container min-w-0 pt-10 pb-16 max-[800px]:pt-8 max-[800px]:pb-12" id="main-content">
      <section className="checker-heading">
        <a href="/" className="back-link">
          About CSV Preflight
        </a>
        <h1>Check your CSV</h1>
        <p>Know what needs attention before your next import.</p>
      </section>
      <div className="workspace grid grid-cols-[320px_minmax(0,1fr)] items-start gap-6 max-[1100px]:grid-cols-[280px_minmax(0,1fr)] max-[800px]:grid-cols-1">
        <section className="upload min-w-0 rounded-app-data border border-app-border bg-app-surface p-6 max-[1100px]:p-5 max-[520px]:rounded-app-data-compact max-[520px]:p-5" aria-labelledby="check-title">
          <div className="section-icon">
            <FileCheck2 aria-hidden="true" size={20} />
            <h2 id="check-title">Choose a file</h2>
          </div>
          <details
            className="file-controls"
            open={pickerExpanded}
            onToggle={(event) => setPickerExpanded(event.currentTarget.open)}
          >
            <summary>{file ? `Change file: ${file.name}` : "CSV file"}</summary>
            <div className="file-control-body">
              <p>{appConfig.messages.clientFileSize(MAX_BYTES / 1_048_576, appConfig.csv.maxDataRecords)}</p>
              <Button
                variant="ghost"
                onClick={() => downloadDemo().catch(() => setError("Demo download unavailable."))}
              >
                Download fictional demo CSV
              </Button>
              <form onSubmit={submit}>
                <label htmlFor="file">Choose a CSV file</label>
                <input
                  ref={input}
                  id="file"
                  type="file"
                accept={[...appConfig.csv.acceptedFileTypes].join(",")}
                  onChange={(e) => chooseFile(e.target.files?.[0] ?? null)}
                />
                {file && (
                  <div className="selected">
                    <span>
                      {file.name} ({file.size.toLocaleString()} bytes)
                    </span>
                    <Button
                      type="button"
                      variant="ghost"
                      onClick={() => {
                        chooseFile(null);
                        if (input.current) input.current.value = "";
                      }}
                    >
                      Remove
                    </Button>
                  </div>
                )}
                <Button
                  type="submit"
                  variant={result ? "secondary" : "primary"}
                  disabled={!file || busy || file.size > MAX_BYTES}
                >
                  {busy ? "Checking…" : "Run check"}
                </Button>
              </form>
            </div>
          </details>
          {error && (
            <p className="error" role="alert">
              {error}
            </p>
          )}
          <p className="privacy">This local server checks rows in memory. History saves counts only.</p>
        </section>

        <section className="results min-w-0 rounded-app-data border border-app-border bg-app-surface p-8 max-[1100px]:p-6 max-[800px]:p-6 max-[520px]:rounded-app-data-compact max-[520px]:p-5" aria-labelledby="result-title" aria-busy={busy}>
          <h2 id="result-title" ref={resultHeading} tabIndex={-1}>
            Check results
          </h2>
          <div
            role="status"
            aria-live="polite"
            aria-atomic="true"
            className={busy ? "checking-status" : "sr-only"}
          >
            {outcomeText(busy, error, result)}
          </div>
          {!result && !busy && !error && <EmptyState />}
          {run && !result && <ImportPanel key={run.version} run={run} />}
          {result && (
            <>
              <ResultSummary result={result} />
              {run?.result === result && (
                <>
                  <ColumnPanel
                    key={run.version}
                    columns={result.columns}
                    applied={run.overrides ?? []}
                    busy={rechecking}
                    locked={importing}
                    onRecheck={(overrides) => void recheck(overrides)}
                  />
                  <ImportPanel
                    key={`${run.version}.${run.revision ?? 0}`}
                    run={run}
                    locked={rechecking}
                    onBusyChange={setImporting}
                  />
                </>
              )}
              {result.rejected.length > 0 && (
                <>
                  <div className="table-tools">
                    <label htmlFor="filter">Rejected records</label>
                    <select
                      id="filter"
                      value={filter}
                      onChange={(e) => {
                        setFilter(e.target.value);
                        setPage(0);
                      }}
                    >
                      <option value="">All reasons</option>
                      {Object.keys(result.errorCounts).map((code) => (
                        <option key={code} value={code}>
                          {REASON_LABELS[code as Issue["code"]]}
                        </option>
                      ))}
                    </select>
                  </div>
                  <IssueList
                    rows={issueRows}
                    page={page}
                    setPage={setPage}
                    sort={sort}
                    onSortChange={(value) => {
                      setSort(value);
                      setPage(0);
                    }}
                  />
                </>
              )}
            </>
          )}
        </section>
      </div>
      <RecentChecks runs={runs} error={historyError} onRefresh={() => void loadHistory()} />
    </main>
  );
}

function EmptyState() {
  return (
    <div className="empty">
      <ListChecks size={28} strokeWidth={1.5} aria-hidden="true" />
      <h3>A place for every record</h3>
      <p>Choose your file to see passing records, exact issues, and a CSV ready for the next step.</p>
      <ol>
        <li>Check every column in your file</li>
        <li>Find the records to correct</li>
        <li>Download only passing records</li>
      </ol>
      <span className="demo-note">The demo has 100 fictional records to try.</span>
    </div>
  );
}

/** Counts, next-step advice, download button, and why export is blocked (if it is). */
function ResultSummary({ result }: { result: CheckResult }) {
  const { total, passed, rejected } = result.counts;
  const reasons = result.exportStatus.reasons;
  const advice =
    rejected === 0
      ? "All records passed our checks."
      : passed === 0
        ? "All records were rejected. Correct the source file and run a new check."
        : "Correct the rejected records in your source file, then run a new check.";
  return (
    <>
      <div className="counts" aria-label="Record counts">
        <div>
          <strong>{total}</strong>
          <span>Total</span>
        </div>
        <div>
          <strong>{passed}</strong>
          <span>Passed</span>
        </div>
        <div>
          <strong>{rejected}</strong>
          <span>Rejected</span>
        </div>
      </div>
      <p>{advice}</p>
      <p className="muted">Passing these checks does not guarantee an importer will accept your file.</p>
      {reasons.length > 0 && (
        <div className="error">
          <strong>Export blocked: possible spreadsheet formulas</strong>
          <p>Validation counts are unchanged. Values have not been rewritten. The cleaned CSV is unavailable.</p>
          <ul>
            {reasons.slice(0, 20).map((r) => (
              <li key={`${r.record}.${r.position}`}>
                {r.record === 1 ? "Header" : `Record ${r.record}`}, {columnName(result, r.position)}: formula-triggering prefix.
              </li>
            ))}
          </ul>
          {reasons.length > 20 && <p>{reasons.length} affected cells in total.</p>}
        </div>
      )}
    </>
  );
}

/** Rejected-record issues: a table on wide screens, a list on mobile (CSS picks), plus paging. */
function IssueList(props: {
  rows: IssueRow[];
  page: number;
  setPage: (page: number) => void;
  sort: SortState;
  onSortChange: (sort: SortState) => void;
}) {
  const { rows, page, setPage } = props;
  const visible = rows.slice(page * PAGE_SIZE, (page + 1) * PAGE_SIZE);
  const pageCount = Math.max(1, Math.ceil(rows.length / PAGE_SIZE));
  return (
    <>
      <div className="rejection-table">
        <SortableDataTable
          rows={visible}
          columns={issueColumns}
          rowKey="id"
          caption="Rejected record details"
          defaultSort={props.sort}
          onSortChange={props.onSortChange}
        />
      </div>
      <ol className="mobile-issues" aria-label="Rejected record details">
        {visible.map((issue) => (
          <li key={issue.id}>
            <div>
              <strong>Record {issue.record}</strong>
              <span>{issue.field}</span>
            </div>
            <p>{issue.message}</p>
          </li>
        ))}
      </ol>
      <div className="pagination">
        <Button variant="secondary" disabled={page === 0} onClick={() => setPage(page - 1)}>
          Previous
        </Button>
        <span>
          {rows.length} issues; page {page + 1} of {pageCount}
        </span>
        <Button variant="secondary" disabled={page + 1 >= pageCount} onClick={() => setPage(page + 1)}>
          Next
        </Button>
      </div>
    </>
  );
}

function RecentChecks({ runs, error, onRefresh }: { runs: Summary[]; error: string; onRefresh: () => void }) {
  return (
    <section className="history pt-12" aria-labelledby="history-title">
      <div className="history-title mb-6 flex items-center justify-between gap-6">
        <div>
          <h2 id="history-title">Recent checks</h2>
          <p>Latest 20 summaries. Original rows and downloads are never restored.</p>
        </div>
        <Button variant="secondary" onClick={onRefresh}>
          Refresh history
        </Button>
      </div>
      {error ? (
        <p className="error" role="status">
          {error}
        </p>
      ) : runs.length === 0 ? (
        <p>No saved checks yet. A completed check will appear here.</p>
      ) : (
        <div className="table-scroll">
          <table>
            <thead>
              <tr>
                <th>Checked</th>
                <th>Total</th>
                <th>Passed</th>
                <th>Rejected</th>
                <th>Rules</th>
              </tr>
            </thead>
            <tbody>
              {runs.map((run) => (
                <tr key={run.id}>
                  <td>{new Date(run.createdAt).toLocaleString()}</td>
                  <td>{run.counts.total}</td>
                  <td>{run.counts.passed}</td>
                  <td>{run.counts.rejected}</td>
                  <td>v{run.templateVersion}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}
