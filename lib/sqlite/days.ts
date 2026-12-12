import { weightedAverageDays } from "@handijitcom/domain-party";
import { addDays, daysBetween, getIsoWeekday } from "@handijitcom/date";
import { HOLIDAY_COVERAGE, rollToBusinessDay } from "@handijitcom/tr-codes";

// The day rules of the service, over the shared owners (data contract §5.2, catalog Ç23):
// calendar day arithmetic and the weekday come from `@handijitcom/date`, public holidays and the
// roll to a working day from `@handijitcom/tr-codes`, the amount-weighted day average from
// `@handijitcom/domain-party`, calendar days are checked with `@handijitcom/data`'s `isCalendarDate`,
// "today" is `@handijitcom/app-kit`'s `todayIso`. What is left here is the module's own business
// on `yyyy-MM-dd` texts: a POS payout day, a cash flow report's buckets and a cheque set's
// average due day.

/** Saturday in ISO 8601 numbering (1 Monday … 7 Sunday). */
const SATURDAY = 6;

/**
 * `day` itself when it is a working day in Turkey, else the next one. Inside the holiday
 * calendar's coverage it is `@handijitcom/tr-codes`' `rollToBusinessDay`; the coverage ends on a
 * working day (31 December 2035), so the roll never leaves it. Outside the coverage tr-codes
 * answers nothing yet, so only the weekend is skipped there, the fixed legal holidays included
 * (a request in tr-codes' backlog: "Business days past the holiday calendar").
 */
const rollToWorkingDay = (day: string): string => {
  let current = day;
  while (current < HOLIDAY_COVERAGE.from || current > HOLIDAY_COVERAGE.to) {
    if (getIsoWeekday(current) < SATURDAY) return current;
    current = addDays(current, 1);
  }
  return rollToBusinessDay(current, "forward");
};

/** The day a card receipt of `day` is paid out: `days` later, rolled to a working day. */
const payoutDay = (day: string, days: number): string =>
  rollToWorkingDay(addDays(day, days));

/** The first day of the bucket `day` falls in: itself, its week's Monday, or its month's first. */
const periodStart = (
  day: string,
  granularity: "day" | "week" | "month"
): string => {
  if (granularity === "day") return day;
  if (granularity === "month") return `${day.slice(0, 7)}-01`;
  return addDays(day, 1 - getIsoWeekday(day));
};

/** The last calendar day `@handijitcom/tr`'s day arithmetic supports. */
const LAST_DAY = "9999-12-31";

/**
 * The first day of the bucket after the one starting at `start`, or null when it would fall
 * past the last supported day (31 December 9999). A month's year is padded to four digits like
 * every `yyyy-MM-dd` text, so year 99's December is followed by `0100-01-01`, not `100-01-01`.
 */
const nextPeriod = (
  start: string,
  granularity: "day" | "week" | "month"
): string | null => {
  if (granularity !== "month") {
    const step = granularity === "day" ? 1 : 7;
    return daysBetween(start, LAST_DAY) < step ? null : addDays(start, step);
  }
  const [year, month] = start.split("-").map(Number) as [number, number];
  if (year === 9999 && month === 12) return null;
  const [nextYear, nextMonth] =
    month === 12 ? [year + 1, 1] : [year, month + 1];
  return `${String(nextYear).padStart(4, "0")}-${String(nextMonth).padStart(2, "0")}-01`;
};

/**
 * The amount-weighted average due day of a set of cheques (ortalama vade), or null without
 * weight. Each due day counts by the magnitude of its amount (the lira value, for a mix of
 * currencies), in days from the earliest one. The average is `@handijitcom/domain-party`'s
 * `weightedAverageDays`, to a tenth of a day like the averages a party statement shows, and the
 * day is that figure rounded to the nearest whole day (half up), so the two never disagree.
 * The sum is a floating-point one: exact while Σ amount × days stays under 2^53 (a year's
 * spread up to some 247 billion lira), close to the day beyond that.
 */
const averageDueDate = (
  items: readonly { dueDate: string; amount: number }[]
): string | null => {
  let anchor: string | null = null;
  for (const { dueDate } of items) {
    if (anchor === null || dueDate < anchor) anchor = dueDate;
  }
  const average = weightedAverageDays(
    items.map(({ dueDate, amount }) => ({
      days: daysBetween(anchor as string, dueDate),
      weight: Math.abs(amount),
    }))
  );
  return average === null
    ? null
    : addDays(anchor as string, Math.round(average));
};

export { averageDueDate, nextPeriod, payoutDay, periodStart, rollToWorkingDay };
