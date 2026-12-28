/**
 * A worker for the queue in PostgreSQL. A job runs in steps; each step is one transaction that
 * saves its own progress, so a job continues where it stopped, on any worker.
 */
import type { Pool } from "./client.ts";

/** "more" when there is another step. A step that has to wait for something says how long. */
export type StepResult = "more" | "done" | { readonly againInSeconds: number };

export interface JobHandler {
  readonly step: (pool: Pool, tenantId: string, subjectId: string) => Promise<StepResult>;
  /** Called once when the job is given up, to tell the tenant. */
  readonly giveUp: (pool: Pool, tenantId: string, subjectId: string) => Promise<void>;
}

export interface WorkerOptions {
  readonly pool: Pool;
  /** By kind of job. Other kinds are left to other workers. */
  readonly handlers: Readonly<Record<string, JobHandler>>;
  readonly log: (event: Record<string, unknown>) => void;
  /** Must be longer than the longest step. */
  readonly leaseSeconds?: number;
  readonly maxAttempts?: number;
  /** The wait after the first failure. It doubles with each one after that. */
  readonly backoffSeconds?: number;
}

interface Job {
  readonly id: string;
  readonly tenant_id: string;
  readonly kind: string;
  readonly subject_id: string;
  readonly lease: string;
  readonly attempts: number;
}

/** Claims one job and works on it to the end. False when there was nothing to do. */
export async function runNextJob(options: WorkerOptions, signal?: AbortSignal): Promise<boolean> {
  const { pool, handlers, log, leaseSeconds = 60, maxAttempts = 5, backoffSeconds = 2 } = options;
  const seconds = (n: number): string => `${n} seconds`;
  const { rows } = await pool.query<Job>("SELECT * FROM claim_job($1, $2)", [
    seconds(leaseSeconds),
    Object.keys(handlers),
  ]);
  const [job] = rows;
  if (!job) return false;
  const about = { job: job.id, kind: job.kind, subject: job.subject_id };
  const handler = handlers[job.kind];
  if (!handler) throw new Error(`claimed a job of kind ${job.kind}`);
  let { attempts } = job;
  try {
    // A worker that crashes never reaches the catch below, so attempts are checked on arrival too.
    if (attempts > maxAttempts) throw new Error("too many attempts");
    for (;;) {
      const result = await handler.step(pool, job.tenant_id, job.subject_id);
      if (result === "done") break;
      const renewed = await pool.query<{ held: boolean }>("SELECT renew_job($1, $2, $3) AS held", [
        job.id,
        job.lease,
        seconds(leaseSeconds),
      ]);
      if (!renewed.rows[0]?.held) {
        log({ level: "warn", message: "job taken over by another worker", ...about });
        return true;
      }
      attempts = 1; // there was progress, and renew_job counts the same way
      const wait = result === "more" ? 0 : result.againInSeconds;
      if (wait > 0 || signal?.aborted) {
        const later = "SELECT postpone_job($1, $2, $3, NULL)";
        await pool.query(later, [job.id, job.lease, seconds(wait)]);
        return true;
      }
    }
    await pool.query("SELECT finish_job($1, $2)", [job.id, job.lease]);
    log({ level: "info", message: "job done", ...about });
  } catch (error) {
    const cause = error instanceof Error ? (error.stack ?? error.message) : String(error);
    const last = attempts >= maxAttempts;
    log({ level: "error", message: last ? "job given up" : "job failed", ...about, error: cause });
    if (last) {
      await handler.giveUp(pool, job.tenant_id, job.subject_id);
      await pool.query("SELECT finish_job($1, $2)", [job.id, job.lease]);
    } else {
      const delay = seconds(backoffSeconds * 2 ** (attempts - 1));
      await pool.query("SELECT postpone_job($1, $2, $3, $4)", [job.id, job.lease, delay, cause]);
    }
  }
  return true;
}

/** Works until the signal, one job at a time. Run several for more. */
export async function runWorker(
  options: WorkerOptions & { readonly idleMs?: number },
  signal: AbortSignal,
): Promise<void> {
  const pause = (ms: number): Promise<void> =>
    new Promise((resolve) => {
      const done = (): void => {
        clearTimeout(timer);
        signal.removeEventListener("abort", done);
        resolve();
      };
      const timer = setTimeout(done, ms);
      signal.addEventListener("abort", done);
      if (signal.aborted) done();
    });
  while (!signal.aborted) {
    let worked = false;
    try {
      worked = await runNextJob(options, signal);
    } catch (error) {
      // The database is away. The job, if any, comes back when its lease ends.
      const cause = error instanceof Error ? error.message : String(error);
      options.log({ level: "error", message: "worker cannot reach the queue", error: cause });
    }
    if (!worked) await pause(options.idleMs ?? 1000);
  }
}
