"use client";

import { useEffect, useId, useRef, useState, type FocusEvent, type FormEvent, type InputHTMLAttributes, type ReactNode } from "react";
import { CalendarDays, ChevronLeft, CircleAlert, CircleCheck, Info, Minus, Pencil, Plus, Store, Truck } from "lucide-react";
import { useRouter } from "next/navigation";
import { isCustomerLinkEligible } from "@/domain/customer-link-eligibility";
import { formatPhone } from "@/domain/phone-number";
import { hasFiveDigitPostcodes, POSTCODE_MAX_LENGTH } from "@/domain/postcode";
import { formatStorefrontDate, subtractCalendarDays } from "@/lib/format";
import { PhoneField } from "../../../phone-field";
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
import { orderLitres, orderMoney } from "../list/order-presentation";
import { canOrderSeveral, findPackage, type FormProduct, type OrderDraft, type OrderFieldErrors, type SetDraft } from "./order-form-model";
import type { Answer, DayCheck, OrderDay } from "./use-order-stock";
import "./order-form.css";

type FieldsProps = { draft: OrderDraft; set: SetDraft; errors: OrderFieldErrors; phone: boolean };

/* The page */

export type FormBanner = { title: string; text: string; action?: ReactNode; /** Changes with every attempt, so a repeated message shows itself again. */ attempt: number };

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

/** A field that also finds a saved customer. Typing shows the matches; the arrow keys and Enter choose one. */
function CustomerSearchField({ label, help, error, isPhone = false, value, canSearch, onType, onPick }: { label: string; help?: string; error?: string; isPhone?: boolean; value: string; canSearch: boolean; onType: (value: string) => void; onPick: (customer: CustomerRow) => void }) {
  const listId = useId();
  /** What somebody typed here. Empty when the list must stay closed. */
  const [typed, setTyped] = useState("");
  const [found, setFound] = useState<{ term: string; customers: CustomerRow[] | null } | null>(null);
  const [active, setActive] = useState(-1);
  const term = typed.trim();
  const asks = canSearch && term.length >= 3;
  useEffect(() => {
    if (!asks) return;
    const controller = new AbortController();
    const timer = window.setTimeout(() => {
      void adminRequest<{ items: CustomerRow[] }>(`/api/admin/customers?${new URLSearchParams({ q: term, limit: "5" })}`, { signal: controller.signal })
        .then(({ items }) => items.filter(isCustomerLinkEligible), () => null)
        .then((customers) => { if (!controller.signal.aborted) { setFound({ term, customers }); setActive(-1); } });
    }, 250);
    return () => { window.clearTimeout(timer); controller.abort(); };
  }, [asks, term]);
  const answer = asks && found?.term === term ? found : null;
  const matches = answer?.customers ?? [];
  const pick = (customer: CustomerRow) => { setTyped(""); onPick(customer); };
  const change = (text: string) => { onType(text); setTyped(text); };
  const input: InputHTMLAttributes<HTMLInputElement> & { value: string } = {
    autoComplete: "off", value,
    ...(canSearch && { role: "combobox", "aria-expanded": matches.length > 0, "aria-controls": listId, "aria-autocomplete": "list", "aria-activedescendant": active >= 0 && matches[active] ? `${listId}-${active}` : undefined }),
    onBlur: () => setTyped(""),
    onKeyDown: (event) => {
      if (matches.length === 0) return;
      if (event.key === "ArrowDown" || event.key === "ArrowUp") { event.preventDefault(); setActive((active + (event.key === "ArrowDown" ? 1 : matches.length - (active < 0 ? 0 : 1))) % matches.length); }
      else if (event.key === "Enter" && matches[active]) { event.preventDefault(); pick(matches[active]); }
      else if (event.key === "Escape") { event.stopPropagation(); setTyped(""); }
    },
  };
  return (
    <div className="ui-entry-search">
      <AdminField label={label} help={help} error={error}>{(control) => isPhone
        // A name can be typed here too when it searches, so a phone then shows letters.
        ? <PhoneField {...control} {...input} home={shopCountry()} inputMode={canSearch ? "text" : "tel"} onChange={change} />
        : <input {...control} {...input} onChange={(event) => change(event.target.value)} />}</AdminField>
      <ul id={listId} role="listbox" aria-label="Saved customers" hidden={matches.length === 0}>
        {matches.map((customer, index) => (
          // The field keeps the focus, so a click must not take it.
          <li key={customer.id} id={`${listId}-${index}`} role="option" aria-selected={index === active} onMouseDown={(event) => event.preventDefault()} onClick={() => pick(customer)}>
            <strong>{customer.name}</strong><small>{[customer.mobile ? formatPhone(customer.mobile) : customer.email ?? customer.facebookProfile, customer.city].filter(Boolean).join(", ")}</small>
          </li>
        ))}
      </ul>
      <p role="status" className="ui-field-hint">{answer && (answer.customers === null ? "Saved customers could not be searched." : matches.length === 0 && "No saved customer matches.")}</p>
    </div>
  );
}

