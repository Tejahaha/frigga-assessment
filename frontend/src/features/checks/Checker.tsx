import type { Run } from "./types.js";
import { evaluateCheck } from "../evaluation/api.js";
import { csvPolicy, csvMessages } from "../../shared/csv/csv.policy.js";
import { historyPolicy } from "./history.policy.js";
// The /check page. Flow:
//   pick file -> POST /api/checks -> show counts, issues, download button
//   history (GET /api/checks) loads on mount and after a saved check.
// The server never stores rows, so the result lives only in this component's state.
import React, { lazy, Suspense, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { ArrowDown, Download, FileCheck2, FileUp, RefreshCw, Info, ListChecks, LoaderCircle, Mail, Pencil, Phone, UploadCloud } from "lucide-react";
import { Button } from "../../shared/ui/arc/button/button.js";
import {
  SortableDataTable,
  type DataColumn,
  type SortState,
} from "../../shared/ui/arc/sortable-data-table/sortable-data-table.js";
import type { CheckResult, ColumnOverride, Issue, Summary } from "../../shared/csv/types.js";
import { AppError } from "../../shared/csv/errors.js";
import { rejectedCSV } from "../import/csv.js";
import type { Operation, PreviewResult } from "../../shared/csv/types.js";
import { findContacts, validDialCode } from "../contacts/contact.js";
import ContactPanel, { type ContactSelection } from "../contacts/ContactPanel.js";
import ColumnPanel from "./components/ColumnPanel.js";
import FixPanel from "./components/FixPanel.js";
import RuleTemplates from "./components/RuleTemplates.js";
import StoryGuide, { CsvChecklist, StoryPicker } from "../stories/StoryGuide.js";
import { findStory, type Story } from "../stories/stories.js";
import { download, downloadDemo } from "../../shared/downloads/download.js";
import ImportPanel, { PENDING_CONSENT } from "../import/ImportPanel.js";
import { ApiError } from "../../shared/api/client.js";
import { createCheck, previewCheck } from "./api.js";
import { useCheckHistory } from "./useCheckHistory.js";

import { canLeaveWorkspace, guardWorkspaceDeparture } from "../../app/router.js";
import "./styles/checker.css";

const MAX_BYTES = csvPolicy.maxFileBytes;
const PAGE_SIZE = historyPolicy.pageSize;
const EvaluatePanel = lazy(() => import("../evaluation/EvaluatePanel.js"));

type IssueRow = { id: string; record: number; field: string; message: string; position: number | null };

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
    .flatMap((r) =>
      r.issues.flatMap((issue, i) => filter && filter !== issue.code ? [] : ({
        id: `${r.record}-${i}`,
        record: r.record,
        field: columnName(result, issue.position),
        message: issue.message,
        position: issue.position,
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
    (dateOrder ? " Choose a date order in Column rules before exporting." : "") +
    (formulas ? " Export blocked: possible spreadsheet formulas." : "");
}

export default function Checker({ emailVerified = true, userId = "", userEmail = "sam.lee@northwind.test" }: {
  emailVerified?: boolean; userId?: string; userEmail?: string;
}) {
  const [story, setStory] = useState<Story | null>(null);
  const [rejectedError, setRejectedError] = useState("");
  const [file, setFile] = useState<File | null>(null);
  const [result, setResult] = useState<CheckResult | null>(null);
  const [rechecking, setRechecking] = useState(false);
  const [importing, setImporting] = useState(false);
  // The uploaded bytes plus their outcome, kept in memory only for the final import/download step.
  const [run, setRun] = useState<Run | null>(null);
  const [handedOffVersion, setHandedOffVersion] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [workError, setWorkError] = useState("");
  const [ruleError, setRuleError] = useState("");
  const [workAction, setWorkAction] = useState<"rules" | "fixes" | null>(null);
  const [ruleTarget, setRuleTarget] = useState<{ position: number; control: "type" | "date" } | null>(null);
  const [demoNote, setDemoNote] = useState("");
  const { runs, error: historyError, phase: historyPhase, refresh: loadHistory } = useCheckHistory();
  const [filter, setFilter] = useState("");
  const [page, setPage] = useState(0);
  const [pickerExpanded, setPickerExpanded] = useState(true);
  const [sort, setSort] = useState<SortState>({ key: "record", direction: "asc" });
  const [dialCode, setDialCode] = useState("");
  const [contact, setContact] = useState<ContactSelection | null>(null);
  const [dragOver, setDragOver] = useState(false);

  const resultHeading = useRef<HTMLHeadingElement>(null);
  const issueHeading = useRef<HTMLHeadingElement>(null);
  const exportHeading = useRef<HTMLHeadingElement>(null);
  const pageHeading = useRef<HTMLHeadingElement>(null);
  const contactTrigger = useRef<HTMLButtonElement>(null);
  // Bumped whenever the file changes, so a slow response for an old file is ignored.
  const fileVersion = useRef(0);
  // Blocks double submits even before React re-renders with busy=true.
  const pending = useRef(false);
  // Only a fresh upload moves focus to the results; a recheck leaves the user where they are.
  const focusResults = useRef(false);

  useEffect(() => { pageHeading.current?.focus({ preventScroll: true }); }, []);
  const workingVersion = run ? `${run.version}.${run.revision ?? 0}` : "";
  const hasUnsavedEdits = (!!run?.operations?.length || !!run?.overrides?.length) && workingVersion !== handedOffVersion;
  useEffect(() => {
    if (!hasUnsavedEdits && !busy && !rechecking && !importing) return;
    return guardWorkspaceDeparture();
  }, [hasUnsavedEdits, busy, rechecking, importing]);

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
    setRuleError("");
    setRejectedError("");
    setRuleTarget(null);
    setRun(null);
    setFilter("");
    setPage(0);
  }

  function submit(e: React.FormEvent) {
    e.preventDefault();
    if (file) void runCheck(file);
  }

  /** Loads a story's sample as if the visitor had chosen the file, and checks it. */
  function startStory(next: Story) {
    if (pending.current || importing || !canLeaveWorkspace()) return;
    const sample = new File([next.csv(userEmail)], next.fileName, { type: "text/csv" });
    setStory(next);
    history.replaceState(null, "", `/check?story=${next.id}`);
    chooseFile(sample);
    void runCheck(sample);
  }

  function leaveStory() {
    setStory(null);
    history.replaceState(null, "", "/check");
  }

  // A story link (/check?story=find) starts on arrival, also after the sign-in redirect.
  useEffect(() => {
    const linked = findStory(new URLSearchParams(location.search).get("story"));
    if (linked) startStory(linked);
  }, []);

  async function runCheck(file: File) {
    if (pending.current || importing) return;
    if (file.size > MAX_BYTES) {
      setError(csvMessages.fileSize(MAX_BYTES / 1_048_576));
      return;
    }
    pending.current = true;
    setBusy(true);
    setError("");
    setWorkError("");
    setRuleError("");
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
    } finally {
      pending.current = false;
      setBusy(false);
    }
  }

  async function previewWorkingCopy(overrides: ColumnOverride[], operations: Operation[], action: "rules" | "fixes" = "fixes") {
    if (!run?.result || pending.current || importing) return null;
    pending.current = true;
    setRechecking(true);
    setWorkAction(action);
    const setActionError = action === "rules" ? setRuleError : setWorkError;
    setActionError("");
    try {
      const report = await previewCheck(run.original, run.name, overrides, operations);
      return run.version === fileVersion.current ? report : null;
    } catch (e) {
      if (run.version === fileVersion.current)
        setActionError(e instanceof ApiError ? e.message : "The working copy could not be checked. Try again.");
      return null;
    } finally {
      pending.current = false;
      setRechecking(false);
      setWorkAction(null);
    }
  }

  function applyWorkingCopy(report: PreviewResult, overrides: ColumnOverride[], operations: Operation[]) {
    if (!run || run.version !== fileVersion.current || importing || pending.current) return;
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

  async function recheck(overrides: ColumnOverride[], operations = run?.operations ?? [], action: "rules" | "fixes" = "rules") {
    const report = await previewWorkingCopy(overrides, operations, action);
    if (report) applyWorkingCopy(report, overrides, operations);
  }

  function undoFix() {
    if (!run?.result || !run.operations?.length) return;
    const last = run.operations.at(-1);
    const width = run.result.headers.length - (last?.kind === "multiply" ? 1 : 0);
    const overrides = (run.overrides ?? []).filter(({ position }) => position <= width);
    void recheck(overrides, run.operations.slice(0, -1), "fixes");
  }

  const issueRows = useMemo(() => toIssueRows(result, filter, sort), [result, filter, sort]);
  const problemColumns = useMemo(() => {
    const positions = new Set<number>();
    if (result) {
      for (const row of result.rejected) for (const issue of row.issues) {
        if (issue.position !== null) positions.add(issue.position);
      }
      for (const reason of result.exportStatus.reasons) positions.add(reason.position);
    }
    return positions;
  }, [result]);
  const derivedCount = run?.operations?.filter((operation) => operation.kind === "multiply").length ?? 0;
  const derived = Array.from({ length: derivedCount }, (_, index) => (result?.headers.length ?? 0) - derivedCount + index + 1);
  const removedCount = (run?.originalResult?.counts.total ?? 0) - (result?.counts.total ?? 0);

  const hasRun = !!result && run?.result === result;
  const rejectedCount = result?.rejected.length ?? 0;
  const hasIssues = rejectedCount > 0;
  const compact = hasRun && !pickerExpanded;
  useEffect(() => {
    const section = issueHeading.current?.closest("section");
    if (!section || typeof ResizeObserver === "undefined") return;
    let focused: HTMLElement | null = null;
    const remember = (event: FocusEvent) => { focused = event.target as HTMLElement; };
    const clear = (event: FocusEvent) => {
      if (event.relatedTarget && !section.contains(event.relatedTarget as Node)) focused = null;
    };
    const observer = new ResizeObserver(() => {
      if (!focused || focused.getClientRects().length || (document.activeElement !== document.body && document.activeElement !== focused)) return;
      const identity = focused.dataset.issueFocus;
      const equivalent = identity && Array.from(section.querySelectorAll<HTMLElement>("[data-issue-focus]")).find(
        (item) => item.dataset.issueFocus === identity && item.getClientRects().length,
      );
      const sorts = [...section.querySelectorAll<HTMLElement>('#mobile-issue-sort, th[aria-sort="ascending"] button, th[aria-sort="descending"] button')];
      (equivalent || sorts.find((item) => item.getClientRects().length) || issueHeading.current)?.focus({ preventScroll: true });
    });
    section.addEventListener("focusin", remember);
    section.addEventListener("focusout", clear);
    observer.observe(section);
    return () => {
      observer.disconnect();
      section.removeEventListener("focusin", remember);
      section.removeEventListener("focusout", clear);
    };
  }, [hasIssues]);

  return (
    <main className="checker app-page page-container min-w-0 pt-10 pb-16 max-[800px]:pt-8 max-[800px]:pb-12" id="main-content">
      <section className="checker-heading">
        <h1 ref={pageHeading} tabIndex={-1}>Check your CSV</h1>
      </section>
      <div className="workspace" data-checked={hasRun}>
        <section className="upload app-card" aria-labelledby="check-title" data-compact={compact} data-file-stage={busy ? "checking" : hasRun ? "checked" : file ? "selected" : "empty"}>
          <h2 id="check-title" className="sr-only">Choose a file</h2>
          <details
            className="file-controls"
            open={pickerExpanded}
            onToggle={(event) => setPickerExpanded(event.currentTarget.open)}
          >
            <summary className="file-summary">
              <span className="file-state-icon" aria-hidden="true">
                <FileUp className="file-state-idle" size={18} strokeWidth={1.75} />
                <LoaderCircle className="file-state-pending" size={18} strokeWidth={1.75} />
                <FileCheck2 className="file-state-complete" size={18} strokeWidth={1.75} />
              </span>
              <span className="file-summary-name">
                <strong>{file?.name ?? "CSV file"}</strong>
                <span>{file ? `${(file.size / 1024).toFixed(1)} KB · ${hasRun ? "Check complete" : busy ? "Checking records" : "Selected"}` : "Comma-separated, with a header row"}</span>
              </span>
              <span className="file-summary-action">{compact ? "Change file" : "File options"}</span>
            </summary>
            <div className="file-control-body">
              <form onSubmit={submit}>
                <label className="dropzone" data-over={dragOver || undefined}>
                  <UploadCloud size={26} strokeWidth={1.6} aria-hidden="true" />
                  <strong>{file ? file.name : "Drop a CSV here"}</strong>
                  <span>{file ? `${(file.size / 1024).toFixed(1)} KB · click to choose another` : "or click to choose a file"}</span>
                  <input
                    id="file"
                    type="file"
                    aria-label="Choose a CSV file"
                    accept={csvPolicy.acceptedFileTypes.join(",")}
                    disabled={importing}
                    onChange={(e) => { const next = e.target.files?.[0]; if (next) { if (story) leaveStory(); chooseFile(next); } }}
                    onDragEnter={() => setDragOver(true)}
                    onDragLeave={() => setDragOver(false)}
                    onDrop={() => setDragOver(false)}
                  />
                </label>
                <Button className="check-action" aria-label={busy ? "Checking…" : "Run check"}
                  type="submit"
                  variant={result ? "secondary" : "primary"}
                  disabled={!file}
                  aria-disabled={busy || rechecking || importing}
                  aria-busy={busy}
                >
                  <span className="check-label" data-pending={busy} aria-hidden="true"><span>Run check</span><span>Checking…</span></span>
                </Button>
                {error && <p className="error" role="alert">{error}</p>}
              </form>
              <Button
                variant="ghost"
                onClick={() => downloadDemo().then(() => setDemoNote("Demo CSV downloaded."), () => setError("Demo download unavailable."))}
              >
                <Download size={15} aria-hidden="true" />
                Download demo CSV
              </Button>
              <p className="muted" role={demoNote ? "status" : undefined}>{demoNote || "100 fictional records. Choose the sample here after downloading."}</p>
            </div>
          </details>
          {!pickerExpanded && error && <p className="error" role="alert">{error}</p>}
          <div id="check-status" role="status" aria-live="polite" aria-atomic="true"
            className={busy ? "checking-status" : "sr-only"}>
            {outcomeText(busy, result)}
          </div>
        </section>

        <section className="results min-w-0" aria-labelledby="result-title" aria-busy={busy}>
          <div className="app-card">
            <header className="card-head">
              <span className="card-icon"><ListChecks aria-hidden="true" size={16} /></span>
              <div className="min-w-0">
                <h2 id="result-title" ref={resultHeading} tabIndex={-1}>
                  Check results
                </h2>
                {!result && <p>Choose a CSV to see what passes and which records need attention.</p>}
              </div>
            </header>
            {!result && (
              <div className="checker-start">
                <h3>New here? Play a sample story</h3>
                <StoryPicker disabled={busy} onStart={startStory} />
                <h3>What works with your own file</h3>
                <CsvChecklist />
              </div>
            )}
            {result && (
              <>
                <ResultSummary result={result} onRule={(position, control) => setRuleTarget({ position, control })}
                  onIssues={() => issueHeading.current?.focus()} onExport={() => exportHeading.current?.focus()} />
                {result.notices.length > 0 && (
                  <div className="file-notice mt-3" role="note">
                    <Info size={18} aria-hidden="true" />
                    <div>{result.notices.map((notice) => <p key={notice}>{notice}</p>)}</div>
                  </div>
                )}
                {run && (run.operations?.length || run.overrides?.length) ? (
                  <p className="edited-note">
                    <Pencil size={16} aria-hidden="true" />
                    Working copy edited: {[
                      run.operations?.length && `${run.operations.length} fix${run.operations.length === 1 ? "" : "es"}`,
                      run.overrides?.length && `${run.overrides.length} column rule${run.overrides.length === 1 ? "" : "s"}`,
                    ].filter(Boolean).join(", ")} applied. Your original file is unchanged.
                  </p>
                ) : null}
              </>
            )}
          </div>
          {result && hasIssues && (
            <StepCard index={2} headingRef={issueHeading} title={`Rejected rows (${result.counts.rejected})`} description="Find the reason each record was flagged.">
              <div className="table-tools">
                <label htmlFor="filter">Filter by reason</label>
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
                      {REASON_LABELS[code as Issue["code"]]} ({result.errorCounts[code]})
                    </option>
                  ))}
                </select>
                <label className="issue-mobile-sort">Sort by
                  <select id="mobile-issue-sort" value={`${sort.key}:${sort.direction}`} onChange={(event) => {
                    const [key, direction] = event.target.value.split(":") as ["record" | "field", "asc" | "desc"];
                    setSort({ key, direction });
                    setPage(0);
                  }}>
                    <option value="record:asc">Record ↑</option><option value="record:desc">Record ↓</option>
                    <option value="field:asc">Column A–Z</option><option value="field:desc">Column Z–A</option>
                  </select>
                </label>
                <Button type="button" variant="secondary" className="rejected-download" onClick={() => {
                  try {
                    download(rejectedCSV(result), "anycsv-rejected.csv");
                    setRejectedError("");
                  } catch (e) {
                    setRejectedError(e instanceof AppError ? e.message : "The rejected rows could not be downloaded.");
                  }
                }}><Download size={15} aria-hidden="true" />Download rejected rows</Button>
              </div>
              {rejectedError && <p className="error" role="alert">{rejectedError}</p>}
              <details className="mb-3 text-sm">
                <summary className="cursor-pointer text-app-secondary">Phone country code</summary>
                <label className="mt-2 flex flex-wrap items-center gap-2">
                  Default dial code
                  <input className="w-24" inputMode="tel" aria-invalid={!!dialCode && !validDialCode(dialCode)} aria-describedby="dial-code-help" value={dialCode} onChange={(e) => setDialCode(e.target.value.trim())} placeholder="+1" maxLength={4} />
                </label>
                <p id="dial-code-help" className="muted">For numbers without a country code, enter a prefix such as +1 or +91.</p>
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
                onRule={(position) => setRuleTarget({ position, control: "type" })}
                sort={sort}
                onSortChange={(value) => {
                  setSort(value);
                  setPage(0);
                }}
              />
            </StepCard>
          )}
          {hasRun && run && (
            <>
              <StepCard index={1} title="Column rules" description="Required flags blanks. Unique flags repeated values. Changes run a new check.">
                <p role="status" className="work-pending">{workAction === "rules" ? "Rechecking column rules. Showing the last completed results." : ""}</p>
                <RuleTemplates key={`templates-${run.version}`} userId={userId} columns={result.columns} applied={run.overrides ?? []}
                  disabled={rechecking || importing} onApply={(overrides) => void recheck(overrides)} />
                <ColumnPanel key={run.version} columns={result.columns} applied={run.overrides ?? []}
                  busy={rechecking} locked={importing} error={ruleError} problemColumns={problemColumns} target={ruleTarget}
                  onRecheck={(overrides) => void recheck(overrides)} />
              </StepCard>
              <StepCard index={3} title="Fixes" description="Preview changes to the working copy before applying them.">
                <FixPanel
                  key={run.version}
                  columns={result.columns}
                  operations={run.operations ?? []}
                  revision={run.revision ?? 0}
                  busy={rechecking}
                  pending={workAction === "fixes"}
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
                  <Suspense fallback={<p role="status">Loading model comparison…</p>}><EvaluatePanel
                    key={run.version}
                    revision={run.revision ?? 0}
                    columns={result.columns}
                    derived={derived}
                    locked={rechecking || importing}
                    onEvaluate={(choices, signal) => evaluateCheck(run.original, run.name, run.overrides ?? [], run.operations ?? [], choices, signal)}
                  /></Suspense>
                )}
              </StepCard>
              <StepCard index={4} headingRef={exportHeading} title="Send or download" description="Choose the version of the CSV you want to use.">
                <ImportPanel
                  key={`${run.version}.${run.revision ?? 0}`}
                  run={run}
                  emailVerified={emailVerified}
                  onCleanedHandoff={() => setHandedOffVersion(workingVersion)}
                  locked={rechecking}
                  onBusyChange={setImporting}
                />
              </StepCard>
            </>
          )}
        </section>
      </div>
      {contact && <ContactPanel key={contact.record} contact={contact} emailVerified={emailVerified} onClose={() => {
        setContact(null);
        const sameLayout = contactTrigger.current;
        const visibleTrigger = sameLayout?.getClientRects().length ? sameLayout
          : [...document.querySelectorAll<HTMLButtonElement>("[data-contact-record]")].find((button) =>
            button.dataset.contactRecord === String(contact.record) && button.getClientRects().length,
          );
        (visibleTrigger ?? issueHeading.current ?? resultHeading.current)?.focus();
      }} />}
      <RecentChecks runs={runs} error={historyError} phase={historyPhase} onRefresh={() => void loadHistory()} />
      {story && <StoryGuide key={story.id} story={story} ready={hasRun} busy={busy} onStart={startStory}
        onRestart={() => startStory(story)} onClose={leaveStory} onOwnFile={() => {
          if (pending.current || importing || !canLeaveWorkspace()) return;
          leaveStory();
          chooseFile(null);
          document.getElementById("file")?.focus();
        }} />}
    </main>
  );
}

