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
// Import export.js directly (not index.js) so the CSV parser is not bundled into the browser.
import { exportCSV } from "../../backend/core/src/export.js";
import type { Result, Summary } from "../../backend/core/src/index.js";
import { download, downloadDemo } from "./download.js";

const MAX_BYTES = 1048576; // same as LIMITS.bytes in backend/core
const PAGE_SIZE = 20;

type IssueRow = { id: string; record: number; field: string; message: string };

const issueColumns: DataColumn<IssueRow>[] = [
  { key: "record", label: "Record", numeric: true, width: 90 },
  { key: "field", label: "Field", width: 120 },
  { key: "message", label: "What to correct", sortable: false },
];

/** fetch() result -> JSON body, or throw with the API's error message. */
async function json(response: Response) {
  const body = await response.json();
  if (!response.ok) throw new Error(body.error?.message ?? "Request failed.");
  return body;
}

/** One row per issue (a record can have several), filtered by code and sorted. */
function toIssueRows(result: Result | null, filter: string, sort: SortState): IssueRow[] {
  const rows = (result?.rejected ?? [])
    .filter((r) => !filter || r.issues.some((i) => i.code === filter))
    .flatMap((r) =>
      r.issues.map((issue, i) => ({
        id: `${r.record}-${i}`,
        record: r.record,
        field: issue.field,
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
function outcomeText(busy: boolean, error: string, result: Result | null) {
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
  const [result, setResult] = useState<Result | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [runs, setRuns] = useState<Summary[]>([]);
  const [historyError, setHistoryError] = useState("");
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

  // After a successful check: collapse the picker and move focus to the results.
  useLayoutEffect(() => {
    if (result?.exportStatus.allowed) {
      setPickerExpanded(false);
      resultHeading.current?.focus({ preventScroll: true });
    }
  }, [result]);

  async function loadHistory() {
    try {
      const body = await json(await fetch("/api/checks"));
      setRuns(body.runs);
      setHistoryError("");
    } catch {
      setHistoryError("History is unavailable. You can still choose a file and try a check.");
    }
  }
  useEffect(() => {
    void loadHistory();
  }, []);

  function chooseFile(next: File | null) {
    fileVersion.current++;
    setPickerExpanded(true);
    setFile(next);
    setResult(null);
    setError(next && next.size > MAX_BYTES ? "File exceeds 1 MiB. Choose a smaller CSV." : "");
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
    const requestVersion = fileVersion.current;
    const form = new FormData();
    form.append("file", file);
    try {
      const report = await json(await fetch("/api/checks", { method: "POST", body: form }));
      if (requestVersion === fileVersion.current) {
        setResult(report);
        setPage(0);
      }
      void loadHistory();
    } catch (e) {
      if (requestVersion !== fileVersion.current) return;
      // TypeError = network failure: the server may or may not have saved the run.
      if (e instanceof TypeError)
        setError("Connection failed. The outcome is unknown; check history before deliberately retrying.");
      else setError(e instanceof Error ? e.message : "Check failed.");
    } finally {
      pending.current = false;
      setBusy(false);
    }
  }

  const issueRows = toIssueRows(result, filter, sort);

  return (
    <main className="checker page-container" id="main-content">
      <section className="checker-heading">
        <a href="/" className="back-link">
          About CSV Preflight
        </a>
        <h1>Check your CSV</h1>
        <p>Know what needs attention before your next import.</p>
      </section>
      <div className="workspace">
        <section className="upload" aria-labelledby="check-title">
          <div className="section-icon">
            <FileCheck2 aria-hidden="true" size={20} />
            <h2 id="check-title">Choose a file</h2>
          </div>
          <details
            className="file-controls"
            open={pickerExpanded}
            onToggle={(event) => setPickerExpanded(event.currentTarget.open)}
          >
            <summary>{file ? `Change file: ${file.name}` : "CSV template and file"}</summary>
            <div className="file-control-body">
              <p>UTF-8 CSV, up to 1 MiB and 5,000 records.</p>
              <div className="template">
                <span>Expected columns, in any order</span>
                <code>name,email,department</code>
              </div>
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
                  accept=".csv,text/csv"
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

        <section className="results" aria-labelledby="result-title" aria-busy={busy}>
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
          {result && (
            <>
              <ResultSummary result={result} />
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
                      <option value="REQUIRED">Missing field</option>
                      <option value="EMAIL_FORMAT">Email format</option>
                      <option value="DUPLICATE_EMAIL">Duplicate email</option>
                      <option value="WRONG_COLUMN_COUNT">Column count</option>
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
        <li>Check name, email and department</li>
        <li>Find the records to correct</li>
        <li>Download only passing records</li>
      </ol>
      <span className="demo-note">The demo has 100 fictional records to try.</span>
    </div>
  );
}

/** Counts, next-step advice, download button, and why export is blocked (if it is). */
function ResultSummary({ result }: { result: Result }) {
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
      <Button
        variant="primary"
        disabled={!result.exportStatus.allowed}
        onClick={() => download(exportCSV(result), "preflight-passing.csv")}
      >
        Download {passed} passing records
      </Button>
      {reasons.length > 0 && (
        <div className="error">
          <strong>Export blocked: possible spreadsheet formulas</strong>
          <p>Validation counts are unchanged. Values have not been rewritten.</p>
          <ul>
            {reasons.slice(0, 20).map((r) => (
              <li key={r.record + r.field}>
                Record {r.record}, {r.field}: formula-triggering prefix.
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
    <section className="history" aria-labelledby="history-title">
      <div className="history-title">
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
                <th>Template</th>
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
