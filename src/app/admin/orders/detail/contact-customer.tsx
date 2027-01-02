"use client";

import { useEffect, useState, useSyncExternalStore, type ReactNode } from "react";
import { usePathname } from "next/navigation";
import { createPortal } from "react-dom";
import { CircleCheck, Copy, MessageSquare } from "lucide-react";
import { firstName, LINK_PLACE, orderMessage, type MessageMoment } from "@/domain/order-message";
import { asksToCancel, CONTACT_CHANNELS, WHY_CANCEL, type ContactChannel, type OrderStatus } from "@/domain/order-transitions";
import { formatPhone } from "@/domain/phone-number";
import { CHANNELS } from "../../customers/[id]/customer-activity";
import { AdminDialog } from "../../presentation";
import { messageLink, withPrivateLink, type MessageWay } from "../../shared/message-link";
import { shopToday } from "../../shared/shop-location";
import { AdminButton, AdminField, AdminRadioCards } from "../../ui/admin-controls";
import { usePhone } from "../../ui/admin-list";
import { AdminNote, useAdminCopy } from "../../ui/admin-messages";
import type { OrderFailure } from "../actions/order-page-requests";
import { stepLabel } from "../list/order-presentation";
import type { AdminOrder } from "../types/admin-order";
import { useLinkForMessage } from "./order-link-request";
import "./contact-customer.css";

/** Staff contact the customer before they confirm, and tell them when the berries are ready or on their way (#925). */

/** Where a message after Mark ready or Send out can go: to the phone number, or else what the order has. */
export const waysToWrite = ({ mobile }: AdminOrder): MessageWay[] => mobile ? ["SMS", "WHATSAPP"] : ["EMAIL", "FACEBOOK"];
export const contactOf = ({ mobile, email, facebookProfile }: AdminOrder) => mobile ? formatPhone(mobile) : email ?? facebookProfile;

const OPEN: Partial<Record<MessageWay, string>> = { SMS: "Open text message", WHATSAPP: "Open WhatsApp", EMAIL: "Open email", FACEBOOK: "Open Facebook" };
/** The ready message, which can be changed, and the ways to send it. Nothing is sent or kept by the system. */
export function ReadyMessage({ order, ways, text, onText, page, secondary = !page, takeFocus, onUse }: {
  order: AdminOrder; ways: MessageWay[]; text: string; onText: (text: string) => void;
  /** The address of the customer's page, which takes the place of `LINK_PLACE` (#1219). */
  page?: { path: string; hint: string };
  /** The window has its own main button. */
  secondary?: boolean;
  /** For a message that shows after the window opened, when only the close button was there to take the focus. */
  takeFocus?: boolean;
  /** Staff opened or copied the message. Nobody can know if it was sent. */
  onUse?: () => void;
}) {
  const phone = usePhone();
  const [copied, setCopied] = useState("");
  const { copy, note: notCopied } = useAdminCopy();
  const missing = page && !text.includes(LINK_PLACE);
  const message = page ? withPrivateLink(text, page.path) : text;
  // A computer often cannot send a text message, and Facebook takes no text.
  const mainWay = !secondary && phone ? ways.find((way) => way !== "FACEBOOK" && messageLink(order, way, message)) : null;
  return <>
    <AdminField label="Message" hint={page?.hint} error={missing ? `The message has no link now. Write ${LINK_PLACE} where it should be.` : undefined}>{(control) => <textarea {...control} autoFocus={takeFocus} rows={5} lang={order.locale} value={text} onChange={(event) => onText(event.target.value)} />}</AdminField>
    <div className="ui-contact-ways">
      {ways.map((way) => {
        const link = messageLink(order, way, message);
        return link && <a key={way} className={`ui-button ui-button-${way === mainWay ? "main" : "second"} ui-button-medium`} href={link} onClick={onUse} {...(link.startsWith("http") && { target: "_blank", rel: "noreferrer" })}><MessageSquare aria-hidden="true" />{OPEN[way]}</a>;
      })}
      <AdminButton kind={!secondary && !mainWay ? "main" : "second"} icon={<Copy aria-hidden="true" />} onClick={() => copy(message, "The message was not copied. Try again.", () => { setCopied(text); onUse?.(); })}>{copied && copied === text ? "Copied" : "Copy the message"}</AdminButton>
    </div>
    {notCopied}
  </>;
}

export const linkHint = ({ customerName }: AdminOrder) => `${LINK_PLACE} becomes ${firstName(customerName)}’s own link.`;

/** The ready message of a step, with the order's link when there is one (#1220). */
function StepMessage({ order, moment, ways, typed, onType, secondary }: {
  order: AdminOrder; moment: MessageMoment; ways: MessageWay[];
  /** Null until somebody changes the message: it then follows the order, which loads again when somebody else changed it. */
  typed: string | null; onType: (text: string) => void; secondary?: boolean;
}) {
  const address = useLinkForMessage(order.id);
  if (address === undefined) return <p role="status">Getting the link…</p>;
  return <ReadyMessage order={order} ways={ways} secondary={secondary} takeFocus={!secondary} text={typed ?? orderMessage(order, moment, shopToday(), { withLink: address !== null })} onText={onType}
    page={address ? { path: address, hint: linkHint(order) } : undefined} />;
}

