"use server";

import { refresh } from "next/cache";

import { type Schemas, send, type Sent } from "../../../lib/api.ts";

export async function createKey(
  _previous: Sent<Schemas["CreatedApiKey"]> | null,
  form: FormData,
): Promise<Sent<Schemas["CreatedApiKey"]>> {
  const scopes = form.getAll("scopes");
  if (scopes.length === 0) return { ok: false, message: "Choose at least one thing it may do." };
  const days = Number(form.get("expires"));
  const created = await send<Schemas["CreatedApiKey"]>("POST", "/v1/api-keys", {
    name: form.get("name"),
    scopes,
    expiresInDays: days > 0 ? days : null,
  });
  refresh();
  return created;
}

export async function revokeKey(id: string): Promise<void> {
  await act("DELETE", `/v1/api-keys/${encodeURIComponent(id)}`);
}

export async function createWebhook(
  _previous: Sent<Schemas["CreatedWebhook"]> | null,
  form: FormData,
): Promise<Sent<Schemas["CreatedWebhook"]>> {
  const events = form.getAll("events");
  if (events.length === 0) return { ok: false, message: "Choose at least one event." };
  const url = form.get("url");
  const created = await send<Schemas["CreatedWebhook"]>("POST", "/v1/webhooks", { url, events });
  refresh();
  return created;
}

async function act(method: "POST" | "DELETE", path: string): Promise<void> {
  const done = await send(method, path);
  if (!done.ok) throw new Error(done.message);
  refresh();
}
export async function removeWebhook(id: string): Promise<void> {
  await act("DELETE", `/v1/webhooks/${encodeURIComponent(id)}`);
}
export async function testWebhook(id: string): Promise<void> {
  await act("POST", `/v1/webhooks/${encodeURIComponent(id)}/test`);
}
export async function replayDelivery(id: string): Promise<void> {
  await act("POST", `/v1/webhook-deliveries/${encodeURIComponent(id)}/replay`);
}
