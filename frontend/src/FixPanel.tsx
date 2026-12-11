import { useLayoutEffect, useRef, useState } from "react";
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

/** One sentence per fix: what it changes in the working copy. */
const hints: Record<Operation["kind"], string> = {
  remove_duplicates: "Keeps the first row and removes later rows that repeat it (the whole row, or one column you pick).",
  align_dates: "Rewrites every date in the column to one format (year-month-day).",
  fill_blanks: "Puts your value into every empty cell of the column.",
  multiply: "Adds a new column: first number × second number, for each row.",
};

type Candidate = { operations: Operation[]; report: PreviewResult; revision: number };

export default function FixPanel({ columns, operations, revision, busy, pending, locked, onPreview, onApply, onUndo }: {
  columns: Column[];
  operations: Operation[];
  revision: number;
  busy: boolean;
  pending: boolean;
  locked: boolean;
  onPreview: (operations: Operation[]) => Promise<PreviewResult | null>;
  onApply: (operations: Operation[], report: PreviewResult) => void;
  onUndo: () => void;
}) {
  const [kind, setKind] = useState<Operation["kind"]>("remove_duplicates");
  const [position, setPosition] = useState(0);
  // Default to price × quantity, else the first number columns. Any column can be picked:
  // small files often infer as text, and each row's values are checked when multiplied.
  const numbers = columns.filter((column) => column.type === "number");
  const find = (pattern: RegExp) => columns.find((column) => pattern.test(column.originalLabel))?.position;
  const [left, setLeft] = useState(find(/unit.?price|price/i) ?? numbers[0]?.position ?? 1);
  const [right, setRight] = useState(find(/quantity|qty/i) ?? numbers[1]?.position ?? Math.min(2, columns.length));
  const [name, setName] = useState("total");
  const [value, setValue] = useState("");
  const [draft, setDraft] = useState<Candidate | null>(null);
  const previewButton = useRef<HTMLButtonElement>(null);
  const undoButton = useRef<HTMLButtonElement>(null);
  const heading = useRef<HTMLDivElement>(null);
  const restore = useRef<{ revision: number; from: HTMLElement; action: "apply" | "undo" } | null>(null);
  const candidate = draft?.revision === revision ? draft : null;
  const effect = candidate?.report.effects.at(-1);
  const disabled = busy || locked;
  const full = operations.length >= appConfig.csv.maxOperations;
  const eligible = kind === "remove_duplicates" ? columns.filter((column) => column.unique)
    : kind === "align_dates" ? columns.filter((column) => column.type === "date" && !column.needsDateOrder)
    : columns;
  // Fill blanks starts on the first column that has empty cells.
  const firstChoice = kind === "fill_blanks" ? eligible.find((column) => column.blank > 0) ?? eligible[0] : eligible[0];
  const target = eligible.some((column) => column.position === position)
    ? position : kind === "remove_duplicates" ? 0 : firstChoice?.position ?? 0;
  const nothingToFill = kind === "fill_blanks" && columns[target - 1]?.blank === 0;
  const sourceLeft = left <= columns.length ? left : 1;
  const sourceRight = right <= columns.length ? right : 1;

  useLayoutEffect(() => {
    const request = restore.current;
    if (!request || busy) return;
    restore.current = null;
    if (request.revision === revision || (document.activeElement !== document.body && document.activeElement !== request.from)) return;
    const target = request.action === "apply" ? undoButton.current : previewButton.current;
    (target && !target.disabled ? target : heading.current)?.focus();
  }, [revision, busy]);

  function dismissPreview() {
    setDraft(null);
    previewButton.current?.focus();
  }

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
    <div>
      <div ref={heading} tabIndex={-1} className="checker-tool-body">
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
            <Button ref={undoButton} type="button" variant="secondary" aria-disabled={disabled} onClick={(event) => {
              restore.current = { revision, from: event.currentTarget, action: "undo" };
              setDraft(null);
              onUndo();
            }}>Undo last</Button>
          </>
        )}
        <form onSubmit={submit} onChange={() => setDraft(null)}>
          <fieldset disabled={disabled} className="fix-fields my-3 grid min-w-0 gap-3">
            <div className="grid min-w-0 gap-1">
            <label className="grid min-w-0 gap-1 text-sm">
              Fix
              <select className="min-w-0 max-w-full" value={kind} onChange={(e) => {
                setKind(e.target.value as Operation["kind"]);
                setPosition(0);
              }}>
                {Object.entries(labels).map(([key, label]) => <option key={key} value={key}>{label}</option>)}
              </select>
            </label>
            <p className="muted text-sm">{hints[kind]}</p>
            </div>
            {kind === "multiply" ? (
              <div className="checker-fields fix-wide">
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
                  {kind === "fill_blanks"
                    ? eligible.map((column) => (
                      <option key={column.position} value={column.position}>
                        {column.label} ({column.blank} empty)
                      </option>
                    ))
                    : options(eligible)}
                </select>
              </label>
            )}
            {kind === "align_dates" && !target && <p className="fix-wide">Choose a date column and choose its order in Column rules first.</p>}
            {nothingToFill && <p className="fix-wide">{columns[target - 1].label} has no empty cells, so there is nothing to fill. Pick a column with empty cells.</p>}
            {kind === "fill_blanks" && (
              <label className="fix-wide grid min-w-0 gap-1 text-sm">
                Replacement value
                <input className="min-w-0 rounded-md border border-app-border bg-transparent p-2" value={value} onChange={(e) => setValue(e.target.value)} required />
              </label>
            )}
          </fieldset>
          <Button ref={previewButton} type="submit" variant="secondary" aria-disabled={disabled} disabled={full || (kind === "align_dates" && !target) || nothingToFill}>Preview fix</Button>
          {full && <p>Undo a fix before adding more.</p>}
        </form>
        <p role="status" className="mt-3 text-sm">
          {pending ? "Rebuilding the working copy…" : effect ? (effect.affectedRows === 0 ? "No rows would change with this fix." : `${effect.affectedRows} ${effect.affectedRows === 1 ? "row" : "rows"} would change. Check the examples, then Apply.`) : ""}
        </p>
        {candidate && effect && (
          <div className="fix-preview min-w-0 [overflow-wrap:anywhere]" onKeyDown={(event) => {
            if (event.key === "Escape") dismissPreview();
          }}>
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
              {effect.affectedRows > 0 && <Button type="button" aria-disabled={disabled} onClick={(event) => {
                restore.current = { revision, from: event.currentTarget, action: "apply" };
                onApply(candidate.operations, candidate.report);
                setDraft(null);
              }}>Apply</Button>}
              <Button type="button" variant="ghost" onClick={dismissPreview}>{effect.affectedRows ? "Cancel" : "Done"}</Button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
