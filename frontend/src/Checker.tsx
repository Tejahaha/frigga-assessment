// The /check page. Flow:
//   pick file -> POST /api/checks -> show counts, issues, download button
//   history (GET /api/checks) loads on mount and after a saved check.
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
import type { Operation, PreviewResult } from "../../backend/core/src/operations.js";
import { findContacts, validDialCode } from "../../backend/core/src/contact.js";
import ContactPanel, { type ContactSelection } from "./ContactPanel.js";
import ColumnPanel from "./ColumnPanel.js";
import FixPanel from "./FixPanel.js";
import EvaluatePanel from "./EvaluatePanel.js";
import { downloadDemo } from "./download.js";
import ImportPanel, { PENDING_CONSENT, type Run } from "./ImportPanel.js";
import { ApiError } from "./api/client.js";
import { createCheck, evaluateCheck, previewCheck } from "./features/checks/api.js";
import { useCheckHistory } from "./features/checks/useCheckHistory.js";
import { appConfig } from "../../shared/app.config.js";
import "./styles/checker.css";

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
  INVALID_OPERAND: "Invalid calculation input",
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
function outcomeText(busy: boolean, result: CheckResult | null) {
  if (busy) return "Checking records.";
  if (!result) return "";
  const { total, passed, rejected } = result.counts;
  const dateOrder = result.exportStatus.reasons.some(({ code }) => code === "DATE_ORDER");
  const formulas = result.exportStatus.reasons.some(({ code }) => code === "FORMULA_PREFIX");
  return `${total} records checked. ${passed} passed. ${rejected} rejected.` +
    (dateOrder ? " Choose a date order in Columns before exporting." : "") +
    (formulas ? " Export blocked: possible spreadsheet formulas." : "");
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
  const [workError, setWorkError] = useState("");
  const { runs, error: historyError, refresh: loadHistory } = useCheckHistory();
  const [filter, setFilter] = useState("");
  const [page, setPage] = useState(0);
  const [pickerExpanded, setPickerExpanded] = useState(true);
  const [sort, setSort] = useState<SortState>({ key: "record", direction: "asc" });
  const [dialCode, setDialCode] = useState("");
  const [contact, setContact] = useState<ContactSelection | null>(null);

  const resultHeading = useRef<HTMLHeadingElement>(null);
  const contactTrigger = useRef<HTMLButtonElement>(null);
  // Bumped whenever the file changes, so a slow response for an old file is ignored.
  const fileVersion = useRef(0);
  // Blocks double submits even before React re-renders with busy=true.
  const pending = useRef(false);
  // Only a fresh upload moves focus to the results; a recheck leaves the user where they are.
  const focusResults = useRef(false);

  // After a successful check: collapse the picker and move focus to the results.
  useLayoutEffect(() => {
    if (focusResults.current && result) {
      focusResults.current = false;
      setPickerExpanded(false);
      resultHeading.current?.focus();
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
    setContact(null);
    setError("");
    setWorkError("");
    setRun(null);
    setFilter("");
    setPage(0);
  }

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (!file || pending.current) return;
    if (file.size > MAX_BYTES) {
      const failure = appConfig.messages.fileSize(MAX_BYTES / 1_048_576);
      setError(failure);
      setRun({ version: fileVersion.current, name: file.name, original: file });
      return;
    }
    pending.current = true;
    setBusy(true);
    setError("");
    setWorkError("");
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
        setRun({ version: requestVersion, name: file.name, original, result: report, originalResult: report });
        setPage(0);
      }
      if (report.saved) void loadHistory();
    } catch (e) {
      if (requestVersion !== fileVersion.current) return;
      // TypeError = network failure: the server may or may not have saved the run.
      if (!original) setError("The file could not be read. Choose it again.");
      else if (e instanceof TypeError)
        setError("Connection failed. The outcome is unknown; check history before deliberately retrying.");
      else setError(e instanceof Error ? e.message : "Check failed.");
      // The file itself was rejected (unreadable, unsupported, over a limit): offer the original only.
      if (original && e instanceof ApiError && (e.status === 413 || e.status === 422))
        setRun({ version: requestVersion, name: file.name, original });
    } finally {
      pending.current = false;
      setBusy(false);
    }
  }

  async function previewWorkingCopy(overrides: ColumnOverride[], operations: Operation[]) {
    if (!run?.result || pending.current || importing) return null;
    pending.current = true;
    setRechecking(true);
    setWorkError("");
    try {
      const report = await previewCheck(run.original, run.name, overrides, operations);
      return run.version === fileVersion.current ? report : null;
    } catch (e) {
      if (run.version === fileVersion.current)
        setWorkError(e instanceof ApiError ? e.message : "The working copy could not be checked. Try again.");
      return null;
    } finally {
      pending.current = false;
      setRechecking(false);
    }
  }

  function applyWorkingCopy(report: PreviewResult, overrides: ColumnOverride[], operations: Operation[]) {
    if (!run || run.version !== fileVersion.current || importing) return;
    setResult(report);
    setRun({
      ...run,
      result: report,
      originalResult: operations.length ? run.originalResult : report,
      overrides,
      operations,
      revision: (run.revision ?? 0) + 1,
    });
    setWorkError("");
    setFilter("");
    setPage(0);
  }

  async function recheck(overrides: ColumnOverride[], operations = run?.operations ?? []) {
    const report = await previewWorkingCopy(overrides, operations);
    if (report) applyWorkingCopy(report, overrides, operations);
  }

  function undoFix() {
    if (!run?.result || !run.operations?.length) return;
    const last = run.operations.at(-1);
    const width = run.result.headers.length - (last?.kind === "multiply" ? 1 : 0);
    const overrides = (run.overrides ?? []).filter(({ position }) => position <= width);
    void recheck(overrides, run.operations.slice(0, -1));
  }

  const issueRows = toIssueRows(result, filter, sort);
  const derivedCount = run?.operations?.filter((operation) => operation.kind === "multiply").length ?? 0;
  const derived = Array.from({ length: derivedCount }, (_, index) => (result?.headers.length ?? 0) - derivedCount + index + 1);
  const removedCount = (run?.originalResult?.counts.total ?? 0) - (result?.counts.total ?? 0);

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
            <summary className="[overflow-wrap:anywhere]">{file ? `Change file: ${file.name}` : "CSV file"}</summary>
            <div className="file-control-body">
              <form onSubmit={submit}>
                <label htmlFor="file">Choose a CSV file</label>
                <input
                  id="file"
                  type="file"
                  accept={appConfig.csv.acceptedFileTypes.join(",")}
                  onChange={(e) => chooseFile(e.target.files?.[0] ?? null)}
                />
                <Button
                  type="submit"
                  variant={result ? "secondary" : "primary"}
                  disabled={!file || busy || rechecking || importing}
                >
                  {busy ? "Checking…" : "Run check"}
                </Button>
              </form>
              <Button
                variant="ghost"
                onClick={() => downloadDemo().catch(() => setError("Demo download unavailable."))}
              >
                Download demo CSV
              </Button>
              <p className="muted">Download the sample, then choose it here to try a check.</p>
            </div>
          </details>
          {error && (
            <p className="error" role="alert">
              {error}
            </p>
          )}
        </section>

        <section className="results min-w-0 rounded-app-data border border-app-border bg-app-surface p-8 max-[1100px]:p-6 max-[800px]:p-6 max-[520px]:rounded-app-data-compact max-[520px]:p-5" aria-labelledby="result-title" aria-busy={busy}>
          <h2 id="result-title" ref={resultHeading} tabIndex={-1}>
            Check results
          </h2>
          <div
            id="check-status"
            role="status"
            aria-live="polite"
            aria-atomic="true"
            className={busy ? "checking-status" : "sr-only"}
          >
            {outcomeText(busy, result)}
          </div>
          {!result && !busy && !error && <EmptyState />}
          {run && !result && <ImportPanel key={run.version} run={run} />}
          {result && (
            <>
              <ResultSummary result={result} />
              {run?.result === result && (
                <>
                  <ColumnPanel
                    key={`${run.version}.${result.headers.length}`}
                    columns={result.columns}
                    applied={run.overrides ?? []}
                    busy={rechecking}
                    locked={importing}
                    onRecheck={(overrides) => void recheck(overrides)}
                  />
                  <FixPanel
                    key={run.version}
                    columns={result.columns}
                    operations={run.operations ?? []}
                    revision={run.revision ?? 0}
                    busy={rechecking}
                    locked={importing}
                    onPreview={(operations) => previewWorkingCopy(run.overrides ?? [], operations)}
                    onApply={(operations, report) => applyWorkingCopy(report, run.overrides ?? [], operations)}
                    onUndo={undoFix}
                  />
                  {workError && <p className="error" role="alert">{workError}</p>}
                  {removedCount > 0 && (
                    <p className="muted">{removedCount} {removedCount === 1 ? "row" : "rows"} removed from the working copy.</p>
                  )}
                  {derived.length > 0 && (
                    <EvaluatePanel
                      key={`${run.version}.${run.revision ?? 0}`}
                      columns={result.columns}
                      derived={derived}
                      locked={rechecking || importing}
                      onEvaluate={(choices, signal) => evaluateCheck(run.original, run.name, run.overrides ?? [], run.operations ?? [], choices, signal)}
                    />
                  )}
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
                  <details className="mb-3 text-sm">
                    <summary className="cursor-pointer">Phone country code</summary>
                    <label className="mt-2 flex flex-wrap items-center gap-2">
                      Default dial code
                      <input className="w-24 rounded-md border border-app-border bg-transparent p-2" value={dialCode} onChange={(e) => setDialCode(e.target.value.trim())} placeholder="+1" maxLength={4} />
                    </label>
                    {dialCode && !validDialCode(dialCode) && <p>Enter a country code such as +1 or +91.</p>}
                  </details>
                  <IssueList
                    rows={issueRows}
                    result={result}
                    dialCode={dialCode}
                    onContact={(selection, button) => {
                      contactTrigger.current = button;
                      setContact(selection);
                    }}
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
      {contact && <ContactPanel key={contact.record} contact={contact} onClose={() => {
        setContact(null);
        const sameLayout = contactTrigger.current;
        const visibleTrigger = sameLayout?.getClientRects().length ? sameLayout
          : [...document.querySelectorAll<HTMLButtonElement>("[data-contact-record]")].find((button) =>
            button.dataset.contactRecord === String(contact.record) && button.getClientRects().length,
          );
        visibleTrigger?.focus();
      }} />}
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
  const formulas = result.exportStatus.reasons.filter(({ code }) => code === "FORMULA_PREFIX");
  const dates = result.exportStatus.reasons.filter(({ code }) => code === "DATE_ORDER");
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
      {dates.length > 0 && (
        <div className="error [overflow-wrap:anywhere]">
          <strong>Choose a date order before exporting the cleaned CSV</strong>
          <p>Open Columns, select the order for each listed column, then choose Recheck.</p>
          <ul>
            {dates.map(({ position }) => <li key={position}>{columnName(result, position)}</li>)}
          </ul>
        </div>
      )}
      {formulas.length > 0 && (
        <div className="error">
          <strong>Export blocked: possible spreadsheet formulas</strong>
          <p>Validation counts are unchanged. Values have not been rewritten. The cleaned CSV is unavailable.</p>
          <ul>
            {formulas.slice(0, 20).map((r) => (
              <li key={`${r.record}.${r.position}`}>
                {r.record === 1 ? "Header" : `Record ${r.record}`}, {columnName(result, r.position)}: formula-triggering prefix.
              </li>
            ))}
          </ul>
          {formulas.length > 20 && <p>{formulas.length} affected cells in total.</p>}
        </div>
      )}
    </>
  );
}

/** Rejected-record issues: a table on wide screens, a list on mobile (CSS picks), plus paging. */
function IssueList(props: {
  rows: IssueRow[];
  result: CheckResult;
  dialCode: string;
  onContact: (contact: ContactSelection, button: HTMLButtonElement) => void;
  page: number;
  setPage: (page: number) => void;
  sort: SortState;
  onSortChange: (sort: SortState) => void;
}) {
  const { rows, page, setPage } = props;
  const visible = rows.slice(page * PAGE_SIZE, (page + 1) * PAGE_SIZE);
  const pageCount = Math.max(1, Math.ceil(rows.length / PAGE_SIZE));
  const rejected = new Map(props.result.rejected.map((row) => [row.record, row]));
  const contacts = new Map<string, ContactSelection>();
  const seen = new Set<number>();
  for (const { record, id } of visible) {
    if (seen.has(record)) continue;
    seen.add(record);
    const row = rejected.get(record)!;
    const available = findContacts(row, props.result.columns, props.dialCode);
    if (available.emails.length || available.phones.length)
      contacts.set(id, {
        ...available,
        record,
        issues: row.issues.map(({ code, position }) => `${columnName(props.result, position)}: ${REASON_LABELS[code]}`),
      });
  }
  const contactAction = (issue: IssueRow) => {
    const selection = contacts.get(issue.id);
    return selection && (
      <Button type="button" variant="ghost" data-contact-record={issue.record} aria-label={`Contact for record ${issue.record}`} onClick={(e) => props.onContact(selection, e.currentTarget)}>
        Contact
      </Button>
    );
  };
  const detailColumns = issueColumns.map((column) => column.key !== "message" ? column : {
    ...column,
    render: (_: unknown, issue: IssueRow) => <div className="flex flex-wrap items-center gap-x-2"><span>{issue.message}</span>{contactAction(issue)}</div>,
  });
  return (
    <>
      <div className="rejection-table">
        <SortableDataTable
          rows={visible}
          columns={detailColumns}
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
            {contactAction(issue)}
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
          <p>Latest {PAGE_SIZE} summaries. Original rows and downloads are never restored.</p>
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
        <p>No saved checks yet. A check with at least one passing record will appear here.</p>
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
