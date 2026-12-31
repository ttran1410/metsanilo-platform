"use client";

import { useRef, useState, type ReactNode } from "react";
import { levelCents } from "@/domain/berry-purchase-values";
import type { OwnPurchase } from "@/domain/berry-purchases";
import { formatPhone } from "@/domain/phone-number";
import type { PickerPage, PickerTrip } from "@/domain/picker-links";
import { tripTime } from "@/domain/picking-trip-values";
import { formatEuros, formatLitres, formatShortEuros, type Locale } from "@/lib/format";
import type { ShopInfo } from "./load";
import type { PickerParts } from "./picker-sign-up";
import { pickerOwnWords, pickerWords } from "./picker-words";
import { dayAlone } from "./reservation-words";

type Problem = "just changed" | "no answer";
type Contact = Pick<ShopInfo, "contactPhone" | "contactEmail">;

/** Call the shop, or write when it has no phone. Nothing when it has neither, so there is never an empty button. */
function ContactBox({ shop, locale, parts }: { shop: Contact; locale: Locale; parts: PickerParts }) {
  const t = pickerWords[locale];
  if (!shop.contactPhone && !shop.contactEmail) return null;
  return <section className={parts.contact}>
    <h2>{t.questions}</h2>
    <a className={parts.quietButton} href={shop.contactPhone ? `tel:${shop.contactPhone}` : `mailto:${shop.contactEmail}`}>{shop.contactPhone ? `${t.call} ${formatPhone(shop.contactPhone)}` : t.email}</a>
  </section>;
}

/** A link that does not work, and too many tries: the same few words for everybody, and how to reach the shop. */
export function PickerOwnRefusal({ kind, shop, locale, parts }: { kind: "dead" | "too many"; shop: Contact; locale: Locale; parts: PickerParts }) {
  const t = pickerOwnWords[locale];
  return <div className={parts.main}>
    <h1>{kind === "dead" ? t.dead : t.tooMany}</h1>
    <p className={parts.lead}>{kind === "dead" ? t.deadText : t.tooManyText}</p>
    <ContactBox shop={shop} locale={locale} parts={parts} />
  </div>;
}

/** A bucket of berries, with leaves for Needs cleaning, as in the approved picture. Only a picture: the words say the same. */
function Bucket({ leaves }: { leaves: boolean }) {
  return <svg viewBox="0 0 64 60" width="48" height="45" aria-hidden="true" focusable="false">
    <path d="M9 20h46l-6 34q-17 6-34 0z" fill="#fff" stroke="#7d8a80" strokeWidth="1.5" />
    <ellipse cx="32" cy="20" rx="23" ry="8" fill="#2c3577" />
    <g fill="#4451a3">{[[17, 18, 5], [26, 14, 5.5], [36, 13, 5.5], [46, 17, 5], [31, 20, 5.5], [41, 21, 5], [22, 22, 5]].map(([x, y, r]) => <circle key={`${x}-${y}`} cx={x} cy={y} r={r} />)}</g>
    {leaves && <g fill="#3f8a4a" stroke="#1f4a2a" strokeWidth=".8">
      <path d="M20 3c6 4 6 12 0 18-6-6-6-14 0-18z" transform="rotate(-50 20 12)" />
      <path d="M43 2c6 4 6 12 0 18-6-6-6-14 0-18z" transform="rotate(38 43 11)" />
    </g>}
  </svg>;
}

