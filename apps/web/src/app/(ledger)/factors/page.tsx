import { Panel, Tag } from "@plimsoll/ui";
import type { Metadata } from "next";

import { get } from "../../../lib/api.ts";
import { count, day, dayBefore } from "../../../lib/format.ts";

export const metadata: Metadata = { title: "Factors" };

interface Details {
  readonly publisher: string;
  readonly title: string;
  readonly version: string;
  readonly published: string;
  readonly sourceUrl: string;
  readonly sourceSha256: string;
  readonly attribution: string;
  readonly gwp: string;
  readonly licence: { readonly name: string; readonly url: string };
  readonly validity: { readonly from: string; readonly to: string | null; readonly note: string };
}

export default async function Factors() {
  const { factorSets } = await get("/v1/factor-sets");
  return (
    <>
      <div className="stack">
        <h1>Emission factors</h1>
        <p>
          Every factor comes from one of these editions, unchanged. A corrected edition is added
          beside the old one, which earlier reports go on using.
        </p>
      </div>
      {factorSets.map(({ id, current, factors, details }) => {
        const set = details as unknown as Details;
        return (
          <Panel key={id} aria-labelledby={id}>
            <div className="stack">
              <div className="row spread">
                <h2 id={id}>{set.title}</h2>
                <Tag>{current ? "In use" : "Replaced"}</Tag>
              </div>
              <dl className="facts">
                <dt>Publisher</dt>
                <dd>{set.publisher}</dd>
                <dt>Edition</dt>
                <dd>
                  version {set.version}, published {day(set.published)}, {count(factors)} factors
                </dd>
                <dt>Valid</dt>
                <dd>
                  {day(set.validity.from)}
                  {set.validity.to ? ` to ${dayBefore(set.validity.to)}` : " onwards"}.{" "}
                  {set.validity.note}
                </dd>
                <dt>Warming potentials</dt>
                <dd>{set.gwp}</dd>
                <dt>Licence</dt>
                <dd>
                  <a href={set.licence.url} rel="noreferrer">
                    {set.licence.name}
                  </a>
                </dd>
                <dt>Source file</dt>
                <dd className="code">
                  <a href={set.sourceUrl} rel="noreferrer">
                    {set.sourceUrl}
                  </a>
                  <br />
                  SHA-256 {set.sourceSha256}
                </dd>
              </dl>
              <p className="small soft">{set.attribution}</p>
            </div>
          </Panel>
        );
      })}
    </>
  );
}
