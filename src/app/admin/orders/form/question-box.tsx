import type { ReactNode, RefObject } from "react";
import { Info, TriangleAlert } from "lucide-react";
import { nameFits, type ContactField } from "@/domain/customer-search";
import type { AskedCustomer, CustomerQuestion } from "@/domain/order-customer";
import { formatPhone } from "@/domain/phone-number";
import { dateKeyInTimezone } from "@/lib/format";
import { countOrders } from "../../customers/customer-presentation";
import { shopTimezone } from "../../shared/shop-location";
import { AdminButton } from "../../ui/admin-controls";
import { orderDay } from "../list/order-presentation";
import "./question-box.css";

/** What the question about the customer looks like and says, in the order forms (#1176) and on the order page (#1177). */

export const NOUN = { mobile: "number", email: "email", facebookProfile: "Facebook name" } satisfies Record<ContactField, string>;
export const NONE_LEFT = { mobile: "phone number", email: "email", facebookProfile: "Facebook name" } satisfies Record<ContactField, string>;
export const firstName = (name: string) => name.trim().split(/\s+/)[0];
export const readable = (saved: string) => saved.startsWith("+") ? formatPhone(saved) : saved;
export const withOrders = (customer: AskedCustomer) => `${customer.name}, ${countOrders(customer.orders)}`;

export type Answer = { label: string; onAnswer: () => void };

/** When they last ordered, else when the profile was saved. */
function dayOf({ lastDay, savedAt }: AskedCustomer) {
  if (lastDay) return `last ${orderDay(lastDay, { names: false })}`;
  return savedAt ? `saved ${orderDay(dateKeyInTimezone(shopTimezone(), savedAt), { names: false })}` : null;
}

/** One button for each customer. Those that would read the same also say a day (#921). */
export function customerAnswers<Asked extends AskedCustomer>(customers: Asked[], onChoose: (customer: Asked) => () => void, label: (customer: Asked) => string = withOrders): Answer[] {
  const labels = customers.map(label);
  return customers.map((customer, index) => {
    const isAlone = labels.indexOf(labels[index]) === labels.lastIndexOf(labels[index]);
    const day = isAlone ? null : dayOf(customer);
    return { label: day ? `${labels[index]}, ${day}` : labels[index], onAnswer: onChoose(customer) };
  });
}

/** The same name, but nothing that proves it is the same person. */
export function sameNameNote(name: string, { customers }: Extract<CustomerQuestion, { kind: "SAME_NAME" }>, onChoose: (customer: AskedCustomer) => void, onNew: () => void): { text: string; answers: Answer[] } {
  const isNew: Answer = { label: "No, a new customer", onAnswer: onNew };
  if (customers.length > 1) return {
    text: `${customers.length} customers have this name. Is it one of them?`,
    answers: [...customerAnswers(customers, (customer) => () => onChoose(customer), (customer) => customer.saved ? `${customer.name}, ${readable(customer.saved)}` : withOrders(customer)), isNew],
  };
  const [customer] = customers;
  const known = nameFits(name, customer.name) ? `${name} is already a customer` : `${name} already orders under ${customer.name}`;
  return { text: `${known}${customer.saved ? `, with ${readable(customer.saved)}` : ""}. Is it the same person?`, answers: [{ label: "Yes, same person", onAnswer: () => onChoose(customer) }, isNew] };
}

/** The box stays in the page when it is empty, so a screen reader hears what comes into it. */
export function QuestionBox({ box, note, disabled, isQuestion }: { box: RefObject<HTMLDivElement | null>; note: { tone: "needs" | "new"; text: ReactNode; answers: Answer[] } | null; disabled: boolean; isQuestion: boolean }) {
  const Icon = note?.tone === "needs" ? TriangleAlert : Info;
  return (
    <div ref={box} role="status" tabIndex={-1} className="ui-entry-ask" data-open={isQuestion || undefined}>
      {note && <div className={`ui-note ui-note-${note.tone}`}>
        <Icon aria-hidden="true" />
        <p>{note.text}</p>
        <div className="ui-entry-answers">{note.answers.map(({ label, onAnswer }, index) => <AdminButton key={`${index} ${label}`} size="small" disabled={disabled} onClick={() => {
          onAnswer();
          // The pressed button goes away. What comes next stands in the same place.
          box.current?.focus();
        }}>{label}</AdminButton>)}</div>
      </div>}
    </div>
  );
}
