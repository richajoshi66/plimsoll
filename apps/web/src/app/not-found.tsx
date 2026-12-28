import { PlimsollMark } from "@plimsoll/ui";
import Link from "next/link";

export default function NotFound() {
  return (
    <main className="sign-in">
      <PlimsollMark />
      <h1>There is nothing at this address</h1>
      <p>The shipment or publication may belong to another account, or the link is incomplete.</p>
      <p>
        <Link href="/">Go to the ledger</Link>
      </p>
    </main>
  );
}
