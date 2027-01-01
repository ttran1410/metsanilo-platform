"use client";

import { useEffect, useRef, type FormEvent, type InputHTMLAttributes, type ReactNode } from "react";
import Link from "next/link";
import { PhoneField } from "@/app/phone-field";
import type { OrderNote, OrderTurn } from "@/domain/chat";
import { paymentText } from "@/domain/payment-method-names";
import { formatPhone } from "@/domain/phone-number";
import { hasFiveDigitPostcodes, POSTCODE_MAX_LENGTH } from "@/domain/postcode";
import { formatLitres, type Locale } from "@/lib/format";
import { askStaffText, chatOrderWords, dayText, sizesText } from "../../_shop/chat-order-words";
import { leaveChatForPage } from "../../_shop/chat-place";
import { chatWords } from "../../_shop/chat-words";
import { byTime } from "../../_shop/order-words";
import { capital, changedSizeText, longDay, price, reservationWords, shortDay } from "../../_shop/reservation-words";
import { asksWho, type ChangedSize, type Chat, type OpenOrder, type OrderField, type OrderLost, type SentFromChat } from "../../_shop/use-chat";
import { waitingWords, wishDay } from "../../_shop/waiting-words";
import { Note, PausedNote, ReceivedNote } from "./contact";
import { Field } from "./details-step";
import { Receipt } from "./receipt";

type Contact = { phone: string; email: string };
/** Opens the form or the conversation with staff, with a message to read and send. Missing while nobody can write to them. */
type Write = ((message: string) => void) | undefined;

export const reserveHref = (locale: Locale, { productId, packageId }: { productId?: string; packageId?: string } = {}) =>
  `/${locale}/reserve${productId ? `?product=${encodeURIComponent(productId)}${packageId ? `&package=${encodeURIComponent(packageId)}` : ""}` : ""}`;
/** The reservation opens the waiting list form for that day, or the day step when the day can no longer wait (#1196). */
export const waitHref = (locale: Locale, { productId, packageId, date }: { productId: string; packageId: string; date: string | null }) => `${reserveHref(locale, { productId, packageId })}&wait=${date ?? "new"}`;

function noteText(note: OrderNote, locale: Locale, canWrite: boolean) {
  const o = chatOrderWords[locale];
  switch (note.kind) {
    case "two-berries": return o.twoBerries;
    case "berry-gone": return reservationWords[locale].lost.gone.title();
    case "sizes": return sizesText(note, locale);
    case "too-much": return canWrite ? o.tooMuch : o.tooMuchCall;
    case "day": return dayText(note, locale);
    case "press-button": return o.pressButton;
    case "continue": return o.goOn;
  }
}

const question = (turn: OrderTurn, locale: Locale) => {
  const o = chatOrderWords[locale];
  return turn.step === "berry" ? o.whichBerry : turn.step === "amount" ? o.howMuch : turn.step === "day" ? o.whichDay : turn.step === "method" ? o.method : null;
};

/** What the bot says about an order: why something did not fit, and its question. The buttons are only under the open step. */
export function OrderWords({ turn, locale, lost, changedSize, canWrite, open }: { turn: OrderTurn; locale: Locale; lost?: OrderLost; changedSize?: ChangedSize; canWrite: boolean; open: boolean }) {
  const refusal = lost && reservationWords[locale].lost[lost.why];
  // The refusal has said already that this day is full.
  const notes = turn.notes.filter((note) => !(refusal && (note.kind === "berry-gone" || (note.kind === "day" && note.date === lost.date))));
  const asked = question(turn, locale);
  const changed = changedSize?.now && changedSizeText(changedSize.was, changedSize.now, locale);
  return <>
    {refusal && <Note bad title={refusal.title(shortDay(lost.date, locale))} text={refusal.text} />}
    {/* The question after it is how much, so it does not say "send again". */}
    {changedSize && <Note bad title={changed?.title} text={[changed?.before, reservationWords[locale].changedSize.notMade].filter(Boolean).join(" ")} />}
    {notes.map((note) => <p key={note.kind}>{noteText(note, locale, canWrite)}</p>)}
    {/* Said already, when it was the open step: not read aloud again. */}
    {!open && asked && <p aria-live="off">{asked}</p>}
  </>;
}

