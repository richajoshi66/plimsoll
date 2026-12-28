import { Figure, Notice, Panel, Table, Tag } from "@plimsoll/ui";
import type { Metadata } from "next";
import Link from "next/link";

import { Moment } from "../../../features/moment.tsx";
import { TotalCell, whyNoTotal } from "../../../features/total.tsx";
import { address, publicationNumber, readSearch, type Search } from "../../../lib/address.ts";
import { get, RequestRefused } from "../../../lib/api.ts";
import { amount, count, day, monthName, tonnes } from "../../../lib/format.ts";
import { mode as modeName } from "../../../lib/words.ts";

export const metadata: Metadata = { title: "Shipments" };

const FILTERS = ["customer", "lane", "mode", "from", "to"] as const;

export default async function Shipments({ searchParams }: { readonly searchParams: Search }) {
  const given = await readSearch(searchParams, [...FILTERS, "seq", "after"]);
  const { seq: asked, after, ...filters } = given;
  const pinned = publicationNumber(asked);
  let page;
  try {
    page = await get("/v1/shipments", {
      // The API checks the values and answers with what is wrong with them.
      query: { ...filters, after, seq: pinned } as never,
    });
  } catch (error) {
    if (!(error instanceof RequestRefused)) throw error;
    return (
      <Notice kind="warn">
        This address asks for something the ledger cannot look up.{" "}
        <Link href="/shipments">See all shipments</Link>.
      </Notice>
    );
  }

  const { customer, lane, mode, from, to } = filters;
  // The figure the visitor chose on the ledger page, at the same publication, for comparing.
  const chosen = [
    ["customer", customer],
    ["lane", lane],
    ["mode", mode],
  ].filter(([, key]) => key !== undefined) as ["customer" | "lane" | "mode", string][];
  const [first] = chosen;
  const report =
    chosen.length < 2
      ? await get("/v1/emissions", {
          query: { seq: page.seq, group_by: first?.[0] ?? "mode", from, to },
        })
      : undefined;
  const total = first ? report?.groups.find(({ key }) => key === first[1]) : report?.total;

  const month = from?.slice(0, 7);
  const isMonth = month !== undefined && from?.endsWith("-01") && to?.endsWith("-01");
  const parts = [
    customer && (page.shipments[0]?.customer.name ?? customer),
    lane?.replace(" > ", " → "),
    mode && modeName(mode),
    isMonth ? monthName(month) : (from ?? to) && `${from ?? "the start"} to ${to ?? "now"}`,
  ].filter((part) => part);
  const isPartial = Boolean(mode ?? from ?? to);

  return (
    <>
      <div className="stack">
        <nav aria-label="Path" className="small">
          <Link href={address("/", { seq: pinned })}>Ledger</Link> / Shipments
        </nav>
        <h1>{parts.length > 0 ? `Shipments: ${parts.join(", ")}` : "Shipments"}</h1>
      </div>
      <Moment
        seq={page.seq}
        publishedAt={page.publishedAt}
        isPinned={pinned !== undefined}
        latest={address("/shipments", filters)}
      />
      {total && (
        <Panel aria-label="Total">
          <dl className="figures">
            <Figure
              name="All of these shipments"
              value={<TotalCell of={total} />}
              unit={total.wtwCo2eKg === null ? whyNoTotal(total) : "t CO₂e"}
            />
            <Figure name="Fuel burnt" value={tonnes(total.ttwCo2eKg)} unit="t CO₂e" />
            <Figure name="Legs" value={count(total.legs)} />
          </dl>
        </Panel>
      )}
      <Panel aria-label="Shipments">
        {page.shipments.length === 0 ? (
          <p>No shipment matches{pinned === undefined ? "" : " at that moment"}.</p>
        ) : (
          <div className="stack">
            <Table
              caption={
                isPartial
                  ? "Largest first. Only the legs that match are counted here; a shipment may have more."
                  : "Largest first. Choose a shipment to see how its number was calculated."
              }
              rows={page.shipments}
              rowKey={({ id }) => id}
              columns={[
                {
                  head: "Shipment",
                  cell: ({ id, externalId }) => (
                    <Link href={address(`/shipments/${id}`, { seq: pinned })}>{externalId}</Link>
                  ),
                },
                { head: "Customer", cell: (shipment) => shipment.customer.name },
                { head: "Route", cell: (s) => `${s.origin} → ${s.destination}` },
                { head: "Date", cell: ({ firstDate }) => day(firstDate) },
                { head: "t CO₂e", number: true, cell: (shipment) => <TotalCell of={shipment} /> },
                {
                  head: "Fuel burnt, t",
                  number: true,
                  cell: ({ ttwCo2eKg }) => tonnes(ttwCo2eKg),
                },
                { head: "Tonne-km", number: true, cell: ({ tonneKm }) => amount(tonneKm, 0) },
                { head: "Legs", number: true, cell: ({ legs }) => count(legs) },
                {
                  head: "Without a factor",
                  number: true,
                  cell: ({ refused }) => (refused > 0 ? <Tag warn>{count(refused)}</Tag> : "0"),
                },
              ]}
            />
            <div className="row">
              {after && (
                <Link href={address("/shipments", { ...filters, seq: pinned })}>
                  Back to the largest
                </Link>
              )}
              {page.next && (
                // The next page must read the same publication as this one.
                <Link href={address("/shipments", { ...filters, seq: page.seq, after: page.next })}>
                  Next page
                </Link>
              )}
            </div>
          </div>
        )}
      </Panel>
    </>
  );
}
