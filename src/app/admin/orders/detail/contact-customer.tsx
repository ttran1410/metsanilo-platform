"use client";

import { useEffect, useState, useSyncExternalStore, type ReactNode } from "react";
import { usePathname } from "next/navigation";
import { createPortal } from "react-dom";
import { CircleCheck, Copy, MessageSquare } from "lucide-react";
import { firstName, orderMessage, type MessageMoment } from "@/domain/order-message";
import type { ContactChannel, OrderStatus } from "@/domain/order-transitions";
import { formatPhone, phoneDigits } from "@/domain/phone-number";
import { CHANNELS } from "../../customers/[id]/customer-activity";
import { AdminDialog } from "../../presentation";
import { shopToday } from "../../shared/shop-location";
import { AdminButton, AdminField, AdminRadioCards } from "../../ui/admin-controls";
import { AdminNote } from "../../ui/admin-messages";
import type { OrderFailure } from "../actions/order-page-requests";
import { facebookLink, stepLabel } from "../list/order-presentation";
import type { AdminOrder } from "../types/admin-order";
import "./contact-customer.css";

/** Staff contact the customer before they confirm, and tell them when the berries are ready or on their way (#925). */

/** By phone number, or else the ways the order has. */
function waysToContact({ mobile, email, facebookProfile }: AdminOrder): ContactChannel[] {
  const others: ContactChannel[] = [...(email ? ["EMAIL" as const] : []), ...(facebookProfile ? ["FACEBOOK" as const] : [])];
  return mobile || others.length === 0 ? ["PHONE", "SMS", "WHATSAPP"] : others;
}
const contactOf = ({ mobile, email, facebookProfile }: AdminOrder) => mobile ? formatPhone(mobile) : email ?? facebookProfile;

const OPEN: Partial<Record<ContactChannel, string>> = { SMS: "Open text message", WHATSAPP: "Open WhatsApp", EMAIL: "Open email", FACEBOOK: "Open Facebook" };
/** Opens the message in the person's own app. Facebook takes no text, so there staff copy it first. */
function messageLink({ mobile, email, facebookProfile }: AdminOrder, way: ContactChannel, text: string) {
  const body = encodeURIComponent(text);
  if (way === "SMS" && mobile) return `sms:${mobile}?&body=${body}`; // iPhone reads "&body", Android "?body".
  if (way === "WHATSAPP" && mobile) return `https://wa.me/${phoneDigits(mobile)}?text=${body}`;
  if (way === "EMAIL" && email) return `mailto:${email}?body=${body}`;
  return way === "FACEBOOK" ? facebookLink(facebookProfile) : null;
}

/** The ready message, which can be changed, and the ways to send it. Nothing is sent or kept by the system. */
function ReadyMessage({ order, ways, text, onText }: { order: AdminOrder; ways: ContactChannel[]; text: string; onText: (text: string) => void }) {
  const [copied, setCopied] = useState("");
  return <>
    <AdminField label="Message">{(control) => <textarea {...control} rows={5} lang={order.locale} value={text} onChange={(event) => onText(event.target.value)} />}</AdminField>
    <div className="ui-contact-ways">
      {ways.map((way) => {
        const link = messageLink(order, way, text);
        return link && <a key={way} className="ui-button ui-button-second ui-button-medium" href={link} {...(link.startsWith("http") && { target: "_blank", rel: "noreferrer" })}><MessageSquare aria-hidden="true" />{OPEN[way]}</a>;
      })}
      <AdminButton icon={<Copy aria-hidden="true" />} onClick={() => void navigator.clipboard.writeText(text).then(() => setCopied(text), () => undefined)}>{copied && copied === text ? "Copied" : "Copy the message"}</AdminButton>
    </div>
  </>;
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
  /** Until somebody changes the message it follows the order, which loads again when somebody else changed it. */
  const [typed, setTyped] = useState<string | null>(null);
  const who = one ? firstName(order.customerName) : "the customers";
  const ways = [...new Set(orders.flatMap(waysToContact))];
  function submit() {
    setChecked(true);
    if (channel) onConfirm(channel);
  }
  return (
    <AdminDialog title={one ? "Confirm the order" : `${stepLabel("CONFIRMED", orders.length)}?`} description={[`Contact ${who} first, then confirm.`, one && contactOf(order)].filter(Boolean).join(" ")} busy={saving} onClose={onClose} onSubmit={submit}
      actions={<AdminButton type="submit" kind="main" icon={<CircleCheck aria-hidden="true" />} saving={saving}>{one ? "Confirm order" : stepLabel("CONFIRMED", orders.length)}</AdminButton>}>
      {failure && <AdminNote kind="blocking-error" title={failure.title} text={failure.text} />}
      {children}
      <div className="ui-field ui-contact-how">
        <span className="ui-field-label">How did you contact {who}?</span>
        <AdminRadioCards label={`How did you contact ${who}?`} value={channel} options={ways.map((value) => ({ value, label: CHANNELS[value] }))} error={checked && !channel ? `Choose how you contacted ${who}.` : undefined} onChange={setChannel} />
      </div>
      {one && channel && channel !== "PHONE" && <ReadyMessage order={order} ways={[channel]} text={typed ?? orderMessage(order, "CONFIRMED", shopToday())} onText={setTyped} />}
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
  return open && createPortal(<WriteDialog {...open} onClose={() => setWriting(null)} />, document.querySelector(".admin-app") ?? document.body);
}

function WriteDialog({ order, moment, onClose }: { order: AdminOrder; moment: MessageMoment; onClose: () => void }) {
  const [text, setText] = useState(() => orderMessage(order, moment, shopToday()));
  return <AdminDialog title={`Write to ${firstName(order.customerName)}`} description={contactOf(order)} onClose={onClose} onSubmit={() => {}}>
    <ReadyMessage order={order} ways={waysToContact(order)} text={text} onText={setText} />
  </AdminDialog>;
}
