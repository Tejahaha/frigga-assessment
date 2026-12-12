/// <reference types="vite/client" />
import { useRef, useState } from "react";
import {
  ArrowUpRight,
  ArrowDownToLine,
} from "lucide-react";
import { Button } from "../../shared/ui/arc/button/button.js";
import BrandFibers from "../../shared/branding/BrandFibers.js";
import StrokeText from "./components/StrokeText.js";
import LaunchVideoCover from "./components/LaunchVideoCover.js";
import LandingContinuation from "./components/LandingContinuation.js";
import { downloadDemo } from "../../shared/downloads/download.js";
import { stories } from "../stories/stories.js";

const title = "Check your CSV\nbefore import";

export default function Landing() {
  const [error, setError] = useState("");
  const [demoStatus, setDemoStatus] = useState("");
  const [demoPending, setDemoPending] = useState(false);
  const demoRequest = useRef(false);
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
          <LaunchVideoCover />
        </div>
      </section>
      <section className="stories page-container" aria-labelledby="stories-title">
        <h2 id="stories-title">Try it with a sample</h2>
        <p>Pick a problem. The file loads by itself and we walk you through it. You need a free account.</p>
        <ul>
          {stories.map((story) => (
            <li key={story.id}>
              <a href={`/check?story=${story.id}`}>
                <strong>{story.title}</strong>
                <span>{story.problem}</span>
              </a>
            </li>
          ))}
        </ul>
      </section>
      <LandingContinuation />
    </main>
  );
}
