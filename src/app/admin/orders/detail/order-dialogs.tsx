"use client";

import { useState, type ReactNode } from "react";
import { HandCoins, Info } from "lucide-react";
import { STAYS_IN_SALES, staysInSales } from "@/domain/order-deletion";
import { holdsLitres, WHY_CANCEL, type ContactChannel, type OrderStatus } from "@/domain/order-transitions";
import { permissionLabel } from "@/lib/permissions";
import { AdminConfirmDialog, AdminDialog } from "../../presentation";
import { AdminDialogSum } from "../../ui/primitives";
import { AdminButton, AdminField, AdminSegmented, AdminSelect } from "../../ui/admin-controls";
import { AdminNote } from "../../ui/admin-messages";
import type { OrderFailure, OrderRequest } from "../actions/order-page-requests";
import { firstName, NONE_LEFT, readable } from "../form/question-box";
import { orderDay, orderLitres, orderMoney, STEPS } from "../list/order-presentation";
import { ConfirmOrdersDialog, contactOf, ContactQuestion } from "./contact-customer";
import { ChangeCustomerDialog } from "./change-customer-dialog";
import { DeleteOrderDialog } from "./delete-order-dialog";
import { DELIVERY_PROBLEMS } from "./order-activity";
import { canChangeDeliveryFee, DELIVERY_FEE_LOCKED_REASON, ITEM_PRICE_LOCKED_REASON, mustKeepDeliveryFee, type OrderDetailCapabilities } from "./order-detail-capabilities";
import type { OrderDetail } from "./order-detail-query";
import { euroText, parseEuros, type OrderDialog, type OrderFacts } from "./order-facts";
import { methodName, methodOptions } from "./payment-method-names";
import { nounsOf } from "./who-is-ordering";

type DialogProps = {
  detail: OrderDetail;
  facts: OrderFacts;
  capabilities: OrderDetailCapabilities;
  /** Made when the dialog opened: every attempt from it is the same payment, refund or handover (#791). */
  retryKey: string;
  saving: boolean;
  failure: OrderFailure | null;
  onSend: (request: OrderRequest, done: string) => void;
  onClose: () => void;
};

export function OrderDialogs({ kind, ...props }: DialogProps & { kind: Exclude<OrderDialog, "more"> }) {
  switch (kind) {
    case "confirm": return <ConfirmOrdersDialog orders={[props.facts.row]} saving={props.saving} failure={props.failure} onClose={props.onClose} onConfirm={(contactChannel) => props.onSend({ kind: "status", payload: { status: "CONFIRMED", expectedVersion: props.detail.order.version, contactChannel } }, `Order ${STEPS.CONFIRMED.past}`)} />;
    case "payment": return <PaymentDialog {...props} />;
    case "refund": return <RefundDialog {...props} />;
    case "handover": return <HandoverDialog {...props} />;
    case "fee": return <FeeDialog {...props} />;
    case "price": return <PriceDialog {...props} />;
    case "problem": return <ProblemDialog {...props} />;
    case "cancel": return <CancelDialog {...props} />;
    case "keep": return <KeepDialog {...props} />;
    case "newOwner": return <NewOwnerDialog {...props} />;
    case "customer": return <ChangeCustomerDialog detail={props.detail} saving={props.saving} failure={props.failure} onClose={props.onClose} onChange={(payload, name) => props.onSend({ kind: "customer", payload }, `The order is now ${name}'s`)} />;
    case "delete": return <DeleteDialog {...props} />;
  }
}

const Failure = ({ failure }: { failure: OrderFailure | null }) => failure && <AdminNote kind="blocking-error" title={failure.title} text={failure.text} />;
const Fact = ({ children }: { children: ReactNode }) => <div className="ui-note ui-note-new"><Info aria-hidden="true" /><p>{children}</p></div>;

function EuroField({ label, value, onChange, error, hint, readOnly }: { label: string; value: string; onChange: (value: string) => void; error?: string; hint?: string; readOnly?: boolean }) {
  return <AdminField label={`${label} €`} error={error} hint={hint}>{(control) => <input {...control} inputMode="decimal" autoComplete="off" value={value} readOnly={readOnly} onChange={(event) => onChange(event.target.value)} />}</AdminField>;
}

