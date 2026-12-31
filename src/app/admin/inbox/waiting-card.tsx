"use client";

import Link from "next/link";
import { CalendarDays, Link2, ListPlus, MessageSquare, Phone, Unlink } from "lucide-react";
import type { WaitingLine } from "@/domain/inbox/waiting-link";
import { orderDay, orderLitres } from "../orders/list/order-presentation";
import { AdminButton, AdminButtonLink, AdminIconButton } from "../ui/admin-controls";
import type { Place } from "../waiting-list/waiting-list-requests";
import { ordinal, PlaceBadge, placeDay, VIA } from "../waiting-list/waiting-presentation";
import { shownName } from "./inbox-presentation";
import type { ConversationDetail } from "./inbox-requests";

const berries = (place: Place, name = place.productName.en) => `${name} ${orderLitres(place.wantedMl)}`;

/** What this person waits for, and somebody on the list with the same number, whom staff must check first (#1207). */
export function WaitingCard({ detail, waiting, busy, canCreateOrders = false, onLink, onRefuse, onUnlink, onAdd, onWrite, onOffer }: {
  detail: ConversationDetail; waiting: NonNullable<ConversationDetail["waiting"]>; busy: string | null;
  canCreateOrders?: boolean;
  /** The ready message, now or about another day. Left out, as the others, when the person may not change the list and answer here. */
  onWrite?: (place: Place) => void; onOffer?: (place: Place) => void;
  onLink?: (place: Place) => void; onRefuse?: (place: Place) => void; onUnlink?: (place: Place) => void; onAdd?: () => void;
}) {
  const { places, suggested } = waiting;
  /** The steps the waiting list has for the same state. No answer, Keep waiting and Archive stay there. */
  const steps = (place: Place) => {
    const order = onWrite && canCreateOrders && place.view !== "waiting" && <AdminButtonLink href={`/admin/manual-orders?${new URLSearchParams({ waiting: place.id, conversation: detail.id })}`}>Make the order</AdminButtonLink>;
    const write = place.view === "to_contact" && onWrite && <AdminButton kind="main" icon={<MessageSquare aria-hidden="true" />} disabled={!!busy} onClick={() => onWrite(place)}>Write</AdminButton>;
    const offer = place.view === "waiting" && place.fulfillmentDate && onOffer && <AdminButton icon={<CalendarDays aria-hidden="true" />} disabled={!!busy} onClick={() => onOffer(place)}>Offer another day</AdminButton>;
    return (write || order || offer) && <div className="ui-inbox-steps">{write}{order}{offer}</div>;
  };
  return <section aria-labelledby="ui-inbox-waiting">
    <h3 id="ui-inbox-waiting">Waiting list</h3>
    {places.length > 0 ? <ul>{places.map((place) => <li key={place.id} data-linked="">
      <Link href={`/admin/waiting-list?${new URLSearchParams({ view: place.view, open: place.id })}`}>
        <strong>{berries(place)}</strong>
        <span>{placeDay(place)}{place.place ? `, ${ordinal(place.place)} in line` : ""}</span>
        {place.name !== shownName(detail.name) && <span>{place.name}</span>}
        <PlaceBadge place={place} />
        <span className="ui-inbox-linked"><Link2 aria-hidden="true" />Open in the waiting list</span>
      </Link>
      {onUnlink && <AdminIconButton kind="quiet" size="small" label={`Unlink ${berries(place)}`} icon={<Unlink aria-hidden="true" />} disabled={!!busy} onClick={() => onUnlink(place)} />}
      {steps(place)}
    </li>)}</ul> : !suggested && <p>Not waiting for anything</p>}
    {suggested && <>
      <div className="ui-note ui-note-needs" role="note"><Phone aria-hidden="true" /><p><strong>Same number on the waiting list.</strong> {suggested.name}, {berries(suggested, suggested.productName.en.toLowerCase())}, {suggested.fulfillmentDate ? placeDay(suggested) : "any new day"}. Anybody can type any number, so check first.</p></div>
      {onLink && onRefuse && <div className="ui-inbox-steps">
        <AdminButton saving={busy === "LINK"} disabled={!!busy && busy !== "LINK"} onClick={() => onLink(suggested)}>Same person</AdminButton>
        <AdminButton kind="quiet" saving={busy === "REFUSE_LINK"} disabled={!!busy && busy !== "REFUSE_LINK"} onClick={() => onRefuse(suggested)}>Somebody else</AdminButton>
      </div>}
    </>}
    {onAdd && <div className="ui-inbox-steps"><AdminButton icon={<ListPlus aria-hidden="true" />} onClick={onAdd}>Add to waiting list</AdminButton></div>}
  </section>;
}

function lineText({ kind, wish, via }: WaitingLine) {
  const wanted = wish && `${wish.productName.toLowerCase()} ${orderLitres(wish.wantedMl)}, ${wish.fulfillmentDate ? orderDay(wish.fulfillmentDate, { names: false }) : "any new day"}`;
  switch (kind) {
    case "JOINED": return `Joined the waiting list: ${wanted}`;
    case "ADDED": return `Added to the waiting list: ${wanted}`;
    case "ASKED": return via === "PHONE" ? "Asked by phone" : via && via !== "CHAT" ? `Asked by ${via === "TEXT" ? VIA.TEXT.toLowerCase() : VIA[via]}` : "Marked as asked in the waiting list";
    case "NO_ANSWER": return "No answer";
    case "ORDERED": return "Order made, the place in line is closed";
    case "LEFT": return "Left the waiting list";
  }
}

/** A grey line between the messages: what happened in the waiting list. It is not a message, and the customer never sees it. */
export const WaitingEvent = ({ line }: { line: WaitingLine }) => <li className="ui-inbox-event">{lineText(line)}</li>;
