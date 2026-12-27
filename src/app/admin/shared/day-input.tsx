"use client";

import { useState, type ComponentProps } from "react";
import { isSupportedCalendarDate } from "@/lib/calendar-date";

/** A year still being typed, such as 0002, is not complete yet. */
export const isCompleteDay = (value: string) => isSupportedCalendarDate(value) && value >= "1000";

/** A date field whose value lives in the URL. It keeps what is typed itself, because the URL follows too late for a controlled input, and reports only a complete or an empty date. */
export function DayInput({ value, onDay, ...props }: { value: string; onDay: (day: string) => void } & Omit<ComponentProps<"input">, "value" | "type" | "onChange">) {
  const [draft, setDraft] = useState(value);
  const [shown, setShown] = useState(value);
  if (shown !== value) { setShown(value); setDraft(value); }
  return <input max="9999-12-31" {...props} type="date" value={draft} onChange={(event) => {
    setDraft(event.target.value);
    if (!event.target.value || isCompleteDay(event.target.value)) onDay(event.target.value);
  }} />;
}
