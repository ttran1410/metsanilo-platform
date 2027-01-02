"use client";

import type { ReactNode } from "react";
import Link from "next/link";
import { Archive, Ban, CalendarDays, Check, CircleMinus, Clock, MessageSquare, Phone } from "lucide-react";
import type { PlaceConversation } from "@/domain/inbox/views";
import { formatPhone } from "@/domain/phone-number";
import { conversationHref } from "../inbox/url-state";
import { orderDay, orderLitres, orderMoment, orderMoney, type ProductLabel } from "../orders/list/order-presentation";
import { sentence } from "../customers/customer-presentation";
import { AdminBadge, AdminButton, AdminButtonLink } from "../ui/admin-controls";
import { AdminListPreview } from "../ui/admin-list";
import { AdminNote } from "../ui/admin-messages";
import type { Place, PlaceFailure } from "./waiting-list-requests";
import { askedBefore, canPutBack, firstName, hasAnswered, ordinal, PlaceBadge, PlaceBerries, placeDay, placeNote, SOURCE, wantedDay, type WaitingPermissions } from "./waiting-presentation";

const NOTE_ICONS = { needs: MessageSquare, information: Clock, blocked: Ban };

const STATES: Record<PlaceConversation["state"], string> = { WAITS: "Waits for your reply", ANSWERED: "Answered", LATER: "Later", CLOSED: "Closed" };

/** The conversation of the same person, or one with the same number that staff must check first (#1207). Left out when there is neither. */
function ConversationPart({ place: { conversation }, permissions: { canWrite, canReply }, busy, onLink }: Pick<Parameters<typeof WaitingPreview>[0], "place" | "permissions" | "busy" | "onLink">) {
  const shown = conversation?.linked ?? conversation?.suggested;
  if (!shown) return null;
  const linked = !!conversation?.linked;
  const StateIcon = { WAITS: MessageSquare, ANSWERED: Check, LATER: Clock, CLOSED: CircleMinus }[shown.state];
  const answer = (action: "LINK" | "REFUSE_LINK" | "UNLINK", label: string, kind: "second" | "quiet") => canWrite && canReply
    && <AdminButton kind={kind} saving={busy === action} disabled={!!busy && busy !== action} onClick={() => onLink(action, action === "UNLINK" ? undefined : shown.id)}>{label}</AdminButton>;
  return <section className="ui-customer-note" aria-label="Conversation">
    <div><h3>Conversation</h3>{linked && <AdminBadge tone={shown.state === "WAITS" ? "needs" : undefined} icon={<StateIcon aria-hidden="true" />}>{STATES[shown.state]}</AdminBadge>}</div>
    {!linked && <div className="ui-note ui-note-needs" role="note"><Phone aria-hidden="true" /><p><strong>Same number as a conversation.</strong> Anybody can type any number, so read the conversation before you decide.</p></div>}
    <div className="ui-waiting-conversation">
      <AdminButtonLink href={conversationHref(shown.id)}>Open conversation</AdminButtonLink>
      {linked ? answer("UNLINK", "Unlink", "quiet") : <>{answer("LINK", "Same person", "second")}{answer("REFUSE_LINK", "Somebody else", "quiet")}</>}
    </div>
  </section>;
}

