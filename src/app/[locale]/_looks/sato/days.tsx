"use client";

import { useState } from "react";
import { ChevronLeft, ChevronRight } from "lucide-react";
import { addCalendarDays } from "@/lib/calendar-date";
import { formatLitres, formatStorefrontDate } from "@/lib/format";
import { calendarMonth, DAY_BUTTONS_LIMIT, type ShopDay } from "../../_shop/days";
import { capital, longDay, reservationWords, shortDay } from "../../_shop/reservation-words";
import { waitingWords, wishDay } from "../../_shop/waiting-words";
import { Note } from "./contact";
import type { StepProps } from "./reservation";

export function Days({ setup, steps }: StepProps) {
  const { locale } = setup;
  const t = reservationWords[locale];
  const { days, date, setDate, noDays, offer } = steps;
  const litres = (day: ShopDay) => formatLitres(day.remainingMl, locale);
  const waitable = steps.waitingList && days.some((day) => day.canWait);
  return <section className="sato-days" aria-labelledby="days-title">
    <h2 id="days-title">{t.days}</h2>
    {noDays && <p>{waitable ? waitingWords[locale].allFull : t.noDays}</p>}
    {days.length === 0 ? null
      : days.length > DAY_BUTTONS_LIMIT ? <Calendar setup={setup} steps={steps} />
      : <div className="sato-day-buttons">{days.map((day) => {
        const label = <><strong>{shortDay(day.date, locale)}</strong><small>{day.reason === "full" ? t.full : day.reason === "few" ? t.only(litres(day)) : day.reason === "closed" ? t.closed : t.left(litres(day))}</small></>;
        // A full day that offers the waiting list does something when pressed, so it is not marked unavailable: its text says that it is full.
        return steps.waitingList && day.canWait
          ? <button key={day.date} type="button" className="sato-choice sato-full-day" aria-expanded={offer === day.date} aria-controls="wait-offer" onClick={() => steps.offerWait(day.date)}>{label}</button>
          : <button key={day.date} type="button" className="sato-choice" aria-pressed={day.date === date} disabled={!!day.reason} onClick={() => setDate(day.date)}>{label}</button>;
      })}</div>}
    {days.length <= DAY_BUTTONS_LIMIT && <WaitOffer setup={setup} steps={steps} />}
  </section>;
}

/** Under the days, after a full day that can be waited for was pressed (#1196). */
export function WaitOffer({ setup: { locale }, steps }: StepProps) {
  const t = waitingWords[locale];
  const day = steps.offer && steps.days.find((item) => item.date === steps.offer);
  return <div id="wait-offer" role="status">{day && steps.waitingList && <div className="sato-wait-offer">
    <Note title={capital(day.reason === "few" ? t.few(wishDay(day.date, locale), formatLitres(day.remainingMl, locale)) : t.full(wishDay(day.date, locale)))} text={steps.days.some((item) => !item.reason) ? t.whyOthers : t.why} />
    <button type="button" className="sato-button sato-quiet" onClick={steps.openWait}>{t.ask(wishDay(day.date, locale))}</button>
  </div>}</div>;
}

function Calendar({ setup, steps }: StepProps) {
  const { locale } = setup;
  const { days, date, setDate } = steps;
  const t = reservationWords[locale];
  const waits = (day: ShopDay) => steps.waitingList && !!day.canWait;
  const [shown, setShown] = useState<string>();
  const [asked, setAsked] = useState("");
  const { month, severalMonths, previous, next, cells } = calendarMonth(days, date, shown);
  const monthName = capital(formatStorefrontDate(`${month}-01`, locale, { month: "long", year: "numeric" }));
  const litres = (day: ShopDay) => formatLitres(day.remainingMl, locale);
  const why = (day: ShopDay) => day.reason === "full" ? t.whyFull : day.reason === "few" ? t.whyFew(litres(day)) : t.whyClosed;
  const chosen = days.find((day) => day.date === date);
  // Only while it still cannot be chosen: another berry, size or number can give the pressed day room.
  const askedDay = asked ? cells.find((day) => day?.date === asked && day.reason) : undefined;
  const open = (to: string) => { setShown(to); setAsked(""); };
  return <>
    <div className="sato-calendar" role="group" aria-label={`${t.days}, ${monthName}`}>
      <div className="sato-month">
        {severalMonths && <button type="button" aria-label={t.previousMonth} aria-disabled={!previous || undefined} onClick={() => previous && open(previous)}><ChevronLeft aria-hidden="true" /></button>}
        <strong aria-live="polite">{monthName}</strong>
        {severalMonths && <button type="button" aria-label={t.nextMonth} aria-disabled={!next || undefined} onClick={() => next && open(next)}><ChevronRight aria-hidden="true" /></button>}
      </div>
      {/* 1 January 2024 was a Monday. */}
      {[0, 1, 2, 3, 4, 5, 6].map((day) => <span key={day} aria-hidden="true">{formatStorefrontDate(addCalendarDays("2024-01-01", day), locale, { weekday: "short" })}</span>)}
      {cells.map((day, index) => !day ? <i key={`empty-${index}`} />
        // A full day that offers the waiting list is pressable, so it is not marked unavailable; its name says why.
        : day.reason && waits(day) ? <button key={day.date} type="button" className="sato-crossed sato-full-day" data-asked={day.date === asked || undefined} aria-expanded={day.date === steps.offer} aria-controls="wait-offer" aria-label={`${longDay(day.date, locale)}, ${why(day)}`} onClick={() => { setAsked(day.date); steps.offerWait(day.date); }}>{Number(day.date.slice(8))}</button>
        : day.reason ? <button key={day.date} type="button" className="sato-crossed" aria-disabled="true" data-asked={day.date === asked || undefined} aria-label={`${longDay(day.date, locale)}, ${why(day)}`} onClick={() => { setAsked(day.date); if (steps.offer) steps.offerWait(undefined); }}>{Number(day.date.slice(8))}</button>
        : <button key={day.date} type="button" aria-pressed={day.date === date} aria-label={`${longDay(day.date, locale)}, ${t.left(litres(day))}`} onClick={() => { setAsked(""); setDate(day.date); }}>{Number(day.date.slice(8))}</button>)}
    </div>
    <div role="status">{askedDay && !waits(askedDay) ? <p className="sato-day-line sato-day-why"><strong>{capital(longDay(askedDay.date, locale))}</strong>: {why(askedDay)}.</p> : !askedDay && <p className="sato-fine">{t.whyHelp}</p>}</div>
    <WaitOffer setup={setup} steps={steps} />
    <p className="sato-day-line" aria-live="polite">{chosen ? <>{t.chosen}: <strong>{longDay(chosen.date, locale)}</strong>, {t.left(litres(chosen))}</> : t.chooseDayFirst}</p>
  </>;
}
