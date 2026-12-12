/**
 * Run queued work with bounded concurrency and retries.
 *
 * Takes: Job repository, registered handlers, logger and worker options.
 * Returns: A worker with start/stop; handlers update progress and final results.
 * Expected: Claim work atomically, recover expired locks and wait for in-flight work on stop.
 */
// In-process worker: polls Mongo, claims with findOneAndUpdate, runs at most `concurrency` jobs,
// retries failures with exponential backoff up to `maxAttempts`, and requeues jobs whose lock expired.
// Design note: polling an in-process queue; move to BullMQ/Inngest/Trigger.dev when jobs outgrow one instance.
import { AppError } from "../../lib/errors.js";
import { brief, type Logger } from "../../lib/logger.js";
import type { JobError, JobRepository } from "./repository.js";

type Job = NonNullable<Awaited<ReturnType<JobRepository["claim"]>>>;

export type JobContext = {
  job: Job;
  payload: unknown;
  saveProgress: (progress: object) => Promise<unknown>;
};

export type JobHandler = {
  run: (context: JobContext) => Promise<unknown>;
  /** Write result and error details to the sealed output file instead of Mongo (they may echo headers). */
  sealedOutput?: boolean;
};

export type WorkerOptions = {
  concurrency: number;
  maxAttempts: number;
  backoffMs: number;
  lockMs: number;
  pollMs: number;
  retentionMs: number;
};

const toJobError = (error: unknown): JobError =>
  error instanceof AppError
    ? {
        status: error.status,
        code: error.code,
        message: error.message,
        ...(error.details ? { details: error.details } : {}),
      }
    : { status: 502, code: "JOB_FAILED", message: "The job failed. Try again." };
/** Client mistakes and lost Google sign-in will not fix themselves; everything else gets another attempt. */
const retryable = (error: JobError) => error.status >= 500;

export function createWorker(
  repo: JobRepository,
  handlers: Record<string, JobHandler>,
  logger: Logger,
  options: WorkerOptions,
) {
  let running = 0,
    stopped = true,
    timer: NodeJS.Timeout | undefined,
    ticks = 0;
  const inFlight = new Set<Promise<void>>();
  async function execute(job: Job) {
    const id = String(job._id);
    const handler = handlers[job.type];
    try {
      const payload = await repo.payload(id);
      const result = await handler.run({
        job,
        payload,
        saveProgress: (progress) => repo.saveProgress(id, progress),
      });
      if (handler.sealedOutput) {
        await repo.writeOutput(id, { result });
      }
      await repo.succeed(
        id,
        handler.sealedOutput ? null : result,
        handler.sealedOutput ? `${id}.out` : null,
        options.retentionMs,
      );
      logger.info(
        { event: "job_succeeded", jobId: id, type: job.type, attempts: job.attempts },
        "job succeeded",
      );
    } catch (error) {
      const failure = toJobError(error);
      if (!(error instanceof AppError)) {
        logger.error({ err: error, event: "job_error", jobId: id }, "job threw");
      }
      const stored = handler.sealedOutput
        ? { status: failure.status, code: failure.code, message: failure.message }
        : failure;
      if (handler.sealedOutput) {
        await repo.writeOutput(id, { error: failure }).catch(() => {});
      }
      if (retryable(failure) && job.attempts < options.maxAttempts) {
        await repo.requeue(
          id,
          stored,
          new Date(Date.now() + options.backoffMs * 2 ** (job.attempts - 1)),
        );
        logger.warn(
          { event: "job_retry", jobId: id, attempts: job.attempts, code: failure.code },
          "job will retry",
        );
      } else {
        await repo.fail(id, stored, options.retentionMs);
        logger.warn(
          { event: "job_failed", jobId: id, attempts: job.attempts, code: failure.code },
          "job failed",
        );
      }
    }
  }
  async function tick() {
    try {
      if (ticks++ % Math.max(1, Math.round(60000 / options.pollMs)) === 0) {
        await repo.recoverExpiredLocks();
        await repo.sweepFiles();
      }
      while (!stopped && running < options.concurrency) {
        // Instances with different integrations configured share one queue; each takes only what it can run.
        const job = await repo.claim(options.lockMs, Object.keys(handlers));
        if (!job) {
          break;
        }
        running++;
        const task = execute(job).finally(() => {
          running--;
          inFlight.delete(task);
        });
        inFlight.add(task);
      }
    } catch (error) {
      logger.warn({ err: brief(error), event: "worker_tick_failed" }, "worker tick failed");
    } finally {
      if (!stopped) {
        timer = setTimeout(tick, options.pollMs);
      }
    }
  }
  return {
    start() {
      if (!stopped) {
        return;
      }
      stopped = false;
      ticks = 0;
      void tick();
    },
    /** Stops claiming and waits for running jobs; anything still running later is recovered by lock expiry. */
    async stop(timeoutMs = 10000) {
      stopped = true;
      clearTimeout(timer);
      if (!inFlight.size) {
        return;
      }
      let deadline: NodeJS.Timeout | undefined;
      try {
        await Promise.race([
          Promise.allSettled([...inFlight]),
          new Promise<void>((resolve) => {
            deadline = setTimeout(resolve, timeoutMs);
          }),
        ]);
      } finally {
        clearTimeout(deadline);
      }
    },
  };
}

export type Worker = ReturnType<typeof createWorker>;
