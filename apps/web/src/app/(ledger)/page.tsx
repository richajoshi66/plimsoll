import {
  Bar,
  Button,
  Field,
  Figure,
  type HistoryPoint,
  Notice,
  Panel,
  Table,
  Tabs,
  Tag,
} from "@plimsoll/ui";
import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";

import { Moment } from "../../features/moment.tsx";
import { TimeTravel } from "../../features/time-travel.tsx";
import { TotalCell, TotalNumber } from "../../features/total.tsx";
import { address, publicationNumber, readSearch, type Search } from "../../lib/address.ts";
import { get, RequestRefused, type Schemas } from "../../lib/api.ts";
import { amount, count, moment, monthAfter, monthName, shareOf, tonnes } from "../../lib/format.ts";
import { mode, reason } from "../../lib/words.ts";

export const metadata: Metadata = { title: "Ledger" };

const GROUPS = { customer: "Customer", lane: "Lane", mode: "Mode", month: "Month" } as const;
type Grouping = keyof typeof GROUPS;
type Publication = Schemas["PublicationList"]["publications"][number];
type Group = Schemas["EmissionsReport"]["groups"][number];

const HISTORY = 200;

const pointOf = ({ seq, publishedAt, reason: why, total }: Publication): HistoryPoint => ({
  seq,
  when: moment(publishedAt),
  reason: reason(why),
  total: total.wtwCo2eKg === null ? null : Number(total.wtwCo2eKg),
  totalText: total.wtwCo2eKg === null ? "No full total" : `${tonnes(total.wtwCo2eKg)} t CO₂e`,
});

const drill = (grouping: Grouping, key: string, seq: number | undefined): string =>
  address(
    "/shipments",
    grouping === "month"
      ? { from: `${key}-01`, to: `${monthAfter(key)}-01`, seq }
      : { [grouping]: key, seq },
  );
const nameOf = (grouping: Grouping, { key, label }: Group): string =>
  grouping === "mode"
    ? mode(key)
    : grouping === "month"
      ? monthName(key)
      : label.replace(" > ", " → ");

/** A day means the end of that day, in UTC. The answer is a number, and the page moves there. */
async function publicationOn(day: string): Promise<string | null> {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(day)) return null;
  try {
    const isToday = day >= new Date().toISOString().slice(0, 10);
    const { seq } = await get("/v1/emissions", {
      query: isToday ? {} : { as_of: `${day}T23:59:59.999999Z` },
    });
    return isToday ? "/" : address("/", { seq });
  } catch (error) {
    if (error instanceof RequestRefused) return null;
    throw error;
  }
}

export default async function Ledger({ searchParams }: { readonly searchParams: Search }) {
  const { by, seq: asked, on } = await readSearch(searchParams, ["by", "seq", "on"]);
  const target = on ? await publicationOn(on) : null;
  if (target) redirect(target);

  const grouping: Grouping = by && by in GROUPS ? (by as Grouping) : "customer";
  const pinned = publicationNumber(asked);
  const { publications } = await get("/v1/publications", { query: { limit: HISTORY } });
  const newest = publications[0];
  if (!newest) {
    return (
      <>
        <h1>The ledger is empty</h1>
        <p>Send shipments or a CSV file to the API, and the first total appears here.</p>
      </>
    );
  }
  const seq = pinned ?? newest.seq;
  // Everything below reads this one publication, also if another is made in the meantime.
  const [report, older] = await Promise.all([
    get("/v1/emissions", { query: { seq, group_by: grouping } }),
    seq > 0 && !publications.some((publication) => publication.seq === seq)
      ? get("/v1/publications", { query: { before: seq + 1, limit: 1 } })
      : undefined,
  ]);
  const { total, groups } = report;
  const points = [...publications, ...(older?.publications ?? [])].reverse().map(pointOf);
  const largest = groups.reduce(
    (most, group) => Math.max(most, Number(group.wtwCo2eKg ?? group.ttwCo2eKg)),
    0,
  );

  return (
    <>
      <h1 className="visually-hidden">Ledger</h1>
      <Panel aria-label="Point in time">
        <div className="time">
          {seq === 0 ? (
            <p>Before the first publication.</p>
          ) : (
            <TimeTravel points={points} selected={seq} />
          )}
          <form action="/" className="row row-end">
            <Field
              label="Or on a date"
              id="on"
              name="on"
              type="date"
              required
              max={new Date().toISOString().slice(0, 10)}
            />
            <Button type="submit" quiet>
              Go
            </Button>
          </form>
        </div>
      </Panel>
      {on && <Notice kind="warn">That is not a date the ledger can look up.</Notice>}
      <Moment
        seq={report.seq}
        publishedAt={report.publishedAt}
        isPinned={pinned !== undefined}
        latest={address("/", { by })}
      />

      <Panel aria-labelledby="total-heading">
        <div className="stack">
          <h2 id="total-heading">Emissions of all shipments, fuel production included</h2>
          <div className="total">
            <TotalNumber of={total} />
            <dl className="figures">
              <Figure
                name={total.refused > 0 ? "Fuel burnt, legs with a number" : "Fuel burnt"}
                value={tonnes(total.ttwCo2eKg)}
                unit="t CO₂e"
              />
              <Figure name="Transport activity" value={amount(total.tonneKm, 0)} unit="tonne-km" />
              <Figure
                name="Intensity"
                value={total.intensityG === null ? "–" : amount(total.intensityG)}
                unit="g CO₂e per tonne-km"
              />
              <Figure name="Legs" value={count(total.legs)} />
            </dl>
          </div>
        </div>
      </Panel>

      <Panel aria-label="Breakdown">
        <div className="stack">
          <Tabs label="Break down by">
            {Object.entries(GROUPS).map(([key, name]) => (
              <Link
                key={key}
                href={address("/", { by: key === "customer" ? undefined : key, seq: pinned })}
                aria-current={key === grouping ? "true" : undefined}
                scroll={false}
              >
                {name}
              </Link>
            ))}
          </Tabs>
          <Table
            caption="Choose a row to see the shipments behind it. Tonne-km use the distances as they were supplied, planned or driven."
            rows={groups}
            rowKey={({ key }) => key}
            columns={[
              {
                head: GROUPS[grouping],
                cell: (group) => (
                  <Link href={drill(grouping, group.key, pinned)}>{nameOf(grouping, group)}</Link>
                ),
              },
              { head: "t CO₂e", number: true, cell: (group) => <TotalCell of={group} /> },
              {
                head: <span className="visually-hidden">Compared with the largest</span>,
                cell: (group) =>
                  group.wtwCo2eKg !== null && (
                    <Bar share={shareOf(group.wtwCo2eKg, String(largest))} />
                  ),
              },
              {
                head: "g per tonne-km",
                number: true,
                cell: ({ intensityG }) => (intensityG === null ? "–" : amount(intensityG)),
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
        </div>
      </Panel>
    </>
  );
}
