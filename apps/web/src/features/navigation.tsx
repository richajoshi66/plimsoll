"use client";

import Link from "next/link";
import { usePathname, useSearchParams } from "next/navigation";

const PAGES = [
  ["/", "Ledger"],
  ["/shipments", "Shipments"],
  ["/changes", "Changes"],
  ["/imports", "Imports"],
  ["/factors", "Factors"],
  ["/developers", "Developers"],
] as const;
/** These show something that has no moment. */
const TIMELESS = new Set<string>(["/imports", "/factors", "/developers"]);

/** Moving between pages keeps the moment that is being read. */
export function Navigation({ isAdmin }: { readonly isAdmin: boolean }) {
  const path = usePathname();
  const seq = useSearchParams().get("seq");
  return (
    <nav aria-label="Main">
      {PAGES.filter(([href]) => isAdmin || href !== "/developers").map(([href, name]) => {
        const isCurrent = href === "/" ? path === "/" : path.startsWith(href);
        // Changes compare that moment with now.
        const query =
          seq && !TIMELESS.has(href) ? `?${href === "/changes" ? "from" : "seq"}=${seq}` : "";
        return (
          <Link key={href} href={`${href}${query}`} aria-current={isCurrent ? "page" : undefined}>
            {name}
          </Link>
        );
      })}
    </nav>
  );
}
