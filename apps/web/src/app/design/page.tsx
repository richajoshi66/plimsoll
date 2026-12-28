import {
  Bar,
  Button,
  Choices,
  Field,
  Figure,
  Notice,
  Panel,
  PlimsollMark,
  Select,
  Sign,
  Table,
  Tabs,
  Tag,
  Working,
} from "@plimsoll/ui";
import type { Metadata } from "next";

import { LoadLineExample } from "./gallery.tsx";

export const metadata: Metadata = { title: "Design system" };

const ROWS = [
  { name: "First", share: 1 },
  { name: "Second", share: 0.4 },
];

/** Every component of @plimsoll/ui with invented content. It reads no data and needs no account. */
export default function Design() {
  return (
    <main className="main">
      <div className="stack">
        <PlimsollMark size={44} />
        <h1>Design system</h1>
        <p>
          The mark on a ship’s side shows how deep it may lie. Here the same line shows which moment
          of the ledger you are reading, and its red is used for nothing else. All figures on this
          page are invented.
        </p>
      </div>
      <Panel aria-labelledby="load-line">
        <div className="stack">
          <h2 id="load-line">Load line</h2>
          <LoadLineExample />
        </div>
      </Panel>
      <Panel aria-labelledby="working">
        <div className="stack">
          <h2 id="working">Working</h2>
          <Working>
            <Figure name="Transport activity" value="100" unit="tonne-km" />
            <Sign>×</Sign>
            <Figure name="Emission factor" value="0.5" unit="kg per tonne-km" />
            <Sign>=</Sign>
            <Figure result name="Fuel burnt" value="50" unit="kg" />
          </Working>
        </div>
      </Panel>
      <Panel aria-labelledby="notices">
        <div className="stack">
          <h2 id="notices">Notices and tags</h2>
          <Notice>Something to know.</Notice>
          <Notice kind="past">An earlier state of the ledger is shown.</Notice>
          <Notice kind="warn">Something has no number.</Notice>
          <p className="row">
            <Tag>Plain</Tag> <Tag warn>No factor</Tag>
          </p>
        </div>
      </Panel>
      <Panel aria-labelledby="table">
        <div className="stack">
          <h2 id="table">Tabs and table</h2>
          <Tabs label="Example tabs">
            <a href="#table" aria-current="true">
              Chosen
            </a>
            <a href="#table">Other</a>
          </Tabs>
          <Table
            caption="The first column names the row."
            rows={ROWS}
            rowKey={({ name }) => name}
            columns={[
              { head: "Name", cell: ({ name }) => name },
              { head: "Share", number: true, cell: ({ share }) => share },
              { head: "Compared", cell: ({ share }) => <Bar share={share} /> },
            ]}
          />
        </div>
      </Panel>
      <Panel aria-labelledby="controls">
        <div className="stack">
          <h2 id="controls">Controls</h2>
          <Field label="Field" id="example" defaultValue="Text" />
          <Select
            label="Select"
            id="example-select"
            options={[
              ["1", "One"],
              ["2", "Another"],
            ]}
          />
          <Choices
            legend="Choices"
            name="example-choices"
            options={[
              ["a", "This"],
              ["b", "And this"],
            ]}
          />
          <p className="row">
            <Button>Main action</Button> <Button quiet>Other action</Button>{" "}
            <Button disabled>Not now</Button>
          </p>
        </div>
      </Panel>
    </main>
  );
}
