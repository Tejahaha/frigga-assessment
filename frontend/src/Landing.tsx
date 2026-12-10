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

// Three real records from public/demo.csv, shown in the hero record card.
const examples = {
  pass: {
    record: 2,
    name: "Person 1",
    email: "person1@example.test",
    department: "Research",
    field: "",
    issue: "Passed our checks",
    note: "This record can join the cleaned CSV.",
  },
  missing: {
    record: 99,
    name: " ",
    email: "person98@example.test",
    department: "Research",
    field: "name",
    issue: "Enter name.",
    note: "This record stays out of the cleaned CSV.",
  },
  duplicate: {
    record: 101,
    name: "Person 100",
    email: " PERSON1@EXAMPLE.TEST ",
    department: "Research",
    field: "email",
    issue: "Already used by passing record 2.",
    note: "The first passing record keeps its place.",
  },
} as const;
type Example = keyof typeof examples;
const exampleKeys = Object.keys(examples) as Example[];

export default function Landing({ dark = false }: { dark?: boolean }) {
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
      <section className="hero-viewport" aria-labelledby="landing-title">
        <div className="hero-fibers" aria-hidden="true">
          <GhostFibers
            glowColor={dark ? "#7897ff" : "#4a6590"}
            secondaryColor={dark ? "#58bfb5" : "#3d8b88"}
            lineColor={dark ? "#c9dcff" : "#264c60"}
            gradient="across"
            layers={3}
            threads={dark ? 48 : 72}
            density={dark ? 0.7 : 1}
            twist={dark ? 1.6 : 1.4}
            waves={dark ? 1.2 : 0.75}
            volume={dark ? 0.7 : 0.4}
            spread={1.25}
            fiberStyle={dark ? "dots" : "lines"}
            depthOfField={dark ? 0.85 : 0.12}
            thickness={dark ? 1 : 0.85}
            foldGlow={dark ? 1.3 : 1}
            hoverEffect="none"
            pulseOnClick={false}
            particles={dark ? 0.18 : 0}
            sparkle={dark ? 0.15 : 0.08}
            glow={dark ? 0.35 : 0.15}
            grain={dark ? 0.025 : 0}
            speed={dark ? 0.35 : 0.25}
            dpr={dark ? 1 : 1.5}
            intro={dark}
            mouseInteraction
            lightMode={!dark}
          />
        </div>
        <div className="hero page-container">
          <div className="hero-copy">
            <h1 id="landing-title">
              <ScrambledText
                as="span"
                effect="scramble"
                radius={100}
                duration={0.9}
                speed={0.5}
                scrambleChars=".:"
                clickBurst
                intro
              >
                Check your CSV
                <br />
                <span className="hero-title-secondary">before import</span>
              </ScrambledText>
            </h1>
            <p>
              Catch missing fields, email mistakes and duplicates before import.
            </p>
            <div className="hero-actions">
              <a className="action-link" href="/check">
                Open checker{" "}
                <ArrowUpRight size={16} strokeWidth={1.5} aria-hidden="true" />
              </a>
              <Button variant="ghost" onClick={demo}>
                Get demo CSV{" "}
                <ArrowDownToLine
                  size={16}
                  strokeWidth={1.5}
                  aria-hidden="true"
                />
              </Button>
            </div>
            {error && (
              <p role="alert" className="error">
                {error}
              </p>
            )}
            <p className="hero-footnote">
              Fixed template: name, email, department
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
                  {(["name", "email", "department"] as const).map((field) => (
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
                      <span>First passing record 2</span>
                      <code>person1@example.test</code>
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
                  { value: "missing", label: "Missing name" },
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
        className="workflow page-container"
        aria-labelledby="workflow-title"
      >
        <div className="section-heading">
          <h2 id="workflow-title">
            Name, email, department.
            <br />
            One clear result.
          </h2>
          <p>
            A small check between a spreadsheet
            <br className="desktop-break" /> and wherever it goes next.
          </p>
        </div>
        <ol className="workflow-steps">
          <li>
            <span className="step-number">01</span>
            <h3>Choose your CSV</h3>
            <p>Use the fixed template. Your original values stay intact.</p>
          </li>
          <li>
            <span className="step-number">02</span>
            <h3>Find what needs attention</h3>
            <p>
              See the record, field and reason. Correct the source file
              yourself.
            </p>
          </li>
          <li>
            <span className="step-number">03</span>
            <h3>Keep the passing rows</h3>
            <p>
              Download a separate CSV when every passing value is safe to
              export.
            </p>
          </li>
        </ol>
      </section>
      <section
        className="privacy-band page-container"
        aria-labelledby="privacy-title"
      >
        <div className="privacy-message">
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
        <dl className="limit-list">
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
      <div className="closing-link page-container">
        <p>Ready for a clearer handoff?</p>
        <a href="/check">
          Open checker{" "}
          <ArrowUpRight size={16} strokeWidth={1.5} aria-hidden="true" />
        </a>
      </div>
    </main>
  );
}