/** Only the methods that are turned on (#926). */
function useMethod(detail: OrderDetail, preferred?: string) {
  const options = methodOptions(detail.paymentMethods ?? []);
  const [chosen, setMethod] = useState(preferred ?? "");
  const method = options.some(({ value }) => value === chosen) ? chosen : options[0]?.value ?? "";
  return { options, method, setMethod };
}
function MethodField({ label, options, method, setMethod }: ReturnType<typeof useMethod> & { label: string }) {
  if (options.length === 0) return <AdminNote kind="blocking-warning" title="No payment method is turned on." text="Turn one on in Settings first." />;
  if (options.length > 4) return <AdminField label={label}>{(control) => <AdminSelect {...control} value={method} onChange={(event) => setMethod(event.target.value)}>{options.map(({ value, label: name }) => <option key={value} value={value}>{name}</option>)}</AdminSelect>}</AdminField>;
  return <div className="ui-field"><span className="ui-field-label">{label}</span><AdminSegmented label={label} value={method} options={options} onChange={setMethod} /></div>;
}

const AMOUNT_ERROR = "Write an amount, such as 40 or 12,50.";
const REASON_ERROR = "Write a short reason. It is kept in the audit log.";
const person = ({ order }: OrderDetail) => `${order.customerName}, ${order.publicReference}`;

function PaymentDialog({ detail, facts, retryKey, saving, failure, onSend, onClose }: DialogProps) {
  const { owedCents } = facts;
  const [amount, setAmount] = useState(euroText(owedCents));
  const [reference, setReference] = useState("");
  const [checked, setChecked] = useState(false);
  const methods = useMethod(detail);
  const cents = parseEuros(amount);
  // After a lost answer the balance may already include this payment, and its key makes sending it again safe.
  const error = !cents ? AMOUNT_ERROR : cents > owedCents && !failure?.unknown ? `Only ${orderMoney(owedCents)} is left to pay.` : undefined;
  function submit() {
    setChecked(true);
    if (error || !cents || !methods.method) return;
    onSend({ kind: "payment", payload: { amountCents: cents, method: methods.method, reference: reference.trim() || undefined, idempotencyKey: retryKey } }, `${orderMoney(cents)} recorded with ${methodName(methods.method)}`);
  }
  return (
    <AdminDialog title="Take payment" description={person(detail)} busy={saving} onClose={onClose} onSubmit={submit} actions={<AdminButton type="submit" kind="main" saving={saving} disabled={!methods.method}>{failure?.unknown ? "Try again" : cents ? `Record ${orderMoney(cents)}` : "Record payment"}</AdminButton>}>
      <Failure failure={failure} />
      <AdminDialogSum label="Left to pay">{orderMoney(owedCents)}</AdminDialogSum>
      <EuroField label="Amount" value={amount} onChange={setAmount} error={checked ? error : undefined} />
      <MethodField label="Paid with" {...methods} />
      <AdminField label="Reference" optional>{(control) => <input {...control} maxLength={200} value={reference} onChange={(event) => setReference(event.target.value)} />}</AdminField>
    </AdminDialog>
  );
}

function RefundDialog({ detail, facts, retryKey, saving, failure, onSend, onClose }: DialogProps) {
  const { heldCents, toReturnCents, returnableCents, closed, endedWithoutHandover, refundWindow } = facts;
  const offered = toReturnCents || returnableCents;
  // The newest payment comes first.
  const paidWith = detail.payments?.find(({ kind }) => kind === "PAYMENT")?.method;
  const [amount, setAmount] = useState(offered === undefined ? "" : euroText(offered));
  const [reason, setReason] = useState(endedWithoutHandover ? "Order cancelled" : toReturnCents > 0 ? "Order changed after the payment" : "");
  const [checked, setChecked] = useState(false);
  const methods = useMethod(detail, paidWith);
  const cents = parseEuros(amount);
  const amountError = !cents ? AMOUNT_ERROR : returnableCents !== undefined && cents > returnableCents && !failure?.unknown ? closed ? `The shop holds only ${orderMoney(returnableCents)} for this order.` : `Only ${orderMoney(returnableCents)} was paid too much.` : undefined;
  const reasonError = reason.trim().length < 2 ? REASON_ERROR : undefined;
  function submit() {
    setChecked(true);
    if (amountError || reasonError || !cents || !methods.method) return;
    onSend({ kind: "refund", payload: { amountCents: cents, method: methods.method, reason: reason.trim(), idempotencyKey: retryKey } }, `${orderMoney(cents)} recorded as returned`);
  }
  return (
    <AdminDialog title="Return money" description={heldCents === undefined ? person(detail) : `${detail.order.customerName} has paid ${orderMoney(heldCents)}${paidWith ? ` with ${methodName(paidWith)}` : ""}`} busy={saving} onClose={onClose} onSubmit={submit} actions={<AdminButton type="submit" kind="main" saving={saving} disabled={!methods.method}>{failure?.unknown ? "Try again" : cents ? `Record ${orderMoney(cents)} returned` : "Record return"}</AdminButton>}>
      <Failure failure={failure} />
      {closed && !refundWindow.open && <AdminNote kind="blocking-warning" title="The time for returns has passed." text="This is recorded as a late return. Say why, for example a defect or a wrong price." />}
      <EuroField label="Amount" value={amount} onChange={setAmount} error={checked ? amountError : undefined} />
      <MethodField label="Returned with" {...methods} />
      <AdminField label="Reason" error={checked ? reasonError : undefined}>{(control) => <input {...control} maxLength={500} value={reason} onChange={(event) => setReason(event.target.value)} />}</AdminField>
      {methods.method && <Fact>This records the return. {methods.method === "CASH" ? "Give the money yourself." : methods.method === "OTHER" ? "Send the money yourself." : `Send the money yourself: ${methodName(methods.method)}.`}{closed ? !endedWithoutHandover && " Returning everything marks the order as refunded." : " The order stays as it is."}</Fact>}
    </AdminDialog>
  );
}

