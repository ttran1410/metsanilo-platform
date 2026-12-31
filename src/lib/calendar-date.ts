const CALENDAR_DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/;

export function isSupportedCalendarDate(value: string) {
  if (!CALENDAR_DATE_PATTERN.test(value)) return false;
  const year = Number(value.slice(0, 4));
  const month = Number(value.slice(5, 7));
  const day = Number(value.slice(8, 10));
  if (month < 1 || month > 12 || day < 1) return false;
  const leapYear = year % 4 === 0 && (year % 100 !== 0 || year % 400 === 0);
  const daysInMonth = month === 2 ? (leapYear ? 29 : 28) : [31, 0, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31][month - 1];
  return day <= daysInMonth;
}

export function isSupportedCalendarDateRange(startDate: string, days: number) {
  if (!isSupportedCalendarDate(startDate) || !Number.isSafeInteger(days) || days < 1) return false;
  const endDate = new Date(`${startDate}T00:00:00Z`);
  endDate.setUTCDate(endDate.getUTCDate() + days - 1);
  return endDate.getUTCFullYear() <= 9999 && isSupportedCalendarDate(endDate.toISOString().slice(0, 10));
}

/** Adds whole calendar days to a `YYYY-MM-DD` business date without consulting any clock or timezone. */
export function addCalendarDays(date: string, days: number) {
  const value = new Date(`${date}T00:00:00Z`);
  value.setUTCDate(value.getUTCDate() + days);
  return value.toISOString().slice(0, 10);
}

/** The same calendar day some years later; 29 February becomes 28 February where the year has none. */
export function addCalendarYears(date: string, years: number) {
  const moved = `${String(Number(date.slice(0, 4)) + years).padStart(4, "0")}${date.slice(4)}`;
  return isSupportedCalendarDate(moved) ? moved : `${moved.slice(0, 8)}28`;
}

/**
 * Moves a harvest's days along with its season, from a season that started on `from` to one that starts on `to`. A season on
 * the same calendar day of another year keeps its harvests' calendar days too, across leap years (#736); otherwise every
 * day moves by as many days as the season's first day.
 */
export function harvestDayMover(from: string, to: string) {
  const years = Number(to.slice(0, 4)) - Number(from.slice(0, 4));
  const days = Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000);
  const sameDay = addCalendarYears(from, years) === to;
  return (date: string) => sameDay ? addCalendarYears(date, years) : addCalendarDays(date, days);
}

/**
 * Picks the storefront's suggested fulfillment date from sorted business dates:
 * the first date from tomorrow on, else today, else the earliest. `today` is the
 * shop's business date, so every server and browser suggests the same date.
 */
export function suggestedFulfillmentDate(dates: string[], today: string) {
  const tomorrow = addCalendarDays(today, 1);
  return dates.find((date) => date >= tomorrow) ?? dates.find((date) => date === today) ?? dates[0];
}

/** Monday-first weeks for a `YYYY-MM` month; `null` pads days outside the month. */
export function calendarMonthWeeks(month: string): Array<Array<string | null>> {
  const first = `${month}-01`;
  const leading = (new Date(`${first}T00:00:00Z`).getUTCDay() + 6) % 7;
  const cells: Array<string | null> = Array.from({ length: leading }, () => null);
  for (let date = first; date.slice(0, 7) === month; date = addCalendarDays(date, 1)) cells.push(date);
  while (cells.length % 7 !== 0) cells.push(null);
  return Array.from({ length: cells.length / 7 }, (_, week) => cells.slice(week * 7, week * 7 + 7));
}
