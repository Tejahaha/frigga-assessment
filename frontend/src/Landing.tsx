/// <reference types="vite/client" />
import { useLayoutEffect, useRef, useState } from "react";
import { motion, useReducedMotion, useAnimationControls } from "motion/react";
import {
  ArrowUpRight,
  Check,
  FileText,
  ShieldCheck,
  AlertCircle,
  Copy,
  ArrowDownToLine,
} from "lucide-react";
import { Button } from "./components/arc/button/button.js";
import SegmentedControl from "./components/arc/segmented-control/segmented-control.js";
import { motionTokens } from "./components/arc/motion-tokens.js";
import BrandFibers from "./components/BrandFibers.js";
import StrokeText from "./components/StrokeText.js";
import { downloadDemo } from "./download.js";

// Three real records from public/demo.csv, shown in the hero record card (first three columns).
const fields = ["order_id", "product", "contact_email"] as const;
const examples = {
  pass: {
    record: 2,
    order_id: "000001",
    product: "Desk lamp",
    contact_email: "buyer1@example.test",
    field: "",
    issue: "Passed our checks",
    note: "This record can join the cleaned CSV.",
  },
  invalid: {
    record: 100,
    order_id: "000099",
    product: "Cable",
    contact_email: "missing-at",
    field: "contact_email",
    issue: '"missing-at" is not a valid email: it needs a name, @ and a dotted domain.',
    note: "This record stays out of the cleaned CSV.",
  },
  duplicate: {
    record: 101,
    order_id: "000001",
    product: "Desk lamp",
    contact_email: "buyer1@example.test",
    field: "",
    issue: "Same as record 2 in every cell.",
    note: "The first occurrence keeps its place.",
  },
} as const;
type Example = keyof typeof examples;
const title = "Check your CSV\nbefore import";
const demoVideo = (import.meta.env.VITE_DEMO_VIDEO_URL as string | undefined)?.trim();