/** Asks before an unpaid order or one for a later day leaves (#924). Payment and handover are one step. */
function HandoverDialog({ detail, facts, capabilities, retryKey, saving, failure, onSend, onClose }: DialogProps) {
  const { order } = detail;
  const { step, early, unpaid, owedCents } = facts;
  const methods = useMethod(detail);
  // Which of the two buttons is running.
  const [paying, setPaying] = useState(false);
  if (!step) return null;
  const words = STEPS[step].one;
  // Without payment access the page knows that the order is unpaid, not how much is owed.
  const stillOwed = owedCents > 0 ? `${orderMoney(owedCents)} is still to pay.` : "The order is still unpaid.";
  const takesPayment = unpaid && capabilities.canRecordPayment && methods.options.length > 0;
  function send(pay: boolean) {
    setPaying(pay);
    if (step === "OUT_FOR_DELIVERY") return onSend({ kind: "status", payload: { status: step, expectedVersion: order.version } }, `Order ${STEPS[step].past}`);
    const done = step === "PICKED_UP" ? "Handed over" : "Delivered";
    onSend({ kind: "handover", payload: { expectedVersion: order.version, idempotencyKey: retryKey, ...(pay && { payment: { amountCents: owedCents, method: methods.method } }) } }, pay ? `${orderMoney(owedCents)} recorded. ${done}.` : unpaid ? `${done}. ${stillOwed}` : `${done}.`);
  }
  const later = `${words}, pay later`;
  return (
    <AdminDialog title={unpaid ? order.customerName : `${words} before the planned day?`} description={unpaid ? order.publicReference : person(detail)} busy={saving} cancelLabel={takesPayment ? null : "Back"} onClose={onClose} onSubmit={() => send(takesPayment)} actions={takesPayment ? <>
      <AdminButton saving={saving && !paying} disabled={saving && paying} onClick={() => send(false)}>{later}</AdminButton>
      <AdminButton type="submit" kind="main" icon={<HandCoins aria-hidden="true" />} saving={saving && paying} disabled={saving && !paying}>{failure?.unknown ? "Try again" : `Take ${orderMoney(owedCents)} and ${words.toLowerCase()}`}</AdminButton>
    </> : <AdminButton type="submit" kind="main" saving={saving}>{failure?.unknown ? "Try again" : unpaid ? later : `${words} now`}</AdminButton>}>
      <Failure failure={failure} />
      {early && <AdminNote kind="blocking-warning" title={`This order is for ${orderDay(order.fulfillmentDate)}.`} text="Check that you have the right order." />}
      {owedCents > 0 && unpaid && <AdminDialogSum label="To collect">{orderMoney(owedCents)}</AdminDialogSum>}
      {takesPayment ? <MethodField label="Paid with" {...methods} /> : unpaid && <AdminNote kind="blocking-warning" title="The order is not paid." text="It stays unpaid after the handover." />}
    </AdminDialog>
  );
}

