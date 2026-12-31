"use client";

import { useEffect, useRef, useState, type KeyboardEvent } from "react";
import { CalendarDays, ChevronLeft, ChevronRight, Info } from "lucide-react";
import { addCalendarDays, calendarMonthWeeks } from "@/lib/calendar-date";
import { formatStorefrontDate } from "@/lib/format";
import { longDay as weekdayAndDate } from "../availability/day-model";
import { AdminButton } from "./admin-controls";
import { usePhone } from "./admin-list";
import { calendarHint, dayProblem, pressDay, rangeWithYear, wholeSeason, type CalendarLimits, type DateRange } from "./calendar-limits";
import "./admin-calendar.css";

const monthOf = (date: string) => date.slice(0, 7);
const addMonths = (month: string, count: number) => new Date(Date.UTC(Number(month.slice(0, 4)), Number(month.slice(5)) - 1 + count, 1)).toISOString().slice(0, 7);
const clamp = (month: string, first: string, last: string) => month < first ? first : month > last ? last : month;
const monthName = (month: string, year = true) => formatStorefrontDate(`${month}-01`, "en", { month: "long", ...(year && { year: "numeric" }) });
// 2024-01-01 was a Monday.
const WEEKDAYS = Array.from({ length: 7 }, (_, day) => formatStorefrontDate(addCalendarDays("2024-01-01", day), "en", { weekday: "long" }));

/** The one day that Tab stops at. */
const DAY_STOP = '[data-day][tabindex="0"]';

/** The day a key moves to, or null when it is another key. */
function dayAfterKey(key: string, day: string) {
  const weekday = (new Date(`${day}T00:00:00Z`).getUTCDay() + 6) % 7;
  const step = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -7, ArrowDown: 7, Home: -weekday, End: 6 - weekday }[key];
  if (step !== undefined) return addCalendarDays(day, step);
  if (key !== "PageUp" && key !== "PageDown") return null;
  const days = calendarMonthWeeks(addMonths(monthOf(day), key === "PageUp" ? -1 : 1)).flat().filter((date) => date !== null);
  return days[Math.min(Number(day.slice(8)), days.length) - 1];
}

/**
 * Chooses a first and a last day (#1246). Days that cannot be chosen are grey or striped, and pressing one says why.
 * After the first press `endDate` is empty until the last day is pressed.
 */
