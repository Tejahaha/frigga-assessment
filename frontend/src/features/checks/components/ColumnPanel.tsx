import { useLayoutEffect, useRef, useState } from "react";
import { Search } from "lucide-react";
import { Button } from "../../../shared/ui/arc/button/button.js";
import type { Column, ColumnOverride, ColumnType, DateOrder } from "../../../shared/csv/types.js";

const TYPE_LABELS: Record<ColumnType, string> = { text: "Text", number: "Number", date: "Date", email: "Email" };
const PAGE_SIZE = 6;
const initialView = { query: "", type: "", attention: false, page: 0 };

export default function ColumnPanel({ columns, applied, busy, locked, error, problemColumns, target, onRecheck }: {
  columns: Column[];
  applied: ColumnOverride[];
  busy: boolean;
  /** An import of the current rows is running. */
  locked: boolean;
  error: string;
  problemColumns: ReadonlySet<number>;
  target: { position: number; control: "type" | "date" } | null;
  onRecheck: (overrides: ColumnOverride[]) => void;
}) {
  const committed = new Map(applied.map((override) => [override.position, override]));
  const disabled = busy || locked;
  const [view, setView] = useState(initialView);
  const [lastTarget, setLastTarget] = useState(target);
  const list = useRef<HTMLUListElement>(null);
  const range = useRef<HTMLSpanElement>(null);
  const focusedRule = useRef<HTMLElement | null>(null);
  const query = view.query.trim().toLocaleLowerCase();

  if (target !== lastTarget) {
    setLastTarget(target);
    if (target) {
      const index = columns.findIndex((column) => column.position === target.position);
      setView({ ...initialView, page: Math.floor(Math.max(0, index) / PAGE_SIZE) });
    }
  }

  const filtered = columns.filter((column) =>
    (!query || column.label.toLocaleLowerCase().includes(query) || column.originalLabel.toLocaleLowerCase().includes(query)) &&
    (!view.type || (committed.get(column.position)?.type ?? column.type) === view.type) &&
    (!view.attention || problemColumns.has(column.position)),
  );
  const pages = Math.max(1, Math.ceil(filtered.length / PAGE_SIZE));
  const page = Math.min(view.page, pages - 1);
  const start = page * PAGE_SIZE;
  const visible = filtered.slice(start, start + PAGE_SIZE);
  const hasFilters = !!(view.query || view.type || view.attention);

  useLayoutEffect(() => {
    if (target) list.current?.querySelector<HTMLElement>(`[data-rule="${target.control}-${target.position}"]`)?.focus();
  }, [target]);

  useLayoutEffect(() => {
    if (focusedRule.current && !focusedRule.current.isConnected && document.activeElement === document.body) {
      focusedRule.current = null;
      range.current?.focus();
    }
  });

  function change(position: number, setting: Partial<ColumnOverride>) {
    if (disabled) return;
    const next = committed.set(position, { ...committed.get(position), ...setting, position });
    onRecheck([...next.values()]);
  }

  return (
    <div className="column-editor">
      <div className="column-toolbar">
        <label className="column-search">
          <span>Find a column</span>
          <span><Search size={16} strokeWidth={1.75} aria-hidden="true" />
            <input type="search" value={view.query} placeholder="Column name" onChange={(event) => setView({ ...view, query: event.target.value, page: 0 })} />
          </span>
        </label>
        <label>Type
          <select value={view.type} onChange={(event) => setView({ ...view, type: event.target.value, page: 0 })}>
            <option value="">All types</option>
            {Object.entries(TYPE_LABELS).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
          </select>
        </label>
        <label className="attention-filter">
          <input type="checkbox" checked={view.attention} onChange={(event) => setView({ ...view, attention: event.target.checked, page: 0 })} />
          Needs attention
        </label>
        {hasFilters && <Button type="button" variant="ghost" onClick={(event) => {
          event.currentTarget.closest(".column-toolbar")?.querySelector<HTMLInputElement>("input[type=search]")?.focus();
          setView(initialView);
        }}>Clear filters</Button>}
      </div>
      <div className="column-range">
        <span ref={range} tabIndex={-1} role="status">
          {filtered.length ? `Columns ${start + 1}–${start + visible.length} of ${filtered.length}` : "No matching columns"}
          {filtered.length !== columns.length && ` · ${columns.length - filtered.length} hidden by filters`}
        </span>
        {pages > 1 && <div className="column-pagination" aria-label="Column pages">
          <Button type="button" size="sm" variant="secondary" aria-disabled={page === 0} onClick={() => setView({ ...view, page: page - 1 })}>Previous columns</Button>
          <Button type="button" size="sm" variant="secondary" aria-disabled={page + 1 === pages} onClick={() => setView({ ...view, page: page + 1 })}>Next columns</Button>
        </div>}
      </div>
      {error && <p className="error" role="alert">{error}</p>}
      <ul className="column-rows" ref={list} onFocus={(event) => { focusedRule.current = event.target; }}>
        {visible.map((column) => {
          const setting = committed.get(column.position);
          const type = setting?.type ?? column.type;
          return (
            <li key={column.position} className="column-row">
              <div className="column-name">
                <strong>{column.label}</strong>
                <span className="muted block">
                  {column.evidence} of {column.nonBlank} match · {column.blank} blank
                </span>
              </div>
              <div className="column-controls">
              <select className="column-type-control" data-rule={`type-${column.position}`}
                aria-label={`Type for ${column.label}`}
                value={type}
                aria-disabled={disabled}
                onChange={(e) => change(column.position, { type: e.target.value as ColumnType })}
              >
                {Object.entries(TYPE_LABELS).map(([value, label]) => (
                  <option key={value} value={value}>{label}</option>
                ))}
              </select>
              {type === "date" && (
                <select className="column-date-control" data-rule={`date-${column.position}`}
                  aria-label={`Date order for ${column.label}`}
                  value={(setting && "dateOrder" in setting ? setting.dateOrder : column.dateOrder) ?? ""}
                  aria-disabled={disabled}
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
                    aria-disabled={disabled}
                    onChange={(e) => change(column.position, { [rule]: e.target.checked })}
                  />
                  {rule === "required" ? "Required" : "Unique"}
                </label>
              ))}
              </div>
            </li>
          );
        })}
      </ul>
    </div>
  );
}
