/** Background work that is interrupted, raced or broken. Broken steps are played by test handlers. */
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import {
  calcRunJob,
  createPool,
  emissions,
  type JobHandler,
  migrate,
  type Pool,
  readCalcRun,
  runNextJob,
  runWorker,
  saveShipment,
  startCalcRun,
  withTenant,
} from "../src/index.ts";
import { correctFactors, freshDatabase, leg, newTenant, pools, shipment } from "./support/db.ts";

const { admin } = pools();
const YEAR = { from: "2025-01-01", to: "2026-01-01" };

interface Setup {
  readonly owner: Pool;
  readonly app: Pool;
  readonly tenant: string;
  readonly family: string;
}
/** The queue is shared by all tenants, so this file has a database to itself. */
let database: Awaited<ReturnType<typeof freshDatabase>>;
beforeAll(async () => {
  database = await freshDatabase(admin);
  await migrate(database.owner);
});
afterAll(() => database.drop());

async function withQueue(work: (setup: Setup) => Promise<void>): Promise<void> {
  const { owner, app } = database;
  await owner.query("DELETE FROM jobs");
  await work({ owner, app, ...(await newTenant(owner)) });
}

const enqueue = (pool: Pool, tenant: string, kind = "test"): Promise<unknown> =>
  withTenant(pool, tenant, (tx) => tx.query("SELECT enqueue_job($1, gen_random_uuid())", [kind]));
const waiting = async (owner: Pool): Promise<number | null> =>
  (await owner.query("SELECT 1 FROM jobs")).rowCount;
const handler = (step: JobHandler["step"], giveUp: JobHandler["giveUp"] = async () => {}) => ({
  test: { step, giveUp },
});
const quiet = { log: () => undefined, backoffSeconds: 0 };

