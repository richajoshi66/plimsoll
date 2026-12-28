/** Which events exist, and what becomes of them. The network is played by a function. */
import { describe, expect, it } from "vitest";

import {
  type Attempt,
  calcRunJob,
  createImport,
  createWebhook,
  type EventType,
  EVENTS,
  failImport,
  finishUpload,
  importJob,
  listDeliveries,
  listWebhooks,
  MAX_ENDPOINTS,
  removeWebhook,
  replayDelivery,
  saveShipment,
  type Send,
  startCalcRun,
  testWebhook,
  webhookJob,
  withTenant,
} from "../src/index.ts";
import { saveShipments } from "../src/shipments.ts";
import { correctFactors, newTenant, pools, recalculate, shipment } from "./support/db.ts";

const { app, owner } = pools();
const OK: Attempt = { statusCode: 200, error: null, ms: 5 };
const BROKEN: Attempt = { statusCode: 500, error: "answered 500", ms: 5 };
const url = "https://example.invalid/hook";

async function listening(events: readonly EventType[] = EVENTS) {
  const { tenant, family } = await newTenant(owner);
  const id = (await createWebhook(app, tenant, { url, events }, null))!;
  return { tenant, family, id };
}
const log = (tenant: string) => listDeliveries(app, tenant, { limit: 100 });
const types = async (tenant: string) => (await log(tenant)).map((d) => d.type).reverse();
const bodies = async (tenant: string) => {
  const { rows } = await withTenant(app, tenant, (tx) =>
    tx.query<{ body: string }>("SELECT body FROM webhook_deliveries ORDER BY id"),
  );
  return rows.map(({ body }) => (JSON.parse(body) as { data: unknown }).data);
};
const dropJob = (id: string) => owner.query("DELETE FROM jobs WHERE subject_id = $1", [id]);

describe("events", () => {
  it("tell what was published, imported and recalculated", async () => {
    const { tenant, family } = await listening();
    await saveShipment(app, tenant, shipment());
    await saveShipment(app, tenant, shipment()); // nothing new, so nothing to tell
    const file = await createImport(app, tenant, "a.csv");
    await finishUpload(app, tenant, file, { bytes: 1, sha256: "", rows: 0, ignoredColumns: [] });
    await importJob(() => []).step(app, tenant, file);
    await correctFactors(owner, family, "0.2");
    const run = await recalculate(app, tenant, { from: "2025-01-01", to: "2026-01-01" });
    expect(await types(tenant)).toEqual([
      "publication.created",
      "import.finished",
      "publication.created",
      "calc_run.finished",
    ]);
    expect(await bodies(tenant)).toEqual([
      { seq: 1, reason: "shipment", legs: 1 },
      { id: file, status: "succeeded" },
      { seq: 2, reason: "recalculation", legs: 1 },
      { id: run.id, status: "succeeded" },
    ]);
  });

  it("tell once when an import or a recalculation fails", async () => {
    const { tenant } = await listening();
    const file = await createImport(app, tenant, "a.csv");
    await failImport(app, tenant, file, "broken");
    await failImport(app, tenant, file, "broken again");
    const run = await startCalcRun(app, tenant, { from: "2025-01-01", to: "2026-01-01" });
    await calcRunJob().giveUp(app, tenant, run);
    expect(await bodies(tenant)).toEqual([
      { id: file, status: "failed" },
      { id: run, status: "failed" },
    ]);
  });

  it("do not exist when the change was rolled back", async () => {
    const { tenant } = await listening();
    const failing = withTenant(app, tenant, async (tx) => {
      await saveShipments(tx, tenant, [shipment()], { reason: "import" });
      throw new Error("changed my mind");
    });
    await expect(failing).rejects.toThrow("changed my mind");
    expect(await log(tenant)).toEqual([]);
  });

  it("go to each endpoint that asked for them, of the same tenant, until it is removed", async () => {
    const [a, b] = [await listening(["publication.created"]), await listening()];
    const events = ["publication.created", "import.finished"] as const;
    const second = (await createWebhook(app, a.tenant, { url, events }, null))!;
    await saveShipment(app, a.tenant, shipment());
    expect((await log(a.tenant)).map((d) => d.webhookId).sort()).toEqual([a.id, second].sort());
    expect(await log(b.tenant)).toEqual([]);
    expect(await removeWebhook(app, a.tenant, second)).toBe(true);
    expect(await removeWebhook(app, a.tenant, second)).toBe(false);
    await saveShipment(app, a.tenant, shipment({ origin: "Bremen" }));
    expect(await log(a.tenant)).toHaveLength(3);
    expect((await listWebhooks(app, a.tenant)).map((w) => w.id)).toEqual([a.id]);
    expect(await testWebhook(app, a.tenant, second)).toBeNull();
  });

  it("go to a limited number of endpoints", async () => {
    const { tenant } = await newTenant(owner);
    const made: unknown[] = [];
    for (let i = 0; i <= MAX_ENDPOINTS; i += 1) {
      made.push(await createWebhook(app, tenant, { url, events: EVENTS }, null));
    }
    expect(made.map((id) => id === null)).toEqual([
      ...Array<boolean>(MAX_ENDPOINTS).fill(false),
      true,
    ]);
  });
});

