import { useState } from "react";
import type { Column } from "../../backend/core/src/index.js";
import type { Operation, PreviewResult } from "../../backend/core/src/operations.js";
import { appConfig } from "../../shared/app.config.js";
import { Button } from "./components/arc/button/button.js";

const labels: Record<Operation["kind"], string> = {
  remove_duplicates: "Remove duplicates",
  align_dates: "Align dates",
  fill_blanks: "Fill blanks",
  multiply: "Multiply two columns",
};

type Candidate = { operations: Operation[]; report: PreviewResult; revision: number };

export default function FixPanel({ columns, operations, revision, busy, locked, onPreview, onApply, onUndo }: {
  columns: Column[];
  operations: Operation[];
  revision: number;
  busy: boolean;
  locked: boolean;
  onPreview: (operations: Operation[]) => Promise<PreviewResult | null>;
  onApply: (operations: Operation[], report: PreviewResult) => void;
  onUndo: () => void;
}) {
  const [kind, setKind] = useState<Operation["kind"]>("remove_duplicates");
  const [position, setPosition] = useState(0);
  const [left, setLeft] = useState(columns.find((column) => /unit.?price|price/i.test(column.originalLabel))?.position ?? 1);
  const [right, setRight] = useState(columns.find((column) => /quantity|qty/i.test(column.originalLabel))?.position ?? Math.min(2, columns.length));
  const [name, setName] = useState("total");
  const [value, setValue] = useState("");
  const [draft, setDraft] = useState<Candidate | null>(null);
  const candidate = draft?.revision === revision ? draft : null;
  const effect = candidate?.report.effects.at(-1);
  const disabled = busy || locked;
  const full = operations.length >= appConfig.csv.maxOperations;
  const eligible = kind === "remove_duplicates" ? columns.filter((column) => column.unique)
    : kind === "align_dates" ? columns.filter((column) => column.type === "date" && !column.needsDateOrder)
    : columns;
  const target = eligible.some((column) => column.position === position)
    ? position : kind === "remove_duplicates" ? 0 : eligible[0]?.position ?? 0;
  const sourceLeft = left <= columns.length ? left : 1;
  const sourceRight = right <= columns.length ? right : 1;

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (disabled || full) return;
    const operation: Operation = kind === "multiply" ? { kind, left: sourceLeft, right: sourceRight, name }
      : kind === "fill_blanks" ? { kind, position: target, value }
      : kind === "align_dates" ? { kind, position: target }
      : { kind, position: target || null };
    setDraft(null);
    const next = [...operations, operation];
    const report = await onPreview(next);
    if (report) setDraft({ operations: next, report, revision });
  }

  const options = (list: Column[]) => list.map((column) =>
    <option key={column.position} value={column.position}>{column.label}</option>,
  );
  return (
    <details className="checker-tool my-4">
      <summary className="cursor-pointer font-medium">Fixes{operations.length ? ` (${operations.length} applied)` : ""}</summary>
      <div className="checker-tool-body">
        {operations.length > 0 && (
          <>
            <ol className="mb-3 list-decimal space-y-1 pl-5 text-sm">
              {operations.map((operation, i) => (
                <li key={i} className="[overflow-wrap:anywhere]">
                  {labels[operation.kind]}{operation.kind === "multiply" ? `: ${operation.name}`
                    : operation.position ? `: ${columns[operation.position - 1]?.label}` : ": entire row"}
                </li>
              ))}
            </ol>
            <Button type="button" variant="secondary" disabled={disabled} onClick={() => {
              setDraft(null);
              onUndo();
            }}>Undo last</Button>
          </>
        )}
        <form onSubmit={submit} onChange={() => setDraft(null)}>
          <fieldset disabled={disabled} className="my-3 grid min-w-0 gap-3">
            <label className="grid min-w-0 gap-1 text-sm">
              Fix
              <select className="min-w-0 max-w-full" value={kind} onChange={(e) => {
                setKind(e.target.value as Operation["kind"]);
                setPosition(0);
              }}>
                {Object.entries(labels).map(([key, label]) => <option key={key} value={key}>{label}</option>)}
              </select>
            </label>
            {kind === "multiply" ? (
              <div className="checker-fields">
                <label className="grid min-w-0 gap-1 text-sm">
                  First column
                  <select className="min-w-0 max-w-full" value={sourceLeft} onChange={(e) => setLeft(Number(e.target.value))}>{options(columns)}</select>
                </label>
                <label className="grid min-w-0 gap-1 text-sm">
                  Second column
                  <select className="min-w-0 max-w-full" value={sourceRight} onChange={(e) => setRight(Number(e.target.value))}>{options(columns)}</select>
                </label>
                <label className="grid min-w-0 gap-1 text-sm">
                  New column name
                  <input className="min-w-0 rounded-md border border-app-border bg-transparent p-2" value={name} onChange={(e) => setName(e.target.value)} required />
                </label>
              </div>
            ) : (
              <label className="grid min-w-0 gap-1 text-sm">
                Column
                <select className="min-w-0 max-w-full" value={target} onChange={(e) => setPosition(Number(e.target.value))}>
                  {kind === "remove_duplicates" && <option value={0}>Entire row</option>}
                  {options(eligible)}
                </select>
              </label>
            )}
            {kind === "align_dates" && !target && <p>Choose a date column and resolve its order in Columns first.</p>}
            {kind === "fill_blanks" && (
              <label className="grid min-w-0 gap-1 text-sm">
                Replacement value
                <input className="min-w-0 rounded-md border border-app-border bg-transparent p-2" value={value} onChange={(e) => setValue(e.target.value)} required />
              </label>
            )}
          </fieldset>
          <Button type="submit" variant="secondary" disabled={disabled || full || (kind === "align_dates" && !target)}>Preview fix</Button>
          {full && <p>Undo a fix before adding more.</p>}
        </form>
        <p role="status" className="mt-3 text-sm">
          {busy ? "Rebuilding the working copy…" : effect ? `${effect.affectedRows} affected ${effect.affectedRows === 1 ? "row" : "rows"}` : ""}
        </p>
        {candidate && effect && (
          <div className="min-w-0 [overflow-wrap:anywhere]">
            <ul className="my-3 grid gap-2 text-sm">
              {effect.examples.map(({ record, before, after }) => (
                <li key={record} className="checker-preview-row">
                  <strong>Record {record}</strong>
                  <div>Before: {before.map((cell) => cell || "(blank)").join(" · ")}</div>
                  <div>After: {after.length ? after.map((cell) => cell || "(blank)").join(" · ") : "Removed"}</div>
                </li>
              ))}
            </ul>
            <div className="flex flex-wrap gap-2">
              <Button type="button" disabled={disabled || effect.affectedRows === 0} onClick={() => {
                onApply(candidate.operations, candidate.report);
                setDraft(null);
              }}>Apply</Button>
              <Button type="button" variant="ghost" onClick={() => setDraft(null)}>Cancel</Button>
            </div>
          </div>
        )}
      </div>
    </details>
  );
}
