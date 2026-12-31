"use client";

import { useEffect, useRef, useState, type KeyboardEvent, type RefObject } from "react";
import { Check, Info, Send, TextQuote, UserRound } from "lucide-react";
import { MESSAGE_MAX_LENGTH, VISITOR_KEY_DAYS } from "@/domain/inbox/inbox-values";
import { blankIn } from "@/domain/order-message";
import { readInboxDraft, saveInboxDraft, type WritingKind } from "@/lib/browser-storage";
import { AdminButton, AdminSegmented } from "../ui/admin-controls";
import { AdminNote } from "../ui/admin-messages";
import { checkAdminConnection } from "../ui/admin-connection-bar";
import { greetedName, type Me } from "./inbox-presentation";
import { codeOf, inboxFailure, isUnknown, saveNote, sendReply, type ConversationDetail, type InboxFailure, type Message } from "./inbox-requests";
import { ReadyTextsDialog } from "./ready-texts";

/**
 * One text and its key, by kind and conversation. It outlives the writing box, so another try after a lost answer never
 * sends or saves twice, and a note never uses the key of a reply.
 */
export type Attempts = Map<string, { body: string; key: string }>;

const WHY_NOT = {
  NO_PERMISSION: { title: "You can read, but not answer.", text: "Ask an admin for the right to answer." },
  BLOCKED: { title: "This person is blocked.", text: "Nobody can answer them here." },
  ENDED: { title: "The customer ended the chat on their device.", text: "Nothing you write here reaches them any more." },
  TOO_OLD: { title: "This chat is too old for the customer to open.", text: `They last wrote more than ${VISITOR_KEY_DAYS} days ago. Nothing you write here reaches them any more.` },
  PAUSED: { title: "The website chat is paused.", text: "Call the customer or send a text message instead." },
};
const KINDS: Array<{ value: WritingKind; label: string }> = [{ value: "REPLY", label: "Reply" }, { value: "NOTE", label: "Note" }, { value: "CALL", label: "Call" }];
const FOR_STAFF = {
  NOTE: { label: "Note", placeholder: "Write a note", hint: "Only staff see a note.", button: "Save note", lost: "It is not known if your note was saved." },
  CALL: { label: "Phone call", placeholder: "What did you agree on the phone?", hint: "Write down what you agreed. Counts as an answer.", button: "Save call", lost: "It is not known if the call was saved." },
};
const isAnswerOfOther = (message: Message, me: Me) => (message.direction === "OUT" || message.type === "CALL") && message.sender !== me.name;

