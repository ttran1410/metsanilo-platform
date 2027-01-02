"use client";

import { useEffect, useRef, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { normalizeEmail, normalizeMobile } from "@/domain/order-input";
import { isClosedOrderStatus, type OrderStatus } from "@/domain/order-transitions";
import { formatPhone } from "@/domain/phone-number";
import { adminRequest } from "@/app/admin/shared/admin-response";
import { shopCountry } from "@/app/admin/shared/shop-location";
import { formatStorefrontDate, subtractCalendarDays } from "@/lib/format";
import type { CustomerRow } from "../../../customers/types/customer-row";
import { AdminDialog } from "../../../presentation";
import { AdminButton } from "../../../ui/admin-controls";
import { AdminHeading } from "../../../ui/admin-header-actions";
import { usePhone } from "../../../ui/admin-list";
import { AdminNote } from "../../../ui/admin-messages";
import { canChangeDeliveryFee, DELIVERY_FEE_LOCKED_REASON, mustKeepDeliveryFee, pickupLockedReason } from "../../detail/order-detail-capabilities";
import { euroText, parseEuros } from "../../detail/order-facts";
import { AgreedPriceDialog, PriceQuestion, useAgreedPrice } from "../../form/agreed-price";
import { canOrderSeveral, contactErrors, deliveryErrors, findPackage, isChangedPackage, itemKey, packagesText, savedMobile, saveOrderForm, useOrderDraft, useOrderSources, type FormProduct, type OrderDraft, type OrderFieldErrors, type Shown } from "../../form/order-form-model";
import { CustomerAbout } from "../../form/customer-question";
import { AddressFields, BerryFields, CustomerFields, DayFields, FormSection, isRefused, MethodChoice, MoneyRows, OrderFormPage, StockNote, summaryDay, SummaryRows, useOtherDay, withChange, type FormBanner, type SummaryRow } from "../../form/order-form-parts";
import { firstName } from "../../form/question-box";
import { useOrderCustomer } from "../../form/use-order-customer";
import { useOrderStock } from "../../form/use-order-stock";
import { orderMoney, OrderStatusBadge } from "../../list/order-presentation";

/** Where a move may go; the server enforces the same rule (#483, #760). */
export type OrderMoveScope = { kind: "WINDOW"; nameFi: string; startDate: string; endDate: string } | { kind: "LEGACY" } | null;

export type Order = {
  id: string; publicReference: string; status: OrderStatus; version: number; customerId: string | null; locale: "fi" | "en";
  productId: string; packageId: string; quantity: number; volumeMl: number; fulfillmentDate: string; fulfillmentMethod: "PICKUP" | "DELIVERY";
  orderSource: string; facebookProfile: string | null; customerName: string; mobile: string | null; email: string | null;
  streetAddress: string | null; postalCode: string | null; city: string | null; itemSubtotalCents: number; deliveryFeeCents: number | null; historicalEntry?: boolean;
};

// Orders from before the settings have older names.
const sourceKey = (source: string) => source === "MANUAL" ? "PHONE" : source === "FACEBOOK_MESSAGE" ? "FACEBOOK" : source;

function draftOf(order: Order): OrderDraft {
  const { productId, packageId, quantity, fulfillmentDate, fulfillmentMethod, customerName, locale } = order;
  return {
    productId, packageId, quantity, fulfillmentDate, fulfillmentMethod, customerName, locale, orderSource: sourceKey(order.orderSource),
    mobile: order.mobile ?? "", email: order.email ?? "", facebookProfile: order.facebookProfile ?? "", streetAddress: order.streetAddress ?? "", postalCode: order.postalCode ?? "", city: order.city ?? "",
    // A pickup order's 0 is not a delivery fee, so switching to delivery starts with an open fee.
    deliveryFee: fulfillmentMethod === "PICKUP" || order.deliveryFeeCents === null ? "" : euroText(order.deliveryFeeCents),
  };
}

const stepOf = (errors: OrderFieldErrors) => errors.customerName || errors.mobile || errors.email || errors.facebookProfile ? 0 : errors.fulfillmentDate ? 1 : 2;

export function OrderEditForm({ initial, products, hasRecordedPayment = false, heldCents = 0, canOverrideDeliveryFee = false, canChangeItemPrice = false, canReadCustomers = false, canSaveProfile = false, moveScope = null, shopToday: today, onLoadLatest, onPackagesChanged }: {
  initial: Order;
  products: FormProduct[];
  hasRecordedPayment?: boolean;
  /** What the customer has paid and not got back. Unknown without payment access. */
  heldCents?: number;
  canOverrideDeliveryFee?: boolean;
  /** Without `orders.pricing` the agreed price can only stay as it is or return to the catalog price (#603). */
  canChangeItemPrice?: boolean;
  canReadCustomers?: boolean;
  canSaveProfile?: boolean;
  moveScope?: OrderMoveScope;
  /** From the shop's timezone, not the browser clock (#688). */
  shopToday: string;
  /** Replaces this form with the saved order; rejects when it did not load. */
  onLoadLatest?: () => Promise<void>;
  /** Loads the berries and prices again and keeps what was typed (#1367). */
  onPackagesChanged?: () => void;
}) {
  const router = useRouter();
  const phone = usePhone();
  const returnTo = useSearchParams().get("from");
  const orderHref = `/admin/orders/${initial.id}`;
  const backHref = returnTo?.startsWith("/admin/") ? returnTo : orderHref;
  const closed = isClosedOrderStatus(initial.status);
  const [start] = useState(() => draftOf(initial));
  const { draft, set, errors, setErrors } = useOrderDraft(start);
  const [savedCustomer, setSavedCustomer] = useState<CustomerRow | null>(null);
  const who = useOrderCustomer(draft, set, { past: initial.historicalEntry, canRead: canReadCustomers, order: { id: initial.id, customerId: initial.customerId, customer: savedCustomer, draft: start } });
  const { customer } = who;
  // An edit often has nothing to do with the profile, so it is saved there only when somebody asks.
  const [profileToSave, setProfileToSave] = useState<string | null>(null);
  const inThisWeek = initial.fulfillmentDate >= today && initial.fulfillmentDate < subtractCalendarDays(today, -7);
  const [from, setFrom] = useState(inThisWeek ? today : initial.fulfillmentDate);
  const otherDay = useOtherDay(!inThisWeek);
  const [step, setStep] = useState(0);
  const [pricing, setPricing] = useState(false);
  const [banner, setBanner] = useState<FormBanner | null>(null);
  const [stale, setStale] = useState(false);
  const [loading, setLoading] = useState(false);
  const [loadFailed, setLoadFailed] = useState(false);
  const [saving, setSaving] = useState(false);
  const running = useRef(false);
  const sources = useOrderSources(start.orderSource);
  const { days, check, reload } = useOrderStock(draft, from, { orderId: initial.id, enabled: !closed });

  const { customerId } = initial;
  useEffect(() => {
    if (!canReadCustomers || !customerId) return;
    let current = true;
    // Without the profile the form still works; it then cannot save to it.
    adminRequest<{ customer: CustomerRow; metrics: CustomerRow["metrics"] }>(`/api/admin/customers/${encodeURIComponent(customerId)}`, { cache: "no-store" }).then(
      (profile) => { if (current && profile?.customer) setSavedCustomer({ ...profile.customer, metrics: profile.metrics }); }, () => undefined);
    return () => { current = false; };
  }, [canReadCustomers, customerId]);

  const changed = (field: keyof OrderDraft) => typeof draft[field] === "string" ? String(draft[field]).trim() !== String(start[field]).trim() : draft[field] !== start[field];
  const sold = { cents: initial.itemSubtotalCents, item: itemKey(start) };
  const itemChanged = itemKey(draft) !== sold.item;
  const placeChanged = itemChanged || changed("fulfillmentDate");
  const pack = findPackage(products, draft);
  // The berries it was sold with keep the normal price of when the form opened, so new prices never reprice them (#713).
  const [normalAtOpen] = useState(() => pack ? pack.priceCents * draft.quantity : sold.cents);
  const price = useAgreedPrice(itemKey(draft), !itemChanged ? normalAtOpen : pack ? pack.priceCents * draft.quantity : sold.cents, sold);
  const priceChanged = itemChanged ? price.isAgreed : price.cents !== sold.cents;
  // Unchanged berries keep the litres they were sold with, whatever the catalog says now (#713).
  const volumeMl = itemChanged ? (pack?.volumeMl ?? 0) * draft.quantity : initial.volumeMl;
  const delivery = draft.fulfillmentMethod === "DELIVERY";
  const feeCents = delivery ? parseEuros(draft.deliveryFee) : 0;
  const total = feeCents === null ? "Fee missing" : orderMoney(price.cents + feeCents);
  /** What the customer then has paid too much (#600). */
  const toReturnCents = closed || feeCents === null ? 0 : Math.max(0, heldCents - price.cents - feeCents);
  const feeEditable = !closed && canChangeDeliveryFee(initial, hasRecordedPayment, canOverrideDeliveryFee);
  const pickupLocked = closed ? null : pickupLockedReason(initial, hasRecordedPayment, canOverrideDeliveryFee);

  const productName = (id: string) => products.find(({ product }) => product.id === id)?.product.nameEn ?? "";
  const sourceName = (key: string) => sources.find((source) => source.key === key)?.labelEn ?? key;
  const address = (values: OrderDraft) => [values.streetAddress, [values.postalCode, values.city].filter(Boolean).join(" ")].filter((part) => part.trim()).join(", ");
  /** The server keeps no address on a pickup (#1282). */
  const losesAddress = changed("fulfillmentMethod") && !delivery && address(start) !== "";
  const fee = (values: OrderDraft) => values.fulfillmentMethod === "PICKUP" ? "None" : values.deliveryFee.trim() ? `${values.deliveryFee.trim()} €` : "Not set";
  const compare = (label: string, differs: boolean, say: (values: OrderDraft) => string): SummaryRow[] => differs ? [{ label, old: say(start) || "Empty", value: say(draft) || "Empty" }] : [];
  /** Old and new of everything that will be saved. */
  const changes: SummaryRow[] = [
    ...(who.movesTo === undefined ? [] : [{ label: "Customer", old: savedCustomer?.name, value: customer?.name ?? "Somebody else" }]),
    ...compare("Name", changed("customerName"), (values) => values.customerName),
    ...compare("Phone", changed("mobile"), ({ mobile }) => formatPhone(savedMobile(mobile) ?? mobile)),
    ...compare("Email", changed("email"), (values) => values.email),
    ...compare("Facebook", changed("facebookProfile"), (values) => values.facebookProfile),
    ...compare("Came in by", changed("orderSource"), (values) => sourceName(values.orderSource)),
    ...compare("Language", changed("locale"), (values) => values.locale === "fi" ? "Finnish" : "English"),
    ...compare("Berry", changed("productId"), (values) => productName(values.productId)),
    ...(changed("packageId") || changed("quantity") ? [{ label: "Package", old: packagesText(initial.quantity, initial.volumeMl / initial.quantity), value: packagesText(draft.quantity, volumeMl / draft.quantity) }] : []),
    ...compare("Day", changed("fulfillmentDate"), (values) => summaryDay(values.fulfillmentDate, today)),
    ...compare("Handover", changed("fulfillmentMethod"), (values) => values.fulfillmentMethod === "PICKUP" ? "Pickup" : "Delivery"),
    ...compare("Address", losesAddress || (delivery && (["streetAddress", "postalCode", "city"] as const).some(changed)), (values) => losesAddress && values === draft ? "None" : address(values)),
    ...compare("Delivery fee", fee(start) !== fee(draft), fee),
    ...(price.cents !== sold.cents ? [{ label: "Price", old: orderMoney(sold.cents), value: orderMoney(price.cents) }] : []),
  ];
  const savesProfile = canSaveProfile && customer !== null && profileToSave === customer.id;
  const cannotSave = (placeChanged && isRefused(check)) || price.undecided || !draft.fulfillmentDate;

  const say = (title: string, text: string, action?: FormBanner["action"], forQuestion = false, refused?: Shown) => setBanner((old) => ({ title, text, action, attempt: (old?.attempt ?? 0) + 1, forQuestion, refused }));
  const shown: Shown = { item: itemKey(draft), cents: price.cents, volumeMl };
  if (banner?.forQuestion && !who.question) setBanner(null);
  /** The question stands in the first step, and the focus goes there. */
  function askFirst(title: string) {
    if (phone) setStep(0);
    say(title, "Answer the question about the customer first.", undefined, true);
  }
  function refuse(wrong: OrderFieldErrors) {
    const count = Object.keys(wrong).length;
    setErrors(wrong);
    if (phone) setStep(closed ? 0 : stepOf(wrong));
    say("Not saved.", `Fix ${count} ${count === 1 ? "field" : "fields"}.`);
  }
  /** Only a changed field can be wrong, so an old order without a phone number stays editable. */
  function contactProblems() {
    const wrong = contactErrors(draft);
    if (!(changed("mobile") || (!draft.mobile.trim() && (changed("email") || changed("facebookProfile"))))) delete wrong.mobile;
    if (!changed("email")) delete wrong.email;
    if (!changed("facebookProfile") && !changed("orderSource")) delete wrong.facebookProfile;
    if (!changed("customerName")) delete wrong.customerName;
    return wrong;
  }

  function body() {
    const only = <Value,>(field: keyof OrderDraft, value: Value) => changed(field) ? { [field]: value } : {};
    const text = (value: string) => value.trim() || null;
    // The phone is read only when it changed: reading a wrong number that was saved before the rule throws (#1157).
    return {
      expectedVersion: initial.version,
      ...(who.movesTo !== undefined && { customerId: who.movesTo }), ...(who.answers.length > 0 && { customerAnswers: who.answers }),
      ...only("customerName", draft.customerName.trim()), ...(changed("mobile") && { mobile: normalizeMobile(draft.mobile, shopCountry()) }), ...only("email", normalizeEmail(draft.email)),
      ...only("facebookProfile", text(draft.facebookProfile)), ...only("orderSource", draft.orderSource), ...only("locale", draft.locale),
      ...only("productId", draft.productId), ...only("packageId", draft.packageId), ...only("quantity", draft.quantity), ...only("fulfillmentDate", draft.fulfillmentDate), ...only("fulfillmentMethod", draft.fulfillmentMethod),
      ...(delivery && { ...only("streetAddress", text(draft.streetAddress)), ...only("postalCode", text(draft.postalCode)), ...only("city", text(draft.city)) }),
      ...(delivery && !closed && (changed("deliveryFee") || changed("fulfillmentMethod")) && { deliveryFeeCents: feeCents }),
      ...(priceChanged && { agreedItemSubtotalCents: price.cents, ...(price.isAgreed && { adjustmentReason: price.reason }) }),
      ...(itemChanged && pack && { shownVolumeMl: volumeMl, ...(!priceChanged && { shownSubtotalCents: price.cents }) }),
      ...(savesProfile && { profileSaveIntent: "SAVE", expectedCustomerVersion: customer.version }),
    };
  }

  async function save() {
    if (running.current || cannotSave || (changes.length === 0 && !savesProfile)) return;
    const wrong = { ...contactProblems(), ...(!closed || address(start) !== address(draft) ? deliveryErrors(draft, { whole: savesProfile, fee: !closed && mustKeepDeliveryFee(initial), savedPostcode: start.postalCode }) : {}) };
    if (Object.keys(wrong).length > 0) return refuse(wrong);
    if (who.question) return askFirst("Not saved.");
    running.current = true;
    setSaving(true);
    setBanner(null);
    const result = await saveOrderForm<unknown>(`/api/admin/orders/${initial.id}`, "PATCH", body());
    running.current = false;
    setSaving(false);
    if ("failure" in result) {
      const { failure } = result;
      const newest = <AdminButton size="small" onClick={() => setStale(true)}>Load newest version</AdminButton>;
      if (failure.code === "STALE_VERSION") { setLoadFailed(false); setStale(true); return say("Not saved.", "The order or the customer's profile changed while you were editing.", newest); }
      // The version says whether the first try was saved, so it is never saved twice, but trying again would not tell.
      if (failure.unknown) return say("The connection failed, so we do not know if the change was saved.", "Load the newest version to see.", newest);
      if (Object.keys(failure.fields).length > 0) return refuse(failure.fields);
      if (failure.question && who.show(failure.question)) return askFirst("Not saved.");
      reload();
      if (isChangedPackage(failure.code)) {
        onPackagesChanged?.();
        return say("Not saved.", "", undefined, false, shown);
      }
      return say("Not saved.", failure.text);
    }
    router.replace(`${backHref}${backHref.includes("?") ? "&" : "?"}updated=1`);
    router.refresh();
  }

  async function loadLatest() {
    setLoading(true);
    setLoadFailed(false);
    try { await onLoadLatest?.(); }
    catch { setLoading(false); setLoadFailed(true); }
  }

  const closedNote = closed && <AdminNote kind="information" id={`order-closed-${initial.id}`} text="This order has ended. You can change the contact details and how it came in; the berries, the day and the price stay." />;
  const customerFields = <CustomerFields draft={draft} set={set} errors={errors} phone={phone} title={phone ? "Who is it for?" : "Customer"} sources={sources} customer={customer} canSearch={canReadCustomers} onCustomer={who.choose} keepsCustomer about={<CustomerAbout who={who} draft={draft} set={set} phone={phone} canChangeCustomers={canSaveProfile} />} />;
  const locked = moveScope?.kind === "WINDOW";
  const dayHint = moveScope?.kind === "WINDOW" ? `This order can move between ${formatStorefrontDate(moveScope.startDate, "en", { day: "numeric", month: "short" })} and ${formatStorefrontDate(moveScope.endDate, "en", { day: "numeric", month: "short" })}.`
    : moveScope?.kind === "LEGACY" ? "This order is from before seasons. It can move only to a day that has its own litres." : undefined;
  const berries = <BerryFields draft={draft} set={set} phone={phone} products={products} days={days} locked={locked} />;
  const dayFields = <DayFields draft={draft} set={set} errors={errors} today={today} from={from} onFrom={setFrom} otherDay={otherDay} days={days} hint={dayHint} onRetry={reload} />;
  const method = <MethodChoice draft={draft} set={set} pickupDisabled={pickupLocked !== null} />;
  const methodNote = pickupLocked && <p className="ui-entry-quiet">{pickupLocked}</p>;
  const addressFields = <AddressFields draft={draft} set={set} errors={errors} phone={phone} fee={closed ? undefined : { lockedReason: feeEditable ? undefined : DELIVERY_FEE_LOCKED_REASON, help: mustKeepDeliveryFee(initial) ? undefined : "Leave empty if you agree the fee later. The order cannot leave before it is set." }} />;
  const stockNote = placeChanged && <StockNote check={check} day={draft.fulfillmentDate} volumeMl={volumeMl} onRetry={reload} />;
  const question = <PriceQuestion price={price} canChangePrice={canChangeItemPrice} onKeep={() => setPricing(true)} />;

  const summary = <>
    <h2>{changes.length > 0 ? "What changes" : "Nothing changed yet"}</h2>
    {changes.length > 0 && <SummaryRows rows={changes} />}
    {!phone && stockNote}
    <MoneyRows rows={[{ label: "Berries", value: orderMoney(price.cents) }, ...(delivery ? [{ label: "Delivery", value: feeCents === null ? "Not set" : orderMoney(feeCents) }] : [])]} total={total} onChangePrice={canChangeItemPrice && !closed ? () => setPricing(true) : undefined} />
    {toReturnCents > 0 && <AdminNote kind="blocking-warning" text={`${firstName(initial.customerName)} has paid ${orderMoney(heldCents)}. Return ${orderMoney(toReturnCents)}${changes.length > 0 ? " after you save" : ""}.`} />}
    {!phone && question}
    {canSaveProfile && customer && <label className="ui-entry-check"><input type="checkbox" checked={savesProfile} onChange={(event) => setProfileToSave(event.target.checked ? customer.id : null)} />Save to customer profile</label>}
  </>;

  async function goTo(next: number) {
    const wrong = next === 1 ? contactProblems() : {};
    if (Object.keys(wrong).length > 0) return refuse(wrong);
    if (next === 1 && await who.askNow()) return askFirst("Check the customer.");
    setBanner(null);
    setStep(next);
  }
  const addressOnly = delivery ? [<FormSection key="address" title="Address">{addressFields}</FormSection>] : [];
  return (
    <OrderFormPage
      phone={phone} label={`Edit ${initial.publicReference}`} banner={withChange(banner, shown, canOrderSeveral(pack))} unsaved={changes.length > 0 || savesProfile} step={step} onStep={(next) => void goTo(next)} cancelHref={backHref} cancelLabel="Discard" onSubmit={() => void save()} total={total} nextDisabled={step === 1 && cannotSave}
      mainButton={<AdminButton key="save" type="submit" kind="main" disabled={cannotSave || (changes.length === 0 && !savesProfile)} saving={saving}>Save changes</AdminButton>}
      sections={closed ? phone ? [<div key="who" className="ui-entry-section">{closedNote}{customerFields}{addressOnly}</div>] : [<>{closedNote && <div className="ui-entry-section">{closedNote}</div>}{customerFields}</>, ...addressOnly] : phone ? [
        customerFields,
        <FormSection key="what" title="Which berries, which day?">{berries}{question}{otherDay.heading}{dayFields}{stockNote}</FormSection>,
        <FormSection key="how" title="How do they get it?">{method}{methodNote}{addressFields}</FormSection>,
      ] : [
        customerFields,
        <FormSection key="what" title="Berries" help={locked ? "This order belongs to the harvest it was sold from. To change the berry, cancel it and create a new order." : undefined}>{berries}</FormSection>,
        <FormSection key="how" title="Handover" aside={<>{otherDay.button}{method}</>}>{methodNote}{dayFields}{addressFields}</FormSection>,
      ]}
      summary={phone ? <section className="ui-entry-box">{summary}</section> : summary}
    >
      <AdminHeading><span>Edit <span className="ui-order-number">{initial.publicReference}</span></span>{!phone && <OrderStatusBadge status={initial.status} />}</AdminHeading>
      {pricing && <AgreedPriceDialog price={price} onClose={() => setPricing(false)} />}
      {stale && <AdminDialog title="This order changed while you were editing" description="Your changes are not saved." busy={loading} cancelLabel={null} onClose={() => setStale(false)} onSubmit={() => void loadLatest()} actions={<>
        <AdminButton kind="quiet" disabled={loading} onClick={() => router.replace(backHref)}>Leave without saving</AdminButton>
        <AdminButton type="submit" kind="main" disabled={loading}>Load newest version</AdminButton>
      </>}>
        {loadFailed && <AdminNote kind="blocking-error" title="The newest version did not load." text="Your changes are still here. Check your connection and try again." />}
        {changes.length > 0 && <div className="ui-entry-dialog"><h3>Your changes</h3><SummaryRows rows={changes.map(({ label, value }) => ({ label, value }))} /></div>}
        <p>Load the newest version, check it, then make your changes again.</p>
      </AdminDialog>}
    </OrderFormPage>
  );
}
