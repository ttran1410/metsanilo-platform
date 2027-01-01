import type { shops } from "@/db/schema";
import { addCalendarDays } from "@/lib/calendar-date";
import { dateKeyInTimezone, instantInTimezone } from "@/lib/format";
import { DomainError } from "./errors";

/** When the shop answers the website chat (#1438), by its own clock. `days` are 1 to 7 from Monday, in order; `from` and `to` are HH:MM on one day. */
export type AnswerHours = { days: number[]; from: string; to: string };
/** A customer who has waited this long, counted only in those hours, has waited too long. */
export const LATE_ANSWER_HOURS = 2;

export const WEEKDAYS = ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"] as const;

type Columns = "chatAnswerDays" | "chatAnswerFrom" | "chatAnswerTo";
/** What `waitsTooLong` needs to know of the shop. */
export const ANSWER_COLUMNS = { timezone: true, chatAnswerDays: true, chatAnswerFrom: true, chatAnswerTo: true } as const;
/** HH:MM. */
export const TIME_OF_DAY = /^([01]\d|2[0-3]):[0-5]\d$/;

export const answerHoursOf = (shop: Pick<typeof shops.$inferSelect, Columns>): AnswerHours => ({ days: [...shop.chatAnswerDays].map(Number), from: shop.chatAnswerFrom, to: shop.chatAnswerTo });
export const answerHoursColumns = ({ days, from, to }: AnswerHours): Pick<typeof shops.$inferSelect, Columns> => ({ chatAnswerDays: [...new Set(days)].sort().join(""), chatAnswerFrom: from, chatAnswerTo: to });

export function assertAnswerHours({ days, from, to }: AnswerHours) {
  if (!days.length || days.some((day) => !(Number.isInteger(day) && day >= 1 && day <= 7)) || !TIME_OF_DAY.test(from) || !TIME_OF_DAY.test(to) || from >= to) throw new DomainError("VALIDATION_ERROR", "The hours when the shop answers are not valid", 422);
}

const weekday = (dateKey: string) => new Date(`${dateKey}T00:00:00Z`).getUTCDay() || 7;

/** Whether somebody who has waited since `since` has waited too long. The time when nobody answers does not count. */
export function waitsTooLong(since: string, shop: Pick<typeof shops.$inferSelect, keyof typeof ANSWER_COLUMNS>, now: Date) {
  const { timezone } = shop;
  const { days, from, to } = answerHoursOf(shop);
  const today = dateKeyInTimezone(timezone, now);
  let left = LATE_ANSWER_HOURS * 3_600_000;
  for (let day = dateKeyInTimezone(timezone, since); day <= today; day = addCalendarDays(day, 1)) {
    if (!days.includes(weekday(day))) continue;
    const start = Math.max(Date.parse(since), instantInTimezone(day, from, timezone).getTime());
    const end = Math.min(now.getTime(), instantInTimezone(day, to, timezone).getTime());
    left -= Math.max(0, end - start);
    if (left <= 0) return true;
  }
  return false;
}
