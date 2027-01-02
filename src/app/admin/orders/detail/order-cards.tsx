"use client";

import { useState, type FormEvent, type ReactNode } from "react";
import { ArrowRight, ArrowRightLeft, Ban, Check, CircleCheck, Clock, Copy, HandCoins, Mail, MapPin, MessageSquare, Phone, RotateCcw, Undo2 } from "lucide-react";
import type { ShownConversation } from "@/domain/inbox/conversation-orders";
import { getLifecycleSteps, type OrderStatus } from "@/domain/order-transitions";
import { formatPhone } from "@/domain/phone-number";
import { mapLink } from "@/lib/map-link";
import { conversationHref } from "../../inbox/url-state";
import { AdminBadge, AdminButton, AdminButtonLink, AdminIconButton, AdminProductName, initials } from "../../ui/admin-controls";
import { AdminNote, showAdminToast } from "../../ui/admin-messages";
import type { OrderFailure } from "../actions/order-page-requests";
import { CUSTOMER_MESSAGE, customerMessage } from "../list/customer-message";
import { clock, facebookLink, orderDay, orderLitres, orderMoment, orderMoney, OrderStatusBadge, orderStatusLabel, STEPS, type ProductLabel } from "../list/order-presentation";
import { activityActor, describeActivity, ORDER_MOVED } from "./order-activity";
import { NOTHING_OWED_LABEL } from "./order-detail-capabilities";
import type { OrderDetail } from "./order-detail-query";
import { deliveryAddress, paymentAccessNote } from "./order-dialogs";
import type { OrderDialog, OrderFacts } from "./order-facts";

export function copyToClipboard(text: string) {
  void navigator.clipboard.writeText(text).then(() => showAdminToast(`${text} copied`), () => undefined);
}

function stepTime({ createdAt, contactedAt, fulfillmentStartedAt, readyAt, dispatchedAt, completedAt }: OrderDetail["order"], step: OrderStatus) {
  const at = { NEW: createdAt, CONFIRMED: contactedAt, PICKING: fulfillmentStartedAt, READY: readyAt, OUT_FOR_DELIVERY: dispatchedAt, PICKED_UP: completedAt, DELIVERED: completedAt }[step as string];
  return at ? orderMoment(at) : null;
}

/** Where the order is. An order that ended without a handover says how it ended instead. */
export function OrderProgress({ detail, facts, phone }: { detail: OrderDetail; facts: OrderFacts; phone: boolean }) {
  const { order } = detail;
  if (facts.endedWithoutHandover) {
    const at = detail.audit.find(({ action }) => action === "order.status_changed")?.createdAt ?? order.updatedAt;
    const moment = orderMoment(at);
    return (
      <section className="ui-order-card ui-order-ended" aria-label="How the order ended">
        <Ban aria-hidden="true" />
        <p><strong>{ORDER_MOVED[order.status]} {moment.includes(",") ? "on" : "at"} {moment}</strong><br />{order.statusReason && `Reason: ${order.statusReason.replace(/[.\s]+$/, "")}. `}{orderLitres(order.volumeMl)} went back on sale.</p>
      </section>
    );
  }
  const steps = getLifecycleSteps(order.fulfillmentMethod);
  // A refund comes after the handover, so every step is behind it.
  const current = facts.closed ? steps.length - 1 : steps.indexOf(order.status);
  if (phone) return (
    <div className="ui-order-progress-phone">
      <p><OrderStatusBadge status={order.status} />{(facts.step || facts.asksWho) && <span>Next: {STEPS[facts.step ?? "CONFIRMED"].one.toLowerCase()}</span>}</p>
      <div role="img" aria-label={`Step ${current + 1} of ${steps.length}`}>{steps.map((step, index) => <i key={step} data-done={index <= current || undefined} />)}</div>
    </div>
  );
  return (
    <ol className="ui-order-card ui-order-progress" aria-label="Order progress" data-complete={(facts.closed && !facts.feeMissing && facts.owedCents === 0) || undefined}>
      {steps.map((step, index) => <li key={step} data-done={index <= current || undefined} data-passed={index < current || undefined} aria-current={index === current ? "step" : undefined}>
        <span className="ui-order-step">{index <= current ? <Check aria-hidden="true" /> : index + 1}</span>
        <span><strong>{orderStatusLabel(step)}</strong>{index <= current && stepTime(order, step) && <small>{stepTime(order, step)}</small>}</span>
      </li>)}
    </ol>
  );
}

function place(order: OrderDetail["order"]) {
  if (order.fulfillmentMethod === "DELIVERY") return { text: deliveryAddress(order), instructions: null };
  let saved: { nameEn?: string; address?: string; instructionsEn?: string } = {};
  try { saved = JSON.parse(order.pickupLocationSnapshotJson ?? "{}") ?? {}; } catch { /* The plain columns are enough. */ }
  return { text: [saved.nameEn ?? order.pickupName, saved.address ?? order.pickupAddress].filter(Boolean).join(", "), instructions: saved.instructionsEn ?? order.pickupInstructions };
}

