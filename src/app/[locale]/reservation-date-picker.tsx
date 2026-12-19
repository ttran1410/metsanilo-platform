"use client";

import { useState } from "react";
import { ChevronLeft, ChevronRight } from "lucide-react";
import { addCalendarDays } from "@/lib/calendar-date";
import { formatStorefrontDate, type Locale } from "@/lib/format";

/** Above this many orderable dates the quick-select chips become a month calendar. */
export const QUICK_SELECT_DATE_LIMIT = 7;

const copy = {
  fi: { previous: "Edellinen kuukausi", next: "Seuraava kuukausi", unavailable: "ei varattavissa" },
  en: { previous: "Previous month", next: "Next month", unavailable: "not available" },
} satisfies Record<Locale, Record<string, string>>;

const monthOf = (date: string) => date.slice(0, 7);

function shiftMonth(month: string, delta: number) {
  const [year, monthIndex] = month.split("-").map(Number);
  const value = new Date(Date.UTC(year, monthIndex - 1 + delta, 1));
  return value.toISOString().slice(0, 7);
}

/** Monday-first weeks for a `YYYY-MM` month; `null` pads days outside the month. */
export function calendarMonthWeeks(month: string): Array<Array<string | null>> {
  const first = `${month}-01`;
  const leading = (new Date(`${first}T00:00:00Z`).getUTCDay() + 6) % 7;
  const cells: Array<string | null> = Array.from({ length: leading }, () => null);
  for (let date = first; monthOf(date) === month; date = addCalendarDays(date, 1)) cells.push(date);
  while (cells.length % 7 !== 0) cells.push(null);
  return Array.from({ length: cells.length / 7 }, (_, week) => cells.slice(week * 7, week * 7 + 7));
}

export function ReservationDatePicker({
  locale,
  label,
  dates,
  selectedDate,
  onSelect,
  errorId,
}: {
  locale: Locale;
  label: string;
  /** Sorted orderable business dates (`YYYY-MM-DD`) for the current product, package and quantity. */
  dates: string[];
  selectedDate: string;
  onSelect: (date: string) => void;
  errorId?: string;
}) {
  const t = copy[locale];
  const firstMonth = dates.length > 0 ? monthOf(dates[0]) : "";
  const lastMonth = dates.length > 0 ? monthOf(dates[dates.length - 1]) : "";
  const [shownMonth, setShownMonth] = useState(() => monthOf(selectedDate || dates[0] || ""));
  // Keep the view inside the orderable range when the dates change underneath it.
  const month = shownMonth < firstMonth ? firstMonth : shownMonth > lastMonth ? lastMonth : shownMonth;

  const radio = (date: string) => (
    <input type="radio" name="fulfillmentDate" value={date} checked={selectedDate === date} onChange={() => onSelect(date)} required aria-describedby={errorId} />
  );

  if (dates.length <= QUICK_SELECT_DATE_LIMIT) {
    return (
      <div className="date-chip-grid" role="radiogroup" aria-label={label}>
        {dates.map((date) => (
          <label className={`date-chip${selectedDate === date ? " selected" : ""}`} key={date}>
            {radio(date)}
            <span>{formatStorefrontDate(date, locale, { weekday: "short", day: "numeric", month: "numeric" })}</span>
          </label>
        ))}
      </div>
    );
  }

  const orderable = new Set(dates);
  const monthLabel = formatStorefrontDate(`${month}-01`, locale, { month: "long", year: "numeric" });
  // 2024-01-01 was a Monday.
  const weekdays = Array.from({ length: 7 }, (_, day) => formatStorefrontDate(addCalendarDays("2024-01-01", day), locale, { weekday: "short" }));

  return (
    <div className="date-calendar">
      <div className="date-calendar-header">
        <button type="button" className="date-calendar-nav" onClick={() => setShownMonth(shiftMonth(month, -1))} disabled={month <= firstMonth} aria-label={t.previous}>
          <ChevronLeft aria-hidden="true" />
        </button>
        <strong className="date-calendar-month" aria-live="polite">{monthLabel}</strong>
        <button type="button" className="date-calendar-nav" onClick={() => setShownMonth(shiftMonth(month, 1))} disabled={month >= lastMonth} aria-label={t.next}>
          <ChevronRight aria-hidden="true" />
        </button>
      </div>
      <div className="date-calendar-grid" role="radiogroup" aria-label={`${label}, ${monthLabel}`}>
        {weekdays.map((weekday) => <span className="date-calendar-weekday" aria-hidden="true" key={weekday}>{weekday}</span>)}
        {calendarMonthWeeks(month).flat().map((date, index) => {
          if (!date) return <span className="date-calendar-day date-calendar-pad" aria-hidden="true" key={`pad-${index}`} />;
          const fullLabel = formatStorefrontDate(date, locale, { weekday: "long", day: "numeric", month: "long" });
          const day = Number(date.slice(8));
          if (!orderable.has(date)) {
            return <span className="date-calendar-day date-calendar-disabled" key={date} title={`${fullLabel}, ${t.unavailable}`}><span aria-hidden="true">{day}</span><span className="sr-only">{`${fullLabel}, ${t.unavailable}`}</span></span>;
          }
          return (
            <label className={`date-calendar-day${selectedDate === date ? " selected" : ""}`} key={date}>
              {radio(date)}
              <span aria-hidden="true">{day}</span>
              <span className="sr-only">{fullLabel}</span>
            </label>
          );
        })}
      </div>
    </div>
  );
}