/** One place beside the list, or as the whole page on a phone: the three figures, what to do now, and the request. */
export function WaitingPreview({ place, products, permissions, menu, failure, busy, onWrite, onOffer, onStep, onLink, onDelete, onClose }: {
  place: Place;
  products: ProductLabel[];
  permissions: WaitingPermissions;
  menu: ReactNode;
  /** Why the last step did not happen. */
  failure: PlaceFailure | null;
  /** The step that is saving, so its button keeps its place and says so. */
  busy: string | null;
  onWrite: () => void;
  onOffer: () => void;
  onStep: (action: "NO_ANSWER" | "KEEP_WAITING" | "ARCHIVE" | "PUT_BACK") => void;
  onLink: (action: "LINK" | "REFUSE_LINK" | "UNLINK", conversationId?: string) => void;
  onDelete: () => void;
  onClose: () => void;
}) {
  const { view } = place;
  const note = placeNote(place);
  const NoteIcon = view === "archive" ? Archive : NOTE_ICONS[note.kind];
  const name = firstName(place.name);
  const makeOrder = (kind: "main" | "second") => permissions.canCreateOrders && <AdminButtonLink kind={kind} href={`/admin/manual-orders?${new URLSearchParams({ waiting: place.id })}`}>Make the order</AdminButtonLink>;
  const step = (action: Parameters<typeof onStep>[0], label: string, kind: "main" | "second" | "quiet" = "second", icon?: ReactNode, className?: string) =>
    <AdminButton kind={kind} icon={icon} className={className} saving={busy === action} disabled={!!busy && busy !== action} onClick={() => onStep(action)}>{label}</AdminButton>;
  const archive = step("ARCHIVE", "Archive", "quiet", <Archive aria-hidden="true" />, "ui-waiting-archive");
  const actions = permissions.canWrite && (
    view === "to_contact" ? <><AdminButton kind="main" icon={<MessageSquare aria-hidden="true" />} disabled={!!busy} onClick={onWrite}>Write</AdminButton>{makeOrder("second")}{archive}</>
    : view === "contacted" ? <>{makeOrder("main")}{place.noAnswerAt || hasAnswered(place) ? step("KEEP_WAITING", "Keep waiting") : step("NO_ANSWER", "No answer", permissions.canCreateOrders ? "second" : "main")}{archive}</>
    : view === "waiting" ? <>{place.fulfillmentDate && <AdminButton icon={<CalendarDays aria-hidden="true" />} disabled={!!busy} onClick={onOffer}>Offer another day</AdminButton>}{archive}</>
    : <>{canPutBack(place) && step("PUT_BACK", "Put back")}<AdminButton kind="quiet" disabled={!!busy} onClick={onDelete}>Delete now</AdminButton></>
  );
  return (
    <AdminListPreview id={place.id} title={place.name} badge={<PlaceBadge place={place} />} menu={menu} onClose={onClose} actions={actions || undefined}>
      {failure && <AdminNote kind="blocking-error" title={failure.title} text={failure.text} />}
      <div className="ui-customer-contact"><p>{formatPhone(place.phone)}</p><a className="ui-button ui-button-second ui-button-medium ui-button-icon" href={`tel:${place.phone}`} aria-label={`Call ${name}`} title="Call"><Phone aria-hidden="true" /></a></div>
      {view !== "archive" && <div className="ui-customer-figures">
        <div><strong>{orderLitres(place.wantedMl)}</strong><small>wanted</small></div>
        <div><strong>{place.dayOpen ? orderLitres(place.freeMl) : "–"}</strong><small>{place.dayOpen ? "free now" : place.fulfillmentDate ? "day closed" : "no day yet"}</small></div>
        <div><strong>{place.place ? ordinal(place.place) : "–"}</strong><small>in line</small></div>
      </div>}
      <div className={`ui-note ui-note-${note.kind === "information" ? "new" : note.kind}`} role="status">
        <NoteIcon aria-hidden="true" /><p>{note.title && <><strong>{note.title}</strong>{" "}</>}{note.text}</p>
      </div>
      {view === "to_contact" && place.passedOver.map((before) => <p key={before.id}>{before.name} is before, but wants {orderLitres(before.wantedMl)}.</p>)}
      {place.alsoOrdered?.map((order) => <p key={order.orderId} className="ui-waiting-ordered">{name} also ordered <Link href={`/admin/orders/${encodeURIComponent(order.orderId)}`}>{orderLitres(order.volumeMl)} for {orderDay(order.fulfillmentDate)}</Link>.</p>)}
      {place.orderId && permissions.canReadOrders && <AdminButtonLink kind="quiet" size="small" className="ui-customer-open" href={`/admin/orders/${encodeURIComponent(place.orderId)}`}>Open the order</AdminButtonLink>}
      <ConversationPart place={place} permissions={permissions} busy={busy} onLink={onLink} />
      <section className="ui-customer-note" aria-label="Request"><div><h3>Request</h3></div></section>
      <dl>
        <div><dt>Berries</dt><dd><PlaceBerries place={place} products={products} />{askedBefore(place) && <p>{askedBefore(place)}</p>}</dd></div>
        <div><dt>Day</dt><dd>{sentence(wantedDay(place))}</dd></div>
        {place.suggestedDate && <div><dt>Suggested day</dt><dd>{placeDay(place)}</dd></div>}
        <div><dt>Price</dt><dd>{orderMoney(place.priceCents)}</dd></div>
        <div><dt>Joined</dt><dd>{orderMoment(place.createdAt, { dated: true })}</dd></div>
        <div><dt>Came in by</dt><dd>{SOURCE[place.source]}</dd></div>
        <div><dt>Language</dt><dd>{place.language === "fi" ? "Finnish" : "English"}</dd></div>
        {permissions.canReadCustomers && <div><dt>Saved customer</dt><dd>{place.savedCustomerId ? <Link href={`/admin/customers/${encodeURIComponent(place.savedCustomerId)}`}>Yes, open</Link> : "No"}</dd></div>}
      </dl>
    </AdminListPreview>
  );
}
