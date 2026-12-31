"use client";

import { useEffect, useId, useRef, useState, type FocusEvent, type FormEvent, type InputHTMLAttributes, type ReactNode } from "react";
import { CalendarDays, ChevronLeft, CircleAlert, CircleCheck, Info, Minus, Pencil, Plus, Store, Truck } from "lucide-react";
import { useRouter } from "next/navigation";
import { isEnoughToSearch, markMatches, matchCustomer, secondNamesText, type CustomerMatchedField, type CustomerSearchField } from "@/domain/customer-search";
import { formatPhone } from "@/domain/phone-number";
import { hasFiveDigitPostcodes, POSTCODE_MAX_LENGTH } from "@/domain/postcode";
import { formatStorefrontDate, subtractCalendarDays } from "@/lib/format";
import { PhoneField } from "../../../phone-field";
import { countOrders, LevelBadge } from "../../customers/customer-presentation";
import type { CustomerRow } from "../../customers/types/customer-row";
import { adminRequest } from "../../shared/admin-response";
import { DayInput } from "../../shared/day-input";
import { shopCountry, usualCity } from "../../shared/shop-location";
import { useHeldBack } from "../../shared/use-held-back";
import { useLeavingPage } from "../../shared/use-leaving-page";
import { AdminBadge, AdminButton, AdminButtonLink, AdminField, AdminHelp, AdminIconButton, AdminProductName, AdminSegmented, AdminSelect } from "../../ui/admin-controls";
import { AdminHeaderActions, AdminHeaderBack } from "../../ui/admin-header-actions";
import { AdminNote } from "../../ui/admin-messages";
import { AdminConfirmDialog } from "../../ui/primitives";
import { orderDay, orderLitres, orderMoney } from "../list/order-presentation";
import { canOrderSeveral, findPackage, type FormProduct, type OrderDraft, type OrderFieldErrors, type SetDraft } from "./order-form-model";
import type { Answer, DayCheck, OrderDay } from "./use-order-stock";
import "./order-form.css";

type FieldsProps = { draft: OrderDraft; set: SetDraft; errors: OrderFieldErrors; phone: boolean };

/* The page */

export type FormBanner = { title: string; text: string; action?: ReactNode; /** Changes with every attempt, so a repeated message shows itself again. */ attempt: number; /** Leaves when the question about the customer has its answer. */ forQuestion?: boolean };

/**
 * One form: on a computer all sections beside the summary, on a phone one step at a time with the total and the button
 * at the bottom. `step` counts from 0. With `unsaved` it asks before a link or Back drops what was entered; the form itself
 * leaves with `router.replace` (see `useHeldBack`).
 */