export function MessageCard({ detail: { order } }: { detail: OrderDetail }) {
  const message = customerMessage(order);
  return message && <section className="ui-order-card ui-order-box"><h2>{CUSTOMER_MESSAGE}</h2><p className="ui-message-text">{message}</p></section>;
}

export function BerriesCard({ detail: { order }, products, source, phone }: { detail: OrderDetail; products: ProductLabel[]; source: string; phone: boolean }) {
  const { text, instructions } = place(order);
  const pickup = order.fulfillmentMethod === "PICKUP";
  // Only a pickup has a time.
  const handover = `${pickup ? "Pickup" : "Delivery"} ${orderDay(order.fulfillmentDate)}${pickup && order.pickupTime ? `, by ${clock(order.pickupTime)}` : ""}`;
  const where = <>
    {text ? <a href={mapLink(text)} target="_blank" rel="noreferrer" title="Open the map">{text}<MapPin aria-hidden="true" /></a> : <strong className="ui-order-due">{pickup ? "Not known" : "Address missing"}</strong>}
    {instructions && <small>{instructions}</small>}
  </>;
  const cameIn = `${source}, ${orderMoment(order.createdAt)}`;
  const color = products.find(({ id }) => id === order.productId)?.color ?? null;
  if (phone) return <>
    <section className="ui-order-card ui-order-box">
      <h2>Berries</h2>
      <p className="ui-order-line"><AdminProductName color={color}>{order.quantity} × {order.packageLabelEn}, {order.productNameEn.toLowerCase()}</AdminProductName><strong>{orderMoney(order.itemSubtotalCents)}</strong></p>
    </section>
    <section className="ui-order-card ui-order-box">
      <h2>{handover}</h2>
      <div className="ui-order-place">{where}</div>
      <p className="ui-order-quiet">Came in by {cameIn}</p>
    </section>
  </>;
  return (
    <section className="ui-order-card">
      <h2 className="ui-order-heading">Berries</h2>
      <table className="ui-order-table">
        <thead><tr><th scope="col">Product</th><th scope="col">Package</th><th scope="col">Quantity</th><th scope="col">Volume</th><th scope="col">Price</th></tr></thead>
        <tbody><tr><td><AdminProductName color={color}>{order.productNameEn}</AdminProductName></td><td>{order.packageLabelEn}</td><td>{order.quantity}</td><td>{orderLitres(order.volumeMl)}</td><td><strong>{orderMoney(order.itemSubtotalCents)}</strong></td></tr></tbody>
      </table>
      <dl className="ui-order-facts">
        <div><dt>Handover</dt><dd>{handover}</dd></div>
        <div><dt>Place</dt><dd className="ui-order-place">{where}</dd></div>
        <div><dt>Came in by</dt><dd>{cameIn}</dd></div>
      </dl>
    </section>
  );
}

const needs = (text: string) => <AdminBadge tone="needs" icon={<Clock aria-hidden="true" />}>{text}</AdminBadge>;

function paymentState({ paymentSummary }: OrderDetail, { feeMissing, endedWithoutHandover, heldCents = 0, owedCents, toReturnCents }: OrderFacts): { badge: ReactNode; label: string; amount: string } | null {
  if (!paymentSummary) return null;
  const { status, paidCents, refundedCents } = paymentSummary;
  if (endedWithoutHandover) {
    if (heldCents > 0) return { badge: needs(`${orderMoney(heldCents)} to return`), label: "To return", amount: orderMoney(heldCents) };
    if (refundedCents > 0) return { badge: <AdminBadge icon={<RotateCcw aria-hidden="true" />}>Returned</AdminBadge>, label: "Returned", amount: orderMoney(refundedCents) };
    return { badge: <AdminBadge icon={<Ban aria-hidden="true" />}>{NOTHING_OWED_LABEL}</AdminBadge>, label: "To collect", amount: orderMoney(0) };
  }
  // An unknown total is not 0 € (#923).
  if (feeMissing) return { badge: needs("Fee missing"), label: "To collect", amount: "Not known yet" };
  if (owedCents > 0) return { badge: needs("Unpaid"), label: "To collect", amount: orderMoney(owedCents) };
  if (toReturnCents > 0) return { badge: needs(`${orderMoney(toReturnCents)} to return`), label: "To return", amount: orderMoney(toReturnCents) };
  if (status !== "PAID" && refundedCents > 0) return { badge: <AdminBadge icon={<RotateCcw aria-hidden="true" />}>{status === "REFUNDED" ? "Returned" : "Partly returned"}</AdminBadge>, label: "Kept", amount: orderMoney(paidCents - refundedCents) };
  return { badge: <AdminBadge tone="good" icon={<CircleCheck aria-hidden="true" />}>Paid</AdminBadge>, label: "Paid", amount: orderMoney(paidCents - refundedCents) };
}