describe("the queue", () => {
  it("has no job for something that was rolled back", () =>
    withQueue(async ({ owner, app, tenant }) => {
      const failing = withTenant(app, tenant, async (tx) => {
        await tx.query("SELECT enqueue_job('test', gen_random_uuid())");
        throw new Error("changed my mind");
      });
      await expect(failing).rejects.toThrow("changed my mind");
      expect(await waiting(owner)).toBe(0);
    }));

  it("gives each job to one worker", () =>
    withQueue(async ({ owner, app, tenant }) => {
      for (let i = 0; i < 12; i += 1) await enqueue(app, tenant);
      const seen: string[] = [];
      const handlers = handler((_pool, _tenant, subject) => {
        seen.push(subject);
        return Promise.resolve("done");
      });
      const worker = async (): Promise<void> => {
        while (await runNextJob({ pool: app, handlers, ...quiet }));
      };
      await Promise.all([worker(), worker(), worker()]);
      expect([seen.length, new Set(seen).size, await waiting(owner)]).toEqual([12, 12, 0]);
    }));

  it("does not give out, or wait for, a job that is being claimed", () =>
    withQueue(async ({ app, tenant }) => {
      await enqueue(app, tenant);
      const first = await app.connect();
      await first.query("BEGIN");
      expect((await first.query("SELECT * FROM claim_job('60s', '{test}')")).rowCount).toBe(1);
      const second = app.query("SELECT * FROM claim_job('60s', '{test}')");
      const answer = await Promise.race([
        second.then((result) => result.rowCount),
        new Promise((resolve) => setTimeout(resolve, 2000, "still waiting")),
      ]);
      await first.query("COMMIT");
      first.release();
      await second;
      expect(answer).toBe(0);
    }));

  it("tries again after a failure, and gives up once after the last", () =>
    withQueue(async ({ owner, app, tenant }) => {
      await enqueue(app, tenant);
      const calls: string[] = [];
      const handlers = handler(
        () => {
          calls.push("step");
          return Promise.reject(new Error("broken"));
        },
        () => {
          calls.push("give up");
          return Promise.resolve();
        },
      );
      const options = { pool: app, handlers, ...quiet, maxAttempts: 3 };
      while (await runNextJob(options));
      expect(calls).toEqual(["step", "step", "step", "give up"]);
      expect(await waiting(owner)).toBe(0);
    }));

  it("does not count attempts that made progress", () =>
    withQueue(async ({ app, tenant }) => {
      await enqueue(app, tenant);
      let steps = 0;
      const handlers = handler(() => {
        steps += 1;
        if (steps % 2 === 0) return Promise.reject(new Error("every second step fails"));
        return Promise.resolve(steps < 9 ? "more" : "done");
      });
      while (await runNextJob({ pool: app, handlers, ...quiet, maxAttempts: 2 }));
      expect(steps).toBe(9);
    }));

  it("hands the job of a silent worker to another, and stops the first when it wakes", () =>
    withQueue(async ({ owner, app, tenant }) => {
      await enqueue(app, tenant);
      const order: string[] = [];
      const second = handler(() => {
        order.push("second");
        return Promise.resolve("done");
      });
      const first = handler(async () => {
        order.push("first");
        // Its lease runs out while it works.
        await owner.query("UPDATE jobs SET run_at = now()");
        await runNextJob({ pool: app, handlers: second, ...quiet });
        return "more";
      });
      await runNextJob({ pool: app, handlers: first, ...quiet });
      expect(order).toEqual(["first", "second"]);
      expect(await waiting(owner)).toBe(0);
    }));

  it("gives up a job that kills its worker every time", () =>
    withQueue(async ({ owner, app, tenant }) => {
      await enqueue(app, tenant);
      for (let i = 0; i < 5; i += 1) {
        await app.query("SELECT * FROM claim_job('0', '{test}')"); // claimed, and never heard of again
      }
      let gaveUp = 0;
      const handlers = handler(
        () => Promise.reject(new Error("must not run")),
        () => {
          gaveUp += 1;
          return Promise.resolve();
        },
      );
      await runNextJob({ pool: app, handlers, ...quiet });
      expect([gaveUp, await waiting(owner)]).toEqual([1, 0]);
    }));

  it("waits longer after each failure, and keeps the reason", () =>
    withQueue(async ({ owner, app, tenant }) => {
      await enqueue(app, tenant);
      // eslint-disable-next-line @typescript-eslint/prefer-promise-reject-errors -- on purpose
      const handlers = handler(() => Promise.reject("not even an Error"));
      const waits: number[] = [];
      for (let i = 0; i < 3; i += 1) {
        await runNextJob({ pool: app, handlers, log: quiet.log });
        expect(await runNextJob({ pool: app, handlers, log: quiet.log })).toBe(false);
        const { rows } = await owner.query<{ wait: number; last_error: string }>(
          "SELECT round(extract(epoch FROM run_at - now()))::integer AS wait, last_error FROM jobs",
        );
        expect(rows[0]?.last_error).toBe("not even an Error");
        waits.push(rows[0]!.wait);
        await owner.query("UPDATE jobs SET run_at = now()");
      }
      expect(waits).toEqual([2, 4, 8]);
    }));

  it("stops between two steps when asked, and leaves the rest for later", () =>
    withQueue(async ({ owner, app, tenant }) => {
      await enqueue(app, tenant);
      const stop = new AbortController();
      let steps = 0;
      const handlers = handler(() => {
        steps += 1;
        stop.abort();
        return Promise.resolve("more");
      });
      await runWorker({ pool: app, handlers, ...quiet }, stop.signal);
      expect([steps, await waiting(owner)]).toEqual([1, 1]);
    }));

  it("is left in peace when it cannot be reached", () =>
    withQueue(async () => {
      const away = createPool("postgres://plimsoll_app@127.0.0.1:1/none");
      const stop = new AbortController();
      const messages: unknown[] = [];
      const log = (event: Record<string, unknown>): void => {
        messages.push(event["message"]);
        if (messages.length === 2) stop.abort();
      };
      await runWorker({ pool: away, handlers: {}, log, idleMs: 1 }, stop.signal);
      expect(messages).toEqual(Array(2).fill("worker cannot reach the queue"));
    }));

  it("leaves a kind that a worker does not know to one that does", () =>
    withQueue(async ({ owner, app, tenant }) => {
      await enqueue(app, tenant, "newer");
      const handlers = handler(() => Promise.resolve("done"));
      expect(await runNextJob({ pool: app, handlers, ...quiet })).toBe(false);
      expect(await waiting(owner)).toBe(1);
      const newer = { newer: handlers.test };
      expect(await runNextJob({ pool: app, handlers: newer, ...quiet })).toBe(true);
    }));

  it("comes back to a step that has to wait, however often, without counting it as a failure", () =>
    withQueue(async ({ owner, app, tenant }) => {
      await enqueue(app, tenant);
      let steps = 0;
      const handlers = handler(() => {
        steps += 1;
        return Promise.resolve(steps < 9 ? { againInSeconds: 60 } : "done");
      });
      while (await runNextJob({ pool: app, handlers, ...quiet, maxAttempts: 2 })) {
        expect(await runNextJob({ pool: app, handlers, ...quiet })).toBe(false);
        await owner.query("UPDATE jobs SET run_at = now()");
      }
      expect(steps).toBe(9);
    }));
});

