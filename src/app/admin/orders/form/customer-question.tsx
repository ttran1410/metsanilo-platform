import { useRef, type ReactNode } from "react";
import { Info, TriangleAlert } from "lucide-react";
import { isSameFullName, isSameName } from "@/domain/customer-search";
import type { AskedCustomer, ContactField, CustomerQuestion } from "@/domain/order-customer";
import { formatPhone } from "@/domain/phone-number";
import { countOrders } from "../../customers/customer-presentation";
import { AdminButton, AdminSegmented } from "../../ui/admin-controls";
import type { OrderDraft, SetDraft } from "./order-form-model";
import { Choices } from "./order-form-parts";
import type { OrderCustomer } from "./use-order-customer";

const NOUN = { mobile: "number", email: "email", facebookProfile: "Facebook name" } satisfies Record<ContactField, string>;
const NONE_LEFT = { mobile: "phone number", email: "email", facebookProfile: "Facebook name" } satisfies Record<ContactField, string>;
const firstName = (name: string) => name.trim().split(/\s+/)[0];
const readable = (saved: string) => saved.startsWith("+") ? formatPhone(saved) : saved;

type Props = { who: OrderCustomer; draft: OrderDraft; set: SetDraft; past?: boolean; /** Offers the answers that change a saved customer. */ canChangeCustomers: boolean; canRead: boolean };
type Answer = { label: string; onAnswer: () => void };

/** What the order waits for, in words, with one button per answer (#1176). */
function wordsOf(question: CustomerQuestion, { who, draft, set, past, canChangeCustomers }: Props): { text: string; answers: Answer[] } {
  const name = draft.customerName.trim();
  const choose = (customer: AskedCustomer, keepName = false): Answer["onAnswer"] => () => void who.pick(customer, { keepName });
  const shares = ({ id, version }: AskedCustomer) => who.give({ answer: "SHARED", customerId: id, version }, ["customerName"]);
  switch (question.kind) {
    case "CHOOSE": return {
      text: `${question.customers.length} profiles have this ${NOUN[question.field]}. Which one is it?`,
      // A name that is neither of theirs stays, and is the next question.
      answers: question.customers.map((customer) => ({ label: `${customer.name}, ${countOrders(customer.orders)}`, onAnswer: choose(customer, true) })),
    };
    case "OWNER": {
      const { customer, field, isSaved } = question;
      return {
        text: `This ${NOUN[field]} belongs to ${customer.name}, ${countOrders(customer.orders)}. Who is ordering?`,
        answers: [
          { label: customer.name, onAnswer: choose(customer) },
          ...(canChangeCustomers ? [{ label: `${firstName(name)}, they share the ${NOUN[field]}`, onAnswer: () => void who.pick(customer, { keepName: true, then: () => shares(customer) }) }] : []),
          ...(canChangeCustomers && !past ? [{ label: `${firstName(name)}, new owner of the ${NOUN[field]}`, onAnswer: () => who.moveContact({ answer: "NEW_OWNER", field, customerId: customer.id, version: customer.version }, { field, from: customer.name, to: name, isSaved }) }] : []),
        ],
      };
    }
    case "OTHER_OWNER": {
      const { customer, owner, field, saved } = question;
      return {
        text: `This ${NOUN[field]} belongs to ${owner.name}, not to ${customer.name}.`,
        answers: [{ label: `Use ${owner.name}`, onAnswer: choose(owner) }, { label: saved ? `Put back ${readable(saved)}` : `Remove the ${NOUN[field]}`, onAnswer: () => set({ [field]: saved ?? "" }) }],
      };
    }
    case "NAME": {
      const { customer, sharesNumber } = question;
      return {
        text: `You chose ${customer.name}, but the name is “${name}”. Who is ordering?`,
        answers: [
          { label: customer.name, onAnswer: () => set({ customerName: customer.name }) },
          ...(canChangeCustomers ? [{ label: `${firstName(name)}, ${sharesNumber ? "they share the number" : "same customer"}`, onAnswer: () => shares(customer) }] : []),
          { label: "Somebody else", onAnswer: () => who.choose(null) },
        ],
      };
    }
    case "DETAIL": {
      const { customer, field, saved } = question;
      const give = (answer: "SAVE" | "ONCE") => () => who.give({ answer, field, customerId: customer.id, version: customer.version }, [field]);
      return {
        text: `${customer.name} has another ${NOUN[field]} saved${saved ? `: ${readable(saved)}` : ""}.`,
        answers: [
          ...(canChangeCustomers ? [{ label: `Save the new ${NOUN[field]}`, onAnswer: give("SAVE") }] : []),
          { label: "Only for this order", onAnswer: give("ONCE") },
          ...(saved ? [{ label: "Put the saved one back", onAnswer: () => set({ [field]: saved }) }] : []),
        ],
      };
    }
    case "SAME_NAME": {
      const { customers } = question;
      const isNew: Answer = { label: "No, a new customer", onAnswer: () => who.give({ answer: "NEW_CUSTOMER", customerIds: customers.map(({ id }) => id) }, ["customerName", "mobile"]) };
      if (customers.length > 1) return {
        text: `${customers.length} customers have this name. Is it one of them?`,
        answers: [...customers.map((customer) => ({ label: `${customer.name}, ${customer.saved ? readable(customer.saved) : countOrders(customer.orders)}`, onAnswer: choose(customer, true) })), isNew],
      };
      const [customer] = customers;
      const known = isSameFullName(customer.name, name) || isSameName(customer.name, name) ? `${name} is already a customer` : `${name} already orders under ${customer.name}`;
      return { text: `${known}${customer.saved ? `, with ${readable(customer.saved)}` : ""}. Is it the same person?`, answers: [{ label: "Yes, same person", onAnswer: choose(customer, true) }, isNew] };
    }
  }
}