export function PaymentCard({ detail, facts, phone, mainDialog, onOpen }: { detail: OrderDetail; facts: OrderFacts; phone: boolean; /** What the page's main button opens, so it is not offered twice. */ mainDialog: OrderDialog | null; onOpen: (dialog: OrderDialog) => void }) {
  const { order, paymentSummary, payments } = detail;
  const state = paymentState(detail, facts);
  const offers = (dialog: OrderDialog) => facts.can[dialog] && mainDialog !== dialog;
  const { closesAt, limited, open } = facts.refundWindow;
  const lastMoment = closesAt && orderMoment(new Date(closesAt.getTime() - 60_000).toISOString(), { dated: true });
  const row = (label: string, amount: string) => <div key={label}><dt>{label}</dt><dd>{amount}</dd></div>;
  return (
    <section className="ui-order-card ui-order-box">
      <div className="ui-order-line"><h2>Payment</h2>{state?.badge}</div>
      <dl className="ui-order-money">
        {row("Berries", orderMoney(order.itemSubtotalCents))}
        {order.fulfillmentMethod === "PICKUP" ? row("Pickup", orderMoney(0)) : row("Delivery", order.deliveryFeeCents === null ? "Not set" : orderMoney(order.deliveryFeeCents))}
        {paymentSummary && paymentSummary.paidCents > 0 && state?.label !== "Paid" && row("Paid", orderMoney(paymentSummary.paidCents))}
        {paymentSummary && paymentSummary.refundedCents > 0 && state?.label !== "Returned" && row("Returned", orderMoney(paymentSummary.refundedCents))}
        <div className="ui-order-key"><dt>{state?.label ?? "Total"}</dt><dd>{state?.amount ?? (order.finalTotalCents === null ? "Not known yet" : orderMoney(order.finalTotalCents))}</dd></div>
      </dl>
      {!paymentSummary && <p className="ui-order-quiet" role="note">{paymentAccessNote}</p>}
      {/* On a phone they are under More. */}
      {!phone && offers("fee") && <AdminButton onClick={() => onOpen("fee")}>Set delivery fee</AdminButton>}
      {!phone && offers("payment") && <AdminButton icon={<HandCoins aria-hidden="true" />} onClick={() => onOpen("payment")}>Take payment</AdminButton>}
      {(facts.endedWithoutHandover || facts.toReturnCents > 0) && offers("refund") && <AdminButton kind={facts.returnIsNext ? "main" : "second"} icon={<Undo2 aria-hidden="true" />} onClick={() => onOpen("refund")}>{facts.toReturnCents || facts.heldCents ? `Return ${orderMoney(facts.toReturnCents || facts.heldCents!)}` : "Return money"}</AdminButton>}
      {facts.closed && facts.refundable && limited && payments?.length !== 0 && <p className="ui-order-quiet">{open ? `Money can be returned until ${lastMoment}.` : lastMoment ? `The time for returns ended ${lastMoment}.` : "The time for returns has passed: the handover has no time."}</p>}
    </section>
  );
}

/** Where to read what the customer wrote, on the order and the customer (#1204). */
export const ConversationRows = ({ conversations = [] }: { conversations?: ShownConversation[] }) => conversations.map(({ id, lastMessageAt }) => <div key={id} className="ui-order-line">
  <p><strong>Website chat</strong><br /><span className="ui-order-quiet">Last message {orderMoment(lastMessageAt)}</span></p>
  <AdminButtonLink size="small" href={conversationHref(id)}>Open conversation</AdminButtonLink>
</div>);

