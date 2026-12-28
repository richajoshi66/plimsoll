/** The geometry of the load line, apart from React so that it can be tested. */

export interface HistoryPoint {
  readonly seq: number;
  /** Already written for a reader. */
  readonly when: string;
  readonly reason: string;
  /** For drawing only. Null: the ledger had no full total then. */
  readonly total: number | null;
  /** The same total, written for a reader. */
  readonly totalText: string;
}

export const WIDTH = 1000;
export const HEIGHT = 100;

/** Publications are evenly spaced: the control stops at each one, and the drawing lines up. */
export const positionOf = (index: number, count: number): number =>
  count < 2 ? WIDTH / 2 : (index / (count - 1)) * WIDTH;

/** The newest total holds until now. A short tail shows its level, or it would have no width. */
export const TAIL = 14;

/** Where the state after a publication ends: at the next one. */
export const endOf = (index: number, count: number): number =>
  index + 1 < count ? positionOf(index + 1, count) : positionOf(index, count) + TAIL;

/**
 * A step line: a total holds until the next publication. Where there is no total the line is
 * interrupted. It never runs through a value the ledger did not have.
 */
export function historyShape(totals: readonly (number | null)[]): {
  readonly line: string;
  readonly area: string;
  readonly gaps: readonly { readonly x: number; readonly width: number }[];
} {
  const most = Math.max(...totals.map((total) => total ?? 0), 0) || 1;
  const y = (total: number): number => HEIGHT - (total / most) * (HEIGHT - 8);
  const line: string[] = [];
  const area: string[] = [];
  const gaps: { x: number; width: number }[] = [];
  totals.forEach((total, i) => {
    const x = positionOf(i, totals.length);
    const end = endOf(i, totals.length);
    if (total === null) {
      gaps.push({ x, width: end - x });
      return;
    }
    const joined = i > 0 && totals[i - 1] !== null;
    line.push(`${joined ? "L" : "M"}${x} ${y(total)}H${end}`);
    area.push(`M${x} ${HEIGHT}V${y(total)}H${end}V${HEIGHT}Z`);
  });
  return { line: line.join(""), area: area.join(""), gaps };
}
