/**
 * Google Sheets import request validation.
 *
 * Takes: Untrusted request fields through Zod parse/safeParse.
 * Returns: Validated request values or field-level Zod issues.
 * Expected: Reject unknown fields; the browser can import these schemas without server code.
 */
import { z } from "zod";

export const importFieldsSchema = z
  .object({
    source: z.enum(["cleaned", "original"]),
    expectedRows: z.string().regex(/^\d+$/),
    datasetHash: z
      .string()
      .regex(/^[a-f0-9]{64}$/)
      .optional(),
    overrides: z.string().optional(),
    operations: z.string().optional(),
  })
  .strict();