export function CustomerCard({ detail: { order, customerHistory, savedUnder, wantsOffers, conversations }, canReadCustomers, phone, onChange }: { detail: OrderDetail; canReadCustomers: boolean; phone: boolean; onChange?: () => void }) {
  const facebook = facebookLink(order.facebookProfile);
  const iconLink = "ui-button ui-button-second ui-button-medium ui-button-icon";
  const profile = canReadCustomers && order.customerId ? `/admin/customers/${order.customerId}` : null;
  return (
    <section className={phone ? "ui-order-person-phone" : "ui-order-card ui-order-box"} aria-label="Customer">
      {!phone && <div className="ui-order-line"><h2>Customer</h2>{profile && <AdminButtonLink kind="quiet" size="small" className="ui-order-profile" href={profile}>Profile<ArrowRight aria-hidden="true" /></AdminButtonLink>}</div>}
      <div className="ui-order-line">
        {phone && <span className="ui-account-initials" aria-hidden="true">{initials(order.customerName)}</span>}
        <p><strong>{order.customerName}</strong><br /><span className="ui-order-quiet">{order.mobile ? formatPhone(order.mobile) : "No phone number"}</span></p>
        {order.mobile && <>
          {!phone && <AdminIconButton kind="quiet" label="Copy the phone number" icon={<Copy aria-hidden="true" />} onClick={() => copyToClipboard(order.mobile!)} />}
          <a className={iconLink} href={`tel:${order.mobile}`} aria-label={`Call ${order.customerName}`} title="Call"><Phone aria-hidden="true" /></a>
          <a className={iconLink} href={`sms:${order.mobile}`} aria-label={`Send a message to ${order.customerName}`} title="Send a message"><MessageSquare aria-hidden="true" /></a>
        </>}
      </div>
      {(order.email || order.mobile || facebook) && <p className="ui-order-contacts">
        {order.email && <a href={`mailto:${order.email}`}><Mail aria-hidden="true" />{order.email}</a>}
        {order.mobile && <a href={`https://wa.me/${order.mobile.replace(/\D/g, "")}`} target="_blank" rel="noreferrer">WhatsApp</a>}
        {facebook && <a href={facebook} target="_blank" rel="noreferrer">Facebook</a>}
      </p>}
      {phone && savedUnder && <p className="ui-order-quiet">Saved under {savedUnder}</p>}
      {!phone && customerHistory && <dl className="ui-order-history">
        {savedUnder && <div><dt>Saved under</dt><dd>{savedUnder}</dd></div>}
        <div><dt>Orders before</dt><dd>{customerHistory.ordersBefore}</dd></div>
        {customerHistory.usually && <div><dt>Usually</dt><dd>{customerHistory.usually === "PICKUP" ? "Pickup" : "Delivery"}</dd></div>}
      </dl>}
      {wantsOffers && <AdminNote kind="information" id={`order-wants-offers-${order.id}`} title="Ticked “I want offers”." text="Not on the offers list yet. Ask the customer. A manager can then add it on the profile." />}
      <ConversationRows conversations={conversations} />
      {/* On a phone it is under More. */}
      {!phone && onChange && <AdminButton kind="quiet" size="small" className="ui-order-change-customer" icon={<ArrowRightLeft aria-hidden="true" />} onClick={onChange}>Change customer</AdminButton>}
    </section>
  );
}

export function Entry({ by, at, children }: { by: { actor: string; actorName?: string | null }; at: string; children: ReactNode }) {
  const name = activityActor(by);
  return <li><span className="ui-account-initials" aria-hidden="true">{initials(name)}</span><div>{children}<small>{name}, <time dateTime={at}>{orderMoment(at, { dated: true })}</time></small></div></li>;
}

export function NotesCard({ detail, canUpdate, saving, failure, onAdd }: { detail: OrderDetail; canUpdate: boolean; saving: boolean; failure: OrderFailure | null; /** Resolves to true when the note was saved. */ onAdd: (body: string) => Promise<boolean> }) {
  const [tab, setTab] = useState<"notes" | "activity">("notes");
  const [body, setBody] = useState("");
  async function add(event: FormEvent) {
    event.preventDefault();
    if (body.trim() && !saving && await onAdd(body.trim())) setBody("");
  }
  return (
    <section className="ui-order-card" aria-label="Notes and activity">
      <div className="ui-list-views">
        <button type="button" aria-current={tab === "notes" || undefined} onClick={() => setTab("notes")}>Notes <span>{detail.notes.length}</span></button>
        <button type="button" aria-current={tab === "activity" || undefined} onClick={() => setTab("activity")}>Activity <span>{detail.audit.length}</span></button>
      </div>
      <div className="ui-order-box">
        {tab === "notes" ? <>
          {canUpdate && <form className="ui-order-note" onSubmit={(event) => void add(event)}>
            <input className="ui-control" aria-label="Add a note" placeholder="Add a note for the team" maxLength={2000} value={body} onChange={(event) => setBody(event.target.value)} />
            <AdminButton type="submit" saving={saving}>Add</AdminButton>
          </form>}
          {failure && <AdminNote kind="blocking-error" title={failure.title} text={failure.text} />}
          {detail.notes.length === 0 ? <p className="ui-order-quiet">No notes yet.</p> : <ul className="ui-order-entries">{detail.notes.map((note) => <Entry key={note.id} by={note} at={note.createdAt}><p>{note.body}</p></Entry>)}</ul>}
        </> : <ul className="ui-order-entries">{detail.audit.map((entry) => {
          const { title, lines } = describeActivity(entry, detail.customerNames);
          return <Entry key={entry.id} by={entry} at={entry.createdAt}><p>{title}</p>{lines.map((line) => <p className="ui-order-quiet" key={line}>{line}</p>)}</Entry>;
        })}</ul>}
      </div>
    </section>
  );
}
