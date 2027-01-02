"use client";

import { Clock } from "lucide-react";
import type { InboxView } from "@/domain/inbox/inbox-values";
import { orderMoment } from "../orders/list/order-presentation";
import { initials } from "../ui/admin-controls";
import type { ConversationDetail, InboxRow } from "./inbox-requests";

export type Me = { id: string; name: string };

export const VIEW_LABELS: Record<InboxView, string> = { needs_reply: "Needs reply", mine: "Mine", answered: "Answered", later: "Later", closed: "Closed", all: "All" };
export const EMPTY: Record<InboxView, { title: string; text: string; done?: boolean }> = {
  needs_reply: { title: "Everybody has an answer", text: "When a customer writes, the conversation appears here, and the number shows in the menu.", done: true },
  mine: { title: "You have no conversations", text: "A conversation is yours when you answer it first, or press “Take it”." },
  answered: { title: "Nothing here", text: "Conversations that staff answered last wait here until the customer writes or somebody closes them. After 30 quiet days they close by themselves." },
  later: { title: "Nothing is set for later", text: "Conversations you set for later come back to Needs reply at the time you choose." },
  closed: { title: "No closed conversations", text: "A closed conversation opens again when the customer writes." },
  all: { title: "No conversations yet", text: "Conversations appear here when customers write in the chat on the website." },
};

/** Somebody who gave no name. */
export const shownName = (name: string | null) => name?.trim() || "Website visitor";
/** The saved customer, unless it may be another person: nobody checked the link, and the typed name does not fit. */
export const knownCustomer = ({ customer, customerLink }: ConversationDetail) => customer && (customerLink.checked || customerLink.nameFits !== false) ? customer : null;
/** For "Write to Mikko". */
export const greetedName = (name: string | null) => name?.trim().split(/\s+/)[0] || "the customer";

/** "3 h 5 min", as short as it can be. */
export function waitedFor(since: string, now: number) {
  const minutes = Math.max(0, Math.floor((now - Date.parse(since)) / 60_000));
  if (minutes < 1) return "under 1 min";
  if (minutes < 60) return `${minutes} min`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return minutes % 60 ? `${hours} h ${minutes % 60} min` : `${hours} h`;
  const days = Math.floor(hours / 24);
  return days === 1 ? "1 day" : `${days} days`;
}

function previewOf({ preview }: InboxRow, me: Me) {
  if (!preview) return "";
  if (preview.via) return "Sent as text";
  if (preview.kind === "CALL") return preview.text ? `Phone call: ${preview.text}` : "Phone call";
  if (preview.from === "NOTE") return `Note: ${preview.text ?? ""}`;
  const text = preview.text ?? "A message without text";
  if (preview.from === "CUSTOMER") return text;
  return `${preview.sender?.id === me.id ? "You" : preview.sender?.name ?? "Staff"}: ${text}`;
}

/** One conversation in the list, the same on a computer and a phone: who, how long they wait, the last words and what is new. */
export function ConversationRow({ row, me, now }: { row: InboxRow; me: Me; now: number }) {
  const name = shownName(row.name);
  return <span className="ui-inbox-row" data-new={row.unread > 0 || undefined}>
    <span className="ui-account-initials" aria-hidden="true">{initials(name)}</span>
    <strong>{name}</strong>
    {row.answerNotSeen ? <b>Answer not seen</b>
      : row.waitingSince && row.lateSince ? <b data-late=""><Clock aria-hidden="true" />Late, waiting {waitedFor(row.lateSince, now)}</b>
      : row.waitingSince ? <b>Waiting {waitedFor(row.waitingSince, now)}</b>
      : <small>{row.status === "CLOSED" ? "Closed" : row.snoozedUntil ? `Until ${orderMoment(row.snoozedUntil)}` : orderMoment(row.lastMessageAt)}</small>}
    <span className="ui-inbox-words">{previewOf(row, me)}</span>
    {row.unread > 0 && <span className="ui-inbox-new">{row.unread} new</span>}
  </span>;
}
