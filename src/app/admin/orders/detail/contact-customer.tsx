"use client";

import { useEffect, useState, useSyncExternalStore, type ReactNode } from "react";
import { usePathname } from "next/navigation";
import { createPortal } from "react-dom";
import { CircleCheck, Copy, MessageSquare } from "lucide-react";
import { firstName, LINK_PLACE, orderMessage, type MessageMoment } from "@/domain/order-message";
import { CONTACT_CHANNELS, type ContactChannel, type OrderStatus } from "@/domain/order-transitions";
import { formatPhone } from "@/domain/phone-number";
import { CHANNELS } from "../../customers/[id]/customer-activity";
import { AdminDialog } from "../../presentation";
import { messageLink, withPrivateLink, type MessageWay } from "../../shared/message-link";
import { shopToday } from "../../shared/shop-location";
import { AdminButton, AdminField, AdminRadioCards } from "../../ui/admin-controls";
import { usePhone } from "../../ui/admin-list";
import { AdminNote, showAdminToast } from "../../ui/admin-messages";
import type { OrderFailure } from "../actions/order-page-requests";
import { stepLabel } from "../list/order-presentation";
import type { AdminOrder } from "../types/admin-order";
import "./contact-customer.css";

/** Staff contact the customer before they confirm, and tell them when the berries are ready or on their way (#925). */

/** Where a message after Mark ready or Send out can go: to the phone number, or else what the order has. */
export const waysToWrite = ({ mobile }: AdminOrder): MessageWay[] => mobile ? ["SMS", "WHATSAPP"] : ["EMAIL", "FACEBOOK"];
export const contactOf = ({ mobile, email, facebookProfile }: AdminOrder) => mobile ? formatPhone(mobile) : email ?? facebookProfile;

const OPEN: Partial<Record<MessageWay, string>> = { SMS: "Open text message", WHATSAPP: "Open WhatsApp", EMAIL: "Open email", FACEBOOK: "Open Facebook" };
/** The ready message, which can be changed, and the ways to send it. Nothing is sent or kept by the system. */
export function ReadyMessage({ order, ways, text, onText, page, onUse }: {
  order: AdminOrder; ways: MessageWay[]; text: string; onText: (text: string) => void;
  /** The address of the customer's page, which takes the place of `LINK_PLACE`. The window then has no other main button (#1219). */
  page?: { path: string; hint: string };
  /** Staff opened or copied the message. Nobody can know if it was sent. */
  onUse?: () => void;
}) {
  const phone = usePhone();
  const [copied, setCopied] = useState("");
  const missing = page && !text.includes(LINK_PLACE);
  const message = page ? withPrivateLink(text, page.path) : text;
  // A computer often cannot send a text message, and Facebook takes no text.
  const mainWay = page && phone ? ways.find((way) => way !== "FACEBOOK" && messageLink(order, way, message)) : null;
  return <>
    <AdminField label="Message" hint={page?.hint} error={missing ? `The message has no link now. Write ${LINK_PLACE} where it should be.` : undefined}>{(control) => <textarea {...control} rows={5} lang={order.locale} value={text} onChange={(event) => onText(event.target.value)} />}</AdminField>
    <div className="ui-contact-ways">
      {ways.map((way) => {
        const link = messageLink(order, way, message);
        return link && <a key={way} className={`ui-button ui-button-${way === mainWay ? "main" : "second"} ui-button-medium`} href={link} onClick={onUse} {...(link.startsWith("http") && { target: "_blank", rel: "noreferrer" })}><MessageSquare aria-hidden="true" />{OPEN[way]}</a>;
      })}
      <AdminButton kind={page && !mainWay ? "main" : "second"} icon={<Copy aria-hidden="true" />} onClick={() => void navigator.clipboard.writeText(message).then(() => { setCopied(text); onUse?.(); }, () => showAdminToast("The message was not copied. Try again."))}>{copied && copied === text ? "Copied" : "Copy the message"}</AdminButton>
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
        <AdminRadioCards label={`How did you contact ${who}?`} value={channel} options={CONTACT_CHANNELS.map((value) => ({ value, label: CHANNELS[value] }))} error={checked && !channel ? `Choose how you contacted ${who}.` : undefined} onChange={setChannel} />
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
  const [text, setText] = useState(() => orderMessage(order, moment, shopToday()));
  return <AdminDialog title={`Write to ${firstName(order.customerName)}`} description={contactOf(order)} onClose={onClose} onSubmit={() => {}}>
    <ReadyMessage order={order} ways={waysToWrite(order)} text={text} onText={setText} />
  </AdminDialog>;
}
