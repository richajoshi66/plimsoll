import { DATA_QUALITY, type DataQuality } from "./model.ts";

/** A result is only as good as its weakest input. */
export function weakest(...grades: readonly DataQuality[]): DataQuality {
  return DATA_QUALITY.findLast((grade) => grades.includes(grade)) ?? "default";
}
