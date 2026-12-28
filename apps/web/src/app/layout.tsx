import "@plimsoll/ui/styles.css";
import "./app.css";

import type { Metadata } from "next";
import { connection } from "next/server";
import type { ReactNode } from "react";

export const metadata: Metadata = {
  title: { default: "Plimsoll", template: "%s · Plimsoll" },
  description: "A freight emissions ledger in which every number can be traced.",
};

export default async function RootLayout({ children }: { readonly children: ReactNode }) {
  // The security policy has a new nonce per request, so no page may be built in advance.
  await connection();
  return (
    <html lang="en-GB">
      <body>{children}</body>
    </html>
  );
}