/** The picker's own page (#1190), the same in every look: the trips, both prices, and one press to answer. */
export function PickerOwnPage({ locale, shop, link, initial, parts }: { locale: Locale; shop: Contact; link: string; initial: PickerPage; parts: PickerParts }) {
  const t = pickerOwnWords[locale];
  const words = pickerWords[locale];
  const [page, setPage] = useState<PickerPage | null>(initial);
  const [tooMany, setTooMany] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const [problems, setProblems] = useState<Record<string, Problem>>({});
  const top = useRef<HTMLDivElement>(null);
  const api = `/api/public/picker/${encodeURIComponent(link)}`;

  /** After an answer, the reader starts from what the trip says now. */
  const focusTrip = (id: string) => requestAnimationFrame(() => {
    const card = top.current?.querySelector(`[data-trip="${id}"]`);
    // A refusal first, so the reader hears why nothing was saved.
    (card?.querySelector<HTMLElement>("[role=alert] [data-answer]") ?? card?.querySelector<HTMLElement>("[data-answer]"))?.focus();
  });

  async function reload() {
    const response = await fetch(api, { cache: "no-store" });
    if (response.status === 404) return setPage(null);
    if (response.status === 429) return setTooMany(true);
    if (!response.ok) throw new Error("Could not reload trips");
    setPage((await response.json()).data);
  }

  async function answer(trip: PickerTrip, value: "COMING" | "NOT_COMING") {
    if (busy) return;
    setBusy(trip.id);
    setProblems((now) => Object.fromEntries(Object.entries(now).filter(([id]) => id !== trip.id)));
    try {
      const response = await fetch(`${api}/trips/${encodeURIComponent(trip.id)}`, { method: "PUT", headers: { "content-type": "application/json" }, body: JSON.stringify({ answer: value, tripVersion: trip.version }) });
      const body = await response.json().catch(() => ({}));
      if (response.ok) { setPage(body.data); focusTrip(trip.id); return; }
      if (response.status === 429) return setTooMany(true);
      // The trip or the link changed meanwhile: show it as it is now. A changed trip says so; full, cancelled and started show themselves.
      if (body.code === "STALE_VERSION") setProblems((now) => ({ ...now, [trip.id]: "just changed" }));
      if (response.status === 404 || response.status === 409) { await reload(); focusTrip(trip.id); return; }
      setProblems((now) => ({ ...now, [trip.id]: "no answer" }));
    } catch {
      setProblems((now) => ({ ...now, [trip.id]: "no answer" }));
    } finally {
      setBusy(null);
    }
  }

  if (tooMany) return <PickerOwnRefusal kind="too many" shop={shop} locale={locale} parts={parts} />;
  if (!page) return <PickerOwnRefusal kind="dead" shop={shop} locale={locale} parts={parts} />;
  const { levels } = page;

  const note = (title: string, text?: string, bad = false) => <div className={`${parts.note}${bad ? ` ${parts.noteBad}` : ""}`} data-answer tabIndex={-1}><strong>{title}</strong>{text && <p>{text}</p>}</div>;
  const button = (trip: PickerTrip, value: "COMING" | "NOT_COMING", label: string, quiet: boolean) => <button type="button" className={quiet ? parts.quietButton : parts.button} aria-disabled={busy ? true : undefined} onClick={() => void answer(trip, value)}>{busy === trip.id ? t.saving : label}</button>;
  const price = (cents: number, before: number | null | undefined) => <p className={parts.price}>
    <strong>{formatEuros(cents, locale)}</strong> {t.perLitre}
    {before != null && before !== cents && <small>{t.before} {formatEuros(before, locale)}</small>}
  </p>;

  function answerPart(trip: PickerTrip): ReactNode {
    const canTake = trip.free > 0;
    if (trip.state === "STARTED") return <>
      {trip.answer === "COMING" && note(t.isComing)}
      <p className={parts.strong} data-answer tabIndex={-1}>{t.started}</p>
    </>;
    if (trip.answer === "COMING") return <>{note(t.isComing)}<div className={parts.actions}>{button(trip, "NOT_COMING", t.noAfterAll, true)}</div></>;
    if (trip.answer === "NOT_COMING") return <>
      {note(t.isNotComing)}
      {canTake ? <div className={parts.actions}>{button(trip, "COMING", t.yesAfterAll, false)}</div> : <p className={parts.strong}>{t.full}</p>}
    </>;
    // Asked again: the place is kept, so it can always be taken.
    if (trip.answer === "ASKED_AGAIN") return <div className={parts.actions} data-answer tabIndex={-1}>{button(trip, "COMING", t.yes, false)}{button(trip, "NOT_COMING", t.no, true)}</div>;
    if (!canTake) return <p className={parts.strong} data-answer tabIndex={-1}>{t.full}</p>;
    return <>
      <p className={parts.strong} data-answer tabIndex={-1}>{t.free(trip.free)}</p>
      <div className={parts.actions}>{button(trip, "COMING", t.yes, false)}{button(trip, "NOT_COMING", t.no, true)}</div>
    </>;
  }

  function tripCard(trip: PickerTrip) {
    const day = dayAlone(trip.businessDate, locale);
    const problem = trip.state === "OPEN" && problems[trip.id];
    if (trip.state === "CANCELLED") return <li key={trip.id} className={parts.trip} data-trip={trip.id}>
      <h3>{trip.berry[locale]}</h3>
      {note(t.cancelled, day)}
    </li>;
    const before = trip.before ?? {};
    const moved = before.businessDate !== undefined || before.startTime !== undefined || before.endTime !== undefined;
    const changedTrip = moved || before.meetingPlace !== undefined;
    const changedPrice = before.cleanCents !== undefined || before.needsCleaningCents !== undefined;
    const old = { businessDate: before.businessDate ?? trip.businessDate, startTime: before.startTime ?? trip.startTime, endTime: before.endTime ?? trip.endTime };
    return <li key={trip.id} className={parts.trip} data-trip={trip.id}>
      <h3>{trip.berry[locale]}</h3>
      {trip.state === "OPEN" && changedTrip && note(t.tripChanged, t.tripChangedText)}
      <dl className={parts.facts}>
        <div><dt>{t.day}</dt><dd><strong>{day}</strong><span>{t.time(tripTime(trip))}</span>{moved && <del>{dayAlone(old.businessDate, locale)} {t.time(tripTime(old))}</del>}</dd></div>
        <div><dt>{t.place}</dt><dd><strong>{trip.meetingPlace}</strong>{before.meetingPlace && <del>{before.meetingPlace}</del>}</dd></div>
      </dl>
      <h4>{t.price}</h4>
      {trip.state === "OPEN" && changedPrice && !changedTrip && note(t.priceChanged, t.priceChangedText)}
      <ul className={parts.levels}>
        <li className={parts.level}><Bucket leaves={false} /><div><strong>{words.clean}</strong>{price(trip.cleanCents, before.cleanCents)}<p>{levels.clean[locale]}</p></div></li>
        {trip.needsCleaningCents !== null && <li className={parts.level}><Bucket leaves /><div><strong>{words.needsCleaning}</strong>{price(trip.needsCleaningCents, before.needsCleaningCents)}<p>{levels.needsCleaning[locale]}</p></div></li>}
        {trip.needsCleaningCents === null && before.needsCleaningCents != null && <li className={parts.level}><del>{words.needsCleaning}: {t.before} {formatEuros(before.needsCleaningCents, locale)} {t.perLitre}</del></li>}
      </ul>
      <p>{trip.needsCleaningCents === null ? `${t.onlyClean} ` : ""}{t.together}</p>
      <div role="alert">{problem && note(problem === "just changed" ? t.justChanged : t.noAnswer, undefined, problem === "no answer")}</div>
      {answerPart(trip)}
    </li>;
  }

  const litres = (ml: number) => t.litres(formatLitres(ml, locale));
  const line = (level: string, ml: number, cents: number) => <p>{level}: {litres(ml)} × {formatEuros(cents, locale)} = {formatShortEuros(levelCents(ml, cents), locale)}</p>;
  /** What the shop bought, how the sum came together, and whether it is paid (#1191). */
  const purchase = (item: OwnPurchase) => <li key={item.number}>
    <p>{dayAlone(item.businessDate, locale)}{item.businessDate.slice(0, 4) !== page.purchases.year.key && ` ${item.businessDate.slice(0, 4)}`}</p>
    <h3>{item.berry[locale]} {litres(item.cleanMl + item.needsCleaningMl)}, {formatShortEuros(item.totalCents, locale)}</h3>
    {item.cleanMl > 0 && line(words.clean, item.cleanMl, item.cleanPriceCents)}
    {item.needsCleaningMl > 0 && line(words.needsCleaning, item.needsCleaningMl, item.needsCleaningPriceCents ?? 0)}
    <p><strong>{item.state === "PAID" ? t.paid : item.state === "CANCELLED" ? t.notCounted : t.toPay}</strong></p>
    <small>{t.number(item.number)}</small>
  </li>;
  const { items: bought, year } = page.purchases;

  return <div ref={top} className={parts.main}>
    <h1>{t.hello(page.firstName)}</h1>
    <p className={parts.lead}>{bought.length ? t.leadBought : t.lead}</p>
    {bought.length > 0 && <>
      <h2>{t.bought}</h2>
      <section className={`${parts.box} ${parts.bought}`} aria-label={t.bought}>
        <ul>{bought.map(purchase)}</ul>
        <p>{t.year}<strong>{litres(year.ml)}, {formatShortEuros(year.cents, locale)}</strong></p>
      </section>
    </>}
    <h2>{t.trips}</h2>
    {page.trips.length ? <ul className={parts.trips}>{page.trips.map(tripCard)}</ul> : <p>{t.none}</p>}
    <section className={parts.box}><h2>{t.bring}</h2><p>{t.bringText}</p></section>
    <ContactBox shop={shop} locale={locale} parts={parts} />
  </div>;
}