export function Composer({ detail, messages, me, attempts, onSent, onReload }: {
  detail: ConversationDetail;
  /** Oldest first. */ messages: Message[];
  me: Me; attempts: RefObject<Attempts>;
  onSent: (message: Message) => void; onReload: () => void;
}) {
  const { id, reply } = detail;
  const [draft] = useState(() => readInboxDraft(me.id, id));
  const [text, setText] = useState(draft.text);
  const [kind, setKind] = useState(draft.kind);
  const newest = messages.at(-1)?.id ?? null;
  /** The newest message when the person began to write. An answer after it stops the first Send. */
  const [startedAt, setStartedAt] = useState(() => draft.text ? newest : null);
  const [sending, setSending] = useState(false);
  const [stopped, setStopped] = useState(false);
  const [failure, setFailure] = useState<(InboxFailure & { again?: boolean }) | null>(null);
  const field = useRef<HTMLTextAreaElement>(null);
  const running = useRef(false);
  const mounted = useRef(true);
  useEffect(() => { mounted.current = true; return () => { mounted.current = false; }; }, []);
  // Without a draft there is nothing to try again, and the same words later are a new reply.
  useEffect(() => { if (!text.trim()) for (const { value } of KINDS) attempts.current.delete(`${value} ${id}`); }, [attempts, id, text]);
  /** After saving, the box takes the next text. Where Reply has no box, the focus stays on the choice, which is off while sending. */
  const composer = useRef<HTMLDivElement>(null);
  const done = useRef(false);
  useEffect(() => {
    if (sending || !done.current) return;
    done.current = false;
    (field.current ?? composer.current?.querySelector<HTMLElement>("input:checked"))?.focus();
  }, [sending]);
  const [choosing, setChoosing] = useState(false);
  const chosen = useRef(false);
  // After the dialog gave the focus back to its button.
  useEffect(() => {
    if (choosing || !chosen.current) return;
    chosen.current = false;
    field.current?.focus();
  }, [choosing]);
  const hintId = `ui-inbox-hint-${id}`;

  const forStaff = kind === "REPLY" ? null : FOR_STAFF[kind];
  /** A colleague's answer stops only a reply: the customer receives nothing else. */
  const mustChoose = stopped && !forStaff;
  const cannotSend = kind === "REPLY" ? !text.trim() || !newest : kind === "NOTE" && !text.trim();

  const place = messages.findIndex((message) => message.id === startedAt);
  const answers = startedAt && place >= 0 ? messages.slice(place + 1).filter((message) => isAnswerOfOther(message, me)) : [];
  const answeredBy = answers.at(-1)?.sender ?? "A colleague";

  function write(next: string) {
    setText(next);
    saveInboxDraft(me.id, id, next, kind);
    setFailure(null);
    if (!next.trim()) { setStartedAt(null); setStopped(false); }
    else if (!startedAt) setStartedAt(newest);
  }

  /** The text moves along. What failed belongs to the earlier kind, so "Try again" goes away with it. */
  function choose(next: WritingKind) {
    if (running.current) return;
    setKind(next);
    saveInboxDraft(me.id, id, text, next);
    setFailure(null);
  }

  async function send(sendAnyway = false) {
    const body = text.trim();
    if (running.current || cannotSend) return;
    const blank = kind === "REPLY" && blankIn(text);
    if (blank) {
      setFailure({ title: `Fill in ${blank} first.`, text: "Settings has no pickup place. Nothing was sent." });
      field.current?.focus();
      field.current?.setSelectionRange(text.indexOf(blank), text.indexOf(blank) + blank.length);
      return;
    }
    running.current = true;
    setSending(true);
    setFailure(null);
    const earlier = attempts.current.get(`${kind} ${id}`);
    const key = earlier?.body === body ? earlier.key : crypto.randomUUID();
    attempts.current.set(`${kind} ${id}`, { body, key });
    try {
      const { message } = kind === "REPLY"
        ? await sendReply(id, { body, idempotencyKey: key, lastSeenMessageId: (startedAt ?? newest)!, ...(sendAnyway && { sendAnyway }) })
        : await saveNote(id, { kind, body: body || null, idempotencyKey: key });
      saveInboxDraft(me.id, id, "");
      // Somebody who went away and came back meanwhile has the text in a new box, where the same key keeps it one message.
      if (mounted.current) { attempts.current.delete(`${kind} ${id}`); setText(""); setKind("REPLY"); setStartedAt(null); setStopped(false); done.current = true; }
      onSent({ ...message, sender: me.name, attachments: [] });
    } catch (error) {
      if (codeOf(error) === "CONVERSATION_MOVED_ON") {
        setStopped(true);
        // The Send button goes away, and the focus with it.
        field.current?.focus();
      } else if (isUnknown(error)) {
        setFailure({ title: "The shop did not answer.", text: forStaff ? `${forStaff.lost} Trying again saves it only once.` : "It is not known if your reply was sent. Your text is still here, and trying again sends it only once.", supportId: inboxFailure(error, "").supportId, again: true });
        void checkAdminConnection();
      } else {
        const title = forStaff ? "Not saved." : "Not sent.";
        setFailure({ ...inboxFailure(error, title), title });
      }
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
    if (!mustChoose) void send();
  }

  const kinds = <AdminSegmented label="What do you write?" value={kind} options={KINDS.map((one) => ({ ...one, disabled: sending }))} onChange={choose} />;
  // Staff can still write down a call to somebody who cannot be answered here.
  if (!reply.allowed && (!forStaff || reply.reason === "NO_PERMISSION")) return <div ref={composer} className="ui-inbox-composer">
    {reply.reason !== "NO_PERMISSION" && kinds}
    <div className={`ui-note ui-note-${reply.reason === "NO_PERMISSION" ? "new" : "needs"}`} role="status"><Info aria-hidden="true" /><p><strong>{WHY_NOT[reply.reason].title}</strong> {WHY_NOT[reply.reason].text}</p></div>
    {text && <textarea className="ui-control" aria-label="Your text, not sent" readOnly rows={3} value={text} />}
  </div>;

  const label = forStaff?.label ?? `Write to ${greetedName(detail.name)}`;
  return <div ref={composer} className="ui-inbox-composer" data-for-staff={forStaff ? "" : undefined}>
    {kinds}
    {!forStaff && (stopped || answers.length > 0) && <div className="ui-note ui-note-needs ui-inbox-moved" role="alert">
      <UserRound aria-hidden="true" />
      <p><strong>{answeredBy} answered while you were writing.</strong> Read the answer above. Your text is still here.</p>
      {stopped && <div><AdminButton onClick={() => { write(""); field.current?.focus(); }} disabled={sending}>Delete my text</AdminButton><AdminButton kind="main" aria-disabled={sending || undefined} aria-busy={sending || undefined} onClick={() => void send(true)}>{sending ? "Sending…" : "Send mine too"}</AdminButton></div>}
    </div>}
    {failure && <AdminNote kind="blocking-error" title={failure.title} text={failure.text} supportId={failure.supportId} action={failure.again && <AdminButton size="small" onClick={() => void send(mustChoose)}>Try again</AdminButton>} />}
    <textarea ref={field} className="ui-control" rows={3} maxLength={MESSAGE_MAX_LENGTH} aria-label={label} aria-describedby={hintId} placeholder={forStaff?.placeholder ?? label} value={text} readOnly={sending} onChange={(event) => write(event.target.value)} onKeyDown={onKeyDown} />
    <div className="ui-inbox-send">
      <p id={hintId}>{forStaff?.hint ?? "Appears in the chat on the website."}<span> Ctrl or ⌘ with Enter {forStaff ? "saves" : "sends"}.</span></p>
      {!forStaff && <AdminButton icon={<TextQuote aria-hidden="true" />} disabled={sending} onClick={() => setChoosing(true)}>Ready texts</AdminButton>}
      {!mustChoose && <AdminButton kind="main" icon={forStaff ? <Check aria-hidden="true" /> : <Send aria-hidden="true" />} aria-disabled={sending || cannotSend || undefined} aria-busy={sending || undefined} onClick={() => void send()}>{sending ? forStaff ? "Saving…" : "Sending…" : forStaff?.button ?? "Send"}</AdminButton>}
    </div>
    {choosing && <ReadyTextsDialog detail={detail} onClose={() => setChoosing(false)} onChoose={(ready) => { write(text.trim() ? `${text.trimEnd()}\n\n${ready}` : ready); chosen.current = true; setChoosing(false); }} />}
  </div>;
}