const orderCount = (customer: CustomerRow) => customer.metrics && `${customer.metrics.totalOrders} ${customer.metrics.totalOrders === 1 ? "order" : "orders"}`;

export function CustomerFields({ draft, set, errors, phone, title, sources, customer, canSearch = false, withLanguage = true, onCustomer, children }: FieldsProps & {
  title: string; sources: Array<{ key: string; labelEn: string }>; customer?: CustomerRow | null; canSearch?: boolean; withLanguage?: boolean;
  /** A saved customer was chosen, or taken off again. */
  onCustomer?: (customer: CustomerRow | null) => void;
  children?: ReactNode;
}) {
  const [asked, setAsked] = useState(false);
  const isFacebook = draft.orderSource === "FACEBOOK";
  const showsMore = asked || isFacebook || Boolean(draft.email || draft.facebookProfile || errors.email || errors.facebookProfile);
  const search = { canSearch, onPick: (chosen: CustomerRow) => onCustomer?.(chosen) };
  const known = customer && <>Known customer{orderCount(customer) && `, ${orderCount(customer)}`}</>;
  return (
    <FormSection title={title} aside={!phone && customer && <>
      <AdminBadge tone="good" icon={<CircleCheck aria-hidden="true" />}>{known}</AdminBadge>
      {onCustomer && <AdminButton kind="quiet" size="small" onClick={() => onCustomer(null)}>Not this customer</AdminButton>}
    </>}>
      <div className="ui-entry-thirds">
        <CustomerSearchField label="Phone" isPhone help={canSearch ? "Type a phone number or a name. A saved customer fills in the rest." : undefined} value={draft.mobile} error={errors.mobile} onType={(mobile) => set({ mobile })} {...search} />
        <CustomerSearchField label="Name" value={draft.customerName} error={errors.customerName} onType={(customerName) => set({ customerName })} {...search} />
        {phone && customer && <div className="ui-note ui-note-good"><CircleCheck aria-hidden="true" /><p><strong>{customer.name}</strong><br />{[orderCount(customer), customer.notes].filter(Boolean).join(". ")}</p>{onCustomer && <AdminButton kind="quiet" size="small" onClick={() => onCustomer(null)}>Not this customer</AdminButton>}</div>}
        {phone
          ? <div className="ui-field"><span className="ui-field-label">Came in by</span><Choices label="Came in by" kind="words" value={draft.orderSource} options={sources.map(({ key, labelEn }) => ({ value: key, title: labelEn }))} onChange={(orderSource) => set({ orderSource, facebookProfile: draft.facebookProfile })} /></div>
          : <AdminField label="Came in by">{(control) => <AdminSelect {...control} value={draft.orderSource} onChange={(event) => set({ orderSource: event.target.value, facebookProfile: draft.facebookProfile })}>{sources.map(({ key, labelEn }) => <option key={key} value={key}>{labelEn}</option>)}</AdminSelect>}</AdminField>}
      </div>
      {showsMore ? <div className="ui-entry-thirds">
        <AdminField label="Email" optional error={errors.email}>{(control) => <input {...control} type="email" autoComplete="off" value={draft.email} placeholder="name@example.com" onChange={(event) => set({ email: event.target.value })} />}</AdminField>
        <AdminField label="Facebook name" optional={!isFacebook} error={errors.facebookProfile}>{(control) => <input {...control} autoComplete="off" value={draft.facebookProfile} onChange={(event) => set({ facebookProfile: event.target.value })} />}</AdminField>
        {withLanguage && <AdminField label="Order language">{(control) => <AdminSelect {...control} value={draft.locale} onChange={(event) => set({ locale: event.target.value === "en" ? "en" : "fi" })}><option value="fi">Finnish</option><option value="en">English</option></AdminSelect>}</AdminField>}
      </div> : <AdminButton kind="quiet" size="small" className="ui-entry-more" icon={<Plus aria-hidden="true" />} onClick={() => setAsked(true)}>{withLanguage ? "Email, Facebook, language" : "Email, Facebook"}</AdminButton>}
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
