/** What the background worker can do. */
import { calcRunJob, type JobHandler } from "@plimsoll/db";

export const HANDLERS: Readonly<Record<string, JobHandler>> = {
  calc_run: calcRunJob(),
};
