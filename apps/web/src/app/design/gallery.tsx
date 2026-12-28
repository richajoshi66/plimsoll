"use client";

import { type HistoryPoint, LoadLine } from "@plimsoll/ui";
import { useState } from "react";

const TOTALS = [12, 30, null, null, 41, 66, 58];
const POINTS: HistoryPoint[] = TOTALS.map((total, i) => ({
  seq: i + 1,
  when: `Example moment ${i + 1}`,
  reason: "Example",
  total,
  totalText: total === null ? "No full total" : `${total} t CO₂e`,
}));

export function LoadLineExample() {
  const [selected, setSelected] = useState(5);
  return <LoadLine points={POINTS} selected={selected} onSelect={setSelected} />;
}
