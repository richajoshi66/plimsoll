/** Addresses of pages. The moment being read is part of each, so a link shows what its sender saw. */
import { notFound } from "next/navigation";

export type Search = Promise<Record<string, string | string[] | undefined>>;

export function address(path: string, query: Record<string, string | number | undefined> = {}) {
  const search = new URLSearchParams();
  for (const [name, value] of Object.entries(query)) {
    if (value !== undefined && value !== "") search.set(name, String(value));
  }
  return search.size > 0 ? `${path}?${search}` : path;
}

export async function readSearch<Name extends string>(
  search: Search,
  names: readonly Name[],
): Promise<Partial<Record<Name, string>>> {
  const given = await search;
  return Object.fromEntries(
    names.flatMap((name) => {
      const value = given[name];
      const first = Array.isArray(value) ? value[0] : value;
      return first ? [[name, first]] : [];
    }),
  ) as Partial<Record<Name, string>>;
}

/** An unreadable number must not quietly become "the latest": that is a different report. */
export function publicationNumber(text: string | undefined): number | undefined {
  if (text === undefined) return undefined;
  if (!/^\d{1,9}$/.test(text)) notFound();
  return Number(text);
}