export default function Landing() {
  const [selected, setSelected] = useState<Example>("pass");
  const [error, setError] = useState("");
  const [demoStatus, setDemoStatus] = useState("");
  const [demoPending, setDemoPending] = useState(false);
  const demoRequest = useRef(false);
  const previousCase = useRef<Example>("pass");
  const reduced = useReducedMotion();
  const controls = useAnimationControls();
  const row = examples[selected];
  const isPass = selected === "pass";
  useLayoutEffect(() => {
    if (previousCase.current === selected) return;
    previousCase.current = selected;
    controls.stop();
    if (reduced || window.matchMedia("(prefers-reduced-motion: reduce)").matches) controls.set({ opacity: 1, y: 0 });
    else void controls.start({ opacity: [.83, 1], y: 0, transition: { duration: motionTokens.duration.feedback, ease: [...motionTokens.ease.standard] } });
  }, [selected, reduced, controls]);
  async function demo() {
    if (demoRequest.current) return;
    demoRequest.current = true;
    setDemoPending(true);
    setError("");
    setDemoStatus("");
    try {
      await downloadDemo();
      setDemoStatus("Demo CSV downloaded.");
    } catch {
      setError("Demo download unavailable. Open the checker to try your own CSV.");
    } finally {
      demoRequest.current = false;
      setDemoPending(false);
    }
  }
  return (
    <main id="main-content">
      <section className="hero-viewport relative isolate" aria-labelledby="landing-title">
        <div className="hero-fibers" aria-hidden="true">
          <BrandFibers intro />
        </div>
        <div className="hero page-container">
          <div className="hero-copy">
            <h1 id="landing-title" tabIndex={-1}>
              <StrokeText className="hero-title-line" text={title} hoverRedraw />
            </h1>
            <p>
              Catch broken rows, invalid values and duplicates before import.
            </p>
            <div className="hero-actions">
              <a className="action-link" href="/check">
                Open checker{" "}
                <ArrowUpRight size={16} strokeWidth={1.75} aria-hidden="true" />
              </a>
              <div className="demo-action flex flex-col items-start gap-1 max-[520px]:w-full max-[520px]:items-stretch">
                <Button size="lg" className="max-[520px]:w-full" variant="secondary" aria-busy={demoPending} aria-disabled={demoPending} onClick={() => void demo()}>
                  Download 100-row demo CSV{" "}
                  <ArrowDownToLine
                    size={16}
                    strokeWidth={1.5}
                    aria-hidden="true"
                  />
                </Button>
                <span className="demo-label">Fictional sample data</span>
              </div>
            </div>
            {demoStatus && <p className="demo-label" role="status">{demoStatus}</p>}
            {error && (
              <p role="alert" className="error">
                {error}
              </p>
            )}
            <p className="hero-footnote">
              Works with any headered, comma-separated CSV
            </p>
          </div>
          <div className="record-scene">
            <div className="record-caption">
              <FileText size={16} strokeWidth={1.5} aria-hidden="true" />
              <span>Example from the demo CSV</span>
            </div>
            <div className="record-sheet" data-case={selected}>
              <div className="record-heading">
                <span>Record {row.record}</span>
                <span
                  className={
                    isPass ? "status-tag good" : "status-tag attention"
                  }
                >
                  {isPass ? (
                    <Check size={16} strokeWidth={1.5} aria-hidden="true" />
                  ) : (
                    <AlertCircle
                      size={16}
                      strokeWidth={1.5}
                      aria-hidden="true"
                    />
                  )}{" "}
                  {isPass ? "Passing" : "Needs attention"}
                </span>
              </div>
              <motion.div
                className="record-fields"
                animate={controls}
                initial={false}
              >
                <dl>
                  {fields.map((field) => (
                    <div
                      className={
                        row.field === field
                          ? "record-field invalid"
                          : "record-field"
                      }
                      key={field}
                    >
                      <dt>{field}</dt>
                      <dd>
                        {row[field].trim() ? (
                          row[field]
                        ) : (
                          <span className="missing-value">Missing value</span>
                        )}
                      </dd>
                      {row.field === field && (
                        <span className="field-mark" aria-hidden="true">
                          <AlertCircle
                            size={16}
                            strokeWidth={1.5}
                            aria-hidden="true"
                          />
                        </span>
                      )}
                    </div>
                  ))}
                </dl>
                {selected === "duplicate" && (
                  <div className="duplicate-reference">
                    <Copy size={16} strokeWidth={1.5} aria-hidden="true" />
                    <div>
                      <span>First seen at record 2</span>
                      <code>000001</code>
                    </div>
                  </div>
                )}
              </motion.div>
              <motion.div
                className="record-decision"
                animate={controls}
                initial={false}
              >
                <span
                  className={
                    isPass ? "decision-icon good" : "decision-icon attention"
                  }
                >
                  {isPass ? (
                    <Check size={16} strokeWidth={1.5} aria-hidden="true" />
                  ) : (
                    <AlertCircle
                      size={16}
                      strokeWidth={1.5}
                      aria-hidden="true"
                    />
                  )}
                </span>
                <div>
                  <p className="decision-title">{row.issue}</p>
                  <p>{row.note}</p>
                </div>
              </motion.div>
            </div>
            <div className="case-control">
              <SegmentedControl
                label="Demo record example"
                value={selected}
                onValueChange={(value) => setSelected(value as Example)}
                options={[
                  { value: "pass", label: "Passing" },
                  { value: "invalid", label: "Invalid email" },
                  { value: "duplicate", label: "Duplicate" },
                ]}
                fullWidth
              />
            </div>
            <p className="case-note" role="status" aria-live="polite">
              Record {row.record}: {row.issue}
            </p>
          </div>
        </div>
      </section>
      {demoVideo && (
        <section className="demo-film page-container" aria-label="CSV Preflight video demonstration">
          <video controls playsInline preload="none" src={demoVideo} aria-label="CSV Preflight demo video" />
        </section>
      )}
      <section
        id="how-it-works"
        className="workflow page-container border-t border-app-border pt-20 pb-24 max-[800px]:py-16"
        aria-labelledby="workflow-title"
      >
        <div className="section-heading">
          <h2 id="workflow-title">From raw rows to ready data.</h2>
          <p>Check a CSV, resolve flagged records, then take the passing rows to your next tool.</p>
        </div>
        <div className="workflow-visual relative isolate mt-12 min-h-[360px] overflow-hidden rounded-app-panel border border-app-border bg-app-surface max-[800px]:mt-9 max-[520px]:mt-7 max-[520px]:min-h-[340px]">
          <img
            src="/workflow-illustration.png"
            alt="A CSV moving through a review, with passing rows continuing into a clean spreadsheet."
            loading="lazy"
            width="1536"
            height="1024"
          />
          <div className="workflow-overlay absolute inset-0 grid place-items-center px-[12%] text-center [text-wrap:balance] max-[520px]:px-[8%]">
            <p className="workflow-stages">
              Choose a file <span aria-hidden="true">·</span> Review flagged
              rows <span aria-hidden="true">·</span> Export passing records
            </p>
          </div>
        </div>
      </section>
      <section
        className="privacy-band page-container flex items-center justify-between gap-12 border-y border-app-border py-10 max-[1100px]:items-start max-[1100px]:flex-col max-[1100px]:gap-8 max-[520px]:gap-7 max-[520px]:py-8"
        aria-labelledby="privacy-title"
      >
        <div className="privacy-message flex items-start gap-5 max-[520px]:gap-4">
          <ShieldCheck size={28} strokeWidth={1.5} aria-hidden="true" />
          <div>
            <h2 id="privacy-title">What Preflight keeps</h2>
            <p>
              Your check history stores summary counts. Working files stay in your tab. Import and comparison jobs can use encrypted temporary copies.
            </p>
          </div>
        </div>
        <dl className="limit-list m-0 flex shrink-0 gap-8 max-[1100px]:gap-12 max-[520px]:w-full max-[520px]:justify-between max-[520px]:gap-3">
          <div>
            <dt>File size</dt>
            <dd>1 MiB</dd>
          </div>
          <div>
            <dt>Data records</dt>
            <dd>5,000</dd>
          </div>
          <div>
            <dt>Characters / field</dt>
            <dd>4,096</dd>
          </div>
        </dl>
      </section>
      <div className="closing-link page-container flex items-center justify-between py-12 max-[520px]:items-start max-[520px]:flex-col max-[520px]:gap-4 max-[520px]:py-8">
        <p>Check a file before your next import.</p>
        <a href="/check">
          Open checker{" "}
          <ArrowUpRight size={16} strokeWidth={1.5} aria-hidden="true" />
        </a>
      </div>
    </main>
  );
}
