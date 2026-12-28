export type Locale = "fi" | "en";

export function isLocale(value: string): value is Locale {
  return value === "fi" || value === "en";
}

export function intlLocale(locale: Locale) {
  return locale === "fi" ? "fi-FI" : "en-GB";
}

export function formatDecimal(value: number, locale: Locale, options?: Intl.NumberFormatOptions) {
  return new Intl.NumberFormat(intlLocale(locale), options).format(value);
}

export function formatStorefrontDate(value: string | Date, locale: Locale, options?: Intl.DateTimeFormatOptions) {
  const date = typeof value === "string"
    ? new Date(value.includes("T") ? value : `${value}T12:00:00`)
    : value;
  return new Intl.DateTimeFormat(intlLocale(locale), options ?? { day: "numeric", month: "short", year: "numeric" }).format(date);
}

export function formatDateRange(range: { startDate: string; endDate: string }, locale: Locale) {
  return `${formatStorefrontDate(range.startDate, locale)} – ${formatStorefrontDate(range.endDate, locale)}`;
}

/** How staff read a product or season: English first, Finnish in brackets, once when they are the same (#829). */
export function bilingualName({ nameFi, nameEn }: { nameFi: string; nameEn: string }) {
  return nameFi === nameEn ? nameEn : `${nameEn} (${nameFi})`;
}

export function formatDateTime(value: string | Date, options?: Intl.DateTimeFormatOptions) {
  const date = typeof value === "string" ? new Date(value) : value;
  return new Intl.DateTimeFormat(undefined, options ?? { dateStyle: "short", timeStyle: "short" }).format(date);
}

/** Formats an instant as a calendar date in the given timezone, independent of the viewer's clock. */
export function formatDateInTimezone(value: string | Date, timezone: string, intlLocaleTag = "en-GB") {
  const date = typeof value === "string" ? new Date(value) : value;
  return new Intl.DateTimeFormat(intlLocaleTag, { timeZone: timezone, day: "2-digit", month: "2-digit", year: "numeric" }).format(date);
}

/** Formats an instant as Finnish-style "24.9. 23:59" in the given timezone. */
export function formatDayMonthTimeInTimezone(value: string | Date, timezone: string) {
  const date = typeof value === "string" ? new Date(value) : value;
  const parts = new Intl.DateTimeFormat("fi-FI", { timeZone: timezone, day: "numeric", month: "numeric", hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).formatToParts(date);
  const part = (type: Intl.DateTimeFormatPartTypes) => parts.find((item) => item.type === type)?.value ?? "";
  return `${part("day")}.${part("month")}. ${part("hour")}:${part("minute")}`;
}

export function formatLitres(ml: number, locale: Locale) {
  return new Intl.NumberFormat(intlLocale(locale), {
    maximumFractionDigits: 3,
  }).format(ml / 1000);
}

export function formatEuros(cents: number, locale: Locale) {
  return new Intl.NumberFormat(intlLocale(locale), {
    style: "currency",
    currency: "EUR",
  }).format(cents / 100);
}

export function dateKeyInTimezone(timezone: string, value: string | Date = new Date()) {
  const date = typeof value === "string" ? new Date(value) : value;
  const parts = new Intl.DateTimeFormat("en-GB", {
    timeZone: timezone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(date);
  const year = parts.find((part) => part.type === "year")?.value;
  const month = parts.find((part) => part.type === "month")?.value;
  const day = parts.find((part) => part.type === "day")?.value;
  if (!year || !month || !day) throw new Error(`Could not format date in timezone ${timezone}`);
  return `${year}-${month}-${day}`;
}

export function subtractCalendarDays(dateKey: string, days: number) {
  const [year, month, day] = dateKey.split("-").map(Number);
  const date = new Date(Date.UTC(year, month - 1, day));
  date.setUTCDate(date.getUTCDate() - days);
  return date.toISOString().slice(0, 10);
}

export function todayInTimezone(timezone: string, now = new Date()) {
  return dateKeyInTimezone(timezone, now);
}

/** The time (HH:MM) a clock in the timezone shows. */
export function localTimeInTimezone(timezone: string, now = new Date()) {
  return new Intl.DateTimeFormat("en-GB", { timeZone: timezone, hour: "2-digit", minute: "2-digit", hour12: false }).format(now);
}

/** Milliseconds the zone's wall clock is ahead of UTC at `instant`. */
function zoneOffsetMs(instant: number, timezone: string) {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone: timezone, hourCycle: "h23", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", second: "2-digit",
  }).formatToParts(new Date(instant));
  const part = (type: Intl.DateTimeFormatPartTypes) => Number(parts.find((item) => item.type === type)?.value);
  const wallClock = Date.UTC(part("year"), part("month") - 1, part("day"), part("hour"), part("minute"), part("second"));
  return wallClock - Math.floor(instant / 1000) * 1000;
}

/**
 * The instant a clock in `timezone` shows `time` (HH:MM) on `dateKey` (YYYY-MM-DD). In Helsinki, a time in the hour a DST
 * change skips becomes an hour later on the clock, and in the hour a change repeats it is the second one; both stay on the same day.
 */
export function instantInTimezone(dateKey: string, time: string, timezone: string) {
  const wallClock = Date.parse(`${dateKey}T${time}:00Z`);
  // Two passes settle the offset when the guess lands on the other side of a DST change.
  const guess = wallClock - zoneOffsetMs(wallClock, timezone);
  return new Date(wallClock - zoneOffsetMs(guess, timezone));
}
