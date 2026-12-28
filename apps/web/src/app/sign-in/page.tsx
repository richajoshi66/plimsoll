import { PlimsollMark } from "@plimsoll/ui";
import type { Metadata } from "next";

import { SignInForm } from "./form.tsx";

export const metadata: Metadata = { title: "Sign in" };

export default function SignIn() {
  return (
    <main className="sign-in">
      <div className="stack">
        <PlimsollMark size={44} />
        <h1>Sign in to Plimsoll</h1>
        <p className="soft">A freight emissions ledger in which every number can be traced.</p>
      </div>
      <SignInForm />
    </main>
  );
}
