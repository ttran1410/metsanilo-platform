import type { RefObject } from "react";
import type { WaitingAnswer } from "@/domain/order-customer-identity-review";
import type { AskedCustomer } from "@/domain/order-customer";
import type { ContactField } from "@/domain/customer-search";
import { permissionLabel } from "@/lib/permissions";
import { AdminNote } from "../../ui/admin-messages";
import { firstName, NOUN, QuestionBox, sameNameNote, withOrders, type Answer } from "../form/question-box";
import type { OrderDetail } from "./order-detail-query";

export const nounsOf = (fields: ContactField[]) => fields.map((field) => NOUN[field]).join(" and ");

/** Asks who a website order is for, before somebody confirms it (#1177). */
export function WhoIsOrdering({ detail, box, canChangeCustomers, saving, onAnswer, onNewOwner }: {
  detail: OrderDetail;
  box: RefObject<HTMLDivElement | null>;
  /** Offers the answers that change a saved customer. */
  canChangeCustomers: boolean;
  saving: boolean;
  onAnswer: (answer: WaitingAnswer, done: string) => void;
  /** It takes the number from its owner, so a dialog asks once more. */
  onNewOwner: () => void;
}) {
  const { order, whoOrders: question } = detail;
  const isWaiting = Boolean(detail.identityReview) && order.status === "NEW";
  if (isWaiting && !question) return <AdminNote kind="blocking-warning" title="Who is ordering?" text={`Somebody with the permission “${permissionLabel("orders.transition")}” must answer before the order can be confirmed.`} />;
  const name = order.customerName.trim();
  const isFor = (customer: AskedCustomer) => onAnswer({ answer: "CUSTOMER", customerId: customer.id, version: customer.version }, `Saved under ${customer.name}`);
  const isNew = (customerIds: string[] = []) => onAnswer({ answer: "NEW_CUSTOMER", customerIds }, `${name} is a new customer`);

  function ask(): { text: string; answers: Answer[] } | null {
    switch (question?.kind) {
      case undefined: return null;
      case "OWNER": {
        const { customer, fields } = question;
        const nouns = nounsOf(fields);
        return {
          text: `This ${nouns} ${fields.length > 1 ? "belong" : "belongs"} to ${withOrders(customer)}, but the name on the order is “${name}”. If you are not sure, call and ask.${canChangeCustomers ? "" : ` Another answer needs the permission “${permissionLabel("customers.write")}”.`}`,
          answers: [
            { label: customer.name, onAnswer: () => isFor(customer) },
            ...(canChangeCustomers ? [
              { label: `${firstName(name)}, they share the ${nouns}`, onAnswer: () => onAnswer({ answer: "SHARED", customerId: customer.id, version: customer.version }, `Saved under ${customer.name}. “${name}” is now on the profile too`) },
              { label: `${firstName(name)}, new owner of the ${nouns}`, onAnswer: onNewOwner },
            ] : []),
          ],
        };
      }
      case "CHOOSE": {
        const { customers, field } = question;
        return {
          text: `${field ? `${customers.length} profiles have this ${NOUN[field]}.` : `The contact details belong to ${customers.map((customer) => customer.name).join(" and ")}.`} The name on the order is “${name}”. If you are not sure, call and ask.`,
          answers: customers.map((customer) => ({ label: withOrders(customer), onAnswer: () => isFor(customer) })),
        };
      }
      case "SAME_NAME": return sameNameNote(name, question, isFor, () => isNew(question.customers.map(({ id }) => id)));
      case "FITS": return { text: `The name and contact details now fit ${withOrders(question.customer)}.`, answers: [{ label: `Save under ${question.customer.name}`, onAnswer: () => isFor(question.customer) }] };
      case "NEW": return { text: "The contact details belong to no saved customer now.", answers: [{ label: "Save as a new customer", onAnswer: () => isNew() }] };
    }
  }
  const note = ask();
  return <QuestionBox box={box} isQuestion={note !== null} disabled={saving} note={note && { tone: "needs", text: <><strong>Who is ordering?</strong> {note.text}</>, answers: note.answers }} />;
}