export function AdminCalendar({ label, value, limits, opensOn = "2000-01-01", errorId, firstFocus = false, onChange, onSeasonDays }: {
  label: string; value: DateRange; limits: CalendarLimits;
  /** The day to start from when none is chosen and there is no season to start with. */
  opensOn?: string;
  /** The message that says what is wrong with the chosen days. */
  errorId?: string;
  /** A dialog that opens with it starts on its days. */
  firstFocus?: boolean;
  onChange: (value: DateRange) => void;
  /** Opens the season's own days, for a day outside them. */
  onSeasonDays?: () => void;
}) {
  const { season, taken = [], kept, past } = limits;
  const phone = usePhone();
  const root = useRef<HTMLDivElement>(null);
  const why = useRef<HTMLDivElement>(null);
  const [day, setDay] = useState(value.startDate || (past && (!season || past > season.startDate) ? past : season?.startDate) || opensOn);
  const [month, setMonth] = useState(monthOf(day));
  /** The day or the end of the season somebody asked for last. Why it is refused follows the limits, so it goes when they grow. */
  const [asked, setAsked] = useState<{ day: string } | { end: "start" | "end" } | null>(null);
  /** What gets the focus once it is on the page: the day, after a key or a button that removes itself, or the arrow, which is new in each month (#1268). */
  const focusNext = useRef<string | null>(null);

  const firstMonth = season ? monthOf(season.startDate) : "1000-01";
  const lastMonth = season ? monthOf(season.endDate) : "9999-12";
  const count = phone || firstMonth === lastMonth ? 1 : 2;
  const shown = clamp(month, firstMonth, addMonths(lastMonth, 1 - count));
  const months = Array.from({ length: count }, (_, index) => addMonths(shown, index));
  const atStart = shown === firstMonth;
  const atEnd = months[count - 1] === lastMonth;
  const stop = months.includes(monthOf(day)) ? day : `${shown}-01`;

  useEffect(() => {
    if (!focusNext.current) return;
    root.current?.querySelector<HTMLElement>(focusNext.current)?.focus();
    focusNext.current = null;
  });
  // On a phone the reason can be below the edge of the dialog.
  useEffect(() => { if (asked) why.current?.scrollIntoView({ block: "nearest" }); }, [asked]);

  const endText = (end: "start" | "end") => !season ? "" : end === "start" ? `The season starts in ${monthName(firstMonth, false)}.` : `The season ends in ${monthName(lastMonth, false)}.`;
  function refusal() {
    if (!asked) return null;
    if ("day" in asked) return dayProblem(asked.day, value, limits);
    return season && (asked.end === "start" ? atStart : atEnd) ? { kind: "outside" as const, text: endText(asked.end) } : null;
  }
  const refused = refusal();
  const whole = wholeSeason(limits);

  function press(date: string) {
    setDay(date);
    if (dayProblem(date, value, limits)) return setAsked({ day: date });
    setAsked(null);
    onChange(pressDay(date, value, limits));
  }
  function turn(end: "start" | "end") {
    if (end === "start" ? atStart : atEnd) return setAsked({ end });
    setAsked(null);
    focusNext.current = `[data-end="${end}"]`;
    setMonth(addMonths(shown, end === "start" ? -1 : 1));
  }
  function onKeyDown(event: KeyboardEvent<HTMLElement>) {
    const from = (event.target as HTMLElement).dataset.day;
    const to = from && !event.altKey && !event.ctrlKey && !event.metaKey ? dayAfterKey(event.key, from) : null;
    if (!to) return;
    event.preventDefault();
    const next = monthOf(to);
    if (next < firstMonth) return setAsked({ end: "start" });
    if (next > lastMonth) return setAsked({ end: "end" });
    setAsked(null);
    if (to === from) return;
    focusNext.current = DAY_STOP;
    setDay(to);
    if (next < shown) setMonth(next);
    else if (!months.includes(next)) setMonth(addMonths(next, 1 - count));
  }

  function cell(date: string) {
    const problem = dayProblem(date, value, limits);
    const first = date === value.startDate;
    const last = date === (value.endDate || value.startDate);
    const chosen = first || last || (value.startDate < date && date < value.endDate);
    const orders = date === kept?.first || date === kept?.last;
    const name = [
      `${weekdayAndDate(date)} ${date.slice(0, 4)}`,
      ...(first ? ["first day"] : []), ...(last && value.endDate ? ["last day"] : []), ...(orders ? ["has orders"] : []),
    ].join(", ");
    const isStop = date === stop;
    return <button key={date} type="button" role="gridcell" className="ui-calendar-day" data-day={date} data-kind={problem?.kind} data-first={first || undefined} data-last={last || undefined} data-orders={orders || undefined}
      tabIndex={isStop ? 0 : -1} data-first-focus={(firstFocus && isStop) || undefined} aria-selected={chosen} aria-disabled={problem ? true : undefined} title={problem?.text}
      aria-label={problem ? `${name}. ${problem.text}` : name} aria-invalid={(isStop && errorId !== undefined) || undefined} aria-describedby={isStop ? errorId : undefined} onClick={() => press(date)}>{Number(date.slice(8))}</button>;
  }
  const arrow = (end: "start" | "end") => {
    const stopped = season && (end === "start" ? atStart : atEnd);
    const Icon = end === "start" ? ChevronLeft : ChevronRight;
    return <button type="button" className="ui-calendar-arrow" data-end={end} aria-label={`${end === "start" ? "Earlier" : "Later"} month${stopped ? `. ${endText(end)}` : ""}`} title={stopped ? endText(end) : undefined} aria-disabled={stopped || undefined} onClick={() => turn(end)}><Icon aria-hidden="true" /></button>;
  };

  return <div ref={root} className="ui-calendar" role="group" aria-label={label} onKeyDown={onKeyDown}>
    {/* A dialog compares its fields to know what changed. */}
    <input type="hidden" disabled value={`${value.startDate} ${value.endDate}`} />
    <div className="ui-calendar-head">
      <strong aria-live="polite">{value.endDate ? rangeWithYear(value) : value.startDate ? `From ${formatStorefrontDate(value.startDate, "en")}` : "No days chosen"}</strong>
      {whole && (whole.startDate !== value.startDate || whole.endDate !== value.endDate) && <AdminButton kind="quiet" size="small" onClick={() => { focusNext.current = DAY_STOP; setAsked(null); setDay(whole.startDate); setMonth(monthOf(whole.startDate)); onChange(whole); }}>Use the whole season</AdminButton>}
    </div>
    <div className="ui-calendar-months" data-count={count}>{months.map((one, index) => <div key={one}>
      <div className="ui-calendar-month">{index === 0 && arrow("start")}<span aria-live={index === 0 ? "polite" : undefined}>{monthName(one)}</span>{index === count - 1 && arrow("end")}</div>
      <div role="grid" aria-label={monthName(one)} aria-multiselectable="true">
        <div role="row">{WEEKDAYS.map((weekday) => <span key={weekday} role="columnheader" aria-label={weekday}>{weekday.slice(0, 2)}</span>)}</div>
        {calendarMonthWeeks(one).map((week, row) => <div key={row} role="row">{week.map((date, column) => date ? cell(date) : <span key={column} role="gridcell" />)}</div>)}
      </div>
    </div>)}</div>
    <Legend season={season} taken={taken} kept={kept} past={past} />
    <div ref={why} className="ui-calendar-why" data-refused={refused ? true : undefined}>
      {refused ? <Info aria-hidden="true" /> : <CalendarDays aria-hidden="true" />}
      <p role="status">{refused?.text ?? calendarHint(value, limits)}</p>
      {refused?.kind === "outside" && onSeasonDays && <AdminButton kind="quiet" size="small" onClick={() => {
        // This button goes once the season is longer, so the focus comes back to the day.
        root.current?.querySelector<HTMLElement>(DAY_STOP)?.focus();
        onSeasonDays();
      }}>Change the season’s days</AdminButton>}
    </div>
  </div>;
}

/** Only the kinds of day this calendar can show. */
function Legend({ season, taken = [], kept, past }: CalendarLimits) {
  const kinds = [
    ...(season ? [["outside", "Outside the season"]] : []),
    ...(past && (!season || past > season.startDate) ? [["past", "Already past"]] : []),
    ...(taken.some((range) => !season || (range.startDate <= season.endDate && range.endDate >= season.startDate)) ? [["taken", "Used by another season"]] : []),
    ...(kept ? [["kept", kept.first === kept.last ? "Has orders" : "Between days with orders"]] : []),
  ];
  return kinds.length > 0 && <p className="ui-calendar-legend">{kinds.map(([kind, text]) => <span key={kind}><i data-kind={kind} aria-hidden="true" />{text}</span>)}</p>;
}
