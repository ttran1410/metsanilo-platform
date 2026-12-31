import { addCalendarDays } from "@/lib/calendar-date";
import { instantInTimezone, todayInTimezone } from "@/lib/format";

export type LaterChoice = "hours" | "tomorrow" | "monday";
const HOURS = 3;
const MORNING = "08:00";

/** When a conversation can come back, by the shop's clock and not the browser's. On a Sunday tomorrow is Monday, so Monday is left out. */
export function laterChoices(now: Date, timezone: string): Array<{ id: LaterChoice; label: string; at: Date }> {
  const today = todayInTimezone(timezone, now);
  const weekday = new Date(`${today}T00:00:00Z`).getUTCDay();
  const toMonday = (8 - weekday) % 7 || 7;
  return [
    { id: "hours", label: `In ${HOURS} hours`, at: new Date(now.getTime() + HOURS * 3_600_000) },
    { id: "tomorrow", label: "Tomorrow morning", at: instantInTimezone(addCalendarDays(today, 1), MORNING, timezone) },
    ...(toMonday > 1 ? [{ id: "monday" as const, label: "Monday morning", at: instantInTimezone(addCalendarDays(today, toMonday), MORNING, timezone) }] : []),
  ];
}
