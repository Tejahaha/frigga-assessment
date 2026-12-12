/**
 * Limit requests and expensive actions.
 *
 * Takes: Limiter settings, logger and the request identity.
 * Returns: Fixed-window middleware or token-bucket wait times.
 * Expected: Counters are per process; a rejected request receives retry guidance.
 */
// Fixed windows from express-rate-limit (keyed by user id when signed in, else IP) and a token bucket
// for heavy work. Counters live in this process's memory: they reset on restart and are per instance.
// Design note: in-memory stores; move both to Redis (rate-limit-redis) when running more than one instance.
import type express from "express";
import { ipKeyGenerator, rateLimit } from "express-rate-limit";
import type { Logger } from "../lib/logger.js";
import { RateLimitError, waitText } from "../lib/errors.js";

const identity = (req: express.Request, res: express.Response) =>
  res.locals.user?.id ? `user:${res.locals.user.id}` : `ip:${ipKeyGenerator(req.ip ?? "unknown")}`;

type Extra = Pick<Parameters<typeof rateLimit>[0] & object, "skip" | "skipSuccessfulRequests">;

export function windowLimit(
  name: string,
  options: {
    limit: number;
    windowMs: number;
  },
  logger: Logger,
  message?: (wait: string) => string,
  extra: Extra = {},
) {
  return rateLimit({
    ...options,
    ...extra,
    standardHeaders: "draft-8",
    legacyHeaders: false,
    keyGenerator: identity,
    handler: (req, res, next) => {
      const reset = (
        req as express.Request & {
          rateLimit?: {
            resetTime?: Date;
          };
        }
      ).rateLimit?.resetTime;
      const seconds = Math.max(
        1,
        Math.ceil(((reset?.getTime() ?? Date.now() + options.windowMs) - Date.now()) / 1000),
      );
      logger.warn(
        {
          event: "rate_limited",
          limiter: name,
          requestId: res.locals.requestId,
          userId: res.locals.user?.id,
        },
        "rate limit hit",
      );
      next(new RateLimitError(seconds, message?.(waitText(seconds))));
    },
  });
}

/** Burst `burst`, then one token per `refillMs`. take() returns 0 when allowed, else seconds to wait. */
export class TokenBucket {
  private buckets = new Map<
    string,
    {
      tokens: number;
      at: number;
    }
  >();
  constructor(
    private burst: number,
    private refillMs: number,
    private now = () => Date.now(),
  ) {}
  take(key: string): number {
    const now = this.now();
    if (this.buckets.size > 10000) {
      for (const [k, b] of this.buckets) {
        if (this.level(b, now) >= this.burst) {
          this.buckets.delete(k);
        }
      }
    }
    const bucket = this.buckets.get(key) ?? { tokens: this.burst, at: now };
    bucket.tokens = this.level(bucket, now);
    bucket.at = now;
    this.buckets.set(key, bucket);
    if (bucket.tokens >= 1) {
      bucket.tokens -= 1;
      return 0;
    }
    return Math.ceil(((1 - bucket.tokens) * this.refillMs) / 1000);
  }
  private level(
    bucket: {
      tokens: number;
      at: number;
    },
    now: number,
  ) {
    return Math.min(this.burst, bucket.tokens + (now - bucket.at) / this.refillMs);
  }
}

export function bucketLimit(
  name: string,
  bucket: TokenBucket,
  logger: Logger,
  message?: string,
): express.RequestHandler {
  return (req, res, next) => {
    const wait = bucket.take(identity(req, res));
    if (!wait) {
      return next();
    }
    logger.warn(
      {
        event: "rate_limited",
        limiter: name,
        requestId: res.locals.requestId,
        userId: res.locals.user?.id,
      },
      "rate limit hit",
    );
    next(new RateLimitError(wait, message));
  };
}
