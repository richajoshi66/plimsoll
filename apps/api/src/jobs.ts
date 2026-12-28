/** What the background worker can do. */
import { calcRunJob, importJob, type JobHandler } from "@plimsoll/db";

import { readShipment } from "./imports/rows.ts";

export const HANDLERS: Readonly<Record<string, JobHandler>> = {
  calc_run: calcRunJob(),
  import: importJob(readShipment),
};
