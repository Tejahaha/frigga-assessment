/**
 * Own reusable HTTP identifiers.
 *
 * Takes: Untrusted record ids or idempotency keys through Zod parse/safeParse.
 * Returns: Validated identifiers, or Zod issues.
 * Expected: Reject unknown object fields and malformed identifiers.
 */
import { z } from "zod";

export const idParamSchema = z.object({ id: z.string().regex(/^[a-f0-9]{24}$/) }).strict();
export const idempotencyKeySchema = z.string().uuid("Idempotency-Key must be a UUID.");
