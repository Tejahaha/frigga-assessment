import { useEffect, useRef, useState } from "react";
import type { Column } from "../../backend/core/src/index.js";
import type { Evaluation, EvaluationChoices } from "../../backend/core/src/evaluate.js";
import { Button } from "./components/arc/button/button.js";
import { ApiError } from "./api/client.js";

const score = (value: number) => value.toLocaleString("en-US", { maximumFractionDigits: 4 });
const signed = (value: number) => `${value > 0 ? "+" : ""}${score(value)}`;

export default function EvaluatePanel({ columns, derived, revision, locked, onEvaluate }: {
  columns: Column[];
  derived: number[];
  revision: number;
  locked: boolean;
  onEvaluate: (choices: EvaluationChoices, signal: AbortSignal) => Promise<Evaluation>;
}) {
  const [candidate, setCandidate] = useState(derived[0]);
  const [target, setTarget] = useState(0);
  const [task, setTask] = useState<EvaluationChoices["task"]>("regression");
  const [excluded, setExcluded] = useState<number[]>([]);
  const [independent, setIndependent] = useState(false);
  const [warnings, setWarnings] = useState<string[]>([]);
  const [report, setReport] = useState<Evaluation | null>(null);
  const [evaluatedRevision, setEvaluatedRevision] = useState(revision);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const inFlight = useRef<AbortController | null>(null);
  useEffect(() => () => {
    inFlight.current?.abort();
    inFlight.current = null;
  }, [revision]);
  const [visibleRevision, setVisibleRevision] = useState(revision);
  if (visibleRevision !== revision) {
    setVisibleRevision(revision);
    setBusy(false);
    setWarnings([]);
    setError("");
    setIndependent(false);
  }
  const chosenCandidate = derived.includes(candidate) ? candidate : derived[0];
  const chosenTarget = target !== chosenCandidate && columns.some(({ position }) => position === target) ? target : 0;
  const stale = !!report && evaluatedRevision !== revision;

  async function compare(event: React.FormEvent) {
    event.preventDefault();
    if (!chosenTarget || locked || inFlight.current) return;
    setBusy(true);
    setError("");
    const request = new AbortController();
    inFlight.current = request;
    try {
      const result = await onEvaluate({ candidate: chosenCandidate, target: chosenTarget, task,
        excluded: excluded.filter((position) => position <= columns.length), independent }, request.signal);
      if (!request.signal.aborted) {
        setWarnings(result.warnings);
        setReport(result);
        setEvaluatedRevision(revision);
      }
    } catch (e) {
      if (request.signal.aborted) return;
      const details = e instanceof ApiError ? e.details as { warnings?: string[] } | undefined : undefined;
      setWarnings(details?.warnings ?? []);
      setError(e instanceof Error ? e.message : "The comparison failed. Try again.");
    } finally {
      if (inFlight.current === request) {
        inFlight.current = null;
        if (!request.signal.aborted) setBusy(false);
      }
    }
  }
  const name = (position: number) => columns[position - 1]?.label ?? `Column ${position}`;
  return (
    <details className="checker-tool my-4">
      <summary className="cursor-pointer font-medium">Evaluate for ML</summary>
      <div className="checker-tool-body">
        <form onSubmit={compare} onChange={() => { setReport(null); setError(""); }}>
          <fieldset disabled={locked || busy} className="grid min-w-0 gap-3">
            <legend className="sr-only">Prediction comparison settings</legend>
            <div className="checker-fields">
              <label className="grid min-w-0 gap-1 text-sm">
                Derived column
                <select className="min-w-0 max-w-full" value={chosenCandidate} onChange={(event) => {
                  const position = Number(event.target.value);
                  setCandidate(position);
                  if (position === target) setTarget(0);
                }}>
                  {derived.map((position) => <option key={position} value={position}>{name(position)}</option>)}
                </select>
              </label>
              <label className="grid min-w-0 gap-1 text-sm">
                Prediction target
                <select className="min-w-0 max-w-full" value={chosenTarget} onChange={(event) => setTarget(Number(event.target.value))}>
                  <option value={0}>Choose a target</option>
                  {columns.filter(({ position }) => position !== chosenCandidate).map(({ position, label }) => (
                    <option key={position} value={position}>{label}</option>
                  ))}
                </select>
              </label>
              <label className="grid min-w-0 gap-1 text-sm">
                Task
                <select className="min-w-0 max-w-full" value={task} onChange={(event) => setTask(event.target.value as EvaluationChoices["task"])}>
                  <option value="regression">Numeric regression</option>
                  <option value="classification">Binary classification</option>
                </select>
              </label>
            </div>
            <details>
              <summary className="cursor-pointer text-sm">Exclude predictors</summary>
              <p className="muted">Exclude columns you would not know at prediction time.</p>
              <div className="checker-fields">
                {columns.filter(({ position, type }) => position !== chosenTarget && position !== chosenCandidate && (type === "number" || derived.includes(position))).map(({ position, label }) => (
                  <label key={position} className="flex min-h-11 min-w-0 items-center gap-2 text-sm [overflow-wrap:anywhere]">
                    <input type="checkbox" checked={excluded.includes(position)} onChange={(event) => setExcluded(event.target.checked
                      ? [...excluded, position] : excluded.filter((current) => current !== position))} />
                    {label}
                  </label>
                ))}
              </div>
            </details>
            {warnings.length > 0 && (
              <div className="notice [overflow-wrap:anywhere]">
                <ul className="list-disc pl-5">{warnings.map((warning) => <li key={warning}>{warning}</li>)}</ul>
                <label className="flex min-h-11 items-center gap-2">
                  <input type="checkbox" checked={independent} onChange={(event) => setIndependent(event.target.checked)} />
                  Use random folds for this comparison
                </label>
              </div>
            )}
          </fieldset>
          <Button type="submit" variant="secondary" className="mt-3" aria-disabled={locked} loading={busy} disabled={!chosenTarget || (warnings.length > 0 && !independent)}>
            Compare models
          </Button>
        </form>
        {error && <p role="alert" className="error">{error}</p>}
        <div role="status" aria-atomic="true" className="comparison-status">
          {busy ? "Comparing models…" : stale ? "The working copy changed. Run the comparison again for the current revision."
            : report && !error ? `Comparison complete. ${report.verdict}` : ""}
        </div>
        {report && !stale && !error && (
          <section aria-labelledby="evaluation-result-title" className="evaluation-result mt-5">
            <h3 id="evaluation-result-title">Model comparison</h3>
            <p>{report.model} · {report.eligibleRows.toLocaleString("en-US")} eligible rows</p>
            <p className="muted">{report.excludedRows.rejected} rejected · {report.excludedRows.unusableTarget} without a usable target</p>
            <dl className="evaluation-scores my-3 grid grid-cols-2 gap-3">
              <div><dt>Baseline</dt><dd>{score(report.baseline)}</dd></div>
              <div><dt>With {name(report.candidate)}</dt><dd>{score(report.enhanced)}</dd></div>
            </dl>
            <p>{report.metric} · {task === "regression" ? "Lower is better" : "Higher is better"}</p>
            <p className="my-2 font-medium">{report.verdict === "no clear difference" ? "No clear difference across folds"
              : report.verdict === "improved" ? "The new column improved this comparison" : "The new column scored worse in this comparison"}</p>
            <p className="muted">Result for this dataset and model. Performance on new data may differ.</p>
            <p className="mt-3 [overflow-wrap:anywhere]">
              Baseline predictors: {report.baselineFeatures.length ? report.baselineFeatures.map(name).join(", ") : task === "regression" ? "training mean" : "training majority"}
            </p>
            <table className="evaluation-folds mt-3 w-full text-left text-sm tabular-nums">
              <caption className="sr-only">Scores on each shared test fold</caption>
              <thead><tr><th scope="col">Fold</th><th scope="col">Baseline</th><th scope="col">With column</th><th scope="col">Gain</th></tr></thead>
              <tbody>
                {report.folds.map((fold, index) => (
                  <tr key={index}><th scope="row" aria-label={`Fold ${index + 1}, ${fold.rows} rows`}>{index + 1}</th>
                    <td>{score(fold.baseline)}</td><td>{score(fold.enhanced)}</td><td>{signed(fold.improvement)}</td></tr>
                ))}
              </tbody>
            </table>
            {report.dropped.length > 0 && (
              <details className="mt-3">
                <summary className="cursor-pointer text-sm">Excluded predictors ({report.dropped.length})</summary>
                <ul className="list-disc pl-5 text-sm [overflow-wrap:anywhere]">
                  {report.dropped.map(({ position, reason }) => <li key={position}>{name(position)}: {reason}</li>)}
                </ul>
              </details>
            )}
          </section>
        )}
      </div>
    </details>
  );
}