function FeeDialog({ detail, facts, saving, failure, onSend, onClose }: DialogProps) {
  const { order } = detail;
  const [fee, setFee] = useState("");
  const [checked, setChecked] = useState(false);
  const cents = parseEuros(fee);
  function submit() {
    setChecked(true);
    if (cents === null) return;
    onSend({ kind: "delivery-fee", payload: { expectedVersion: order.version, deliveryFeeCents: cents } }, `Delivery fee is ${orderMoney(cents)}`);
  }
  return (
    <AdminDialog title="Set delivery fee" description={deliveryAddress(order) || person(detail)} busy={saving} onClose={onClose} onSubmit={submit} actions={<AdminButton type="submit" kind="main" saving={saving}>{cents === null ? "Set fee" : `Set ${orderMoney(cents)}`}</AdminButton>}>
      <Failure failure={failure} />
      <EuroField label="Fee" value={fee} onChange={setFee} hint="Enter 0 for free delivery." error={checked && cents === null ? "Write the fee, such as 8 or 7,50." : undefined} />
      <dl className="ui-order-money">
        <div><dt>Berries</dt><dd>{orderMoney(order.itemSubtotalCents)}</dd></div>
        <div><dt>Delivery</dt><dd>{cents === null ? "Not set" : orderMoney(cents)}</dd></div>
        <div><dt>New total</dt><dd><strong>{cents === null ? "Not known yet" : orderMoney(order.itemSubtotalCents + cents)}</strong></dd></div>
      </dl>
      {facts.closed && <Fact>The order is already delivered, so you can set the fee only once.</Fact>}
    </AdminDialog>
  );
}

function PriceDialog({ detail, capabilities, saving, failure, onSend, onClose }: DialogProps) {
  const { order, paymentSummary } = detail;
  const delivery = order.fulfillmentMethod === "DELIVERY";
  const paidCents = paymentSummary?.paidCents ?? 0;
  const heldCents = paidCents - (paymentSummary?.refundedCents ?? 0);
  const feeOpen = canChangeDeliveryFee(order, paidCents > 0, capabilities.canOverrideDeliveryFee);
  const [price, setPrice] = useState(euroText(order.itemSubtotalCents));
  const [fee, setFee] = useState(order.deliveryFeeCents === null ? "" : euroText(order.deliveryFeeCents));
  const [reason, setReason] = useState("");
  const [checked, setChecked] = useState(false);
  const priceCents = parseEuros(price);
  const feeCents = delivery ? parseEuros(fee) : 0;
  // An empty fee leaves it open, until the order is on its way.
  const feeError = feeCents === null && (fee.trim() !== "" || mustKeepDeliveryFee(order)) ? "Write the fee, or 0 for free delivery." : undefined;
  const reasonError = reason.trim().length < 2 ? REASON_ERROR : undefined;
  function submit() {
    setChecked(true);
    if (priceCents === null || feeError || reasonError) return;
    onSend({ kind: "pricing", payload: { expectedVersion: order.version, itemSubtotalCents: priceCents, deliveryFeeCents: feeCents, reason: reason.trim() } }, feeCents === null ? "Price changed" : `The total is now ${orderMoney(priceCents + feeCents)}`);
  }
  return (
    <AdminDialog title="Change price" description={person(detail)} busy={saving} onClose={onClose} onSubmit={submit} actions={<AdminButton type="submit" kind="main" saving={saving}>Save price</AdminButton>}>
      <Failure failure={failure} />
      <EuroField label="Berries" value={price} onChange={setPrice} readOnly={!capabilities.canChangeItemPrice} hint={capabilities.canChangeItemPrice ? undefined : ITEM_PRICE_LOCKED_REASON} error={checked && priceCents === null ? AMOUNT_ERROR : undefined} />
      {delivery && <EuroField label="Delivery fee" value={fee} onChange={setFee} readOnly={!feeOpen} hint={!feeOpen ? DELIVERY_FEE_LOCKED_REASON : mustKeepDeliveryFee(order) ? undefined : "Leave it empty when it is not agreed yet."} error={checked ? feeError : undefined} />}
      <AdminField label="Reason" error={checked ? reasonError : undefined}>{(control) => <input {...control} maxLength={500} value={reason} placeholder="For example: discount for a regular customer" onChange={(event) => setReason(event.target.value)} />}</AdminField>
      <AdminDialogSum label="New total">{priceCents === null || feeCents === null ? "Not known yet" : orderMoney(priceCents + feeCents)}</AdminDialogSum>
      {heldCents > 0 && <Fact>The customer has already paid {orderMoney(heldCents)}.{priceCents !== null && feeCents !== null && priceCents + feeCents < heldCents && ` Return ${orderMoney(heldCents - priceCents - feeCents)} after this.`}</Fact>}
    </AdminDialog>
  );
}

