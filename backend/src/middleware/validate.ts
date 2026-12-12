/**
 * Check request fields at the HTTP trust boundary.
 *
 * Takes: Zod schemas for body/query/params, then an HTTP request.
 * Returns: Parsed values in res.locals.input, or a field-level validation error.
 * Expected: Only validated values should reach controllers.
 */
// Zod at the trust boundary. Parsed values land in res.locals.input; unknown fields fail (schemas are strict).
import type express from "express";
import type { z } from "zod";
import { ValidationError } from "../lib/errors.js";

type Shape = {
  body?: z.ZodType;
  query?: z.ZodType;
  params?: z.ZodType;
};

export function validate(shape: Shape): express.RequestHandler {
  return (req, res, next) => {
    const input: Record<string, unknown> = {};
    for (const part of ["params", "query", "body"] as const) {
      const schema = shape[part];
      if (!schema) {
        continue;
      }
      const parsed = schema.safeParse(req[part] ?? {});
      if (!parsed.success) {
        return next(
          new ValidationError(
            parsed.error.issues[0]?.message ?? "Check the request and try again.",
            {
              fields: parsed.error.issues.map((issue) => ({
                path: [part, ...issue.path].join("."),
                message: issue.message,
              })),
            },
          ),
        );
      }
      input[part] = parsed.data;
    }
    res.locals.input = input;
    next();
  };
}
