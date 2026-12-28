/** One leg: the calculation written out, and where every figure in it comes from. */
import { Figure, Notice, Panel, Sign, Tag, Working } from "@plimsoll/ui";

import type { Schemas } from "../lib/api.ts";
import { amount, day, dayBefore, moment } from "../lib/format.ts";
import { assumption, basis, mode } from "../lib/words.ts";

type Leg = Schemas["Lineage"]["legs"][number];
type Amount = NonNullable<Schemas["LineageAmount"]>;

interface Quantity {
  readonly value: string;
  readonly unit: string;
  readonly quality: string;
}
/** The leg as it was supplied. The API passes the engine's input on unchanged. */
interface Input {
  readonly mode?: string;
  readonly category: string;
  readonly activityDate: string;
  readonly mass: Quantity;
  readonly distance?: Quantity & { readonly basis: string };
}
interface Edition {
  readonly publisher: string;
  readonly title: string;
  readonly version: string;
  readonly published: string;
  readonly sourceUrl: string;
  readonly attribution: string;
  readonly licence: { readonly name: string; readonly url: string };
}

const UNITS: Record<string, string> = { short_ton: "short tons", tonne: "t", mile: "miles" };
const unit = (code: string): string => UNITS[code] ?? code;
const plain = (text: string): string => amount(text, text.split(".")[1]?.length ?? 0);

/** Addresses come from the factor file, but a link must still be a web address. */
const Outside = ({ href, children }: { readonly href: string; readonly children: string }) =>
  href.startsWith("https://") ? (
    <a href={href} rel="noreferrer">
      {children}
    </a>
  ) : (
    children
  );

function Stage({
  name,
  leg,
  from,
}: {
  readonly name: string;
  readonly leg: Leg;
  readonly from: Amount;
}) {
  const { factor } = from;
  const edition = factor.set as unknown as Edition;
  const input = leg.input as unknown as Input;
  const perTonneKm = factor.unit === "kgCO2e/tonne-km";
  return (
    <div className="stage">
      <h3>{name}</h3>
      <Working>
        {leg.tonneKm === null ? (
          <Figure name="Throughput" value={plain(input.mass.value)} unit={unit(input.mass.unit)} />
        ) : (
          <Figure name="Transport activity" value={plain(leg.tonneKm)} unit="tonne-km" />
        )}
        {leg.tonneKm !== null && leg.distanceAdjustment !== null && (
          <>
            <Sign>×</Sign>
            <Figure name="Distance adjustment" value={leg.distanceAdjustment} />
          </>
        )}
        <Sign>×</Sign>
        <Figure
          name="Emission factor"
          value={factor.value}
          unit={factor.unit.replace("CO2e", " CO₂e")}
        />
        <Sign>=</Sign>
        <Figure result name={name} value={plain(from.co2eKg)} unit="kg CO₂e" />
      </Working>
      {leg.tonneKm !== null && !perTonneKm && (
        <p className="small soft">The factor’s unit is converted exactly before multiplying.</p>
      )}
      <dl className="facts">
        <dt>Source</dt>
        <dd>
          {edition.publisher}, <Outside href={edition.sourceUrl}>{edition.title}</Outside>, version{" "}
          {edition.version}, published {day(edition.published)}
        </dd>
        <dt>Where in it</dt>
        <dd>{factor.sourceRef}</dd>
        <dt>Valid</dt>
        <dd>
          {day(factor.validFrom)}
          {factor.validTo ? ` to ${dayBefore(factor.validTo)}` : " onwards"}
        </dd>
        <dt>Licence</dt>
        <dd>
          <Outside href={edition.licence.url}>{edition.licence.name}</Outside>
        </dd>
      </dl>
    </div>
  );
}

export function LegCard({ leg }: { readonly leg: Leg }) {
  const input = leg.input as unknown as Input;
  const { mass, distance } = input;
  return (
    <Panel aria-label={`Leg ${leg.leg}`}>
      <div className="leg">
        <div className="row spread">
          <h2>
            Leg {leg.leg}: {mode(input.mode ?? "hub")}, {day(input.activityDate)}
          </h2>
          {leg.quality && <Tag>Data quality: {leg.quality}</Tag>}
        </div>
        <Working>
          <Figure
            name={`Weight (${mass.quality})`}
            value={plain(mass.value)}
            unit={unit(mass.unit)}
          />
          {distance && (
            <>
              <Sign>×</Sign>
              <Figure
                name={`${basis(distance.basis)} (${distance.quality})`}
                value={plain(distance.value)}
                unit={unit(distance.unit)}
              />
              {leg.tonneKm !== null && (
                <>
                  <Sign>=</Sign>
                  <Figure name="Transport activity" value={plain(leg.tonneKm)} unit="tonne-km" />
                </>
              )}
            </>
          )}
        </Working>
        <p className="code soft">{input.category}</p>

        {leg.refusal && (
          <Notice kind="warn">
            <p>
              <strong>This leg has no number.</strong> {leg.refusal.message}. Nothing was put in its
              place.
            </p>
          </Notice>
        )}
        {leg.ttw && <Stage name="Fuel burnt" leg={leg} from={leg.ttw} />}
        {leg.wtt && <Stage name="Fuel production" leg={leg} from={leg.wtt} />}
        {leg.ttw && !leg.wtt && (
          <Notice kind="warn">
            <p>
              The factor set has no fuel production, so this leg has no total. Fuel burnt alone is
              not one.
            </p>
          </Notice>
        )}
        {leg.wtwCo2eKg !== null && (
          <div className="stage">
            <dl className="figures">
              <Figure
                result
                name="Total for this leg"
                value={plain(leg.wtwCo2eKg)}
                unit="kg CO₂e"
              />
            </dl>
          </div>
        )}
        {leg.assumptions.length > 0 && (
          <div className="stage">
            <h3>Assumptions</h3>
            <ul className="plain-list small">
              {leg.assumptions.map((code) => (
                <li key={code}>{assumption(code)}</li>
              ))}
            </ul>
          </div>
        )}
        <details>
          <summary>Record in the ledger</summary>
          <dl className="facts">
            <dt>Published</dt>
            <dd>
              {moment(leg.publishedAt)}, publication {leg.publishedSeq}
            </dd>
            <dt>Method</dt>
            <dd>version {leg.methodVersion}</dd>
            <dt>Input hash</dt>
            <dd className="code">{leg.inputHash ?? "none"}</dd>
            <dt>Result hash</dt>
            <dd className="code">{leg.resultHash ?? "none"}</dd>
          </dl>
        </details>
      </div>
    </Panel>
  );
}
