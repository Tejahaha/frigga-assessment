/**
 * CSV check and history request validation.
 *
 * Takes: Untrusted request fields through Zod parse/safeParse.
 * Returns: Validated request values or field-level Zod issues.
 * Expected: Reject unknown fields; the browser can import these schemas without server code.
 */
import { historyPolicy } from "./policy.js";
import { z } from "zod";

/** Opaque cursor: the last item's id. */
export const historyQuerySchema = z
  .object({
    limit: z.coerce
      .number()
      .int()
      .min(1)
      .max(historyPolicy.maximumPageSize)
      .default(historyPolicy.pageSize),
    cursor: z
      .string()
      .regex(/^[a-f0-9]{24}$/)
      .optional(),
  })
  .strict();
