import { useState } from "react";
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
import ScrambledText from "./components/ScrambledText.js";
import GhostFibers from "./components/GhostFibers.js";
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
const exampleKeys = Object.keys(examples) as Example[];

export default function Landing() {
  const [selected, setSelected] = useState<Example>("pass");
  const [error, setError] = useState("");
  const reduced = useReducedMotion();
  const controls = useAnimationControls();
  const row = examples[selected];
  const isPass = selected === "pass";
  const pageNumber = String(exampleKeys.indexOf(selected) + 1).padStart(2, "0");

  // Switch example and replay a short fade-in (instant when reduced motion is on).
  function select(value: string) {
    if (value === selected) return;
    setSelected(value as Example);
    const reduceNow =
      reduced || window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    void controls.start(
      reduceNow
        ? { opacity: 1, y: 0, transition: { duration: 0 } }
        : {
            opacity: [0.55, 1],
            y: [6, 0],
            transition: {
              duration: 0.32,
              ease: [...motionTokens.ease.standard],
            },
          },
    );
  }
  function demo() {
    downloadDemo().catch(() =>
      setError(
        "Demo download unavailable. Open the checker to try your own CSV.",
      ),
    );
  }
  return (
    <main id="main-content">
      <section className="hero-viewport relative isolate" aria-labelledby="landing-title">
        <div className="hero-fibers" aria-hidden="true">
          <GhostFibers
            glowColor={"#7897ff"}
            secondaryColor={"#58bfb5"}
            lineColor={"#c9dcff"}
            gradient="across"
            layers={3}
            threads={48}
            density={0.7}
            twist={1.6}
            waves={1.2}
            volume={0.7}
            spread={1.25}
            fiberStyle={"dots"}
            depthOfField={0.85}
            thickness={1}
            foldGlow={1.3}
            hoverEffect="none"
            pulseOnClick={false}
            particles={0.18}
            sparkle={0.15}
            glow={0.35}
            grain={0.025}
            speed={0.35}
            dpr={1}
            intro
            mouseInteraction
          />
        </div>
        <div className="hero page-container grid grid-cols-[minmax(0,0.95fr)_minmax(0,1.05fr)] items-center gap-12 pt-[88px] pb-[112px] max-[1100px]:gap-8 max-[1100px]:pt-16 max-[1100px]:pb-20 max-[800px]:grid-cols-1 max-[800px]:gap-10 max-[800px]:pt-12 max-[800px]:pb-16 max-[520px]:pt-9">
          <div className="hero-copy">
            <h1 id="landing-title">
              <ScrambledText
                as="span"
                className="hero-title-line"
                effect="scramble"
                radius={100}
                duration={0.9}
                speed={0.5}
                scrambleChars=".:"
                clickBurst
                intro
              >
                {"Check your CSV\nbefore import"}
              </ScrambledText>
            </h1>
            <p>
              Catch broken rows, invalid values and duplicates before import.
            </p>
            <div className="hero-actions flex flex-wrap items-center gap-3 mt-8 max-[520px]:gap-2 max-[520px]:mt-7 max-[520px]:items-stretch">
              <a className="action-link inline-flex h-12 items-center justify-center gap-5 rounded-[var(--radius-control)] border border-app-primary bg-app-primary px-6 text-[length:var(--text-base)] font-medium text-app-primary-foreground shadow-[var(--shadow-primary-action)] transition-[background-color,box-shadow,transform] duration-[var(--duration-fast)] ease-[var(--ease-standard)] hover:-translate-y-px hover:bg-app-primary-strong hover:shadow-[var(--shadow-primary-action-hover)] hover:no-underline max-[520px]:w-full max-[520px]:justify-between" href="/check">
                Open checker{" "}
                <ArrowUpRight size={16} strokeWidth={1.5} aria-hidden="true" />
              </a>
              <div className="demo-action flex flex-col items-start gap-1 max-[520px]:w-full max-[520px]:items-stretch">
                <Button className="max-[520px]:w-full" variant="secondary" onClick={demo}>
                  Download 100-row demo CSV{" "}
                  <ArrowDownToLine
                    size={16}
                    strokeWidth={1.5}
                    aria-hidden="true"
                  />
                </Button>
                <span className="px-3 text-app-muted text-[length:var(--text-xs)] max-[520px]:text-center">Fictional sample data</span>
              </div>
            </div>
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
              <span className="record-page">{pageNumber} / 03</span>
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
                onValueChange={select}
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
      <section
        id="how-it-works"
        className="workflow page-container border-t border-app-border pt-20 pb-24 max-[800px]:py-16"
        aria-labelledby="workflow-title"
      >
        <div className="section-heading">
          <h2 id="workflow-title">A clearer handoff for your data.</h2>
          <p>
            Start with a familiar dataset, understand what needs attention, and
            carry the passing rows into a spreadsheet or model workflow.
          </p>
        </div>
        <div className="workflow-visual relative isolate mt-12 min-h-[360px] overflow-hidden rounded-app-panel border border-app-border bg-app-surface max-[800px]:mt-9 max-[520px]:mt-7 max-[520px]:min-h-[340px]">
          <img
            src="/workflow-illustration.png"
            alt="A CSV moving through a review, with passing rows continuing into a clean spreadsheet."
            loading="lazy"
            width="1536"
            height="1024"
          />
          <div className="workflow-overlay flex min-h-inherit flex-col items-center justify-center px-[12%] py-12 text-center [text-wrap:balance] max-[520px]:px-[8%] max-[520px]:py-8">
            <p className="workflow-kicker">CSV PREFLIGHT</p>
            <h3>From raw rows to ready data.</h3>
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
            <h2 id="privacy-title">A check, without a data trail</h2>
            <p>
              This local server checks rows in memory. Only counts are saved.
              <br />
              Passing these checks does not guarantee an importer will accept
              the file.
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
        <p>Ready for a clearer handoff?</p>
        <a href="/check">
          Open checker{" "}
          <ArrowUpRight size={16} strokeWidth={1.5} aria-hidden="true" />
        </a>
      </div>
    </main>
  );
}