function ProblemDialog({ detail, saving, failure, onSend, onClose }: DialogProps) {
  const [type, setType] = useState<string>("CUSTOMER_UNAVAILABLE");
  const [nextAction, setNextAction] = useState("");
  const [note, setNote] = useState("");
  const [checked, setChecked] = useState(false);
  const missing = !nextAction.trim();
  function submit() {
    setChecked(true);
    if (!missing) onSend({ kind: "delivery-exception", payload: { type, nextAction: nextAction.trim(), note: note.trim() || undefined } }, "Delivery problem recorded");
  }
  return (
    <AdminDialog title="Record a delivery problem" description={person(detail)} busy={saving} onClose={onClose} onSubmit={submit} actions={<AdminButton type="submit" kind="main" saving={saving}>Record problem</AdminButton>}>
      <Failure failure={failure} />
      <AdminField label="What happened">{(control) => <AdminSelect {...control} value={type} onChange={(event) => setType(event.target.value)}>{Object.entries(DELIVERY_PROBLEMS).map(([value, label]) => <option key={value} value={value}>{label}</option>)}</AdminSelect>}</AdminField>
      <AdminField label="What to do next" error={checked && missing ? "Write what somebody should do next." : undefined}>{(control) => <input {...control} maxLength={120} value={nextAction} placeholder="For example: call again at 17.00" onChange={(event) => setNextAction(event.target.value)} />}</AdminField>
      <AdminField label="More details" optional>{(control) => <textarea {...control} maxLength={1000} value={note} onChange={(event) => setNote(event.target.value)} />}</AdminField>
      <Fact>The order keeps its status and its day.</Fact>
    </AdminDialog>
  );
}

const OUTCOMES: Partial<Record<OrderStatus, { label: string; done: string }>> = {
  CANCELLED_BY_CUSTOMER: { label: "Customer cancelled", done: "cancelled" },
  CUSTOMER_DECLINED: { label: "Customer declined", done: "declined" },
  CANCELLED: { label: "Shop cancelled", done: "cancelled" },
  NO_SHOW: { label: "Customer did not come", done: "marked as no-show" },
  REJECTED: { label: "Rejected at handover", done: "rejected" },
};

function CancelDialog({ detail, facts, saving, failure, onSend, onClose }: DialogProps) {
  const { order } = detail;
  const { heldCents } = facts;
  // Only what the order's status allows, the customer's own choice first.
  const outcomes = (Object.keys(OUTCOMES) as OrderStatus[]).filter((status) => facts.outcomes.some((outcome) => outcome.status === status));
  const [chosen, setChosen] = useState(outcomes[0]);
  const outcome = outcomes.includes(chosen) ? chosen : outcomes[0];
  const why = WHY_CANCEL[order.fulfillmentMethod];
  const [reason, setReason] = useState(facts.asksCancel ? `${why[0].toUpperCase()}${why.slice(1)}. Asked on the order’s page.` : "");
  const [checked, setChecked] = useState(false);
  const reasonError = reason.trim().length < 2 ? REASON_ERROR : undefined;
  function submit() {
    setChecked(true);
    if (!reasonError) onSend({ kind: "status", payload: { status: outcome, expectedVersion: order.version, reason: reason.trim() } }, `${order.publicReference} ${OUTCOMES[outcome]!.done}`);
  }
  return (
    <AdminDialog title="Cancel this order?" description={`${order.customerName}, ${orderLitres(order.volumeMl)} ${order.productNameEn.toLowerCase()}`} busy={saving} cancelLabel={/* Keeping it is a decision of its own then. */ facts.asksCancel ? "Back" : "Keep order"} onClose={onClose} onSubmit={submit} actions={<AdminButton type="submit" kind="danger" saving={saving}>Cancel order</AdminButton>}>
      <Failure failure={failure} />
      <AdminField label="What happened">{(control) => <AdminSelect {...control} value={outcome} onChange={(event) => setChosen(event.target.value as OrderStatus)}>{outcomes.map((status) => <option key={status} value={status}>{OUTCOMES[status]!.label}</option>)}</AdminSelect>}</AdminField>
      <AdminField label="Reason" error={checked ? reasonError : undefined}>{(control) => <textarea {...control} maxLength={500} value={reason} placeholder="For example: found berries elsewhere" onChange={(event) => setReason(event.target.value)} />}</AdminField>
      <Fact>{orderLitres(order.volumeMl)} go back on sale for {orderDay(order.fulfillmentDate)}.</Fact>
      {heldCents !== undefined && heldCents > 0 && <AdminNote kind="blocking-warning" text={`The customer has paid ${orderMoney(heldCents)}. You can record the return after this.`} />}
    </AdminDialog>
  );
}

