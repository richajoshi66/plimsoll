"use client";

import { Button } from "@plimsoll/ui";

export default function PageError({
  error,
  reset,
}: {
  readonly error: Error & { digest?: string };
  readonly reset: () => void;
}) {
  return (
    <main className="sign-in" role="alert">
      <h1>This page could not be loaded</h1>
      <p>
        Nothing in the ledger has changed. Try again, and if it keeps happening, quote the reference{" "}
        {error.digest ?? "“none”"}.
      </p>
      <Button onClick={reset}>Try again</Button>
    </main>
  );
}
