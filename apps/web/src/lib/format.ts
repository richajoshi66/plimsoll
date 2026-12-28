/**
 * Numbers and dates for reading. Quantities arrive as text and are rounded from that text, never
 * by way of a JavaScript number, so what is shown is the ledger's figure and not one near it.
 */

type Exact = `${number}`;
const formatters = new Map<string, Intl.NumberFormat>();
function format(text: string, places: number, options: Intl.NumberFormatOptions = {}): string {
  const key = `${places}${JSON.stringify(options)}`;
  let formatter = formatters.get(key);
  if (!formatter) {
    formatter = new Intl.NumberFormat("en-GB", {
      minimumFractionDigits: places,
      maximumFractionDigits: places,
      roundingMode: "halfEven", // as the engine rounds
      ...options,
    });
    formatters.set(key, formatter);
  }
  return formatter.format(text as Exact);
}

export const amount = (text: string, places = 1): string => format(text, places);
export const count = (n: number): string => format(String(n), 0);
/** With a sign, for differences. A minus sign, not a hyphen, as in the other numbers. */
export const difference = (text: string, places = 1): string =>
  format(text, places, { signDisplay: "exceptZero" }).replace("-", "−");

/** Kilograms to tonnes by moving the point, which loses nothing. */
export function kgToTonnes(kg: string): string {
  const negative = kg.startsWith("-");
  const [whole = "0", fraction = ""] = kg.replace("-", "").split(".");
  const digits = whole.padStart(4, "0");
  const text = `${digits.slice(0, -3)}.${digits.slice(-3)}${fraction}`;
  return negative ? `-${text}` : text;
}
export const tonnes = (kg: string, places = 2): string => amount(kgToTonnes(kg), places);
export const tonnesDifference = (kg: string, places = 2): string =>
  difference(kgToTonnes(kg), places);

/** What a part is of a whole, for drawing only. */
export const shareOf = (part: string, whole: string): number =>
  Number(whole) > 0 ? Number(part) / Number(whole) : 0;

const MONTHS = "Jan Feb Mar Apr May Jun Jul Aug Sep Oct Nov Dec".split(" ");
export function day(iso: string): string {
  const [year = "", month = "", date = ""] = iso.slice(0, 10).split("-");
  return `${Number(date)} ${MONTHS[Number(month) - 1] ?? month} ${year}`;
}
/** Periods in the ledger end before a day. Readers expect the last day itself. */
export const dayBefore = (iso: string): string =>
  day(new Date(Date.parse(`${iso.slice(0, 10)}T00:00:00Z`) - 86_400_000).toISOString());
/** Always in UTC and says so: an auditor in another country reads the same moment. */
export const moment = (iso: string): string => `${day(iso)}, ${iso.slice(11, 16)} UTC`;
export function monthName(key: string): string {
  const [year = "", month = ""] = key.split("-");
  return `${MONTHS[Number(month) - 1] ?? month} ${year}`;
}
/** The first day after a month, as the API's periods end before a day. */
export function monthAfter(key: string): string {
  const [year = 0, month = 0] = key.split("-").map(Number);
  return month === 12 ? `${year + 1}-01` : `${year}-${String(month + 1).padStart(2, "0")}`;
}