/** The open step of a reservation in the chat (#1210). */
export function OrderStep({ chat, order, contact, write }: { chat: Chat; order: OpenOrder; contact: Contact; write: Write }) {
  const { turn, locale, focus } = order;
  const { draft, berry } = turn;
  const o = chatOrderWords[locale];
  const root = useRef<HTMLDivElement>(null);
  const { tookOrderFocus } = chat;
  useEffect(() => {
    if (!focus) return;
    root.current?.querySelector<HTMLElement>(focus === "wrong" ? "[aria-invalid=true]" : focus === "problem" ? "[data-refusal]" : "[data-step]")?.focus();
    tookOrderFocus();
  }, [focus, tookOrderFocus]);

  const choose = (patch: Partial<typeof draft>, label: string) => void chat.ask({ draft: { ...draft, ...patch }, label }, { focus: true });
  const choice = (key: string, label: string, patch: Partial<typeof draft>, short = false) => <li key={key} className={short ? "sato-chat-short" : undefined}><button type="button" className="sato-button sato-quiet" onClick={() => choose(patch, label)}>{label}</button></li>;
  const day = turn.notes.find((note) => note.kind === "day");
  const tooMuch = turn.notes.find((note) => note.kind === "too-much");
  const staff = write && berry && (day || tooMuch) && <li key="staff"><button type="button" className="sato-button sato-quiet" onClick={() => write(askStaffText({ name: berry.name, volumeMl: draft.volumeMl ?? tooMuch?.volumeMl, date: day?.date ?? draft.date, full: day?.reason === "full" }, locale))}>{chatWords[locale].write}</button></li>;

  let choices: ReactNode[] = [];
  if (turn.step === "berry") choices = turn.berries.map(({ productId, name }) => choice(productId, name, { productId }));
  if (turn.step === "amount") choices = [...turn.amounts.map(({ volumeMl, priceCents }) => choice(String(volumeMl), `${formatLitres(volumeMl, locale)} l, ${price(priceCents, locale)}`, { volumeMl }, true)), staff];
  if (turn.step === "day") {
    const days = turn.days.map(({ date }) => choice(date, capital(shortDay(date, locale)), { date }, true));
    const others = [
      turn.wait && <li key="wait"><Link className="sato-button sato-quiet" href={waitHref(locale, turn.wait)} prefetch={false} onClick={leaveChatForPage}>{waitingWords[locale].ask(wishDay(turn.wait.date, locale))}</Link></li>, staff,
    ];
    // Asked for the same full day again: what helps with that day comes first.
    choices = [...day?.again ? [...others, ...days] : [...days, ...others],
      // The page has another key: after a lost answer it could make a second reservation.
      turn.more && !order.unsure && <li key="more"><Link className="sato-button sato-quiet" href={reserveHref(locale, { productId: draft.productId, packageId: berry?.size?.packageId })} prefetch={false} onClick={leaveChatForPage}>{o.page}</Link></li>];
  }
  if (turn.step === "method") choices = [choice("pickup", o.collect, { method: "PICKUP" }), choice("delivery", o.bring, { method: "DELIVERY" })];

  return <div ref={root} className="sato-chat-order">
    {turn.step !== "details" ? <>
      <h3 data-step tabIndex={-1}>{question(turn, locale)}</h3>
      {turn.step === "method" && <p>{[turn.pickup.name, turn.pickup.address, byTime(turn.pickup.time, locale)].filter(Boolean).join(", ")}</p>}
      <ul className="sato-chat-next">{choices}</ul>
    </> : asksWho(order) ? <WhoForm chat={chat} order={order} turn={turn} /> : <Summary chat={chat} order={order} turn={turn} contact={contact} />}
    <button type="button" className="sato-chat-link" onClick={chat.stopOrder}>{o.stop}</button>
  </div>;
}

