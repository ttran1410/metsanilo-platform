import { useRef, type ReactNode } from "react";
import { isSameName } from "@/domain/customer-search";
import type { AskedCustomer, CustomerQuestion } from "@/domain/order-customer";
import { AdminSegmented } from "../../ui/admin-controls";
import type { OrderDraft, SetDraft } from "./order-form-model";
import { Choices } from "./order-form-parts";
import { firstName, NONE_LEFT, NOUN, QuestionBox, readable, sameNameNote, withOrders, type Answer } from "./question-box";
import type { OrderCustomer } from "./use-order-customer";

type Props = { who: OrderCustomer; draft: OrderDraft; set: SetDraft; /** Offers the answers that change a saved customer. */ canChangeCustomers: boolean };

/** What the order waits for, in words, with one button per answer (#1176). */
function questionNote(question: CustomerQuestion, { who, draft, set, canChangeCustomers }: Props): { text: string; answers: Answer[] } {
  const name = draft.customerName.trim();
  const choose = (customer: AskedCustomer, keepName = false): Answer["onAnswer"] => () => void who.pick(customer, { keepName });
  const shares = ({ id, version }: AskedCustomer) => who.give({ answer: "SHARED", customerId: id, version }, ["customerName"]);
  switch (question.kind) {
    case "CHOOSE": return {
      text: `${question.customers.length} profiles have this ${NOUN[question.field]}. Which one is it?`,
      // A name that is neither of theirs stays, and is the next question.
      answers: question.customers.map((customer) => ({ label: withOrders(customer), onAnswer: choose(customer, true) })),
    };
    case "OWNER": {
      const { customer, field, isSaved } = question;
      return {
        text: `This ${NOUN[field]} belongs to ${withOrders(customer)}. Who is ordering?`,
        answers: [
          { label: customer.name, onAnswer: choose(customer) },
          ...(canChangeCustomers ? [{ label: `${firstName(name)}, they share the ${NOUN[field]}`, onAnswer: () => void who.pick(customer, { keepName: true, then: () => shares(customer) }) }] : []),
          ...(canChangeCustomers && !who.past ? [{ label: `${firstName(name)}, new owner of the ${NOUN[field]}`, onAnswer: () => who.give({ answer: "NEW_OWNER", field, customerId: customer.id, version: customer.version }, ["customerName", field], { field, from: customer.name, to: name, isSaved }) }] : []),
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
        text: `${who.isSaved ? `This order is saved under ${customer.name}, but the name is now` : `You chose ${customer.name}, but the name is`} “${name}”. Who is ordering?`,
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
    case "SAME_NAME": return sameNameNote(name, question, (customer) => choose(customer, true)(), () => who.give({ answer: "NEW_CUSTOMER", customerIds: question.customers.map(({ id }) => id) }, ["customerName", "mobile"]));
  }
}

/** The open question, or what will happen without one. */
function CustomerQuestionNote(props: Props) {
  const { who, draft } = props;
  const box = useRef<HTMLDivElement>(null);
  const { question, offer, move } = who;
  let note: { tone: "needs" | "new"; text: string; answers: Answer[] } | null = null;
  if (question) note = { tone: "needs", ...questionNote(question, props) };
  else if (move) note = { tone: "new", text: `When you save, the ${NOUN[move.field]} moves from ${move.from} to ${move.to}.${move.isSaved ? ` ${move.from} then has no ${NONE_LEFT[move.field]} saved.` : ""}`, answers: [{ label: "Undo", onAnswer: who.undoMove }] };
  else if (offer) {
    const { customer, field, secondName } = offer;
    note = secondName ? { tone: "new", text: `${secondName} orders with the same ${NOUN[field]} as ${customer.name}.`, answers: [{ label: "Fill in the rest", onAnswer: () => void who.pick(customer, { keepName: true }) }] }
      : { tone: "new", text: `This ${NOUN[field]} belongs to ${withOrders(customer)}.`, answers: [{ label: `Use ${customer.name}`, onAnswer: () => void who.pick(customer, { keepName: draft.customerName.trim() !== "" }) }] };
  }
  return <QuestionBox box={box} isQuestion={question !== null} disabled={who.loading} note={note && { ...note, text: <>{note.text}{who.failed && <><br />The customer could not be loaded. Try again.</>}</> }} />;
}

/** Which of the customer's people orders. The order gets that name; the customer stays the same. */
function WhoOrders({ who, draft, set, phone }: Pick<Props, "who" | "draft" | "set"> & { phone: boolean }) {
  const { customer, sharedName } = who;
  if (!customer) return null;
  const label = who.past ? "Who got them?" : "Who is ordering?";
  const names = [customer.name, ...customer.secondNames ?? []];
  if (sharedName && !names.some((name) => isSameName(name, sharedName))) names.push(sharedName);
  if (names.length < 2) return null;
  const value = names.find((name) => isSameName(name, draft.customerName)) ?? "";
  const onChange = (customerName: string) => set({ customerName });
  let choice: ReactNode;
  if (phone || names.length > 3) choice = <Choices label={label} kind="words" value={value} options={names.map((name) => ({ value: name, title: name }))} onChange={onChange} />;
  else choice = <AdminSegmented label={label} value={value} options={names.map((name) => ({ value: name, label: name }))} onChange={onChange} />;
  return <div className="ui-field ui-entry-who"><span className="ui-field-label">{label}</span>{choice}</div>;
}

/** What stands below the name and number in both order forms. */
export function CustomerAbout({ phone, ...props }: Props & { phone: boolean }) {
  return <><CustomerQuestionNote {...props} /><WhoOrders who={props.who} draft={props.draft} set={props.set} phone={phone} /></>;
}
