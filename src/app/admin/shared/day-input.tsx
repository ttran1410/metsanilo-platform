"use client";

import { useState, type ComponentProps } from "react";
import { isSupportedCalendarDate } from "@/lib/calendar-date";

/** A year still being typed, such as 0002, is not complete yet. */
export const isCompleteDay = (value: string) => isSupportedCalendarDate(value) && value >= "1000";

/** A half-typed date also has an empty value; only `badInput` tells it from a cleared field. */
const isSettled = (input: HTMLInputElement) => input.value ? isCompleteDay(input.value) : !input.validity.badInput;

/** A date field whose value lives in the URL. It keeps what is typed itself, because the URL follows too late for a controlled input, and reports only a complete or an empty date. A half-typed date reports nothing, and leaving the field shows the date in use again. */
export function DayInput({ value, onDay, ...props }: { value: string; onDay: (day: string) => void } & Omit<ComponentProps<"input">, "value" | "type" | "onChange">) {
  const [draft, setDraft] = useState(value);
  const [shown, setShown] = useState(value);
  if (shown !== value) { setShown(value); setDraft(value); }
  return <input max="9999-12-31" {...props} type="date" value={draft} onChange={(event) => {
    setDraft(event.target.value);
    if (isSettled(event.target)) onDay(event.target.value);
  }} onBlur={(event) => {
    const input = event.target;
    if (!isSettled(input)) {
      // The draft may already equal the value, so React would not write it: reset the field itself too.
      input.value = value;
      setDraft(value);
    } else if (!input.value && value) onDay(""); // Cleared part by part: only the first part fired a change.
  }} />;
}
