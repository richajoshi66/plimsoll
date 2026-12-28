/**
 * Background work where no process stays running, as on Vercel. Instead of polling, which would
 * keep a database awake that is paid by the hour, every request looks for work after its answer
 * has been sent. docs/adr/0017.
 */
import { type JobHandler, runNextJob, type WorkerOptions } from "@plimsoll/db";

export interface WakeOptions extends Pick<WorkerOptions, "pool" | "log"> {
  /** Each entry is one worker with the kinds of job it takes. */
  readonly workers: readonly Readonly<Record<string, JobHandler>>[];
  /**
   * When to stop taking steps. A job that is not finished by then goes back to the queue with its
   * progress, so this must leave room for the longest step within the host's time limit.
   */
  readonly budgetMs: number;
}

/**
 * Returns a function that works until the queue is empty. Calls during a round share it, and make
 * it look once more, because their job may have come after a worker had found nothing.
 */
export function createWaker({ workers, budgetMs, ...options }: WakeOptions): () => Promise<void> {
  let current: Promise<void> | undefined;
  let calls = 0;

  const work = async (): Promise<void> => {
    const outOfTime = AbortSignal.timeout(budgetMs);
    let seen: number;
    do {
      seen = calls;
      const results = await Promise.allSettled(
        workers.map(async (handlers) => {
          while (!outOfTime.aborted && (await runNextJob({ ...options, handlers }, outOfTime)));
        }),
      );
      for (const result of results) {
        if (result.status === "fulfilled") continue;
        const error = String(result.reason);
        options.log({ level: "error", message: "worker cannot reach the queue", error });
        return; // the next request tries again
      }
    } while (calls !== seen && !outOfTime.aborted);
  };

  return () => {
    calls += 1;
    current ??= work().finally(() => (current = undefined));
    return current;
  };
}
