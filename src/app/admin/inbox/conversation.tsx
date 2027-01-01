"use client";

import { useEffect, useLayoutEffect, useRef, useState, type ReactNode, type RefObject } from "react";
import { ArrowDown, MessageSquare, Phone, StickyNote } from "lucide-react";
import { orderMoment } from "../orders/list/order-presentation";
import { AdminButton } from "../ui/admin-controls";
import { Composer, type Attempts } from "./composer";
import { shownName, type Me } from "./inbox-presentation";
import { closedToVisitor, loadEarlier, markConversation, type Message, type OpenConversation } from "./inbox-requests";
import { NotSeenNote } from "./not-seen-note";
import { WaitingEvent } from "./waiting-card";

const isBefore = (one: Message, other: Message) => one.createdAt < other.createdAt || (one.createdAt === other.createdAt && one.id < other.id);

/** The newest page replaces what it covers. Older messages that are on the screen stay. */
function join(shown: Message[], page: OpenConversation["messages"]) {
  const oldest = page.items.at(-1);
  return [...(page.hasMore && oldest ? shown.filter((message) => isBefore(message, oldest)) : []), ...page.items.toReversed()];
}

/** The oldest of the messages that are new to the person. */
function firstNew(newestFirst: Message[], unread: number) {
  return unread > 0 ? newestFirst.filter(({ direction }) => direction === "IN").slice(0, unread).at(-1)?.id ?? null : null;
}

const STATUS: Partial<Record<Message["status"], string>> = { SENDING: "sending", SENT: "not seen yet", DELIVERED: "not seen yet", READ: "seen", FAILED: "not sent", UNKNOWN: "not known if it was sent" };

function MessageBubble({ message, me }: { message: Message; me: Me }) {
  const { direction, type } = message;
  const kind = type === "NOTE" || type === "CALL" ? "note" : direction === "IN" ? "in" : "out";
  const who = direction === "IN" ? null : message.sender === me.name ? "You" : message.sender ?? "Staff";
  const facts = [orderMoment(message.createdAt), who, kind === "note" ? "only staff see it" : direction === "OUT" ? STATUS[message.status] : null].filter(Boolean).join(", ");
  return <li className="ui-inbox-message" data-kind={kind} data-failed={message.status === "FAILED" || undefined}>
    {kind === "note" && <strong>{message.via ? <MessageSquare aria-hidden="true" /> : type === "CALL" ? <Phone aria-hidden="true" /> : <StickyNote aria-hidden="true" />}{message.via ? "Sent as text" : type === "CALL" ? "Phone call" : "Note"}</strong>}
    {direction === "IN" && <span className="sr-only">Customer: </span>}
    {(message.body || kind !== "note") && <p>{message.body ?? "A message without text"}</p>}
    <small>{facts}</small>
  </li>;
}

/** What the customer asked the bot before they wrote to staff, in their own words, with the topic each question reached. */
function AskedBot({ asked }: { asked: NonNullable<Message["asked"]> }) {
  return <li className="ui-inbox-asked">
    <strong>First the customer asked the bot</strong>
    <ul>{asked.map(({ question, topic }, index) => <li key={index}><span>{question}</span> <small>{topic}</small></li>)}</ul>
  </li>;
}