describe("a delivery", () => {
  /** Answers in turn, and keeps what was sent. */
  const receiver = (...answers: Attempt[]) => {
    const sent: Parameters<Send>[0][] = [];
    const send: Send = (message) => {
      sent.push(message);
      return Promise.resolve(answers[sent.length - 1] ?? OK);
    };
    return { sent, send };
  };
  const WAITS = [5, 60];

  it("is tried again after longer and longer waits, with the same id and body", async () => {
    const { tenant, id: webhookId } = await listening();
    const id = (await testWebhook(app, tenant, webhookId))!;
    const { sent, send } = receiver(BROKEN, { statusCode: null, error: "no answer", ms: 9 });
    const job = webhookJob(send, WAITS);
    expect(await job.step(app, tenant, id)).toEqual({ againInSeconds: 5 });
    expect((await log(tenant))[0]).toMatchObject({ status: "pending", attempts: [{ n: 1 }] });
    expect(await job.step(app, tenant, id)).toEqual({ againInSeconds: 60 });
    expect(await job.step(app, tenant, id)).toBe("done");
    expect(sent[0]).toMatchObject({ id, webhookId, url });
    expect(sent).toEqual([sent[0], sent[0], sent[0]]);
    const [delivery] = await log(tenant);
    expect(delivery).toMatchObject({ status: "delivered", nextAttemptAt: null });
    expect(delivery?.attempts.map((a) => [a.n, a.statusCode, a.error])).toEqual([
      [1, 500, "answered 500"],
      [2, null, "no answer"],
      [3, 200, null],
    ]);
    // A job that comes back after it was done sends nothing.
    expect(await job.step(app, tenant, id)).toBe("done");
    expect(sent).toHaveLength(3);
  });

  it("fails in the end, and can be replayed with all its tries", async () => {
    const { tenant, id: webhookId } = await listening();
    const id = (await testWebhook(app, tenant, webhookId))!;
    const { sent, send } = receiver(BROKEN, BROKEN, BROKEN, BROKEN);
    const job = webhookJob(send, WAITS);
    expect(await replayDelivery(app, tenant, id)).toBe("pending");
    for (let i = 0; i < 3; i += 1) await job.step(app, tenant, id);
    expect((await log(tenant))[0]?.status).toBe("failed");
    // Its job is still there for a moment, although the outcome is saved.
    expect(await replayDelivery(app, tenant, id)).toBe("pending");
    await dropJob(id);
    expect(await replayDelivery(app, tenant, id)).toBe("replayed");
    expect(await job.step(app, tenant, id)).toEqual({ againInSeconds: 5 });
    expect(await job.step(app, tenant, id)).toBe("done");
    expect(sent.map((message) => message.id)).toEqual(Array(5).fill(id));
    expect((await log(tenant))[0]).toMatchObject({ status: "delivered" });
    expect((await log(tenant))[0]?.attempts).toHaveLength(5);
  });

  it("is not sent once its endpoint is removed", async () => {
    const { tenant, id: webhookId } = await listening();
    const id = (await testWebhook(app, tenant, webhookId))!;
    await removeWebhook(app, tenant, webhookId);
    const { sent, send } = receiver();
    expect(await webhookJob(send).step(app, tenant, id)).toBe("done");
    expect(sent).toEqual([]);
    expect((await log(tenant))[0]?.status).toBe("failed");
    expect(await replayDelivery(app, tenant, id)).toBe("removed");
  });

  it("belongs to one tenant", async () => {
    const [a, b] = [await listening(), await listening()];
    const id = (await testWebhook(app, a.tenant, a.id))!;
    expect(await testWebhook(app, b.tenant, a.id)).toBeNull();
    expect(await replayDelivery(app, b.tenant, id)).toBe("unknown");
    expect(await removeWebhook(app, b.tenant, a.id)).toBe(false);
  });
});
