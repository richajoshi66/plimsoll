import { Button, Figure, Notice, Panel, Table } from "@plimsoll/ui";
import type { Metadata } from "next";
import Link from "next/link";

import { address, publicationNumber, readSearch, type Search } from "../../../lib/address.ts";
import { get, type Schemas } from "../../../lib/api.ts";
import { amount, count, moment, tonnes, tonnesDifference } from "../../../lib/format.ts";
import { causes, editionOf, reason } from "../../../lib/words.ts";

export const metadata: Metadata = { title: "Changes" };

type Change = Schemas["ChangeReport"]["changes"][number];
type Side = Change["before"];
type Publication = Schemas["PublicationList"]["publications"][number];

const LISTED = 50;

const kilograms = (side: Side): string =>
  side === null
    ? "not in the ledger"
    : side.ttwCo2eKg === null
      ? "no number"
      : amount(side.ttwCo2eKg);
const edition = (side: Side): string => (side?.ttwFactorId ? editionOf(side.ttwFactorId) : "none");

function Moments({
  name,
  label,
  publications,
  chosen,
}: {
  readonly name: string;
  readonly label: string;
  readonly publications: readonly Publication[];
  readonly chosen: number;
}) {
  return (
    <div className="field">
      <label htmlFor={name}>{label}</label>
      <select id={name} name={name} defaultValue={chosen}>
        {publications.map(({ seq, publishedAt, reason: why }) => (
          <option key={seq} value={seq}>
            {moment(publishedAt)}: {reason(why).toLowerCase()} ({seq})
          </option>
        ))}
        {!publications.some(({ seq }) => seq === chosen) && (
          <option value={chosen}>
            {chosen === 0 ? "Before the first publication" : `Publication ${chosen}`}
          </option>
        )}
      </select>
    </div>
  );
}

export default async function Changes({ searchParams }: { readonly searchParams: Search }) {
  const asked = await readSearch(searchParams, ["from", "to"]);
  const { publications } = await get("/v1/publications", { query: { limit: 200 } });
  const newest = publications[0]?.seq ?? 0;
  const to = publicationNumber(asked.to) ?? newest;
  const from = publicationNumber(asked.from) ?? Math.max(0, to - 1);
  const [report, before, after] = await Promise.all([
    get("/v1/emissions/changes", { query: { from_seq: from, to_seq: to, limit: LISTED } }),
    get("/v1/emissions", { query: { seq: from } }),
    get("/v1/emissions", { query: { seq: to } }),
  ]);

  return (
    <>
      <h1>What changed, and why</h1>
      <Panel aria-label="Moments to compare">
        <form action="/changes" className="row row-end">
          <Moments name="from" label="From" publications={publications} chosen={from} />
          <Moments name="to" label="To" publications={publications} chosen={to} />
          <Button type="submit">Compare</Button>
        </form>
      </Panel>
      {from > to && (
        <Notice>
          <p>The first moment is later than the second, so this reads backwards in time.</p>
        </Notice>
      )}

      <Panel aria-labelledby="difference-heading">
        <div className="stack">
          <h2 id="difference-heading">Fuel burnt, before and after</h2>
          <dl className="figures">
            <Figure name="Before" value={tonnes(before.total.ttwCo2eKg)} unit="t CO₂e" />
            <Figure name="After" value={tonnes(after.total.ttwCo2eKg)} unit="t CO₂e" />
            <Figure
              result
              name="Difference"
              value={tonnesDifference(report.ttwDeltaKg)}
              unit="t CO₂e"
            />
          </dl>
          {report.summary.length === 0 ? (
            <p>No leg changed between these two moments.</p>
          ) : (
            <Table
              caption="Every changed leg is in one line, so the lines add up to the difference. A leg without a number counts as zero."
              rows={report.summary}
              rowKey={(line) => line.causes.join()}
              columns={[
                { head: "Cause", cell: (line) => causes(line.causes) },
                { head: "Legs", number: true, cell: ({ legs }) => count(legs) },
                {
                  head: "Difference, t CO₂e",
                  number: true,
                  cell: ({ ttwDeltaKg }) => tonnesDifference(ttwDeltaKg),
                },
              ]}
            />
          )}
        </div>
      </Panel>

      {report.changes.length > 0 && (
        <Panel aria-labelledby="legs-heading">
          <div className="stack">
            <h2 id="legs-heading">
              {report.changedLegs > report.changes.length
                ? `The ${count(report.changes.length)} largest of ${count(report.changedLegs)} changes`
                : "All changes"}
            </h2>
            <Table
              caption="Kilograms of fuel burnt per leg. Choose a figure to see how it was calculated at that moment."
              rows={report.changes}
              rowKey={(change) => `${change.shipmentId}/${change.leg}`}
              columns={[
                { head: "Shipment and leg", cell: (c) => `${c.shipment}, leg ${c.leg}` },
                { head: "Cause", cell: (change) => causes(change.causes) },
                {
                  head: "Before, kg",
                  number: true,
                  cell: (c) => <SideLink change={c} side={c.before} seq={from} />,
                },
                {
                  head: "After, kg",
                  number: true,
                  cell: (c) => <SideLink change={c} side={c.after} seq={to} />,
                },
                { head: "Factors before", cell: (change) => edition(change.before) },
                { head: "Factors after", cell: (change) => edition(change.after) },
              ]}
            />
          </div>
        </Panel>
      )}
    </>
  );
}

const SideLink = ({
  change,
  side,
  seq,
}: {
  readonly change: Change;
  readonly side: Side;
  readonly seq: number;
}) =>
  side === null ? (
    <span className="soft">{kilograms(side)}</span>
  ) : (
    <Link href={address(`/shipments/${change.shipmentId}`, { seq })}>{kilograms(side)}</Link>
  );
