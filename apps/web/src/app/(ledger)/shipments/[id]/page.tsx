import { Figure, Panel } from "@plimsoll/ui";
import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";

import { LegCard } from "../../../../features/leg.tsx";
import { Moment } from "../../../../features/moment.tsx";
import { address, publicationNumber, readSearch, type Search } from "../../../../lib/address.ts";
import { get } from "../../../../lib/api.ts";
import { tonnes } from "../../../../lib/format.ts";

export const metadata: Metadata = { title: "Shipment" };

export default async function Shipment({
  params,
  searchParams,
}: {
  readonly params: Promise<{ readonly id: string }>;
  readonly searchParams: Search;
}) {
  const { id } = await params;
  if (!/^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(id)) notFound();
  const pinned = publicationNumber((await readSearch(searchParams, ["seq"])).seq);
  const shipment = await get("/v1/shipments/{id}/lineage", {
    path: { id },
    query: pinned === undefined ? {} : { seq: pinned },
  });
  const { publications } = await get("/v1/publications", {
    query: { before: shipment.seq + 1, limit: 1 },
  });
  const { customer, origin, destination, legs } = shipment;
  const calculated = legs.filter((leg) => leg.wtwCo2eKg !== null).length;

  return (
    <>
      <div className="stack">
        <nav aria-label="Path" className="small">
          <Link href={address("/", { seq: pinned })}>Ledger</Link> /{" "}
          <Link href={address("/shipments", { customer: customer.externalId, seq: pinned })}>
            {customer.name}
          </Link>{" "}
          / {shipment.externalId}
        </nav>
        <h1>
          {shipment.externalId}: {origin} → {destination}
        </h1>
      </div>
      <Moment
        seq={shipment.seq}
        publishedAt={publications[0]?.publishedAt ?? null}
        isPinned={pinned !== undefined}
        latest={`/shipments/${id}`}
      />
      <Panel aria-label="Summary">
        <dl className="figures">
          <Figure
            name="Total, fuel production included"
            value={shipment.wtwCo2eKg === null ? "–" : tonnes(shipment.wtwCo2eKg, 3)}
            unit={shipment.wtwCo2eKg === null ? "one or more legs have no total" : "t CO₂e"}
          />
          <Figure name="Customer" value={customer.name} />
          <Figure name="Legs" value={legs.length} />
          <Figure name="Legs with a total" value={calculated} />
        </dl>
      </Panel>
      {legs.map((leg) => (
        <LegCard key={leg.leg} leg={leg} />
      ))}
    </>
  );
}
