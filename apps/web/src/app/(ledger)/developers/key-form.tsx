"use client";

import { Button, Choices, Field, Notice, Select } from "@plimsoll/ui";
import { useActionState } from "react";

import { SCOPES } from "../../../lib/words.ts";
import { createKey } from "./actions.ts";

const LIFETIMES = [
  ["90", "90 days"],
  ["30", "30 days"],
  ["365", "A year"],
  ["0", "No end date"],
] as const;

export function KeyForm() {
  const [created, action, isPending] = useActionState(createKey, null);
  return (
    <form action={action} className="stack">
      <div role="status">
        {created?.ok === true && (
          <Notice>
            <strong>Copy this key now. It is not stored and cannot be shown again.</strong>
            <br />
            <code className="code">{created.body.token}</code>
          </Notice>
        )}
        {created?.ok === false && <Notice kind="warn">{created.message}</Notice>}
      </div>
      <div className="form-grid">
        <Field label="What is it for?" id="key-name" name="name" maxLength={200} required />
        <Select label="Works for" id="key-expires" name="expires" options={LIFETIMES} />
        <Choices legend="What may it do?" name="scopes" options={SCOPES} />
      </div>
      <div>
        <Button type="submit" disabled={isPending}>
          Create key
        </Button>
      </div>
    </form>
  );
}
