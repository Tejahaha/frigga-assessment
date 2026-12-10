import { useCallback, useEffect, useState } from "react";
import type { Summary } from "../../../../backend/core/src/index.js";
import { listChecks } from "./api.js";

/** Owns history loading and its independent failure state for the checker page. */
export function useCheckHistory() {
  const [runs, setRuns] = useState<Summary[]>([]);
  const [error, setError] = useState("");
  const refresh = useCallback(async () => {
    try {
      setRuns(await listChecks());
      setError("");
    } catch {
      setError("History is unavailable. You can still choose a file and try a check.");
    }
  }, []);
  useEffect(() => { void refresh(); }, [refresh]);
  return { runs, error, refresh } as const;
}
