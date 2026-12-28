import { Button, Panel, Table, Tag } from "@plimsoll/ui";

import { get, type Schemas } from "../../../lib/api.ts";
import { moment } from "../../../lib/format.ts";
import { EVENTS } from "../../../lib/words.ts";
import { removeWebhook, replayDelivery, testWebhook } from "./actions.ts";
import { WebhookForm } from "./webhook-form.tsx";

type Delivery = Schemas["DeliveryList"]["deliveries"][number];
const NAMES = new Map<string, string>([...EVENTS, ["webhook.test", "Test event"]]);
const name = (event: string): string => NAMES.get(event) ?? event;

function State({ delivery: { id, status, nextAttemptAt } }: { readonly delivery: Delivery }) {
  if (status === "pending") {
    return nextAttemptAt ? `Next attempt ${moment(nextAttemptAt)}` : "Waiting";
  }
  return (
    <form action={replayDelivery.bind(null, id)} className="row">
      <Tag warn={status === "failed"}>{status === "failed" ? "Failed" : "Delivered"}</Tag>
      <Button type="submit" quiet>
        Send again
      </Button>
    </form>
  );
}

/** What is said about the last attempt; the others are in the API's answer. */
function lastAttempt({ attempts }: Delivery): string {
  const last = attempts.at(-1);
  if (!last) return "Not tried yet";
  return `${attempts.length}: ${last.error ?? `answered ${last.statusCode ?? ""}`}`;
}

export async function Webhooks() {
  const [{ webhooks }, { deliveries }] = await Promise.all([
    get("/v1/webhooks"),
    get("/v1/webhook-deliveries"),
  ]);
  const addresses = new Map(webhooks.map(({ id, url }) => [id, url]));
  return (
    <>
      <Panel aria-labelledby="new-webhook">
        <div className="stack">
          <h2 id="new-webhook">New webhook</h2>
          <p>
            Plimsoll sends a signed message to your address when something happens, and tries again
            for about 31 hours if it does not arrive.
          </p>
          <WebhookForm />
        </div>
      </Panel>
      <Panel aria-labelledby="webhooks">
        <div className="stack">
          <h2 id="webhooks">Webhooks</h2>
          {webhooks.length === 0 ? (
            <p>There are no webhooks yet.</p>
          ) : (
            <Table
              caption="Newest first"
              rows={webhooks}
              rowKey={({ id }) => id}
              columns={[
                { head: "Address", cell: ({ url }) => <span className="code">{url}</span> },
                { head: "Told when", cell: ({ events }) => events.map(name).join("; ") },
                {
                  head: "Actions",
                  cell: ({ id, url }) => (
                    <div className="row">
                      <form action={testWebhook.bind(null, id)}>
                        <Button type="submit" quiet aria-label={`Send a test to ${url}`}>
                          Send a test
                        </Button>
                      </form>
                      <form action={removeWebhook.bind(null, id)}>
                        <Button type="submit" quiet aria-label={`Remove ${url}`}>
                          Remove
                        </Button>
                      </form>
                    </div>
                  ),
                },
              ]}
            />
          )}
        </div>
      </Panel>
      {deliveries.length > 0 && (
        <Panel aria-labelledby="deliveries">
          <div className="stack">
            <h2 id="deliveries">Messages</h2>
            <Table
              caption="The last 20, newest first. Reload the page for news."
              rows={deliveries}
              rowKey={({ id }) => id}
              columns={[
                { head: "Event", cell: ({ type }) => name(type) },
                { head: "Created", cell: ({ createdAt }) => moment(createdAt) },
                {
                  head: "To",
                  cell: ({ webhookId }) => (
                    <span className="code">{addresses.get(webhookId) ?? "Removed"}</span>
                  ),
                },
                { head: "Attempts", cell: lastAttempt },
                { head: "Status", cell: (delivery) => <State delivery={delivery} /> },
              ]}
            />
          </div>
        </Panel>
      )}
    </>
  );
}
