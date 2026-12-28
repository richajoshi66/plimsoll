"use client";

/**
 * Time travel. The history of the ledger's total, with a line that can be moved along it. Behind
 * the drawing is a plain range input, so the keyboard, touch and a screen reader work as usual.
 */
import { useId, useState } from "react";

import {
  endOf,
  HEIGHT,
  type HistoryPoint,
  historyShape,
  positionOf,
  TAIL,
  WIDTH,
} from "./load-line-shape.ts";

export type { HistoryPoint } from "./load-line-shape.ts";

export function LoadLine({
  points,
  selected,
  busy = false,
  onSelect,
}: {
  /** Oldest first, at least one. */
  readonly points: readonly HistoryPoint[];
  readonly selected: number;
  readonly busy?: boolean;
  readonly onSelect: (seq: number) => void;
}) {
  const id = useId();
  const found = points.findIndex((point) => point.seq === selected);
  const chosen = found === -1 ? points.length - 1 : found;
  // The line follows the hand at once; the page follows when the answer is there.
  const [index, setIndex] = useState(chosen);
  const [last, setLast] = useState(chosen);
  if (last !== chosen) {
    setLast(chosen);
    setIndex(chosen);
  }
  const point = points[index];
  if (!point) return null;
  const { line, area, gaps } = historyShape(points.map(({ total }) => total));
  const x = positionOf(index, points.length);
  const isLatest = index === points.length - 1;

  return (
    <div className={busy ? "loadline is-loading" : "loadline"}>
      <label htmlFor={id} className="soft small">
        Read the ledger as it stood after
      </label>
      <output className="loadline-readout" htmlFor={id}>
        <strong>{isLatest ? `${point.when} (latest)` : point.when}</strong>
        <span>{point.reason}</span>
        <span>{point.totalText}</span>
      </output>
      <div className="loadline-plot">
        {/* The thumb's centre stops half a thumb from each end; so does the drawing. */}
        <svg
          viewBox={`0 0 ${WIDTH} ${HEIGHT}`}
          preserveAspectRatio="none"
          aria-hidden="true"
          className="loadline-drawing"
        >
          <path className="loadline-area" d={area} />
          {gaps.map((gap) => (
            <rect
              key={gap.x}
              className="loadline-gap"
              x={gap.x}
              width={gap.width}
              height={HEIGHT}
            />
          ))}
          <path className="loadline-line" d={line} />
          {/* What came later is faded: at the chosen moment nobody knew it. */}
          {!isLatest && (
            <rect
              className="loadline-later"
              x={endOf(index, points.length)}
              width={WIDTH + TAIL - endOf(index, points.length)}
              height={HEIGHT}
            />
          )}
          <path className="loadline-mark" d={`M${x} 0V${HEIGHT}`} />
        </svg>
        <input
          id={id}
          type="range"
          min={0}
          max={points.length - 1}
          step={1}
          value={index}
          aria-valuetext={`${point.when}, ${point.reason}, ${point.totalText}`}
          onChange={(event) => {
            const next = event.currentTarget.valueAsNumber;
            setIndex(next);
            const seq = points[next]?.seq;
            if (seq !== undefined) onSelect(seq);
          }}
        />
      </div>
      <div className="loadline-ends soft small" aria-hidden="true">
        <span>{points[0]?.when}</span>
        <span>{points.at(-1)?.when}</span>
      </div>
    </div>
  );
}
