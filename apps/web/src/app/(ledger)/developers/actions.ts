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
  const revoked = await send("DELETE", `/v1/api-keys/${encodeURIComponent(id)}`);
  if (!revoked.ok) throw new Error(revoked.message);
  refresh();
}
