// Open-checker link and demo download. Not rendered yet: its new place on the home page is undecided.
import { useRef, useState } from "react";
import { ArrowDownToLine, ArrowRight } from "lucide-react";
import { Button } from "../../../shared/ui/arc/button/button.js";
import { downloadDemo } from "../../../shared/downloads/download.js";

export default function HeroActions() {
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
    <>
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
    </>
  );
}
