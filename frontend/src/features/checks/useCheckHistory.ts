import { useCallback, useEffect, useRef, useState } from "react";
import type { Summary } from "../../../../backend/core/src/index.js";
import { listChecks } from "./api.js";

/** Owns history loading and its independent failure state for the checker page. */
export function useCheckHistory() {
  const [runs, setRuns] = useState<Summary[]>([]);
  const [error, setError] = useState("");
  const [phase, setPhase] = useState<"loading" | "refreshing" | "ready" | "failed">("loading");
  const revision = useRef(0);
  const refresh = useCallback(async () => {
    const request = ++revision.current;
    setPhase((previous) => previous === "loading" ? "loading" : "refreshing");
    try {
      const { items } = await listChecks();
      if (request !== revision.current) return;
      setRuns(items);
      setError("");
      setPhase("ready");
    } catch {
      if (request !== revision.current) return;
      setError("History is unavailable. You can still choose a file and try a check.");
      setPhase("failed");
    }
  }, []);
  useEffect(() => {
    void refresh();
    return () => { revision.current++; };
  }, [refresh]);
  return { runs, error, phase, refresh } as const;
}