export function OrderFormPage({ phone, label, banner, note, unsaved, sections, step, onStep, summary, total, mainButton, nextDisabled, cancelHref, cancelLabel = "Cancel", onSubmit, children }: {
  phone: boolean; label: string; banner: FormBanner | null; /** Above the form, about all of it. */ note?: ReactNode; unsaved: boolean; sections: ReactNode[]; step: number; onStep: (step: number) => void; summary: ReactNode; total: string; mainButton: ReactNode; nextDisabled?: boolean; cancelHref: string; cancelLabel?: string; onSubmit: () => void;
  /** Outside the form, such as dialogs. */
  children?: ReactNode;
}) {
  const router = useRouter();
  const last = step === sections.length - 1;
  /** The person decided to leave, so the browser must not ask once more when the page before is a new load. */
  const [left, setLeft] = useState(false);
  const { leavingTo, stay } = useLeavingPage(unsaved && !left);
  const [leavingBack, setLeavingBack] = useState(false);
  const leaveBack = useHeldBack(unsaved || (phone && step > 0), () => {
    if (phone && step > 0) onStep(step - 1); else setLeavingBack(true);
  }, cancelHref);
  function keepEditing() {
    stay();
    setLeavingBack(false);
  }
  function leave() {
    setLeft(true);
    keepEditing();
    if (leavingTo !== null) router.replace(leavingTo); else leaveBack();
  }
  // A new step starts at its top. This stands before the effect below, which puts the focus on a wrong field.
  const stepRef = useRef<HTMLDivElement>(null);
  const shownStep = useRef(step);
  useEffect(() => {
    if (shownStep.current === step) return;
    shownStep.current = step;
    window.scrollTo(0, 0);
    // The button that was pressed may be gone, and the heading says where the person is.
    const heading = stepRef.current?.querySelector("h2");
    if (heading) { heading.tabIndex = -1; heading.focus({ preventScroll: true }); }
  }, [step]);
  const bannerRef = useRef<HTMLDivElement>(null);
  const attempt = banner?.attempt;
  useEffect(() => {
    if (attempt === undefined) return;
    // The first wrong field says what to fix; without one the message itself comes into view.
    const wrong = document.querySelector<HTMLElement>('.ui-entry [aria-invalid="true"]');
    if (wrong) { wrong.focus(); return; }
    const question = document.querySelector<HTMLElement>(".ui-entry-ask[data-open]");
    if (question) { question.scrollIntoView({ block: "center" }); question.focus({ preventScroll: true }); return; }
    bannerRef.current?.scrollIntoView({ block: "center" });
    bannerRef.current?.focus({ preventScroll: true });
  }, [attempt]);
  function submit(event: FormEvent) {
    event.preventDefault();
    if (phone && !last) { if (!nextDisabled) onStep(step + 1); } else onSubmit();
  }
  return <>
    <main className="ui-entry">
      {phone && step > 0 && <AdminHeaderBack><AdminIconButton kind="quiet" label="Previous step" icon={<ChevronLeft aria-hidden="true" />} onClick={() => onStep(step - 1)} /></AdminHeaderBack>}
      {phone && <AdminHeaderActions><AdminButtonLink kind="quiet" href={cancelHref}>Cancel</AdminButtonLink></AdminHeaderActions>}
      <form noValidate aria-label={label} onSubmit={submit}>
        {note && <div className="ui-entry-banner">{note}</div>}
        {banner && <div key={banner.attempt} ref={bannerRef} tabIndex={-1} className="ui-entry-banner"><AdminNote kind="blocking-error" title={banner.title} text={banner.text} action={banner.action} /></div>}
        {phone ? <>
          {sections.length > 1 && <div className="ui-entry-steps"><div aria-hidden="true">{sections.map((_, index) => <i key={index} data-done={index <= step || undefined} />)}</div><p role="status">Step {step + 1} of {sections.length}</p></div>}
          <div ref={stepRef} className="ui-entry-step">{sections[step]}{last && summary}</div>
          <div className="ui-entry-bar">{step > 0 && <p><span>Total</span><strong>{total}</strong></p>}{last ? mainButton : <AdminButton key="next" type="submit" kind="main" disabled={nextDisabled}>Next</AdminButton>}</div>
        </> : <div className="ui-entry-columns">
          <div className="ui-entry-card">{sections.map((section, index) => <div key={index}>{section}</div>)}</div>
          <aside className="ui-entry-card" aria-label="Summary">{summary}{mainButton}<AdminButtonLink kind="quiet" href={cancelHref}>{cancelLabel}</AdminButtonLink></aside>
        </div>}
      </form>
    </main>
    {children}
    {(leavingBack || leavingTo !== null) && <AdminConfirmDialog open title="Leave without saving?" description="What you entered here is not saved." confirmLabel="Leave" cancelLabel="Keep editing" destructive onCancel={keepEditing} onConfirm={leave} />}
  </>;
}

export function FormSection({ title, help, aside, children }: { title: string; help?: string; aside?: ReactNode; children: ReactNode }) {
  return <section className="ui-entry-section"><div className="ui-entry-heading"><h2>{title}</h2>{help && <AdminHelp about={title} text={help} />}{aside}</div>{children}</section>;
}

/* Choices */

type Choice<Value extends string> = { value: Value; title: ReactNode; detail?: ReactNode; /** Says why the choice does not work now. */ bad?: string; disabled?: boolean };

/** Large choices that are all in view. Arrow keys move between them. Pressing the chosen one again is a choice too. */
export function Choices<Value extends string>({ label, kind, value, options, onChange }: { label: string; kind: "berries" | "packages" | "days" | "words"; value: string; options: Array<Choice<Value>>; onChange: (value: Value) => void }) {
  const name = useId();
  return (
    <div className={`ui-choices ui-choices-${kind}`} role="radiogroup" aria-label={label}>
      {options.map(({ value: option, title, detail, bad, disabled }) => (
        <label className="ui-choice" key={option} title={bad}>
          <span>{title}</span>{detail && <small data-bad={bad ? true : undefined}>{detail}</small>}
          <input type="radio" name={name} value={option} checked={option === value} disabled={disabled} onChange={() => onChange(option)} onClick={() => { if (option === value) onChange(option); }} />
        </label>
      ))}
    </div>
  );
}

