import { Button, Notice, Panel, Table, Tag } from "@plimsoll/ui";
import type { Metadata } from "next";

import { get, type Schemas, session } from "../../../lib/api.ts";
import { day, moment } from "../../../lib/format.ts";
import { SCOPES } from "../../../lib/words.ts";
import { revokeKey } from "./actions.ts";
import { KeyForm } from "./key-form.tsx";
import { Webhooks } from "./webhooks.tsx";

export const metadata: Metadata = { title: "Developers" };

type ApiKey = Schemas["ApiKeyList"]["apiKeys"][number];
const NAMES = new Map<string, string>(SCOPES);

function State({
  apiKey: { id, name, status, revokedAt, expiresAt },
}: {
  readonly apiKey: ApiKey;
}) {
  if (revokedAt) return <Tag>Revoked {day(revokedAt)}</Tag>;
  if (expiresAt && status === "expired") return <Tag>Ended {day(expiresAt)}</Tag>;
  return (
    <form action={revokeKey.bind(null, id)}>
      <Button type="submit" quiet aria-label={`Revoke ${name}`}>
        Revoke
      </Button>
    </form>
  );
}

export default async function Developers() {
  const { role } = await session();
  if (role !== "admin") {
    return (
      <>
        <h1>Developers</h1>
        <Notice>Only an administrator can manage how programs use this ledger.</Notice>
      </>
    );
  }
  const { apiKeys } = await get("/v1/api-keys");
  return (
    <>
      <div className="stack">
        <h1>Developers</h1>
        <p>
          Programs use the same API as this website, with a key of their own. The ledger records
          which key published an entry.
        </p>
      </div>
      <Panel aria-labelledby="new-key">
        <div className="stack">
          <h2 id="new-key">New API key</h2>
          <KeyForm />
        </div>
      </Panel>
      <Panel aria-labelledby="keys">
        <div className="stack">
          <h2 id="keys">API keys</h2>
          {apiKeys.length === 0 ? (
            <p>There are no keys yet.</p>
          ) : (
            <Table
              caption="Newest first. A revoked key stays in the list, because the ledger may name it."
              rows={apiKeys}
              rowKey={({ id }) => id}
              columns={[
                { head: "Name", cell: ({ name }) => name },
                { head: "Begins with", cell: ({ prefix }) => <code>{prefix}</code> },
                {
                  head: "May",
                  cell: ({ scopes }) => scopes.map((scope) => NAMES.get(scope) ?? scope).join("; "),
                },
                {
                  head: "Last used",
                  cell: ({ lastUsedAt }) => (lastUsedAt ? moment(lastUsedAt) : "Never"),
                },
                {
                  head: "Ends",
                  cell: ({ expiresAt }) => (expiresAt ? day(expiresAt) : "No end date"),
                },
                { head: "Status", cell: (apiKey) => <State apiKey={apiKey} /> },
              ]}
            />
          )}
        </div>
      </Panel>
      <Webhooks />
    </>
  );
}