/** The open question, or what will happen without one. The box stays in the page, so a screen reader hears what comes into it. */
export function CustomerQuestionNote(props: Props) {
  const { who, draft, canRead } = props;
  const box = useRef<HTMLDivElement>(null);
  const { question, offer, move } = who;
  let note: { tone: "needs" | "new"; text: string; answers: Answer[] } | null = null;
  if (question) note = { tone: "needs", ...wordsOf(question, props) };
  else if (move) note = { tone: "new", text: `When you save, the ${NOUN[move.field]} moves from ${move.from} to ${move.to}.${move.isSaved ? ` ${move.from} then has no ${NONE_LEFT[move.field]} saved.` : ""}`, answers: [{ label: "Undo", onAnswer: who.undoMove }] };
  else if (offer && canRead) {
    const { customer, field, secondName } = offer;
    note = secondName ? { tone: "new", text: `${secondName} orders with the same ${NOUN[field]} as ${customer.name}.`, answers: [{ label: "Fill in the rest", onAnswer: () => void who.pick(customer, { keepName: true }) }] }
      : { tone: "new", text: `This ${NOUN[field]} belongs to ${customer.name}, ${countOrders(customer.orders)}.`, answers: [{ label: `Use ${customer.name}`, onAnswer: () => void who.pick(customer, { keepName: draft.customerName.trim() !== "" }) }] };
  }
  const Icon = note?.tone === "needs" ? TriangleAlert : Info;
  return (
    <div ref={box} role="status" tabIndex={-1} className="ui-entry-ask" data-open={question ? true : undefined}>
      {note && <div className={`ui-note ui-note-${note.tone}`}>
        <Icon aria-hidden="true" />
        <p>{note.text}{who.failed && <><br />The customer could not be loaded. Try again.</>}</p>
        <div className="ui-entry-answers">{note.answers.map(({ label, onAnswer }) => <AdminButton key={label} size="small" disabled={who.loading} onClick={() => {
          onAnswer();
          // The pressed button goes away. What comes next stands in the same place.
          box.current?.focus();
        }}>{label}</AdminButton>)}</div>
      </div>}
    </div>
  );
}

/** Which of the customer's people orders. The order gets that name; the customer stays the same. */
export function WhoOrders({ who, draft, set, past, phone }: Pick<Props, "who" | "draft" | "set" | "past"> & { phone: boolean }) {
  const { customer } = who;
  if (!customer?.secondNames?.length) return null;
  const label = past ? "Who got them?" : "Who is ordering?";
  const names = [customer.name, ...customer.secondNames];
  const value = names.find((name) => isSameName(name, draft.customerName)) ?? "";
  const onChange = (customerName: string) => set({ customerName });
  let choice: ReactNode;
  if (phone || names.length > 3) choice = <Choices label={label} kind="words" value={value} options={names.map((name) => ({ value: name, title: name }))} onChange={onChange} />;
  else choice = <AdminSegmented label={label} value={value} options={names.map((name) => ({ value: name, label: name }))} onChange={onChange} />;
  return <div className="ui-field ui-entry-who"><span className="ui-field-label">{label}</span>{choice}</div>;
}