/* Who */

const SEARCHES = { customerName: "name", mobile: "mobile", email: "email", facebookProfile: "facebookProfile" } as const satisfies Partial<Record<keyof OrderDraft, CustomerSearchField>>;
type SearchingField = keyof typeof SEARCHES;
const SHOWN = 5;

const Marked = ({ query, text, phone }: { query: string; text: string; phone?: string }) => markMatches(query, text, shopCountry(), phone).map(({ text: part, found }, index) => found ? <mark key={index}>{part}</mark> : part);
const lastOrder = ({ metrics }: CustomerRow) => metrics?.lastFulfillmentDate && `Last order ${orderDay(metrics.lastFulfillmentDate)}`;

/** Who it is, and why the customer is in the list when the name and number do not show it. */
function FoundCustomer({ customer, query, matched }: { customer: CustomerRow; query: string; matched: Set<CustomerMatchedField> }) {
  const { name, mobile, email, facebookProfile, city, metrics } = customer;
  const last = lastOrder(customer);
  return <>
    <span><strong><Marked query={query} text={name} /></strong> <LevelBadge level={metrics?.level} /> {metrics && <em>{countOrders(metrics.totalOrders)}</em>}</span>{" "}
    <small>{mobile ? <Marked query={query} text={formatPhone(mobile)} phone={mobile} /> : "No phone saved"}{city && `, ${city}`}{last && `. ${last}`}</small>{" "}
    {customer.secondNames?.length ? <small>Also orders: <Marked query={query} text={secondNamesText(customer)} /></small> : null}{" "}
    {matched.has("email") && email && <small>Email: <Marked query={query} text={email} /></small>}{" "}
    {matched.has("facebookProfile") && facebookProfile && <small>Facebook: <Marked query={query} text={facebookProfile} /></small>}
  </>;
}