/** How staff contacted the customer, before they confirm or keep the order. Nothing is chosen beforehand. */
export function ContactQuestion({ who, value, checked, onChange }: { who: string; value: ContactChannel | null; /** Somebody tried to go on. */ checked: boolean; onChange: (channel: ContactChannel) => void }) {
  return <div className="ui-field ui-contact-how">
    <span className="ui-field-label">How did you contact {who}?</span>
    <AdminRadioCards label={`How did you contact ${who}?`} value={value} options={CONTACT_CHANNELS.map((channel) => ({ value: channel, label: CHANNELS[channel] }))} error={checked && !value ? `Choose how you contacted ${who}.` : undefined} onChange={onChange} />
  </div>;
}

/** Staff can still confirm: they may have agreed with the customer that the order stays (#1401). */
function CancelRequestWarning({ orders }: { orders: AdminOrder[] }) {
  const asking = orders.filter(asksToCancel);
  if (!asking.length) return null;
  const [order] = asking;
  if (orders.length === 1) return <AdminNote kind="blocking-warning" title={`${firstName(order.customerName)} ${WHY_CANCEL[order.fulfillmentMethod]}.`} text="Asked on the order’s page to cancel. You can still confirm. The request stays open." />;
  // A hyphen that does not break keeps each order number on one line of a phone.
  const names = asking.map(({ publicReference, customerName }) => `${publicReference.replace("-", "\u2011")}, ${customerName}`).join("; ");
  return <AdminNote kind="blocking-warning" title={`${asking.length} of ${orders.length} customers ${asking.length === 1 ? "asks" : "ask"} to cancel.`} text={`${names}. You can still confirm. ${asking.length === 1 ? "The request stays" : "The requests stay"} open.`} />;
}

/** The one window before Confirm, for one order or several. Without an answer nothing is confirmed. */
export function ConfirmOrdersDialog({ orders, saving = false, failure, onConfirm, onClose, children }: {
  orders: AdminOrder[];
  saving?: boolean;
  failure?: OrderFailure | null;
  onConfirm: (channel: ContactChannel) => void;
  onClose: () => void;
  /** Which orders, when there are several. */
  children?: ReactNode;
}) {
  const [order] = orders;
  const one = orders.length === 1;
  const [channel, setChannel] = useState<ContactChannel | null>(null);
  const [checked, setChecked] = useState(false);
  const [typed, setTyped] = useState<string | null>(null);
  const who = one ? firstName(order.customerName) : "the customers";
  function submit() {
    setChecked(true);
    if (channel) onConfirm(channel);
  }
  return (
    <AdminDialog title={one ? "Confirm the order" : `${stepLabel("CONFIRMED", orders.length)}?`} description={[`Contact ${who} first, then confirm.`, one && contactOf(order)].filter(Boolean).join(" ")} busy={saving} onClose={onClose} onSubmit={submit}
      actions={<AdminButton type="submit" kind="main" icon={<CircleCheck aria-hidden="true" />} saving={saving}>{one ? "Confirm order" : stepLabel("CONFIRMED", orders.length)}</AdminButton>}>
      {failure && <AdminNote kind="blocking-error" title={failure.title} text={failure.text} />}
      {children}
      <CancelRequestWarning orders={orders} />
      <ContactQuestion who={who} value={channel} checked={checked} onChange={setChannel} />
      {one && channel && channel !== "PHONE" && <StepMessage order={order} moment="CONFIRMED" ways={[channel]} typed={typed} onType={setTyped} secondary />}
      {!one && <p className="ui-field-hint">Confirm an order by itself to get a ready message for its customer.</p>}
    </AdminDialog>
  );
}

let writing: { order: AdminOrder; moment: MessageMoment } | null = null;
const listeners = new Set<() => void>();
function setWriting(next: typeof writing) {
  writing = next;
  listeners.forEach((listener) => listener());
}
const subscribe = (listener: () => void) => { listeners.add(listener); return () => { listeners.delete(listener); }; };

/** A dialog of something inside the page. Outside it, so that the styles of the page do not reach the dialog. */
export const overPage = (dialog: ReactNode) => createPortal(dialog, document.querySelector(".admin-app") ?? document.body);

/** For the message that a step worked: a button that opens a ready message for the customer. Nothing opens by itself. */
export function writeToCustomer(order: AdminOrder, step: OrderStatus) {
  if ((step !== "READY" && step !== "OUT_FOR_DELIVERY") || !contactOf(order)) return undefined;
  return { label: `Write to ${firstName(order.customerName)}`, onClick: () => setWriting({ order, moment: step }) };
}

/** Rendered once, in the admin layout, because the button stays when the page changes. An open message closes with its page. */
export function CustomerMessageRegion() {
  const open = useSyncExternalStore(subscribe, () => writing, () => null);
  const path = usePathname();
  useEffect(() => () => setWriting(null), [path]);
  return open && overPage(<WriteDialog {...open} onClose={() => setWriting(null)} />);
}

function WriteDialog({ order, moment, onClose }: { order: AdminOrder; moment: MessageMoment; onClose: () => void }) {
  const [typed, setTyped] = useState<string | null>(null);
  return <AdminDialog title={`Write to ${firstName(order.customerName)}`} description={contactOf(order)} onClose={onClose} onSubmit={() => {}}>
    <StepMessage order={order} moment={moment} ways={waysToWrite(order)} typed={typed} onType={setTyped} />
  </AdminDialog>;
}
