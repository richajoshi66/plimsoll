/** ISO calendar dates as text. They sort correctly as strings, so no clock or time zone is used. */

const ISO_DATE = /^(\d{4})-(\d{2})-(\d{2})$/;
const LONG_MONTHS = ["01", "03", "05", "07", "08", "10", "12"];

export function isIsoDate(text: string): boolean {
  const match = ISO_DATE.exec(text);
  if (!match) return false;
  const [, year = "", month = "", day = ""] = match;
  return month >= "01" && month <= "12" && day >= "01" && day <= lastDay(BigInt(year), month);
}

function lastDay(year: bigint, month: string): string {
  if (month !== "02") return LONG_MONTHS.includes(month) ? "31" : "30";
  const leap = year % 4n === 0n && (year % 100n !== 0n || year % 400n === 0n);
  return leap ? "29" : "28";
}