type Details = { chat: Chat; order: OpenOrder; turn: Extract<OrderTurn, { step: "details" }> };

/** The fields and checks of the reservation page. The question field is hidden meanwhile, so no name is sent as a question. */
function WhoForm({ chat, order: { locale, errors }, turn: { draft, country, usualCity } }: Details) {
  const t = reservationWords[locale];
  const described = (name: OrderField, help?: string) => ({
    id: `sato-order-${name}`, name, "aria-invalid": errors[name] ? true : undefined,
    "aria-describedby": [errors[name] && `sato-order-${name}-error`, help && `sato-order-${name}-help`].filter(Boolean).join(" ") || undefined,
  });
  const text = (name: OrderField, label: string, input: InputHTMLAttributes<HTMLInputElement>, help?: string) => <Field name={`sato-order-${name}`} label={label} help={help} error={errors[name]}>
    <input {...described(name, help)} value={chat.who[name] ?? usualCity} onChange={(event) => chat.typeWho(name, event.target.value)} {...input} />
  </Field>;
  return <form className="sato-chat-who-form" noValidate onSubmit={(event: FormEvent) => { event.preventDefault(); chat.confirmWho(); }}>
    <h3 data-step tabIndex={-1}>{t.detailsTitle}</h3>
    {text("customerName", t.name, { autoComplete: "name", maxLength: 120, required: true })}
    <Field name="sato-order-mobile" label={t.mobile} help={t.mobileHelp} error={errors.mobile}>
      <PhoneField {...described("mobile", t.mobileHelp)} className="sato-phone-box" home={country} locale={locale} value={chat.who.mobile} onChange={(value) => chat.typeWho("mobile", value)} autoComplete="tel" maxLength={30} required />
    </Field>
    {draft.method === "DELIVERY" && <>
      {text("streetAddress", t.street, { autoComplete: "street-address", maxLength: 160, required: true })}
      {text("postalCode", t.postalCode, { autoComplete: "postal-code", ...hasFiveDigitPostcodes(country) ? { inputMode: "numeric", maxLength: 5 } : { maxLength: POSTCODE_MAX_LENGTH } })}
      {text("city", t.city, { autoComplete: "address-level2", maxLength: 100, placeholder: usualCity, onFocus: (event) => event.target.select() }, usualCity ? t.cityHelp : undefined)}
    </>}
    <div className="sato-chat-steps">
      <button type="submit" className="sato-button">{t.continue}</button>
      <button type="button" className="sato-button sato-quiet" onClick={chat.backFromWho}>{t.back}</button>
    </div>
  </form>;
}