/** Keeps an order that the customer asked to cancel (#1221). Staff contact the customer first. */
function KeepDialog({ detail, facts, saving, failure, onSend, onClose }: DialogProps) {
  const { order } = detail;
  const [channel, setChannel] = useState<ContactChannel | null>(null);
  const [checked, setChecked] = useState(false);
  const who = firstName(order.customerName);
  function submit() {
    setChecked(true);
    if (channel) onSend({ kind: "keep", payload: { expectedVersion: order.version, contactChannel: channel } }, "The order is kept");
  }
  return (
    <AdminDialog title="Keep the order?" description={[`Contact ${who} first, then keep it.`, contactOf(facts.row)].filter(Boolean).join(" ")} busy={saving} cancelLabel="Back" onClose={onClose} onSubmit={submit} actions={<AdminButton type="submit" kind="main" saving={saving}>Keep the order</AdminButton>}>
      <Failure failure={failure} />
      <ContactQuestion who={who} value={channel} checked={checked} onChange={setChannel} />
    </AdminDialog>
  );
}

/** A new owner takes the number from a saved customer, so it is asked once more. */
function NewOwnerDialog({ detail, saving, failure, onSend, onClose }: DialogProps) {
  const { order, whoOrders } = detail;
  if (whoOrders?.kind !== "OWNER") return null;
  const { customer, fields, emptied } = whoOrders;
  const name = order.customerName.trim();
  const nouns = nounsOf(fields);
  const left = emptied.map((field) => NONE_LEFT[field]).join(" and no ");
  return (
    <AdminDialog title={`Is ${firstName(name)} the new owner of the ${nouns}?`} description={fields.map((field) => readable(order[field]!)).join(", ")} busy={saving} onClose={onClose}
      onSubmit={() => onSend({ kind: "customer-identity", payload: { expectedVersion: order.version, answer: { answer: "NEW_OWNER", customerId: customer.id, version: customer.version } } }, `${name} is a new customer`)}
      actions={<AdminButton type="submit" kind="main" saving={saving}>Yes, new owner</AdminButton>}>
      <Failure failure={failure} />
      <Fact>{name} becomes a new customer with this order. The {nouns} {fields.length > 1 ? "leave" : "leaves"} the profile of {customer.name}.{left && ` ${firstName(customer.name)} then has no ${left} saved.`} The old orders of {firstName(customer.name)} stay.</Fact>
    </AdminDialog>
  );
}

function DeleteDialog({ detail, facts, saving, failure, onSend, onClose }: DialogProps) {
  const { order } = detail;
  if (staysInSales({ ...order, ...detail.paymentSummary })) return <AdminConfirmDialog open blocked title={`${order.publicReference} cannot be deleted`} description={`${STAYS_IN_SALES} ${facts.closed ? "Archive it instead." : "Cancel it instead."}`} cancelLabel="Close" onCancel={onClose} onConfirm={() => {}} />;
  return <DeleteOrderDialog publicReference={order.publicReference} description={`${order.isTest ? "This test order" : `The order of ${order.customerName}`} cannot be brought back.${!holdsLitres(order) ? "" : ` ${orderLitres(order.volumeMl)} go back on sale for ${orderDay(order.fulfillmentDate)}.`}`} saving={saving} failure={failure} onClose={onClose} onDelete={(payload) => onSend({ kind: "delete", payload }, `${order.publicReference} deleted`)} />;
}

export function deliveryAddress({ streetAddress, postalCode, city }: OrderDetail["order"]) {
  return streetAddress ? [streetAddress, [postalCode, city].filter(Boolean).join(" ")].filter(Boolean).join(", ") : "";
}
export const paymentAccessNote = `Payments are hidden. Ask an admin for the permission “${permissionLabel("orders.payment.read")}”.`;
