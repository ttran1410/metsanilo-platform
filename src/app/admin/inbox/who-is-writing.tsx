"use client";

import { useRef, useState } from "react";
import type { AskedCustomer } from "@/domain/order-customer";
import type { WritingAnswer } from "@/domain/inbox/contacts";
import { formatPhone } from "@/domain/phone-number";
import { permissionLabel } from "@/lib/permissions";
import { firstName, QuestionBox, withOrders, type Answer } from "../orders/form/question-box";
import { AdminButton } from "../ui/admin-controls";
import { AdminNote, showAdminToast } from "../ui/admin-messages";
import { AdminDialog } from "../ui/primitives";
import { answerWho, inboxFailure, type ConversationDetail, type InboxFailure } from "./inbox-requests";

/**
 * Asks who is behind the typed name and number, with the answers of website orders (#1205). Nothing on a saved customer
 * changes before the answer. The box stays when nothing is asked, so a screen reader hears what comes into it.
 */
export function WhoIsWriting({ detail, canReply, onReload }: { detail: ConversationDetail; canReply: boolean; onReload: () => void }) {
  const { contact, customer, question, canChangeCustomers = false } = detail;
  const box = useRef<HTMLDivElement>(null);
  const [saving, setSaving] = useState(false);
  const [failure, setFailure] = useState<InboxFailure | null>(null);
  const [newOwner, setNewOwner] = useState<AskedCustomer | null>(null);
  const name = contact.name?.trim() ?? "";
  const first = firstName(name);
  /** The conversation belongs to a customer or to several now, so "somebody else" changes something. */
  const isLinked = !detail.customerLink.checked;

  async function send(answer: WritingAnswer, done: string) {
    setSaving(true);
    setFailure(null);
    try {
      const saved = await answerWho(detail.id, { expectedVersion: contact.version, answer });
      showAdminToast(done, answer.answer === "NOT_THEM" ? { label: "Undo", onClick: () => void undo(saved.contact.version) } : undefined);
      setNewOwner(null);
    } catch (error) { setFailure(inboxFailure(error, "Not saved.")); }
    finally { setSaving(false); onReload(); }
  }
  async function undo(expectedVersion: number) {
    try { await answerWho(detail.id, { expectedVersion, answer: { answer: "UNDO" } }); showAdminToast("Undone"); setFailure(null); }
    catch (error) { setFailure(inboxFailure(error, "Not undone.")); }
    finally { onReload(); }
  }
  const isFor = (person: AskedCustomer): Answer["onAnswer"] => () => void send({ answer: "CUSTOMER", customerId: person.id, version: person.version }, `Linked to ${person.name}`);
  const notThem = (label: string): Answer[] => isLinked ? [{ label, onAnswer: () => void send({ answer: "NOT_THEM" }, "Not linked to a customer any more") }] : [];

  function ask(): { text: string; answers: Answer[] } | null {
    if (!canReply) return null;
    switch (question?.kind) {
      case "FITS": return {
        text: customer ? `They wrote the name “${name}”. The number was typed, and nobody has checked it.` : `The name and number fit ${withOrders(question.customer)}.`,
        answers: [{ label: "Same person", onAnswer: isFor(question.customer) }, ...notThem("Somebody else")],
      };
      case "OWNER": {
        const person = question.customer;
        return {
          text: `They wrote the name “${name}”, but the number belongs to ${withOrders(person)}. If you are not sure, call and ask.${canChangeCustomers ? "" : ` Another answer needs the permission “${permissionLabel("customers.write")}”.`}`,
          answers: [
            { label: person.name, onAnswer: isFor(person) },
            ...(canChangeCustomers ? [
              { label: `${first}, they share the number`, onAnswer: () => void send({ answer: "SHARED", customerId: person.id, version: person.version }, `Linked to ${person.name}. “${name}” is now on the profile too`) },
              { label: `${first}, new owner of the number`, onAnswer: () => { setFailure(null); setNewOwner(person); } },
            ] : []),
            ...notThem("Wrong number"),
          ],
        };
      }
      case "CHOOSE": return {
        text: `${question.customers.length} customers have this number. They wrote the name “${name}”. If you are not sure, call and ask.`,
        answers: [...question.customers.map((person) => ({ label: withOrders(person), onAnswer: isFor(person) })), ...notThem("Somebody else")],
      };
      case "NEW": return { text: "The number belongs to no saved customer now.", answers: [{ label: "Save as a new customer", onAnswer: () => void send({ answer: "NEW_CUSTOMER", customerIds: [] }, `${name} is a new customer`) }] };
      // Only for a Facebook name without a number, which a website visitor never has.
      default: return null;
    }
  }
  const note = ask();
  const problem = failure && <AdminNote kind="blocking-error" title={failure.title} text={failure.text} supportId={failure.supportId} />;
  return <>
    <QuestionBox box={box} isQuestion={note !== null} disabled={saving} note={note && { tone: "needs", text: <><strong>Who is writing?</strong> {note.text}</>, answers: note.answers }} />
    {!newOwner && problem}
    {newOwner && <AdminDialog title={`Is ${first} the new owner of the number?`} description={contact.phone ? formatPhone(contact.phone) : undefined} busy={saving} onClose={() => setNewOwner(null)}
      onSubmit={() => void send({ answer: "NEW_OWNER", customerId: newOwner.id, version: newOwner.version }, `${name} is a new customer`)}
      actions={<AdminButton type="submit" kind="main" saving={saving}>Yes, new owner</AdminButton>}>
      {problem}
      <p>{name} becomes a new customer. The number leaves the profile of {newOwner.name}.{question?.kind === "OWNER" && question.emptied.length > 0 && ` ${firstName(newOwner.name)} then has no phone number saved.`} The old orders and conversations of {firstName(newOwner.name)} stay.</p>
    </AdminDialog>}
  </>;
}
