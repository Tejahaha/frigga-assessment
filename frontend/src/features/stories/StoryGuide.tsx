import { csvPolicy } from "../../shared/csv/csv.policy.js";
import { useEffect, useState } from "react";
import { ArrowLeft, ArrowRight, RotateCcw, X } from "lucide-react";
import { Button } from "../../shared/ui/arc/button/button.js";

import { stories, type Story } from "./stories.js";

/** What a visitor's own file needs. Numbers come from the limits the server enforces. */
export function CsvChecklist() {
  const { maxFileBytes, maxDataRecords, maxColumns } = csvPolicy;
  return (
    <ul className="csv-checklist">
      <li>Any CSV with a header row: applicants, orders, contacts, sign-ups, bank exports</li>
      <li>Up to {maxFileBytes / 1_048_576} MiB, {maxDataRecords.toLocaleString("en-US")} rows and {maxColumns} columns</li>
      <li>Commas, semicolons, tabs or | between values</li>
      <li>Excel file? In Excel, choose Save As → CSV UTF-8 first</li>
    </ul>
  );
}

export function StoryPicker({ disabled, onStart }: { disabled: boolean; onStart: (story: Story) => void }) {
  return (
    <ul className="story-list">
      {stories.map((story) => (
        <li key={story.id}>
          <button type="button" aria-disabled={disabled} onClick={() => { if (!disabled) onStart(story); }}>
            <strong>{story.title}</strong>
            <span>{story.problem}</span>
          </button>
        </li>
      ))}
    </ul>
  );
}

/** Docked guide: one step at a time. Each step scrolls to, and outlines, the part it talks about. */
export default function StoryGuide({ story, ready, busy, onStart, onRestart, onOwnFile, onClose }: {
  story: Story;
  /** Results are on screen, so targets exist. */
  ready: boolean;
  busy: boolean;
  onStart: (story: Story) => void;
  onRestart: () => void;
  onOwnFile: () => void;
  onClose: () => void;
}) {
  const [at, setAt] = useState(0);
  const step = story.steps[at];
  const next = stories[stories.indexOf(story) + 1];

  useEffect(() => {
    const element = ready && step ? document.querySelector(step.target) : null;
    if (!element) return;
    element.setAttribute("data-story-target", "");
    const calm = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    element.scrollIntoView?.({ block: "start", behavior: calm ? "auto" : "smooth" });
    return () => element.removeAttribute("data-story-target");
  }, [ready, step]);

  return (
    <aside className="story-guide" aria-label={`Story: ${story.title}`}>
      <header>
        <strong>{story.title}</strong>
        <span>{step ? `Step ${at + 1} of ${story.steps.length}` : "Done"}</span>
        <Button type="button" size="sm" variant="ghost" aria-label="Close story" onClick={onClose}><X size={16} aria-hidden="true" /></Button>
      </header>
      <div role="status">
        {step ? <p>{ready ? step.text : busy ? "Checking the sample file…" : "The sample is not loaded. Press “Reload sample”."}</p> : (
          <>
            <p>That’s it. Now try your own file:</p>
            <CsvChecklist />
          </>
        )}
      </div>
      <footer>
        {at > 0 && <Button type="button" size="sm" variant="ghost" onClick={() => setAt(at - 1)}><ArrowLeft size={15} aria-hidden="true" />Back</Button>}
        <Button type="button" size="sm" variant="ghost" aria-disabled={busy} onClick={() => { if (!busy) onRestart(); }}><RotateCcw size={15} aria-hidden="true" />Reload sample</Button>
        {step
          ? <Button type="button" size="sm" aria-disabled={!ready} onClick={() => { if (ready) setAt(at + 1); }}>{at + 1 === story.steps.length ? "Finish" : "Next"}<ArrowRight size={15} aria-hidden="true" /></Button>
          : <>
            {next && <Button type="button" size="sm" variant="secondary" onClick={() => onStart(next)}>Next story: {next.title}</Button>}
            <Button type="button" size="sm" onClick={onOwnFile}>Use my own CSV</Button>
          </>}
      </footer>
    </aside>
  );
}