/** A contact field that also finds saved customers (#1174). Typing shows them, the arrow keys and Enter choose one, and Tab goes on. */
function CustomerSuggestField({ field, label, help, optional, error, value, chosen, canSearch, onType, onPick, ...rest }: {
  field: SearchingField; label: string; help?: string; optional?: boolean; error?: string; value: string; /** Never offered again. */ chosen?: CustomerRow | null; canSearch: boolean; onType: (value: string) => void; onPick: (customer: CustomerRow) => void;
} & Pick<InputHTMLAttributes<HTMLInputElement>, "type" | "placeholder">) {
  const listId = useId();
  const boxRef = useRef<HTMLDivElement>(null);
  /** What somebody typed here. Empty when the list must stay closed. */
  const [typed, setTyped] = useState("");
  /** `customers` is null when that search failed. */
  const [found, setFound] = useState<{ term: string; customers: CustomerRow[] | null; total: number } | null>(null);
  const [tries, setTries] = useState(0);
  const [active, setActive] = useState(-1);
  const term = typed.trim();
  const asks = canSearch && isEnoughToSearch(term);
  useEffect(() => {
    if (!asks) return;
    const controller = new AbortController();
    const timer = window.setTimeout(() => {
      // One more than it shows, because the chosen customer can be among them.
      void adminRequest<{ items: CustomerRow[]; total: number }>(`/api/admin/customers?${new URLSearchParams({ q: term, field: SEARCHES[field], limit: String(SHOWN + 1) })}`, { signal: controller.signal })
        .then(({ items, total }) => ({ term, customers: items, total }), () => ({ term, customers: null, total: 0 }))
        .then((answer) => { if (!controller.signal.aborted) { setFound(answer); setActive(-1); } });
    }, 250);
    return () => { window.clearTimeout(timer); controller.abort(); };
  }, [asks, term, field, tries]);
  const answered = asks && found?.term === term;
  const failed = answered && found.customers === null;
  // Until the answer comes, the customers from before stay while they still match, so the list does not blink.
  const others = (asks && found?.customers || []).filter(({ id }) => id !== chosen?.id);
  const matchOf = (customer: CustomerRow) => matchCustomer(term, customer, shopCountry(), SEARCHES[field]);
  const matches = others.flatMap((customer) => { const match = matchOf(customer); return match ? [{ customer, matched: match.fields }] : []; }).slice(0, SHOWN);
  const more = answered && found.customers ? found.total - (chosen && matchOf(chosen) ? 1 : 0) - matches.length : 0;

  const close = () => { setTyped(""); setActive(-1); };
  /** On a phone the fields below move up when the list closes, so it waits until the press that left this field is over. */
  const closing = useRef<number | undefined>(undefined);
  const closeAfterPress = () => { closing.current = window.setTimeout(close, 200); };
  const pick = (customer: CustomerRow) => { close(); onPick(customer); };
  const change = (text: string) => { window.clearTimeout(closing.current); onType(text); setTyped(text); setActive(-1); };
  const inputInside = () => boxRef.current?.querySelector<HTMLInputElement>('input:not([type="hidden"])');
  const input: InputHTMLAttributes<HTMLInputElement> & { value: string } = {
    autoComplete: "off", value, ...rest,
    ...(canSearch && { role: "combobox", "aria-expanded": matches.length > 0, "aria-controls": listId, "aria-autocomplete": "list", "aria-activedescendant": matches[active] ? `${listId}-${active}` : undefined }),
    onKeyDown: (event) => {
      if (matches.length === 0) return;
      if (event.key === "ArrowDown" || event.key === "ArrowUp") { event.preventDefault(); setActive((active + (event.key === "ArrowDown" ? 1 : matches.length - (active < 0 ? 0 : 1))) % matches.length); }
      // With nobody marked, Enter only closes the list: an order must not be saved by somebody who meant to choose.
      else if (event.key === "Enter") { event.preventDefault(); if (matches[active]) pick(matches[active].customer); else close(); }
      else if (event.key === "Escape") { event.stopPropagation(); close(); }
    },
  };
  return (
    <div ref={boxRef} className="ui-entry-search" onBlur={({ relatedTarget }) => { if (!(relatedTarget instanceof Element && (relatedTarget === inputInside() || relatedTarget.closest(".ui-entry-search-failed")))) closeAfterPress(); }}>
      <AdminField label={label} help={help} optional={optional} error={error}>{(control) => field === "mobile"
        // A name can be typed here too when it searches, so a phone then shows letters.
        ? <PhoneField {...control} {...input} home={shopCountry()} inputMode={canSearch ? "text" : "tel"} onChange={change} />
        : <input {...control} {...input} onChange={(event) => change(event.target.value)} />}</AdminField>
      {/* The field keeps the focus, so a press must not take it. */}
      <div className="ui-entry-found" hidden={matches.length === 0} onMouseDown={(event) => event.preventDefault()}>
        <ul id={listId} role="listbox" aria-label="Saved customers">
          {matches.map(({ customer, matched }, index) => <li key={customer.id} id={`${listId}-${index}`} role="option" aria-selected={index === active} onClick={() => pick(customer)}><FoundCustomer customer={customer} query={term} matched={matched} /></li>)}
        </ul>
        {more > 0 && <p>{more} more. Write more to narrow the search.</p>}
      </div>
      {/* Safari gives a pressed button no focus, so leaving the field would close this before the new search. */}
      <div className={failed ? "ui-entry-search-failed" : undefined} onMouseDown={(event) => event.preventDefault()}>
        <p role="status" className={matches.length > 0 ? "sr-only" : "ui-field-hint"}>{failed ? "Saved customers could not be searched. You can write the customer yourself." : answered && (matches.length > 0 ? `${matches.length + more} saved ${matches.length + more === 1 ? "customer matches" : "customers match"}.` : !chosen && "No saved customer matches.")}</p>
        {failed && <AdminButton kind="quiet" size="small" onClick={() => { setFound(null); setTries(tries + 1); inputInside()?.focus(); }}>Try again</AdminButton>}
      </div>
    </div>
  );
}