describe("a recalculation", () => {
  const job = calcRunJob(2);
  const fill = async ({ app, tenant }: Setup, legs = 5): Promise<void> => {
    const all = Array.from({ length: legs }, (_, i) => leg(`${i}`, "10"));
    await saveShipment(app, tenant, shipment({ legs: all }));
  };
  const total = async ({ app, tenant }: Setup): Promise<string> =>
    (await emissions(app, tenant)).total.ttwCo2eKg;

  it("shows nothing until all of it is there, also when it is interrupted", () =>
    withQueue(async (setup) => {
      const { owner, app, tenant, family } = setup;
      await fill(setup);
      await correctFactors(owner, family, "0.2");
      const id = await startCalcRun(app, tenant, YEAR);
      expect(await job.step(app, tenant, id)).toBe("more");
      expect(await job.step(app, tenant, id)).toBe("more");
      expect(await total(setup)).toBe("500.000000");
      // The worker dies here. Another one carries on from the saved progress.
      expect(await runNextJob({ pool: app, handlers: { calc_run: job }, ...quiet })).toBe(true);
      expect(await total(setup)).toBe("1000.000000");
      expect(await readCalcRun(app, tenant, id)).toMatchObject({
        status: "succeeded",
        calculated: 5,
        written: 5,
        seq: 2,
      });
      expect(await job.step(app, tenant, id)).toBe("done"); // once more: no effect
      expect((await emissions(app, tenant)).seq).toBe(2);
    }));

  it("does not overwrite a shipment corrected while it ran", () =>
    withQueue(async (setup) => {
      const { owner, app, tenant, family } = setup;
      await fill(setup, 3);
      const id = await startCalcRun(app, tenant, YEAR);
      await job.step(app, tenant, id);
      await correctFactors(owner, family, "0.2");
      const legs = [leg("0", "50"), leg("1", "10"), leg("2", "10")];
      await saveShipment(app, tenant, shipment({ legs })); // with the new factors: 1,400 kg
      while ((await job.step(app, tenant, id)) === "more");
      const run = await readCalcRun(app, tenant, id);
      expect(run).toMatchObject({ status: "succeeded", factorSetIds: [`${family}-2025`] });
      // The run was started with the old edition and says so; the mass is the corrected one.
      expect(await total(setup)).toBe("700.000000");
    }));

  it("publishes the rest when one of its legs was corrected meanwhile, then looks again", () =>
    withQueue(async (setup) => {
      const { owner, app, tenant, family } = setup;
      await fill(setup, 3);
      await saveShipment(app, tenant, shipment({ externalId: "S-2" }));
      await correctFactors(owner, family, "0.2");
      const id = await startCalcRun(app, tenant, YEAR);
      await job.step(app, tenant, id); // two legs of the first shipment, both with a new number
      const legs = [leg("0", "50"), leg("1", "10"), leg("2", "10")];
      await saveShipment(app, tenant, shipment({ legs }));
      while ((await job.step(app, tenant, id)) === "more");
      expect(await total(setup)).toBe("1600.000000");
      const run = await readCalcRun(app, tenant, id);
      // Only the shipment that was left alone needed the run. The second pass found nothing more.
      expect(run).toMatchObject({ status: "succeeded", calculated: 4, written: 1 });
    }));

  it("reports a failure and publishes nothing", () =>
    withQueue(async (setup) => {
      const { owner, app, tenant, family } = setup;
      await fill(setup);
      await correctFactors(owner, family, "0.2");
      const id = await startCalcRun(app, tenant, YEAR);
      await job.step(app, tenant, id);
      const step = (): Promise<never> => Promise.reject(new Error("broken"));
      const handlers = { calc_run: { ...job, step } };
      await runNextJob({ pool: app, handlers, ...quiet, maxAttempts: 1 });
      const run = await readCalcRun(app, tenant, id);
      expect(run?.status).toBe("failed");
      expect(run?.error).toContain("nothing was published");
      expect(await total(setup)).toBe("500.000000");
      const { rowCount } = await withTenant(app, tenant, (tx) =>
        tx.query("SELECT 1 FROM calc_results"),
      );
      expect(rowCount).toBe(0);
    }));
});
