/** Says which state of the ledger a page shows. Every page with numbers has it. */
import { Notice } from "@plimsoll/ui";
import Link from "next/link";
import type { ReactNode } from "react";

import { address } from "../lib/address.ts";
import { moment } from "../lib/format.ts";

export const Moment = ({
  seq,
  publishedAt,
  isPinned,
  latest,
  children,
}: {
  readonly seq: number;
  readonly publishedAt: string | null;
  /** Whether the address names a publication, or shows whatever is newest. */
  readonly isPinned: boolean;
  /** This page at the latest publication. */
  readonly latest: string;
  readonly children?: ReactNode;
}) =>
  isPinned ? (
    <Notice kind="past">
      <p>
        <strong>
          {publishedAt
            ? `You are reading the ledger as it stood on ${moment(publishedAt)}, publication ${seq}.`
            : "Nothing had been published at that moment."}
        </strong>{" "}
        {children} <Link href={address("/changes", { from: seq })}>See what changed since</Link> or{" "}
        <Link href={latest}>go to the latest</Link>.
      </p>
    </Notice>
  ) : (
    <p className="soft small">
      {publishedAt
        ? `Latest publication: ${seq}, ${moment(publishedAt)}.`
        : "Nothing published yet."}
    </p>
  );
