import { Figure, Notice, Panel, Table } from "@plimsoll/ui";
import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";

import { get } from "../../../../lib/api.ts";
import { count, moment } from "../../../../lib/format.ts";
import { importState, isOver } from "../../../../lib/words.ts";
import { Refresh } from "./refresh.tsx";

export const metadata: Metadata = { title: "Import" };

const SHOWN = 100;

export default async function ImportPage({
  params,
}: {
  readonly params: Promise<{ readonly id: string }>;
}) {
  const { id } = await params;
  if (!/^[0-9a-f-]{36}$/.test(id)) notFound();
  const path = { id };
  const [found, { errors }] = await Promise.all([
    get("/v1/imports/{id}", { path }),
    get("/v1/imports/{id}/errors", { path, query: { limit: SHOWN } }),
  ]);
  const { status, saved, unchanged, rejected, refusedLegs, ignoredColumns } = found;
  return (
    <>
      <div className="stack">
        <p>
          <Link href="/imports">All imports</Link>
        </p>
        <h1>{found.fileName}</h1>
        <p className="soft">Sent {moment(found.createdAt)}</p>
      </div>
      <Panel aria-labelledby="outcome">
        <div className="stack">
          <div role="status">
            <h2 id="outcome">{importState(status)}</h2>
          </div>
          {!isOver(status) && <Refresh />}
          {found.error && (
            <Notice kind="warn">
              {found.error}. Shipments counted below were saved before it stopped.
            </Notice>
          )}
          <dl className="figures">
            <Figure name="Rows" value={count(found.rows)} />
            <Figure name="Shipments saved" value={count(saved)} />
            <Figure name="Unchanged" value={count(unchanged)} />
            <Figure name="Rejected" value={count(rejected)} />
          </dl>
          {refusedLegs > 0 && (
            <Notice kind="warn">
              {count(refusedLegs)} {refusedLegs === 1 ? "leg was" : "legs were"} saved without a
              number, because no factor fits.
            </Notice>
          )}
          {ignoredColumns.length > 0 && (
            <p>These columns were not used: {ignoredColumns.join(", ")}.</p>
          )}
          {saved > 0 && (
            <p>
              <Link href="/">See the ledger</Link>
            </p>
          )}
        </div>
      </Panel>
      {errors.length > 0 && (
        <Panel aria-labelledby="problems">
          <div className="stack">
            <h2 id="problems">What to correct</h2>
            <p>
              A shipment with a faulty row is left out as a whole. Correct these rows and send the
              file again; what was saved already will not change.
            </p>
            <Table
              caption={
                found.errors > errors.length
                  ? `The first ${count(errors.length)} of ${count(found.errors)} problems`
                  : "All problems"
              }
              rows={errors}
              rowKey={({ n }) => String(n)}
              columns={[
                { head: "Line", cell: ({ line }) => line },
                { head: "Column", cell: ({ column }) => column ?? "The whole row" },
                { head: "Problem", cell: ({ message }) => message },
              ]}
            />
          </div>
        </Panel>
      )}
    </>
  );
}
