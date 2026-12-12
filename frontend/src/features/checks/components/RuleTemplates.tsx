// Saved column rules, matched to a file by column name. They live in this browser only:
// column names never reach the server's database.
import { useState } from "react";
import type { Column, ColumnOverride } from "../../../shared/csv/types.js";
import { Button } from "../../../shared/ui/arc/button/button.js";

type Rule = Omit<ColumnOverride, "position"> & { column: string };
export type RuleTemplate = { name: string; rules: Rule[] };

const normal = (label: string) => label.trim().toLowerCase();

export function toTemplate(name: string, columns: Column[], overrides: ColumnOverride[]): RuleTemplate {
  return { name, rules: overrides.map(({ position, ...rule }) => ({ ...rule, column: columns[position - 1].originalLabel })) };
}

/** Rules for this file, plus the template's columns it does not have. */
export function fromTemplate(template: RuleTemplate, columns: Column[]) {
  const free = [...columns];
  const overrides: ColumnOverride[] = [];
  const missing: string[] = [];
  for (const { column, ...rule } of template.rules) {
    const index = free.findIndex((candidate) => normal(candidate.originalLabel) === normal(column));
    if (index < 0) missing.push(column);
    else overrides.push({ ...rule, position: free.splice(index, 1)[0].position });
  }
  return { overrides, missing };
}

const storageKey = (userId: string) => `anycsv-rule-templates:${userId}`;

function load(userId: string): RuleTemplate[] {
  try {
    const saved: unknown = JSON.parse(localStorage.getItem(storageKey(userId)) ?? "[]");
    return Array.isArray(saved) ? saved.filter((item) => typeof item?.name === "string" && Array.isArray(item.rules)
      && item.rules.every((rule: Rule | null) => typeof rule?.column === "string")) : [];
  } catch {
    return [];
  }
}

export default function RuleTemplates({ userId, columns, applied, disabled, onApply }: {
  userId: string;
  columns: Column[];
  applied: ColumnOverride[];
  disabled: boolean;
  onApply: (overrides: ColumnOverride[]) => void;
}) {
  const [templates, setTemplates] = useState(() => load(userId));
  const [selected, setSelected] = useState(templates[0]?.name ?? "");
  const [name, setName] = useState("");
  const [note, setNote] = useState("");
  const template = templates.find((item) => item.name === selected);

  function store(next: RuleTemplate[], message: string) {
    try {
      localStorage.setItem(storageKey(userId), JSON.stringify(next));
    } catch {
      setNote("This browser did not allow the change to be saved.");
      return false;
    }
    setTemplates(next);
    setNote(message);
    return true;
  }

  function save(event: React.FormEvent) {
    event.preventDefault();
    const title = name.trim();
    if (!title || !applied.length) return;
    const replaced = templates.some((item) => item.name === title);
    const next = [...templates.filter((item) => item.name !== title), toTemplate(title, columns, applied)];
    if (!store(next, `${replaced ? "Replaced" : "Saved"} “${title}” in this browser.`)) return;
    setSelected(title);
    setName("");
  }

  function apply() {
    if (!template || disabled) return;
    const { overrides, missing } = fromTemplate(template, columns);
    if (!overrides.length) {
      setNote(`No column in this file matches “${template.name}”.`);
      return;
    }
    setNote(missing.length ? `Using “${template.name}”. Not in this file: ${missing.join(", ")}.` : `Using “${template.name}”.`);
    onApply(overrides);
  }

  function remove() {
    const next = templates.filter((item) => item.name !== selected);
    if (store(next, `Deleted “${selected}”.`)) setSelected(next[0]?.name ?? "");
  }

  return (
    <div className="rule-templates" role="group" aria-label="Rule templates">
      {templates.length > 0 && (
        <div>
          <label>Saved template
            <select value={selected} onChange={(event) => setSelected(event.target.value)}>
              {templates.map((item) => <option key={item.name} value={item.name}>{item.name}</option>)}
            </select>
          </label>
          <Button type="button" variant="secondary" aria-label="Apply template" aria-disabled={disabled} onClick={apply}>Apply</Button>
          <Button type="button" variant="ghost" aria-label="Delete template" onClick={remove}>Delete</Button>
        </div>
      )}
      <form onSubmit={save}>
        <label>Template name
          <input type="text" value={name} maxLength={60} placeholder="Hiring import" onChange={(event) => setName(event.target.value)} />
        </label>
        <Button type="submit" variant="secondary" disabled={!applied.length || !name.trim()}>Save template</Button>
      </form>
      <p className="muted" role="status">{note || (applied.length ? "Saves the rules you changed, in this browser." : "Change a rule below, then save it here to reuse on the next file.")}</p>
    </div>
  );
}
