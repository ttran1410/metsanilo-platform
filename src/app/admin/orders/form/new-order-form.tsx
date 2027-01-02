"use client";

import { useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { History } from "lucide-react";
import { nameFits } from "@/domain/customer-search";
import type { OrderStart } from "@/domain/inbox/order-start";
import { newOrderReply, type MessageOrder } from "@/domain/order-message";
import { readInboxDraft, saveInboxDraft } from "@/lib/browser-storage";
import type { CustomerRow } from "../../customers/types/customer-row";
import { shownName } from "../../inbox/inbox-presentation";
import { conversationHref } from "../../inbox/url-state";
import { AdminButton, AdminButtonLink } from "../../ui/admin-controls";
import { AdminHeaderActions } from "../../ui/admin-header-actions";
import { usePhone } from "../../ui/admin-list";
import { AdminNote, showAdminToast } from "../../ui/admin-messages";
import { parseEuros } from "../detail/order-facts";
import { orderDay, orderMoney } from "../list/order-presentation";
import { AgreedPriceDialog, PriceQuestion, useAgreedPrice } from "./agreed-price";
import { canOrderSeveral, contactErrors, contactValues, customerValues, deliveryErrors, deliveryValues, emptyDraft, findPackage, firstOrderable, itemKey, packagesText, saveOrderForm, useOrderDraft, useOrderSources, type FormProduct, type OrderFieldErrors, type SaveFailure, type SetDraft } from "./order-form-model";
import { AddressFields, BerryFields, CustomerFields, DayFields, FormSection, isRefused, MethodChoice, MoneyRows, OrderFormPage, StockNote, summaryDay, SummaryRows, useOtherDay, type FormBanner } from "./order-form-parts";
import { CustomerAbout } from "./customer-question";
import { useOrderCustomer } from "./use-order-customer";
import { useOrderStock } from "./use-order-stock";
import { shopToday } from "../../shared/shop-location";
import { orderLitres } from "../list/order-presentation";

export type NewOrderPermissions = {
  canSearchCustomers?: boolean; canSaveProfile?: boolean; canChangePrice?: boolean;
  /** Offers a closed day as an exception, chosen again for every order (#712). */
  canOverrideClosedDay?: boolean;
  /** Offers "Create and confirm" (#937). */
  canConfirm?: boolean;
  /** Without `orders.read` the form stays here after saving instead of opening Orders (#604 C8). */
  canReadOrders?: boolean;
  canReadProducts?: boolean;
  /** Offers "This is a test order". Only for an admin (#1509). */
  canMakeTest?: boolean;
};
/** More than the number only for somebody who may read orders. */
type SavedOrder = { id: string; publicReference: string } & Partial<MessageOrder>;
/** The place in line this order answers. It closes with the order, also for another day (#1197). */
export type FromWaiting = { id: string; version: number; productId: string; packageId: string; quantity: number; /** The litres the person asked for (#1369). */ requestedMl: number; fulfillmentDate: string | null; name: string; phone: string; language: "fi" | "en"; source: string };
/** The conversation this order was agreed in (#1204). It is linked with the order, and a reply then waits there for `userId`. */
export type FromConversation = OrderStart & { userId: string };
type NewStatus = "NEW" | "CONFIRMED";

/** Starts again with an empty form after an order that this person cannot open. */
export function NewOrder(props: { products: FormProduct[]; webShopPause?: { id: string } | null; /** The form was opened from this customer's page. */ forCustomer?: CustomerRow; fromWaiting?: FromWaiting; fromConversation?: FromConversation; /** Where the form was opened, when that is not Orders. */ cancelHref?: string } & NewOrderPermissions) {
  const [round, setRound] = useState(0);
  return <NewOrderForm key={round} {...props} forCustomer={round === 0 ? props.forCustomer : undefined} fromWaiting={round === 0 ? props.fromWaiting : undefined} fromConversation={round === 0 ? props.fromConversation : undefined} cancelHref={round === 0 ? props.cancelHref : undefined} onAgain={() => setRound(round + 1)} />;
}

const placeSize = (products: FormProduct[], place: FromWaiting) =>
  products.find(({ product }) => product.id === place.productId)?.packages.find(({ id }) => id === place.packageId);

/** What the place fills in. A size that is no longer sold leaves the form's own choice; one that no longer comes in a number is filled in once. */
function waitingValues(products: FormProduct[], place: FromWaiting, today: string) {
  const size = placeSize(products, place);
  return {
    customerName: place.name, mobile: place.phone, locale: place.language, orderSource: place.source,
    ...(size && { productId: place.productId, packageId: place.packageId, quantity: canOrderSeveral(size) ? place.quantity : 1 }),
    ...(place.fulfillmentDate && place.fulfillmentDate >= today && { fulfillmentDate: place.fulfillmentDate }),
  };
}

/** What staff must know before they save, when the size is not what the person asked for any more (#1369). */
function sizeChanged(products: FormProduct[], place: FromWaiting) {
  const size = placeSize(products, place);
  if (size && size.volumeMl * place.quantity === place.requestedMl) return "";
  const asked = ` ${place.name} asked for ${orderLitres(place.requestedMl)}.`;
  if (!size) return `${asked} That size is not sold now: choose a size after asking ${place.name}.`;
  const now = orderLitres(size.volumeMl);
  return place.quantity > 1 && !canOrderSeveral(size)
    ? `${asked} This size is now ${now}, and an order takes only one of it. Choose another size, or agree on ${now} with ${place.name}.`
    : `${asked} This size is now ${now}.`;
}

const isWhole = (order: SavedOrder): order is SavedOrder & MessageOrder => order.productNameFi !== undefined;
/** Under a reply that somebody began. An unfinished note stays a note, so its words never become a reply by themselves. */
function leaveReply({ id, userId }: FromConversation, reply: string) {
  const begun = readInboxDraft(userId, id);
  if (begun.text.trim()) saveInboxDraft(userId, id, `${begun.text.trimEnd()}\n\n${reply}`, begun.kind);
  else saveInboxDraft(userId, id, reply);
}

const stepOf = (errors: OrderFieldErrors) => errors.customerName || errors.mobile || errors.email || errors.facebookProfile || errors.orderSource ? 0 : errors.fulfillmentDate ? 1 : 2;

function NewOrderForm({ products, webShopPause, forCustomer, fromWaiting, fromConversation, cancelHref, canSearchCustomers = false, canSaveProfile = false, canChangePrice = false, canOverrideClosedDay = false, canConfirm = false, canReadOrders = false, canReadProducts = false, canMakeTest = false, onAgain }: { products: FormProduct[]; webShopPause?: { id: string } | null; forCustomer?: CustomerRow; fromWaiting?: FromWaiting; fromConversation?: FromConversation; cancelHref?: string; onAgain: () => void } & NewOrderPermissions) {
  const router = useRouter();
  const phone = usePhone();
  const today = shopToday();
  /** One opened form makes one order, whatever is edited between attempts. */
  const [idempotencyKey] = useState(() => crypto.randomUUID());
  const { draft, set, startWith, changed, errors, setErrors } = useOrderDraft({ ...emptyDraft(products, today), ...customerValues(forCustomer ?? null), ...(fromConversation && { customerName: fromConversation.name, mobile: fromConversation.phone, orderSource: "WEBSITE" }), ...(fromWaiting && waitingValues(products, fromWaiting, today)) });
  /** A saved customer chosen for a place in line keeps the language the person asked in. */
  const setFromCustomer: SetDraft = (change) => set(fromWaiting && "locale" in change ? { ...change, locale: fromWaiting.language } : change);
  const who = useOrderCustomer(draft, setFromCustomer, { start: forCustomer, canRead: canSearchCustomers });
  const { customer } = who;
  /** The customer whose profile must stay as it is. */
  const [notSavedFor, setNotSavedFor] = useState<string | null>(null);
  const saveProfile = customer !== null && notSavedFor !== customer.id;
  const [from, setFrom] = useState(today);
  const otherDay = useOtherDay();
  const [step, setStep] = useState(0);
  const [pricing, setPricing] = useState(false);
  const [banner, setBanner] = useState<FormBanner | null>(null);
  const [saving, setSaving] = useState<NewStatus | null>(null);
  /** It takes no litres and no customer, so neither the day nor who orders can stop it. */
  const [isTest, setIsTest] = useState(false);
  const running = useRef(false);
  const sources = useOrderSources();
  const { days, check, reload } = useOrderStock(draft, from);
  /** Somebody decided something about the berries, their day or price, or went on with them, or the litres have come. From then on nothing changes the berry by itself. */
  const [berryIsSet, setBerryIsSet] = useState(!!fromWaiting);
  const choose: SetDraft = (change) => { setBerryIsSet(true); set(change); };
  if (!berryIsSet && days && "data" in days) {
    setBerryIsSet(true);
    startWith(firstOrderable(products, days.data, today) ?? {});
  }
  /** An exception is for one berry on one day. */
  const [exceptionFor, setExceptionFor] = useState("");
  const place = `${draft.productId}/${draft.fulfillmentDate}`;
  const override = canOverrideClosedDay && exceptionFor === place;

  const pack = findPackage(products, draft);
  const price = useAgreedPrice(itemKey(draft), (pack?.priceCents ?? 0) * draft.quantity);
  const delivery = draft.fulfillmentMethod === "DELIVERY";
  const feeCents = delivery ? parseEuros(draft.deliveryFee) : 0;
  const total = feeCents === null ? "Fee missing" : orderMoney(price.cents + feeCents);
  const berry = products.find(({ product }) => product.id === draft.productId)?.product.nameEn.toLowerCase();
  const savesProfile = canSaveProfile && saveProfile && !isTest;
  const whoAsks = isTest ? null : who.question;
  const cannotSave = (!isTest && isRefused(check, override)) || price.undecided || !draft.fulfillmentDate;

  const say = (title: string, text: string, action?: FormBanner["action"], forQuestion = false) => setBanner((old) => ({ title, text, action, attempt: (old?.attempt ?? 0) + 1, forQuestion }));
  if (banner?.forQuestion && !whoAsks) setBanner(null);
  function refuse(wrong: OrderFieldErrors) {
    const count = Object.keys(wrong).length;
    setErrors(wrong);
    if (phone) setStep(stepOf(wrong));
    say("Order not created.", `Fix ${count} ${count === 1 ? "field" : "fields"}.`);
  }

  /** The question stands in the first step, and the focus goes there. */
  function askFirst(title: string) {
    if (phone) setStep(0);
    say(title, "Answer the question about the customer first.", undefined, true);
  }

  function explain(failure: SaveFailure, status: NewStatus) {
    if (failure.unknown) return say(failure.title, failure.text, <AdminButton size="small" onClick={() => void create(status)}>Try again</AdminButton>);
    if (Object.keys(failure.fields).length > 0) return refuse(failure.fields);
    if (failure.question && who.show(failure.question)) return askFirst("Order not created.");
    reload();
    say("Order not created.", failure.code === "CAPACITY_CHANGED" ? `Another order just took ${berry} for that day. Choose fewer litres or another day.`
      : failure.code === "IDEMPOTENCY_CONFLICT" ? "Your first try did save an order, with the details you had then. Find it in Orders and change it there."
      : fromWaiting && (failure.code === "NOT_FOUND" || failure.text.includes("place in line")) ? "The place in line was changed or deleted meanwhile. Go back to the waiting list and look at it again."
      : fromConversation && failure.code === "NOT_FOUND" && failure.text.includes("Conversation") ? "The conversation was deleted meanwhile. Open New order from the menu and enter the order there."
      : failure.code === "STALE_VERSION" ? "The customer's profile has changed. Find the customer again, or do not save to the profile."
      : failure.text);
  }

  async function create(status: NewStatus) {
    if (running.current || cannotSave) return;
    setBerryIsSet(true);
    const wrong = { ...contactErrors(draft), ...deliveryErrors(draft, { whole: savesProfile }) };
    if (Object.keys(wrong).length > 0) return refuse(wrong);
    if (whoAsks) return askFirst("Order not created.");
    running.current = true;
    setSaving(status);
    setBanner(null);
    const { productId, packageId, quantity, fulfillmentDate, fulfillmentMethod, locale } = draft;
    const result = await saveOrderForm<SavedOrder>("/api/admin/orders/external", "POST", {
      idempotencyKey, status, source: draft.orderSource, productId, packageId, quantity, fulfillmentDate, fulfillmentMethod, locale, ...contactValues(draft), ...deliveryValues(draft),
      ...(isTest ? { isTest } : { customerId: customer?.id, ...(who.answers.length > 0 && { customerAnswers: who.answers }), expectedCustomerVersion: customer?.version, profileSaveIntent: savesProfile ? "SAVE" : "ORDER_ONLY" }),
      ...(fromWaiting && { waitingEntry: { id: fromWaiting.id, expectedVersion: fromWaiting.version } }),
      ...(fromConversation && { conversationId: fromConversation.id }),
      ...(override && !isTest && { allowDateOverride: true }), ...(price.isAgreed && { agreedItemSubtotalCents: price.cents, adjustmentReason: price.reason }),
    });
    running.current = false;
    setSaving(null);
    if ("failure" in result) return explain(result.failure, status);
    const { id, publicReference } = result.saved;
    if (fromWaiting) window.dispatchEvent(new Event("metsanilo:waiting-list-updated"));
    if (fromConversation) {
      const { saved } = result;
      const waits = fromConversation.canAnswer && isWhole(saved);
      if (waits) leaveReply(fromConversation, newOrderReply(saved, { name: fromConversation.greeting, confirmed: status === "CONFIRMED", today }));
      showAdminToast(`Order ${publicReference} created.${waits ? " A reply waits in the writing box." : ""}`);
      router.replace(conversationHref(fromConversation.id));
      return;
    }
    if (!canReadOrders) { showAdminToast(`Order ${publicReference} created`); onAgain(); return; }
    // On a phone the order itself is the next screen.
    if (phone) { showAdminToast(`Order created for ${orderDay(fulfillmentDate)}`); router.replace(`/admin/orders/${encodeURIComponent(id)}`); return; }
    router.replace(`/admin/orders?${new URLSearchParams({ created: id, open: id })}`);
  }

  const stockNote = isTest ? null : <StockNote check={check} day={draft.fulfillmentDate} volumeMl={(pack?.volumeMl ?? 0) * draft.quantity} override={override} onOverride={canOverrideClosedDay ? (on) => { setBerryIsSet(true); setExceptionFor(on ? place : ""); } : undefined} onRetry={reload} />;
  const question = <PriceQuestion price={price} canChangePrice={canChangePrice} onKeep={() => setPricing(true)} />;
  const pastDay = draft.fulfillmentDate !== "" && draft.fulfillmentDate < today && <AdminNote kind="blocking-warning" text="This day has passed. Did the customer already get the berries?" action={<AdminButtonLink size="small" href="/admin/manual-orders/past">Record a past order</AdminButtonLink>} />;
  const pastLink = <AdminButtonLink href="/admin/manual-orders/past" kind={phone ? "quiet" : "second"} icon={<History aria-hidden="true" />}>Record a past order</AdminButtonLink>;
  const method = <MethodChoice draft={draft} set={set} />;
  const dayFields = <DayFields draft={draft} set={choose} errors={errors} today={today} from={from} onFrom={setFrom} otherDay={otherDay} days={days} onRetry={reload} />;
  const address = <AddressFields draft={draft} set={set} errors={errors} phone={phone} fee={{ help: "Leave empty if you agree the fee later. The order cannot leave before it is set." }} />;
  const berries = <BerryFields draft={draft} set={choose} phone={phone} products={products} days={days} />;
  const createButton = <AdminButton key="create" type="submit" kind="main" disabled={cannotSave || saving === "CONFIRMED"} saving={saving === "NEW"}>Create order</AdminButton>;
  const confirmButton = canConfirm && <AdminButton disabled={cannotSave || saving === "NEW"} saving={saving === "CONFIRMED"} onClick={() => void create("CONFIRMED")}>Create and confirm</AdminButton>;

  const row = { label: "Berries", value: `${packagesText(draft.quantity, pack?.volumeMl ?? 0)} ${berry}` };
  const money = <MoneyRows rows={[{ label: "Berries", value: orderMoney(price.cents) }, ...(delivery ? [{ label: "Delivery", value: feeCents === null ? "Not set" : orderMoney(feeCents) }] : [])]} total={total} onChangePrice={canChangePrice ? () => { setBerryIsSet(true); setPricing(true); } : undefined} />;
  const profile = canSaveProfile && customer && !isTest && <label className="ui-entry-check"><input type="checkbox" checked={saveProfile} onChange={(event) => setNotSavedFor(event.target.checked ? null : customer.id)} />Save to customer profile</label>;
  // An order for somebody who waits or wrote is real.
  const testTick = canMakeTest && !fromWaiting && !fromConversation && <>
    <label className="ui-entry-check"><input type="checkbox" checked={isTest} onChange={(event) => setIsTest(event.target.checked)} />This is a test order</label>
    {isTest && <AdminNote kind="blocking-warning" title="Only to try the shop." text="It takes no litres, counts nowhere and saves no customer. It gets the word TEST, and this cannot be changed later. You can always delete it. Write a made-up name and number." />}
  </>;
  const customerFields = <CustomerFields draft={draft} set={set} errors={errors} phone={phone} title={phone ? "Who is it for?" : "Customer"} sources={sources} customer={customer} canSearch={canSearchCustomers} onCustomer={who.choose} about={!isTest && <CustomerAbout who={who} draft={draft} set={set} phone={phone} canChangeCustomers={canSaveProfile} />}>{testTick}{phone && pastLink}</CustomerFields>;

  async function goTo(next: number) {
    const wrong = next === 1 ? contactErrors(draft) : {};
    if (Object.keys(wrong).length > 0) { setErrors(wrong); say("Check the customer.", "The order needs a name and a way to reach the customer."); return; }
    if (next === 1 && !isTest && await who.askNow()) return askFirst("Check the customer.");
    setBanner(null);
    if (next === 2) setBerryIsSet(true);
    setStep(next);
  }

  if (products.length === 0) return <main className="ui-entry"><AdminNote kind="blocking-warning" title="There is nothing to sell." text="An order needs a berry with a package that is on sale." action={canReadProducts && <AdminButtonLink size="small" href="/admin/products">Open products</AdminButtonLink>} /></main>;
  return (
    <OrderFormPage
      phone={phone} label="New order" banner={banner}
      note={step === 0 && (fromWaiting || fromConversation || webShopPause) && <>
        {fromWaiting && fromConversation && <AdminNote kind="information" id={`waiting-order-${fromWaiting.id}`} title="From the waiting list and the conversation." text={`Saving the order closes ${fromWaiting.name}'s place in line, also on another day, and links the order to the conversation.${sizeChanged(products, fromWaiting)}${fromConversation.canAnswer ? " A reply waits there after you save. You send it yourself." : ""}`} />}
        {fromWaiting && !fromConversation && <AdminNote kind="information" id={`waiting-order-${fromWaiting.id}`} title="From the waiting list." text={`Saving the order closes ${fromWaiting.name}'s place in line, also on another day.${sizeChanged(products, fromWaiting)}`} />}
        {fromConversation && !fromWaiting && <AdminNote kind="information" id={`conversation-order-${fromConversation.id}`} title="From the conversation." text={`The order is linked to the conversation with ${shownName(fromConversation.title)}.${fromConversation.canAnswer ? " A reply waits there after you save. You send it yourself." : ""}`} />}
        {webShopPause && <AdminNote kind="warning" id={`web-shop-paused-${webShopPause.id}`} title="The web shop is paused." text="Customers cannot order there now. You can still enter orders here." />}
      </>}
      unsaved={changed || price.isAgreed || isTest} step={step} onStep={(next) => void goTo(next)} cancelHref={cancelHref ?? (canReadOrders ? "/admin/orders" : "/admin")} onSubmit={() => void create("NEW")}
      total={total} nextDisabled={step === 1 && cannotSave}
      mainButton={phone ? createButton : <>{profile}{createButton}{confirmButton}</>}
      sections={phone ? [
        customerFields,
        <FormSection key="what" title="Which berries, which day?">{berries}{question}{otherDay.heading}{dayFields}{pastDay}{stockNote}</FormSection>,
        <FormSection key="how" title="How do they get it?">{method}{address}</FormSection>,
      ] : [
        customerFields,
        <FormSection key="what" title="Berries">{berries}</FormSection>,
        <FormSection key="how" title="Handover" aside={<>{otherDay.button}{method}</>}>{dayFields}{pastDay}{address}</FormSection>,
      ]}
      summary={phone
        ? <><section className="ui-entry-box"><h2>Check the order</h2><SummaryRows rows={[{ label: "Customer", value: draft.customerName }, ...(customer && !nameFits(draft.customerName, customer.name) ? [{ label: "Saved under", value: customer.name }] : []), row, { label: "Day", value: summaryDay(draft.fulfillmentDate, today) }]} />{money}{profile}</section>{confirmButton}</>
        : <><h2>Summary</h2><SummaryRows rows={[row, { label: delivery ? "Delivery" : "Pickup", value: summaryDay(draft.fulfillmentDate, today) }]} />{stockNote}{money}{question}</>}
    >
      {!phone && <AdminHeaderActions>{pastLink}</AdminHeaderActions>}
      {pricing && <AgreedPriceDialog price={price} onClose={() => setPricing(false)} />}
    </OrderFormPage>
  );
}
