// The file's columns: inferred type and evidence, plus the settings the user can change.
// Edits stay here until "Recheck", which runs the same file through the rules again.
import { useState } from "react";
import { Button } from "./components/arc/button/button.js";
import type { Column, ColumnOverride, ColumnType, DateOrder } from "../../backend/core/src/index.js";

const TYPE_LABELS: Record<ColumnType, string> = { text: "Text", number: "Number", date: "Date", email: "Email" };

export default function ColumnPanel({ columns, applied, busy, locked, onRecheck }: {
  columns: Column[];
  applied: ColumnOverride[];
  busy: boolean;
  /** An import of the current rows is running. */
  locked: boolean;
  onRecheck: (overrides: ColumnOverride[]) => void;
}) {
  const [draft, setDraft] = useState(() => new Map(applied.map((o) => [o.position, o])));
  const needsDate = columns.some((column) => column.needsDateOrder);
  const [open, setOpen] = useState(needsDate);

  function change(position: number, setting: Partial<ColumnOverride>) {
    setDraft((previous) => new Map(previous).set(position, { ...previous.get(position), ...setting, position }));
  }

  return (
    <details className="my-4" open={open} onToggle={(event) => setOpen(event.currentTarget.open)}>
      <summary className="cursor-pointer font-medium">
        Columns ({columns.length}){needsDate ? ": choose a date order" : ""}
      </summary>
      <p className="muted">Blank cells are only flagged, unless you mark the column required.</p>
      {/* A wrapping list, not a table: on a phone the column name stays beside its controls. */}
      <ul className="m-0 mb-4 list-none p-0">
        {columns.map((column) => {
          const setting = draft.get(column.position);
          const type = setting?.type ?? column.type;
          return (
            <li key={column.position} className="flex flex-wrap items-center gap-x-4 gap-y-2 border-b border-app-border py-3">
              <div className="min-w-[10rem] flex-1 [overflow-wrap:anywhere]">
                <strong>{column.label}</strong>
                <span className="muted block">
                  {column.evidence} of {column.nonBlank} match · {column.blank} blank
                </span>
              </div>
              <select
                aria-label={`Type for ${column.label}`}
                value={type}
                disabled={busy}
                onChange={(e) => change(column.position, { type: e.target.value as ColumnType })}
              >
                {Object.entries(TYPE_LABELS).map(([value, label]) => (
                  <option key={value} value={value}>{label}</option>
                ))}
              </select>
              {type === "date" && (
                <select
                  aria-label={`Date order for ${column.label}`}
                  value={(setting && "dateOrder" in setting ? setting.dateOrder : column.dateOrder) ?? ""}
                  disabled={busy}
                  onChange={(e) => change(column.position, { dateOrder: (e.target.value || undefined) as DateOrder | undefined })}
                >
                  <option value="">{column.needsDateOrder ? "Choose day/month order" : "Automatic"}</option>
                  <option value="DMY">Day/month/year</option>
                  <option value="MDY">Month/day/year</option>
                </select>
              )}
              {(["required", "unique"] as const).map((rule) => (
                <label key={rule} className="flex min-h-11 items-center gap-2">
                  <input
                    type="checkbox"
                    aria-label={`${column.label} ${rule}`}
                    checked={setting?.[rule] ?? column[rule]}
                    disabled={busy}
                    onChange={(e) => change(column.position, { [rule]: e.target.checked })}
                  />
                  {rule === "required" ? "Required" : "Unique"}
                </label>
              ))}
            </li>
          );
        })}
      </ul>
      <Button variant="secondary" disabled={busy || locked} onClick={() => onRecheck([...draft.values()])}>
        {busy ? "Rechecking…" : "Recheck"}
      </Button>
    </details>
  );
}