export function CustomerFields({ draft, set, errors, phone, title, sources, customer, canSearch = false, withLanguage = true, linkOnly = false, onCustomer, about, children }: FieldsProps & {
  title: string; sources: Array<{ key: string; labelEn: string }>; customer?: CustomerRow | null; canSearch?: boolean; withLanguage?: boolean;
  /** The profile stays as it is, and only empty fields are filled in. */
  linkOnly?: boolean;
  /** A saved customer was chosen from the search in `searched`, or taken off again. */
  onCustomer?: (customer: CustomerRow | null, searched?: SearchingField) => void;
  /** The question about who orders, below the name. */
  about?: ReactNode;
  children?: ReactNode;
}) {
  const [asked, setAsked] = useState(false);
  const isFacebook = draft.orderSource === "FACEBOOK";
  const showsMore = asked || isFacebook || Boolean(draft.email || draft.facebookProfile || errors.email || errors.facebookProfile);
  const search = (field: SearchingField) => ({ field, value: draft[field], error: errors[field], chosen: customer, canSearch, onType: (text: string) => set({ [field]: text }), onPick: (chosen: CustomerRow) => onCustomer?.(chosen, field) });
  const orders = customer?.metrics && countOrders(customer.metrics.totalOrders);
  const known = customer && [linkOnly ? `Linked to ${customer.name}` : "Known customer", orders].filter(Boolean).join(", ");
  return (
    <FormSection title={title} aside={!phone && customer && <>
      <AdminBadge tone="good" icon={<CircleCheck aria-hidden="true" />}>{known}</AdminBadge>
      {onCustomer && <AdminButton kind="quiet" size="small" onClick={() => onCustomer(null)}>Not this customer</AdminButton>}
    </>}>
      <div className="ui-entry-thirds">
        <CustomerSuggestField label="Phone" help={canSearch ? "Type a phone number or a name. A saved customer fills in the rest." : undefined} {...search("mobile")} />
        <CustomerSuggestField label="Name" {...search("customerName")} />
        {phone && customer && <div className="ui-note ui-note-good"><CircleCheck aria-hidden="true" /><p><strong>{customer.name}</strong><br />{[orders, lastOrder(customer), customer.notes].filter(Boolean).join(". ")}</p>{onCustomer && <AdminButton kind="quiet" size="small" onClick={() => onCustomer(null)}>Not this customer</AdminButton>}</div>}
        {phone && about}
        {phone
          ? <div className="ui-field"><span className="ui-field-label">Came in by</span><Choices label="Came in by" kind="words" value={draft.orderSource} options={sources.map(({ key, labelEn }) => ({ value: key, title: labelEn }))} onChange={(orderSource) => set({ orderSource, facebookProfile: draft.facebookProfile })} /></div>
          : <AdminField label="Came in by">{(control) => <AdminSelect {...control} value={draft.orderSource} onChange={(event) => set({ orderSource: event.target.value, facebookProfile: draft.facebookProfile })}>{sources.map(({ key, labelEn }) => <option key={key} value={key}>{labelEn}</option>)}</AdminSelect>}</AdminField>}
      </div>
      {!phone && about}
      {showsMore ? <div className="ui-entry-thirds">
        <CustomerSuggestField label="Email" optional type="email" placeholder="name@example.com" {...search("email")} />
        <CustomerSuggestField label="Facebook name" optional={!isFacebook} {...search("facebookProfile")} />
        {withLanguage && <AdminField label="Order language">{(control) => <AdminSelect {...control} value={draft.locale} onChange={(event) => set({ locale: event.target.value === "en" ? "en" : "fi" })}><option value="fi">Finnish</option><option value="en">English</option></AdminSelect>}</AdminField>}
      </div> : <AdminButton kind="quiet" size="small" className="ui-entry-more" icon={<Plus aria-hidden="true" />} onClick={() => setAsked(true)}>{withLanguage ? "Email, Facebook, language" : "Email, Facebook"}</AdminButton>}
      {linkOnly && customer && <p className="ui-entry-quiet">Only empty fields were filled in. What you wrote from your record stays, and the contact details on the profile do not change.</p>}
      {children}
    </FormSection>
  );
}

/* Which berries */

