"use client";

import { Button, Field, Notice } from "@plimsoll/ui";
import { useActionState } from "react";

import { signIn } from "./actions.ts";

export function SignInForm() {
  const [problem, action, isPending] = useActionState(signIn, null);
  return (
    <form action={action}>
      <div role="alert">{problem && <Notice kind="warn">{problem}</Notice>}</div>
      <Field label="Email" id="email" name="email" type="email" autoComplete="username" required />
      <Field
        label="Password"
        id="password"
        name="password"
        type="password"
        autoComplete="current-password"
        required
      />
      <Button type="submit" disabled={isPending}>
        Sign in
      </Button>
    </form>
  );
}