function Summary({ chat, order, turn, contact }: Details & { contact: Contact }) {
  const { locale, problem, wasCents } = order;
  const { draft, berry, pickup, paymentMethods, usualCity } = turn;
  const t = reservationWords[locale], o = chatOrderWords[locale];
  const { customerName, mobile, streetAddress, postalCode, city = usualCity } = chat.who;
  const delivery = draft.method === "DELIVERY";
  /** Asks for one fact again; the others stay. */
  const again = (label: string, ...facts: Array<keyof typeof draft>) => () => void chat.ask({ draft: Object.fromEntries(Object.entries(draft).filter(([fact]) => !facts.includes(fact as keyof typeof draft))), label: `${o.change}: ${label}` }, { focus: true });
  const row = (label: string, value: ReactNode, change?: () => void) => <div>
    <dt>{label}</dt><dd>{value}</dd>
    {change && <dd><button type="button" className="sato-chat-link" aria-label={`${o.change}: ${label}`} onClick={change}>{o.change}</button></dd>}
  </div>;
  // The litres are the same as before, or the amount would have been asked again.
  const volumeMl = draft.volumeMl ?? 0, priceCents = berry?.size?.priceCents ?? 0;
  const changed = wasCents === undefined ? undefined : changedSizeText({ volumeMl, priceCents: wasCents, quantity: 1 }, { volumeMl, priceCents, quantity: 1 }, locale);
  const total = `${price(priceCents, locale)}${delivery ? `, ${t.withoutDelivery}` : ""}`;
  const closed = problem === "paused" || problem === "received" || problem === "off";
  return <>
    <h3 data-step tabIndex={-1}>{o.summary}</h3>
    <dl className="sato-chat-summary">
      {row(o.berries, `${berry?.name}, ${formatLitres(volumeMl, locale)} l`, again(o.berries, "productId", "volumeMl"))}
      {row(o.day, capital(longDay(draft.date!, locale)), again(o.day, "date"))}
      {row(o.how, delivery ? t.delivery : [pickup.name, pickup.address, byTime(pickup.time, locale)].filter(Boolean).join(", "), again(o.how, "method"))}
      {row(o.who, <>{customerName.trim()}<br />{formatPhone(mobile)}</>, chat.changeWho)}
      {delivery && row(o.address, [streetAddress.trim(), [postalCode.trim(), city.trim()].filter(Boolean).join(" ")].filter(Boolean).join(", "), chat.changeWho)}
      {closed && row(o.price, total)}
    </dl>
    <p>{delivery && `${t.deliveryAgreed} `}{paymentText(paymentMethods, locale)} {t.validOnceConfirmed}</p>
    <p className="sato-fine">{t.dataUse} <Link href={locale === "fi" ? "/fi/tietosuoja" : "/en/privacy"} className="sato-text-link" prefetch={false} target="_blank">{t.privacy}</Link></p>
    <div data-refusal tabIndex={-1} role="alert" className="sato-chat-said">{problem === "paused" ? <PausedNote locale={locale} contact={contact} notSent />
      : problem === "received" ? <ReceivedNote locale={locale} contact={contact} />
      : problem === "no answer" ? <Note bad title={t.noAnswer} text={t.noAnswerText} />
      : problem === "limit" ? <Note bad text={o.limit} /> : problem === "off" ? <Note bad text={o.off} /> : problem === "preview" ? <Note text={o.preview} />
      : problem ? <Note bad title={t.notSentNow} text={t.notSentNowText} />
      : changed && <Note bad title={changed.title} text={[changed.before, changed.next].filter(Boolean).join(" ")} />}</div>
    {(problem === "limit" || problem === "off") && <Link className="sato-button sato-quiet" href={reserveHref(locale, { productId: draft.productId, packageId: berry?.size?.packageId })} prefetch={false} onClick={leaveChatForPage}>{o.page}</Link>}
    {!closed && <div className="sato-chat-last">
      {/* In view with the button, so nobody sends without seeing it. */}
      <p className="sato-chat-price"><span>{o.price}</span> <strong>{total}</strong></p>
      <button type="button" className="sato-button" aria-disabled={chat.sending || undefined} onClick={() => void chat.sendOrder()}>{chat.sending ? t.sending : problem === "no answer" || changed ? t.sendAgain : t.send}</button>
    </div>}
  </>;
}

/** After the last button: what the reservation page shows. */
export function SentInChat({ sent: { receipt, quantity, mobile, paymentMethods }, locale, another }: { sent: SentFromChat; locale: Locale; /** Missing while another reservation is open. */ another?: () => void }) {
  const heading = useRef<HTMLHeadingElement>(null);
  // The button that was pressed is gone.
  useEffect(() => { if (document.activeElement === document.body || document.activeElement?.tagName === "DIALOG") heading.current?.focus(); }, []);
  return <div className="sato-chat-sent">
    <h3 ref={heading} tabIndex={-1}>{reservationWords[locale].sentTitle}</h3>
    <Receipt locale={locale} receipt={receipt} quantity={quantity} packageMl={receipt.volumeMl / quantity} mobile={mobile} paymentMethods={paymentMethods} chat={{ leave: leaveChatForPage }} />
    {another && <button type="button" className="sato-button sato-quiet" onClick={another}>{chatOrderWords[locale].another}</button>}
  </div>;
}
