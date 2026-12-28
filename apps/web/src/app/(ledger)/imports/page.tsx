import { Notice, Panel, Table, Tag } from "@plimsoll/ui";
import type { Metadata } from "next";
import Link from "next/link";

import { get, session } from "../../../lib/api.ts";
import { count, moment } from "../../../lib/format.ts";
import { importState } from "../../../lib/words.ts";
import { UploadForm } from "./upload-form.tsx";

export const metadata: Metadata = { title: "Imports" };

const COLUMNS: readonly (readonly [names: string, meaning: string])[] = [
  ["shipment_ref, leg_ref", "Your references. Rows with the same shipment_ref are one shipment."],
  ["customer_ref, customer_name", "Who the shipment is for"],
  ["origin, destination", "Of the whole shipment"],
  ["mode", "road, rail, sea, air, inland_waterway or hub"],
  ["category", "The kind of vehicle, as the factor set names it"],
  [
    "mass, mass_unit, mass_quality",
    "A number; kg, tonne or short_ton; primary, modelled or default",
  ],
  [
    "distance, distance_unit, distance_basis, distance_quality",
    "A number; km or mile; sfd, gcd or actual; the quality as for mass. Empty for a hub.",
  ],
  ["activity_date", "Year, month and day: 2026-03-01"],
];

export default async function Imports() {
  const [{ imports }, { role }] = await Promise.all([get("/v1/imports"), session()]);
  return (
    <>
      <div className="stack">
        <h1>Imports</h1>
        <p>
          Send shipments as a CSV file with one row per leg. Sending the same file again changes
          nothing, so it is safe to repeat an import when in doubt.
        </p>
      </div>
      <Panel aria-labelledby="new-import">
        <div className="stack">
          <h2 id="new-import">New import</h2>
          {role === "auditor" ? (
            <Notice>Auditors can read imports, not start them.</Notice>
          ) : (
            <UploadForm />
          )}
          <details>
            <summary>Which columns the file needs</summary>
            <dl className="facts">
              {COLUMNS.map(([names, meaning]) => (
                <div key={names} className="fact">
                  <dt>
                    <code>{names}</code>
                  </dt>
                  <dd>{meaning}</dd>
                </div>
              ))}
            </dl>
          </details>
        </div>
      </Panel>
      <Panel aria-labelledby="past-imports">
        <div className="stack">
          <h2 id="past-imports">Past imports</h2>
          {imports.length === 0 ? (
            <p>No file has been imported yet.</p>
          ) : (
            <Table
              caption="The last 20, newest first"
              rows={imports}
              rowKey={({ id }) => id}
              columns={[
                {
                  head: "File",
                  cell: ({ id, fileName }) => <Link href={`/imports/${id}`}>{fileName}</Link>,
                },
                { head: "Sent", cell: ({ createdAt }) => moment(createdAt) },
                { head: "Rows", number: true, cell: ({ rows }) => count(rows) },
                { head: "Shipments saved", number: true, cell: ({ saved }) => count(saved) },
                { head: "Unchanged", number: true, cell: ({ unchanged }) => count(unchanged) },
                { head: "Rejected", number: true, cell: ({ rejected }) => count(rejected) },
                {
                  head: "Status",
                  cell: ({ status }) => <Tag warn={status === "failed"}>{importState(status)}</Tag>,
                },
              ]}
            />
          )}
        </div>
      </Panel>
    </>
  );
}