/** The messages of the open conversation and the writing box. Its key is the conversation, so each one starts afresh. */
export function Conversation({ open, me, visible, attempts, failure, onReload }: {
  open: OpenConversation; me: Me;
  /** The person can see the messages: the page is in front, and nothing covers them. */
  visible: boolean;
  attempts: RefObject<Attempts>;
  /** What the last step did not do. */
  failure: ReactNode;
  onReload: () => void;
}) {
  const { detail, messages: page } = open;
  const [shown, setShown] = useState(() => ({ page, list: join([], page), said: "" }));
  const [hasEarlier, setHasEarlier] = useState(page.hasMore);
  const [earlier, setEarlier] = useState<"loading" | "failed" | null>(null);
  const [divider, setDivider] = useState(() => firstNew(page.items, detail.unread));
  const [away, setAway] = useState(false);
  const [below, setBelow] = useState(false);
  const log = useRef<HTMLDivElement>(null);
  const atEnd = useRef(true);

  if (shown.page !== page) {
    const known = new Set(shown.list.map(({ id }) => id));
    const fresh = page.items.filter((message) => !known.has(message.id) && !(message.direction !== "IN" && message.sender === me.name)).toReversed();
    setShown({ page, list: join(shown.list, page), said: fresh.length ? fresh.map((message) => `New message from ${message.direction === "IN" ? shownName(detail.name) : message.sender ?? "a colleague"}: ${message.body ?? ""}`).join(". ") : shown.said });
  }
  // Messages that came while nobody looked get the line "New" too. One that arrives before the person's eyes does not.
  if (!visible && !away) setAway(true);
  if (visible && away && detail.unread > 0) { setAway(false); setDivider(firstNew(page.items, detail.unread)); }

  const list = shown.list;
  /** What happened in the waiting list, by time. What is older than the messages on the screen comes with them. */
  const events = (detail.waiting?.lines ?? []).filter(({ at }) => !hasEarlier || !list.length || at >= list[0].createdAt);
  const eventsBetween = (after: Message | undefined, until?: Message) => events.filter(({ at }) => (!after || at > after.createdAt) && (!until || at <= until.createdAt)).map((line) => <WaitingEvent key={line.id} line={line} />);
  function add(message: Message) {
    setShown((current) => current.list.some(({ id }) => id === message.id) ? current : { ...current, list: [...current.list, message] });
    onReload();
  }
  /** Nothing written here reaches the customer now, and nobody has called or texted. */
  const unreached = (detail.reply.allowed || detail.reply.reason !== "NO_PERMISSION") && !detail.blocked && (detail.answerNotSeen || (closedToVisitor(detail.reply) && detail.waitingSince !== null));
  const last = list.at(-1);
  // Only what is really on the screen counts as seen. The answer to the next refresh takes "1 new" off the row.
  const newest = page.items[0]?.id;
  useEffect(() => {
    if (!visible || !detail.unread || !newest) return;
    void markConversation(detail.id, { seen: newest }).then(onReload, () => undefined);
  }, [visible, detail.id, detail.unread, newest, onReload]);

  // It opens at the first new message, else at the end.
  useLayoutEffect(() => {
    const box = log.current!;
    const line = box.querySelector<HTMLElement>("[data-new-line]");
    box.scrollTop = line ? line.offsetTop - 16 : box.scrollHeight;
    atEnd.current = box.scrollTop + box.clientHeight >= box.scrollHeight - 40;
  }, []);
  const lastId = last?.id;
  const lastShown = useRef(lastId);
  const mine = last?.direction !== "IN" && last?.sender === me.name;
  useLayoutEffect(() => {
    if (lastShown.current === lastId) return;
    lastShown.current = lastId;
    const box = log.current!;
    // Somebody who reads further up stays there.
    if (atEnd.current || mine) { box.scrollTop = box.scrollHeight; setBelow(false); } else setBelow(true);
  }, [lastId, mine]);
  const eventCount = events.length;
  useLayoutEffect(() => { if (atEnd.current) log.current!.scrollTop = log.current!.scrollHeight; }, [eventCount]);
  // A note above the writing box, or a longer text in it, must not hide the last message.
  useEffect(() => {
    const box = log.current!;
    if (typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(() => { if (atEnd.current) box.scrollTop = box.scrollHeight; });
    observer.observe(box);
    return () => observer.disconnect();
  }, []);
  const heightBefore = useRef<number | null>(null);
  const firstId = list[0]?.id;
  useLayoutEffect(() => {
    const box = log.current!;
    if (heightBefore.current !== null) box.scrollTop += box.scrollHeight - heightBefore.current;
    heightBefore.current = null;
  }, [firstId]);

  async function showEarlier() {
    if (earlier === "loading" || !firstId) return;
    setEarlier("loading");
    try {
      const more = await loadEarlier(detail.id, firstId);
      heightBefore.current = log.current?.scrollHeight ?? null;
      setShown((current) => ({ ...current, list: [...more.items.toReversed().filter((message) => isBefore(message, current.list[0])), ...current.list] }));
      setHasEarlier(more.hasMore);
      setEarlier(null);
      // The button is gone after the last page.
      if (!more.hasMore) log.current?.focus({ preventScroll: true });
    } catch { setEarlier("failed"); }
  }

  return <>
    <div className="ui-inbox-log-frame">
      <div ref={log} className="ui-inbox-log" role="region" aria-label="Messages" tabIndex={0} onScroll={(event) => {
        const box = event.currentTarget;
        atEnd.current = box.scrollTop + box.clientHeight >= box.scrollHeight - 40;
        if (atEnd.current && below) setBelow(false);
      }}>
        {hasEarlier && <div className="ui-inbox-earlier"><AdminButton size="small" aria-busy={earlier === "loading" || undefined} onClick={() => void showEarlier()}>{earlier === "loading" ? "Loading…" : "Show earlier messages"}</AdminButton>{earlier === "failed" && <p role="alert">Earlier messages did not load. Try again.</p>}</div>}
        <ul>{list.map((message, index) => [
          ...eventsBetween(list[index - 1], message),
          message.id === divider && <li key="new" className="ui-inbox-new-line" data-new-line=""><span>New</span></li>,
          message.asked && <AskedBot key={`${message.id}-asked`} asked={message.asked} />,
          <MessageBubble key={message.id} message={message} me={me} />,
        ])}{eventsBetween(last)}</ul>
      </div>
      {below && <AdminButton className="ui-inbox-below" size="small" icon={<ArrowDown aria-hidden="true" />} onClick={() => { log.current!.scrollTop = log.current!.scrollHeight; }}>New message</AdminButton>}
    </div>
    <p className="sr-only" role="status">{shown.said}</p>
    {failure && <div className="ui-inbox-failure">{failure}</div>}
    {unreached && <NotSeenNote detail={detail} messages={list} sender={me.name} onReload={onReload} onSaved={(message) => {
      add(message);
      // The note goes away with its buttons. Somebody who writes already stays in the box.
      if (!document.activeElement?.closest(".ui-inbox-composer")) log.current?.focus({ preventScroll: true });
    }} />}
    <Composer detail={detail} messages={list} me={me} attempts={attempts} onReload={onReload} onSent={add} />
  </>;
}
