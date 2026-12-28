/**
 * One text form per value, so equal inputs always hash the same. Keys are sorted; numbers are
 * refused because their text form is not ours to define; undefined is refused as a likely bug.
 */
import { createHash } from "node:crypto";

export type Canonical =
  string | boolean | null | readonly Canonical[] | { readonly [key: string]: Canonical };

export function canonicalJson(value: Canonical): string {
  if (value === null || typeof value === "string" || typeof value === "boolean") {
    return JSON.stringify(value);
  }
  if (Array.isArray(value)) {
    return `[${(value as readonly Canonical[]).map(canonicalJson).join(",")}]`;
  }
  if (typeof value === "object") {
    const members = Object.entries(value as Record<string, Canonical>)
      .sort(([a], [b]) => (a < b ? -1 : 1))
      .map(([key, member]) => `${JSON.stringify(key)}:${canonicalJson(member)}`);
    return `{${members.join(",")}}`;
  }
  throw new TypeError(`cannot hash a ${typeof value}`);
}

export const sha256 = (value: Canonical): string =>
  createHash("sha256").update(canonicalJson(value), "utf8").digest("hex");
