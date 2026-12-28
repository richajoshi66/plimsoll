/** What the background workers can do. */
import { calcRunJob, importJob, type JobHandler, type Send, webhookJob } from "@plimsoll/db";

import { readShipment } from "./imports/rows.ts";

export const HANDLERS: Readonly<Record<string, JobHandler>> = {
  calc_run: calcRunJob(),
  import: importJob(readShipment),
};

/** For workers of their own: each one may wait seconds for a receiver. */
export const webhookHandlers = (send: Send): Readonly<Record<string, JobHandler>> => ({
  webhook: webhookJob(send),
});
