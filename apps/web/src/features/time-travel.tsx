"use client";

import { type HistoryPoint, LoadLine } from "@plimsoll/ui";
import { useRouter, useSearchParams } from "next/navigation";
import { useEffect, useRef, useTransition } from "react";

/** Moves the page to another publication. The address changes with it, so it can be shared. */
export function TimeTravel({
  points,
  selected,
}: {
  readonly points: readonly HistoryPoint[];
  readonly selected: number;
}) {
  const router = useRouter();
  const search = useSearchParams();
  const [isPending, startTransition] = useTransition();
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  useEffect(
    () => () => {
      clearTimeout(timer.current);
    },
    [],
  );

  const select = (seq: number): void => {
    clearTimeout(timer.current);
    // Dragging passes many publications. Only the one it rests on is worth a request.
    timer.current = setTimeout(() => {
      const next = new URLSearchParams(search);
      if (seq === points.at(-1)?.seq) next.delete("seq");
      else next.set("seq", String(seq));
      startTransition(() => {
        router.replace(next.size > 0 ? `/?${next}` : "/", { scroll: false });
      });
    }, 180);
  };
  return <LoadLine points={points} selected={selected} busy={isPending} onSelect={select} />;
}
