"use client";

import { useEffect, useRef, useState, type KeyboardEvent, type RefObject } from "react";
import { Info, Send, UserRound } from "lucide-react";
import { MESSAGE_MAX_LENGTH } from "@/domain/inbox/inbox-values";
import { readInboxDraft, saveInboxDraft } from "@/lib/browser-storage";
import { AdminButton } from "../ui/admin-controls";
import { AdminNote } from "../ui/admin-messages";
import { checkAdminConnection } from "../ui/admin-connection-bar";
import { greetedName, type Me } from "./inbox-presentation";
import { codeOf, inboxFailure, isUnknown, sendReply, type ConversationDetail, type InboxFailure, type Message } from "./inbox-requests";

/** One reply and its key, by conversation. It outlives the writing box, so another try after a lost answer never sends twice. */
export type Attempts = Map<string, { body: string; key: string }>;

const WHY_NOT = {
  NO_PERMISSION: { title: "You can read, but not answer.", text: "Ask an admin for the right to answer." },
  BLOCKED: { title: "This person is blocked.", text: "Nobody can answer them here." },
  PAUSED: { title: "The website chat is paused.", text: "Call the customer or send a text message instead." },
};
const isAnswerOfOther = (message: Message, me: Me) => (message.direction === "OUT" || message.type === "CALL") && message.sender !== me.name;

export function Composer({ detail, messages, me, attempts, onSent, onReload }: {
  detail: ConversationDetail;
  /** Oldest first. */ messages: Message[];
  me: Me; attempts: RefObject<Attempts>;
  onSent: (message: Message) => void; onReload: () => void;
}) {
  const { id, reply } = detail;
  const [text, setText] = useState(() => readInboxDraft(me.id, id));
  const newest = messages.at(-1)?.id ?? null;
  /** The newest message when the person began to write. An answer after it stops the first Send. */
  const [startedAt, setStartedAt] = useState(() => text ? newest : null);
  const [sending, setSending] = useState(false);
  const [stopped, setStopped] = useState(false);
  const [failure, setFailure] = useState<(InboxFailure & { again?: boolean }) | null>(null);
  const field = useRef<HTMLTextAreaElement>(null);
  const running = useRef(false);
  const mounted = useRef(true);
  useEffect(() => { mounted.current = true; return () => { mounted.current = false; }; }, []);
  // Without a draft there is nothing to try again, and the same words later are a new reply.
  useEffect(() => { if (!text.trim()) attempts.current.delete(id); }, [attempts, id, text]);
  const hintId = `ui-inbox-hint-${id}`;

  const place = messages.findIndex((message) => message.id === startedAt);
  const answers = startedAt && place >= 0 ? messages.slice(place + 1).filter((message) => isAnswerOfOther(message, me)) : [];
  const answeredBy = answers.at(-1)?.sender ?? "A colleague";

  function write(next: string) {
    setText(next);
    saveInboxDraft(me.id, id, next);
    setFailure(null);
    if (!next.trim()) { setStartedAt(null); setStopped(false); }
    else if (!startedAt) setStartedAt(newest);
  }

  async function send(sendAnyway = false) {
    const body = text.trim();
    if (running.current || !body || !newest) return;
    running.current = true;
    setSending(true);
    setFailure(null);
    const earlier = attempts.current.get(id);
    const key = earlier?.body === body ? earlier.key : crypto.randomUUID();
    attempts.current.set(id, { body, key });
    try {
      const { message } = await sendReply(id, { body, idempotencyKey: key, lastSeenMessageId: startedAt ?? newest, ...(sendAnyway && { sendAnyway }) });
      saveInboxDraft(me.id, id, "");
      // Somebody who went away and came back meanwhile has the text in a new box, where the same key keeps it one message.
      if (mounted.current) { attempts.current.delete(id); setText(""); setStartedAt(null); setStopped(false); field.current?.focus(); }
      onSent({ ...message, sender: me.name, attachments: [] });
    } catch (error) {
      if (codeOf(error) === "CONVERSATION_MOVED_ON") {
        setStopped(true);
        // The Send button goes away, and the focus with it.
        field.current?.focus();
      } else if (isUnknown(error)) {
        setFailure({ title: "The shop did not answer.", text: "It is not known if your reply was sent. Your text is still here, and trying again sends it only once.", supportId: inboxFailure(error, "").supportId, again: true });
        void checkAdminConnection();
      } else setFailure({ ...inboxFailure(error, "Not sent."), title: "Not sent." });
      onReload();
    } finally {
      running.current = false;
      setSending(false);
    }
  }
  function onKeyDown(event: KeyboardEvent) {
    if (event.key !== "Enter" || !(event.ctrlKey || event.metaKey) || event.nativeEvent.isComposing) return;
    event.preventDefault();
    // Sending beside a colleague's answer takes a choice of its own.
    if (!stopped) void send();
  }

  if (!reply.allowed) return <div className="ui-inbox-composer">
    <div className={`ui-note ui-note-${reply.reason === "NO_PERMISSION" ? "new" : "needs"}`} role="status"><Info aria-hidden="true" /><p><strong>{WHY_NOT[reply.reason].title}</strong> {WHY_NOT[reply.reason].text}</p></div>
    {text && <textarea className="ui-control" aria-label="Your text, not sent" readOnly rows={3} value={text} />}
  </div>;

  return <div className="ui-inbox-composer">
    {(stopped || answers.length > 0) && <div className="ui-note ui-note-needs ui-inbox-moved" role="alert">
      <UserRound aria-hidden="true" />
      <p><strong>{answeredBy} answered while you were writing.</strong> Read the answer above. Your text is still here.</p>
      {stopped && <div><AdminButton onClick={() => { write(""); field.current?.focus(); }} disabled={sending}>Delete my text</AdminButton><AdminButton kind="main" aria-disabled={sending || undefined} aria-busy={sending || undefined} onClick={() => void send(true)}>{sending ? "Sending…" : "Send mine too"}</AdminButton></div>}
    </div>}
    {failure && <AdminNote kind="blocking-error" title={failure.title} text={failure.text} supportId={failure.supportId} action={failure.again && <AdminButton size="small" onClick={() => void send(stopped)}>Try again</AdminButton>} />}
    <textarea ref={field} className="ui-control" rows={3} maxLength={MESSAGE_MAX_LENGTH} aria-label={`Write to ${greetedName(detail.name)}`} aria-describedby={hintId} placeholder={`Write to ${greetedName(detail.name)}`} value={text} readOnly={sending} onChange={(event) => write(event.target.value)} onKeyDown={onKeyDown} />
    <div className="ui-inbox-send">
      <p id={hintId}>Appears in the chat on the website.<span> Ctrl or ⌘ with Enter sends.</span></p>
      {!stopped && <AdminButton kind="main" icon={<Send aria-hidden="true" />} aria-disabled={sending || !text.trim() || undefined} aria-busy={sending || undefined} onClick={() => void send()}>{sending ? "Sending…" : "Send"}</AdminButton>}
    </div>
  </div>;
}
