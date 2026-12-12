/**
 * Gmail send request validation.
 *
 * Takes: Untrusted request fields through Zod parse/safeParse.
 * Returns: Validated request values or field-level Zod issues.
 * Expected: Reject unknown fields; the browser can import these schemas without server code.
 */
import { gmailPolicy } from "./policy.js";
import { z } from "zod";
import { emailSchema } from "../auth/schemas.js";

export const gmailSendSchema = z
  .object({
    sender: emailSchema,
    to: emailSchema,
    subject: z
      .string()
      .max(gmailPolicy.subjectLength)
      .refine((value) => !/[\r\n\0]/.test(value)),
    body: z
      .string()
      .max(gmailPolicy.bodyLength)
      .refine((value) => value.trim().length > 0),
  })
  .strict();