export function BerryFields({ draft, set, phone, products, days, locked = false }: Omit<FieldsProps, "errors"> & { products: FormProduct[]; /** The litres left on the chosen day; left out for a past order. */ days?: Answer<OrderDay[]>; /** The order must keep its berry. */ locked?: boolean }) {
  const chosen = products.find(({ product }) => product.id === draft.productId);
  const pack = findPackage(products, draft);
  const packages = [...chosen?.packages ?? []].sort((a, b) => a.volumeMl - b.volumeMl);
  const several = canOrderSeveral(pack);
  function choosePackage(product: FormProduct, next: FormProduct["packages"][number] | undefined) {
    set({ productId: product.product.id, packageId: next?.id ?? "", ...(!canOrderSeveral(next) && { quantity: 1 }) });
  }
  const left = (productId: string) => {
    if (!days) return undefined;
    if ("failed" in days) return "";
    // A day outside the week in view has no row.
    const day = days.data.find((row) => row.productId === productId && row.date === draft.fulfillmentDate);
    if (!day) return "";
    // The day refuses a berry that the order cannot change to, whatever is left of it.
    return locked && productId !== draft.productId ? plannedLitres(day.remainingMl, " left") : dayLitres(day, " left");
  };
  return <>
    <Choices label="Berries" kind="berries" value={draft.productId} options={products.map(({ product }) => ({ value: product.id, title: <AdminProductName color={product.color}>{product.nameEn}</AdminProductName>, detail: days === undefined ? !product.active && "Not on sale now" : left(product.id) ?? "…", disabled: locked && product.id !== draft.productId }))} onChange={(id) => { if (id === draft.productId) return set({}); const next = products.find(({ product }) => product.id === id)!; choosePackage(next, next.packages.find(({ volumeMl }) => volumeMl === pack?.volumeMl) ?? next.packages[0]); }} />
    {locked && phone && <p className="ui-entry-quiet">To change the berry, cancel this order and create a new one.</p>}
    <div className="ui-entry-packages">
      <Choices label="Package" kind="packages" value={draft.packageId} options={packages.map((item) => ({ value: item.id, title: item.labelEn, detail: `${orderMoney(item.priceCents)}${item.active ? "" : ", not on sale now"}` }))} onChange={(id) => choosePackage(chosen!, packages.find((item) => item.id === id))} />
      {(!phone || several || draft.quantity > 1) && <Quantity value={draft.quantity} several={several} onChange={(quantity) => set({ quantity })} />}
    </div>
  </>;
}

function Quantity({ value, several, onChange }: { value: number; several: boolean; onChange: (value: number) => void }) {
  const [typed, setTyped] = useState<string | null>(null);
  return (
    <div className="ui-entry-quantity" role="group" aria-label="How many packages">
      <AdminIconButton label="One fewer" icon={<Minus aria-hidden="true" />} disabled={value <= 1} onClick={() => onChange(value - 1)} />
      <input aria-label="How many" inputMode="numeric" autoComplete="off" value={typed ?? value} readOnly={!several} onBlur={() => setTyped(null)} onChange={(event) => {
        const digits = event.target.value.replace(/\D/g, "").slice(0, 3);
        setTyped(digits);
        if (Number(digits) >= 1) onChange(Math.min(100, Number(digits)));
      }} />
      <AdminIconButton label="One more" icon={<Plus aria-hidden="true" />} disabled={!several || value >= 100} onClick={() => onChange(value + 1)} />
      <AdminHelp about="how many" text="Only the 10 litre package can be ordered more than once." />
    </div>
  );
}

/* Which day, and how */

const REFUSED: Record<string, string> = { SOLD_OUT: "Sold out", NO_AVAILABILITY: "Not planned", NOT_AVAILABLE: "Not on sale" };
const plannedLitres = (remainingMl: number | null, after = "") => remainingMl === null ? "Not planned" : remainingMl > 0 ? `${orderLitres(remainingMl)}${after}` : "Full";
/** "105 L", or in a word or two why the day takes no order. */
function dayLitres({ remainingMl, refusal }: OrderDay, after = "") {
  if (!refusal) return remainingMl === null ? "Open" : `${orderLitres(remainingMl)}${after}`;
  if (refusal.code === "CAPACITY_CHANGED" && remainingMl !== null) return plannedLitres(remainingMl, after);
  return REFUSED[refusal.code] ?? (remainingMl === null ? "Not planned" : "Closed");
}
/** "Today" or "Tue 29". */
export const shortDay = (date: string, today: string) => date === today ? "Today" : formatStorefrontDate(date, "en", { weekday: "short", day: "numeric" }).replace(",", "");
/** Also names the month of a day outside the week in view. */
export const summaryDay = (date: string, today: string) => !date ? "Not chosen" : date >= today && date < subtractCalendarDays(today, -7) ? shortDay(date, today) : formatStorefrontDate(date, "en", { weekday: "short", day: "numeric", month: "short", ...(date.slice(0, 4) !== today.slice(0, 4) && { year: "numeric" }) });

