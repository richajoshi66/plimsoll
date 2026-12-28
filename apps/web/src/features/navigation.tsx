"use client";

import Link from "next/link";
import { usePathname, useSearchParams } from "next/navigation";

const PAGES = [
  ["/", "Ledger"],
  ["/shipments", "Shipments"],
  ["/changes", "Changes"],
  ["/factors", "Factors"],
] as const;

/** Moving between pages keeps the moment that is being read. */
export function Navigation() {
  const path = usePathname();
  const seq = useSearchParams().get("seq");
  return (
    <nav aria-label="Main">
      {PAGES.map(([href, name]) => {
        const isCurrent = href === "/" ? path === "/" : path.startsWith(href);
        // Changes compare that moment with now; factor sets have no moment.
        const query =
          seq && href !== "/factors" ? `?${href === "/changes" ? "from" : "seq"}=${seq}` : "";
        return (
          <Link key={href} href={`${href}${query}`} aria-current={isCurrent ? "page" : undefined}>
            {name}
          </Link>
        );
      })}
    </nav>
  );
}
