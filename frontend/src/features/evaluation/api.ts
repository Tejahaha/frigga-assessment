import { apiRoutes } from "../../shared/api/routes.js";
import { apiRequest, waitForJob } from "../../shared/api/client.js";
import type { ColumnOverride, Operation, EvaluationChoices, Evaluation } from "../../shared/csv/types.js";

/** Queues the comparison as a job and polls it. */
export async function evaluateCheck(file: Blob, filename: string, overrides: ColumnOverride[], operations: Operation[], choices: EvaluationChoices, signal: AbortSignal): Promise<Evaluation> {
  const form = new FormData();
  form.append("overrides", JSON.stringify(overrides));
  form.append("operations", JSON.stringify(operations));
  form.append("choices", JSON.stringify(choices));
  form.append("file", file, filename);
  const { jobId } = await apiRequest<{ jobId: string }>(apiRoutes.checksEvaluate, { method: "POST", body: form, signal });
  return waitForJob<Evaluation>(jobId, signal);
}