/** The date field for a day outside the week in view. Its button stands in the heading; a phone uses `heading`, which goes when the field brings its own label. */
export function useOtherDay(initial = false) {
  const [open, setOpen] = useState(initial);
  const button = !open && <AdminButton kind="quiet" size="small" icon={<CalendarDays aria-hidden="true" />} onClick={() => setOpen(true)}>Other day</AdminButton>;
  return { open, setOpen, button, heading: !open && <div className="ui-entry-heading ui-entry-day"><span className="ui-field-label">Day</span>{button}</div> };
}
type OtherDay = ReturnType<typeof useOtherDay>;

export function DayFields({ draft, set, errors, today, from, onFrom, otherDay, days, hint, onRetry }: Omit<FieldsProps, "phone"> & { otherDay: OtherDay; today: string; /** The first of the seven days in view. */ from: string; onFrom: (date: string) => void; days: Answer<OrderDay[]>; hint?: string; onRetry: () => void }) {
  const dates = Array.from({ length: 7 }, (_, index) => subtractCalendarDays(from, -index));
  const rows = days && "data" in days ? days.data.filter(({ productId }) => productId === draft.productId) : null;
  function chooseDay(date: string) {
    set({ fulfillmentDate: date });
    if (date && !dates.includes(date)) onFrom(date);
  }
  return <>
    {otherDay.open && <div className="ui-entry-other-day">
      <AdminField label="Day" hint={hint} error={errors.fulfillmentDate}>{(control) => <DayInput {...control} value={draft.fulfillmentDate} onDay={chooseDay} />}</AdminField>
      {from !== today && <AdminButton kind="quiet" size="small" onClick={() => { onFrom(today); otherDay.setOpen(false); }}>Back to this week</AdminButton>}
    </div>}
    <Choices label="Day" kind="days" value={draft.fulfillmentDate} options={dates.map((date) => { const day = rows?.find((row) => row.date === date); return { value: date, title: shortDay(date, today), detail: day ? dayLitres(day) : rows ? "Not on sale" : days ? "Not known" : "…", bad: day?.refusal?.message }; })} onChange={chooseDay} />
    {days && "failed" in days && <AdminNote kind="blocking-warning" text="The litres left could not be loaded." action={<AdminButton size="small" onClick={onRetry}>Try again</AdminButton>} />}
  </>;
}

export function MethodChoice({ draft, set, words = ["Pickup", "Delivery"], pickupDisabled = false }: Pick<FieldsProps, "draft" | "set"> & { words?: [string, string]; pickupDisabled?: boolean }) {
  return <AdminSegmented label="Handover" value={draft.fulfillmentMethod} options={[{ value: "PICKUP", label: words[0], icon: <Store aria-hidden="true" />, disabled: pickupDisabled }, { value: "DELIVERY", label: words[1], icon: <Truck aria-hidden="true" /> }]} onChange={(fulfillmentMethod) => set({ fulfillmentMethod, city: draft.city || usualCity(), streetAddress: draft.streetAddress, postalCode: draft.postalCode, deliveryFee: draft.deliveryFee })} />;
}

export function AddressFields({ draft, set, errors, phone, optional = false, fee }: FieldsProps & { optional?: boolean; /** Left out when the fee cannot be seen here at all. */ fee?: { lockedReason?: string; help?: string } }) {
  const lockedId = useId();
  if (draft.fulfillmentMethod !== "DELIVERY") return null;
  const text = (field: "streetAddress" | "postalCode" | "city", label: string, more = {}) => <AdminField label={label} optional={optional && field === "streetAddress"} error={errors[field]}>{(control) => <input {...control} autoComplete="off" value={draft[field]} onChange={(event) => set({ [field]: event.target.value })} {...more} />}</AdminField>;
  return <>
    <div className="ui-entry-address">
      {text("streetAddress", "Street address", { maxLength: 160 })}
      {text("postalCode", "Postcode", hasFiveDigitPostcodes(shopCountry()) ? { inputMode: "numeric", maxLength: 5 } : { maxLength: POSTCODE_MAX_LENGTH })}
      {/* Selected, so that typing replaces the usual city. */}
      {text("city", "City", { maxLength: 100, onFocus: (event: FocusEvent<HTMLInputElement>) => event.target.select() })}
      {fee && <AdminField label={phone ? "Delivery fee €" : "Fee €"} help={phone || fee.lockedReason ? undefined : fee.help} hint={phone && fee.help && !fee.lockedReason ? "Leave it empty if you agree it later." : undefined} error={errors.deliveryFee}>{(control) => <input {...control} inputMode="decimal" autoComplete="off" value={draft.deliveryFee} readOnly={Boolean(fee.lockedReason)} aria-describedby={fee.lockedReason ? lockedId : control["aria-describedby"]} onChange={(event) => set({ deliveryFee: event.target.value })} />}</AdminField>}
    </div>
    {fee?.lockedReason && <p id={lockedId} className="ui-entry-quiet">{fee.lockedReason}</p>}
  </>;
}

