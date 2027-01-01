"use client";

import { useRef, useState } from "react";
import { Clock, MessageSquare, Phone } from "lucide-react";
import { isLandline } from "@/domain/phone-number";
import { messageLink } from "../shared/message-link";
import { AdminButton, AdminButtonLink } from "../ui/admin-controls";
import { AdminNote } from "../ui/admin-messages";
import { closedToVisitor, inboxFailure, isUnknown, saveNote, type ConversationDetail, type InboxFailure, type Message } from "./inbox-requests";

/** The answers that nobody has seen, the oldest first. What came before a call or a text message was said there. */
function unseenText(messages: Message[]) {
  const since = messages.slice(messages.findLastIndex(({ type }) => type === "CALL") + 1);
  return since.filter(({ direction, type, status, body }) => direction === "OUT" && type === "TEXT" && status !== "READ" && status !== "FAILED" && body).map(({ body }) => body).join("\n\n");
}

/** The answer does not reach the customer in the chat, so staff call or text, and write down that they did (#1205). */
export function NotSeenNote({ detail, messages, sender, onSaved, onReload }: { detail: ConversationDetail; /** Oldest first. */ messages: Message[]; /** The person's own name, for the message on the screen. */ sender: string; onSaved: (message: Message) => void; onReload: () => void }) {
  const [saving, setSaving] = useState<"CALL" | "TEXT" | null>(null);
  const [failure, setFailure] = useState<InboxFailure | null>(null);
  /** Another try after a lost answer uses the same key, so one press is written down once. */
  const keys = useRef<Partial<Record<"CALL" | "TEXT", string>>>({});
  const running = useRef(false);
  const { phone } = detail.contact;
  // A landline gets no text messages (#1438).
  const canText = !phone || !isLandline(phone);
  const answer = canText && detail.answerNotSeen ? unseenText(messages) : "";
  const textLink = answer && messageLink({ mobile: phone }, "SMS", answer);
  const steps = !canText ? "Call the customer." : detail.answerNotSeen ? "Call, or send it as a text message from your phone." : "Call, or send a text message from your phone.";
  const text = !closedToVisitor(detail.reply) ? <><strong>10 minutes have passed.</strong> The answer is not seen yet. {steps}</>
    : detail.answerNotSeen ? <><strong>The answer was not seen.</strong> {steps}</>
      : <><strong>The customer still waits for an answer.</strong> {steps}</>;

  async function save(way: "CALL" | "TEXT") {
    if (running.current) return;
    running.current = true;
    setSaving(way);
    setFailure(null);
    const idempotencyKey = keys.current[way] ??= crypto.randomUUID();
    try {
      const { message } = await saveNote(detail.id, { kind: "CALL", body: null, idempotencyKey, ...(way === "TEXT" && { via: "TEXT" as const }) });
      delete keys.current[way];
      onSaved({ ...message, sender, attachments: [], ...(way === "TEXT" && { via: "TEXT" as const }) });
    } catch (error) {
      setFailure(isUnknown(error) ? { title: "The shop did not answer.", text: "It is not known if this was saved. Pressing again saves it only once.", supportId: inboxFailure(error, "").supportId } : inboxFailure(error, "Not saved."));
      onReload();
    } finally { running.current = false; setSaving(null); }
  }
  return <div className="ui-inbox-not-seen">
    {failure && <AdminNote kind="blocking-error" title={failure.title} text={failure.text} supportId={failure.supportId} />}
    <div className="ui-note ui-note-needs" role="status">
      <Clock aria-hidden="true" />
      <p>{text}</p>
      <div>
        {phone && <AdminButtonLink href={`tel:${phone}`} icon={<Phone aria-hidden="true" />}>Call</AdminButtonLink>}
        {textLink && <AdminButtonLink href={textLink} icon={<MessageSquare aria-hidden="true" />}>Write as text message</AdminButtonLink>}
        <AdminButton saving={saving === "CALL"} disabled={saving === "TEXT"} onClick={() => void save("CALL")}>I called</AdminButton>
        {canText && <AdminButton saving={saving === "TEXT"} disabled={saving === "CALL"} onClick={() => void save("TEXT")}>Sent as text</AdminButton>}
      </div>
    </div>
  </div>;
}
