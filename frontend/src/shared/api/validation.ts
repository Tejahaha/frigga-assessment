import { z } from "zod";

/** First message of a failed parse, for inline form errors. */
export function firstIssue(
  result: { success: boolean; error?: z.ZodError },
  field?: string,
): string {
  const issue = result.error?.issues.find((i) => !field || i.path[0] === field);
  return issue?.message ?? "";
}