/* Does it fit */

/** Whether saving would refuse these berries on this day. */
export const isRefused = (check: Answer<DayCheck>, override = false) => check !== null && "data" in check && (override ? check.data.overrideRefusal : check.data.refusal) !== null;

/** Never says that the order fits before the server has said so (#920). */
export function StockNote({ check, day, volumeMl, override, onOverride, onRetry }: { check: Answer<DayCheck>; day: string; volumeMl: number; override?: boolean; /** Offered to staff who may take a closed day (#712). */ onOverride?: (override: boolean) => void; onRetry: () => void }) {
  if (!day) return <StockLine tone="new" text="Choose a day." />;
  if (!check) return <StockLine tone="new" text="Checking this day…" />;
  if ("failed" in check) return <AdminNote kind="blocking-warning" text="This day could not be checked. You can still save: it is checked again then." action={<AdminButton size="small" onClick={onRetry}>Check again</AdminButton>} />;
  const { refusal, overrideRefusal, remainingMl } = check.data;
  const refused = override ? overrideRefusal : refusal;
  const takesException = onOverride && refusal && !overrideRefusal;
  return <>
    {refused
      ? <StockLine tone="blocked" text={refused.code === "CAPACITY_CHANGED" && remainingMl !== null && remainingMl > 0 ? `Only ${orderLitres(remainingMl)} left that day. Choose another day or fewer litres.` : `${refused.message.replace(/\.$/, "")}.`} />
      : refusal ? <StockLine tone="needs" text={`This order is an exception: ${refusal.message.replace(/\.$/, "")}.`} />
        : <StockLine tone="good" text={remainingMl === null ? "The day can take this order." : `${orderLitres(Math.max(0, remainingMl - volumeMl))} left after this order`} />}
    {(takesException || override) && onOverride && <label className="ui-entry-check"><input type="checkbox" checked={Boolean(override)} onChange={(event) => onOverride(event.target.checked)} />Take this order anyway</label>}
  </>;
}
function StockLine({ tone, text }: { tone: "good" | "blocked" | "needs" | "new"; text: string }) {
  const Icon = tone === "good" ? CircleCheck : tone === "new" ? Info : CircleAlert;
  return <div className={`ui-note ui-note-${tone}`} role="status"><Icon aria-hidden="true" /><p>{text}</p></div>;
}

/* The summary */

export type SummaryRow = { label: string; value: ReactNode; /** What a change replaces. */ old?: string };
export function SummaryRows({ rows }: { rows: SummaryRow[] }) {
  return <dl className="ui-entry-rows">{rows.map(({ label, value, old }) => <div key={label}><dt>{label}</dt><dd>{old !== undefined && <><s><span className="sr-only">Before: </span>{old}</s>{" "}</>}<strong>{value}</strong></dd></div>)}</dl>;
}

export function MoneyRows({ rows, total, onChangePrice }: { rows: Array<{ label: string; value: string }>; total: string; onChangePrice?: () => void }) {
  return <>
    <dl className="ui-entry-rows ui-entry-money">{rows.map(({ label, value }) => <div key={label}><dt>{label}</dt><dd>{value}</dd></div>)}<div className="ui-entry-total"><dt>Total</dt><dd><strong>{total}</strong></dd></div></dl>
    {onChangePrice && <AdminButton kind="quiet" size="small" className="ui-entry-more" icon={<Pencil aria-hidden="true" />} onClick={onChangePrice}>Change price</AdminButton>}
  </>;
}