function StepCard({ index, headingRef, title, description, children }: {
  index: number; headingRef?: React.Ref<HTMLHeadingElement>; title: string; description: string; children: React.ReactNode;
}) {
  const id = `step-${index}-title`;
  return (
    <section className="app-card work-section" aria-labelledby={id}>
      <header className="card-head">
        <div className="min-w-0">
          <h3 id={id} ref={headingRef} tabIndex={-1}>{title}</h3>
          <p>{description}</p>
        </div>
      </header>
      {children}
    </section>
  );
}

/** Counts, next-step advice, download button, and why export is blocked (if it is). */
function ResultSummary({ result, onRule, onIssues, onExport }: {
  result: CheckResult; onRule: (position: number, control: "type" | "date") => void; onIssues: () => void; onExport: () => void;
}) {
  const { total, passed, rejected } = result.counts;
  const formulas = result.exportStatus.reasons.filter(({ code }) => code === "FORMULA_PREFIX");
  const dates = result.exportStatus.reasons.filter(({ code }) => code === "DATE_ORDER");
  const validation = rejected === 0 ? "Every row passed validation."
    : passed === 0 ? "No rows passed validation."
    : `${rejected} ${rejected === 1 ? "row needs" : "rows need"} attention.`;
  const exportAdvice = !passed ? "Original CSV is available at export."
    : dates.length || formulas.length ? "Cleaned export is currently blocked."
    : `${passed} passing ${passed === 1 ? "row is" : "rows are"} ready to export.`;
  return (
    <>
      <div className="counts" aria-label="Record counts">
        <div>
          <strong>{total}</strong>
          <span>Total</span>
        </div>
        <div className="count-passed">
          <strong>{passed}</strong>
          <span>Passed</span>
        </div>
        <div className="count-rejected">
          <strong>{rejected}</strong>
          <span>Rejected</span>
        </div>
      </div>
      <div className="result-decision">
        <p className="advice">{validation} {exportAdvice}</p>
        <div className="summary-actions">
          {rejected > 0 && <Button type="button" variant="secondary" onClick={onIssues}>Review rejected rows<ArrowDown size={15} aria-hidden="true" /></Button>}
          <Button type="button" variant="secondary" onClick={onExport}>Go to export<ArrowDown size={15} aria-hidden="true" /></Button>
        </div>
      </div>
      {dates.length > 0 && (
        <div className="error [overflow-wrap:anywhere]">
          <strong>Choose a date order before exporting the cleaned CSV</strong>
          <p>In Column rules, choose the day/month order for each column listed here.</p>
          <ul>
            {dates.map(({ position }) => <li key={position}><button type="button" className="inline-action" onClick={() => onRule(position, "date")}>{columnName(result, position)}</button></li>)}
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
  onRule: (position: number) => void;
  page: number;
  setPage: (page: number) => void;
  sort: SortState;
  onSortChange: (sort: SortState) => void;
}) {
  const { rows, page, setPage } = props;
  // About a tenth of the issues per page, never fewer than 10.
  const pageSize = Math.min(25, Math.max(10, Math.ceil(rows.length / 10)));
  const visible = rows.slice(page * pageSize, (page + 1) * pageSize);
  const pageCount = Math.max(1, Math.ceil(rows.length / pageSize));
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
    const action = selection?.emails.length ? (selection.phones.length ? "Email or call" : "Email") : "Call";
    return selection && (
      <Button type="button" variant="secondary" className="contact-button" data-contact-record={issue.record} data-issue-focus={`contact-${issue.record}`} aria-label={`${action} about record ${issue.record}`} onClick={(e) => props.onContact(selection, e.currentTarget)}>
        {selection.emails.length > 0 && <Mail size={15} aria-hidden="true" />}
        {selection.phones.length > 0 && <Phone size={15} aria-hidden="true" />}
        {action}
      </Button>
    );
  };
  const field = (issue: IssueRow) => issue.position === null ? issue.field : (
    <button type="button" className="inline-action" data-issue-focus={`rule-${issue.id}`}
      aria-label={`Edit column rule for ${issue.field}`} onClick={() => props.onRule(issue.position!)}>{issue.field}</button>
  );
  const detailColumns = issueColumns.map((column) => column.key === "field" ? { ...column, render: (_: unknown, issue: IssueRow) => field(issue) }
    : column.key === "message" ? { ...column, render: (_: unknown, issue: IssueRow) =>
      <div className="issue-message"><span>{issue.message}</span>{contactAction(issue)}</div> } : column);
  return (
    <>
      <div className="rejection-table">
        <SortableDataTable
          rows={visible}
          columns={detailColumns}
          rowKey="id"
          caption="Rejected record details"
          controlledSort={props.sort}
          animateRows={false}
          onSortChange={props.onSortChange}
        />
      </div>
      <ol className="mobile-issues" aria-label="Rejected record details">
        {visible.map((issue) => (
          <li key={issue.id}>
            <div>
              <strong>Record {issue.record}</strong>
              <span>{field(issue)}</span>
            </div>
            <p>{issue.message}</p>
            {contactAction(issue)}
          </li>
        ))}
      </ol>
      <div className="pagination">
        {pageCount > 1 && <Button variant="secondary" aria-disabled={page === 0} onClick={() => setPage(page - 1)}>
          Previous
        </Button>}
        <span role="status">
          {rows.length ? `${page * pageSize + 1}–${Math.min(rows.length, (page + 1) * pageSize)} of ${rows.length} issues · page ${page + 1} of ${pageCount}` : "No matching issues"}
        </span>
        {pageCount > 1 && <Button variant="secondary" aria-disabled={page + 1 >= pageCount} onClick={() => setPage(page + 1)}>
          Next
        </Button>}
      </div>
    </>
  );
}

function RecentChecks({ runs, error, phase, onRefresh }: { runs: Summary[]; error: string; phase: "loading" | "refreshing" | "ready" | "failed"; onRefresh: () => void }) {
  return (
    <section className="history app-card mt-6" aria-labelledby="history-title">
      <header className="card-head history-title items-center justify-between">
        <div className="min-w-0">
          <h2 id="history-title">Recent checks</h2>
          <p>Latest {PAGE_SIZE} summaries. Original rows and downloads are never restored.</p>
        </div>
        <Button variant="secondary" aria-disabled={phase === "loading" || phase === "refreshing"} onClick={onRefresh}>
          <RefreshCw size={14} aria-hidden="true" />
          Refresh history
        </Button>
      </header>
      <p className={error ? "error" : "history-status"} role="status">
        {error ? `${error}${runs.length ? " Showing the last loaded summaries." : ""}` :
          phase === "loading" ? "Loading recent checks…" : phase === "refreshing" ? "Refreshing history…" : ""}
      </p>
      {phase === "ready" && runs.length === 0 && (
        <p>No saved checks yet. A check with at least one passing record will appear here.</p>
      )}
      {runs.length > 0 && (
        <div className="table-scroll" tabIndex={0} role="region" aria-label="Recent check summaries">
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
