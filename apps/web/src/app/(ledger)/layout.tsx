import { Button, PlimsollMark } from "@plimsoll/ui";
import Link from "next/link";
import { type ReactNode, Suspense } from "react";

import { Navigation } from "../../features/navigation.tsx";
import { session } from "../../lib/api.ts";
import { signOut } from "../sign-in/actions.ts";

export default async function LedgerLayout({ children }: { readonly children: ReactNode }) {
  const { tenantName, email, role } = await session();
  return (
    <>
      <a className="skip" href="#main">
        Skip to the content
      </a>
      <header className="top">
        <div className="top-inner">
          <Link href="/" className="brand">
            <PlimsollMark />
            Plimsoll
          </Link>
          <Suspense>
            <Navigation isAdmin={role === "admin"} />
          </Suspense>
          <div className="who">
            <strong className="small">{tenantName}</strong>
            <span className="small soft">{email}</span>
            <form action={signOut}>
              <Button type="submit" quiet>
                Sign out
              </Button>
            </form>
          </div>
        </div>
      </header>
      <main className="main" id="main">
        {children}
      </main>
    </>
  );
}
