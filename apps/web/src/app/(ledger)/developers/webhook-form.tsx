"use client";

import { Button, Choices, Field, Notice } from "@plimsoll/ui";
import { useActionState } from "react";

import { EVENTS } from "../../../lib/words.ts";
import { createWebhook } from "./actions.ts";

export function WebhookForm() {
  const [created, action, isPending] = useActionState(createWebhook, null);
  return (
    <form action={action} className="stack">
      <div role="status">
        {created?.ok === true && (
          <Notice>
            <strong>
              Copy this signing secret now. With it, your program checks that a message is from
              here.
            </strong>
            <br />
            <code className="code">{created.body.secret}</code>
          </Notice>
        )}
        {created?.ok === false && <Notice kind="warn">{created.message}</Notice>}
      </div>
      <div className="form-grid">
        <Field
          label="Address"
          id="webhook-url"
          name="url"
          type="url"
          placeholder="https://"
          maxLength={500}
          required
        />
        <Choices legend="Tell it when" name="events" options={EVENTS} />
      </div>
      <div>
        <Button type="submit" disabled={isPending}>
          Add webhook
        </Button>
      </div>
    </form>
  );
}
