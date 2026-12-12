import { useRef, useState } from "react";
import { ArrowDownToLine, ArrowRight } from "lucide-react";
import BrandFibers from "../../shared/branding/BrandFibers.js";
import { Button } from "../../shared/ui/arc/button/button.js";
import LaunchVideoCover from "./components/LaunchVideoCover.js";
import LandingContinuation from "./components/LandingContinuation.js";
import { downloadDemo } from "../../shared/downloads/download.js";
import { stories } from "../stories/stories.js";
import "./styles/landing.css";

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
    <main id="main-content" className="landing">
      <section className="hero-viewport" aria-labelledby="landing-title">
        <div className="hero-fibers" aria-hidden="true">
          <BrandFibers intro />
        </div>
        <div className="hero page-container">
          <div className="hero-copy">
            <h1 id="landing-title" tabIndex={-1}>
              Check your CSV <span>before import</span>
            </h1>
            <p>Find broken rows, invalid values and duplicates</p>
            <div className="hero-actions">
              <a className="checker-link" href="/check">
                Open checker <ArrowRight aria-hidden="true" />
              </a>
              <Button
                size="lg"
                variant="secondary"
                aria-busy={demoPending}
                aria-disabled={demoPending}
                onClick={() => void demo()}
              >
                Download 100-row demo CSV <ArrowDownToLine aria-hidden="true" />
              </Button>
            </div>
            {demoStatus && (
              <p className="demo-label" role="status">
                {demoStatus}
              </p>
            )}
            {error && (
              <p role="alert" className="error">
                {error}
              </p>
            )}
          </div>
          <LaunchVideoCover />
        </div>
      </section>
      <section className="stories page-container" aria-labelledby="stories-title">
        <h2 id="stories-title">Try it with a sample</h2>
        <p>
          Sign in with a free account. Each sample opens in the checker with step-by-step instructions.
        </p>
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
