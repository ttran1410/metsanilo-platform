"use client";

import { useEffect, useRef, useState, type ReactNode } from "react";
import { Ban, Clock, Copy, EyeOff, Link2, MessageSquare, Plus, Unlink } from "lucide-react";
import type { CustomerLink } from "@/domain/order-links";
import { ORDER_LINK_MONTHS } from "@/domain/order-link-values";
import { firstName, LINK_PLACE, orderMessage, type MessageMoment } from "@/domain/order-message";
import type { OrderStatus } from "@/domain/order-transitions";
import { dateKeyInTimezone } from "@/lib/format";
import { AdminConfirmDialog, AdminDialog } from "../../presentation";
import { ReviewStars, ReviewStatus } from "../../reviews/review-preview";
import { AdminRequestError, adminRequest, supportIdOf } from "../../shared/admin-response";
import { shopTimezone, shopToday } from "../../shared/shop-location";
import { AdminBadge, AdminButton, AdminButtonLink } from "../../ui/admin-controls";
import { AdminNote, showAdminToast } from "../../ui/admin-messages";
import { AdminRowActionMenu, type ActionMenuItem } from "../../ui/admin-row-action-menu";
import { orderDay } from "../list/order-presentation";
import type { AdminOrder } from "../types/admin-order";
import { contactOf, overPage, ReadyMessage, waysToWrite } from "./contact-customer";
import type { OrderDetail } from "./order-detail-query";
import "../../reviews/reviews.css";

/** The customer's private link on an order (#1219): write to the customer, ask for a review, or turn the link off. */

const path = (orderId: string) => `/api/admin/orders/${orderId}/link`;
/** Gives the link, or makes it. Asking for a review also opens the form and starts the months again. The page can be left for another app meanwhile. */
const getLink = (orderId: string, askForReview: boolean) => adminRequest<CustomerLink>(path(orderId), { method: "POST", keepalive: true, headers: { "content-type": "application/json" }, body: JSON.stringify({ askForReview }) });
const turnOff = (orderId: string) => adminRequest<CustomerLink>(path(orderId), { method: "DELETE" });
type Failure = { title: string; text: string; supportId?: string };
/** `unknown` is for no answer: the server may have done it all the same. */
const failureOf = (error: unknown, refused: string, unknown: { title: string; text: string }): Failure =>
  ({ ...(error instanceof AdminRequestError && error.status < 500 ? { title: refused, text: error.message } : unknown), supportId: supportIdOf(error) });
const NO_ANSWER = "The shop does not answer. Trying again is safe.";

type CardAccess = { /** `orders.update` */ canUpdate: boolean; /** `reviews.create` */ canCreateReviews: boolean; /** Adding an answer connects it to the order's customer. */ canReadCustomers: boolean };

type StepMoment = Exclude<MessageMoment, "REVIEW">;
const MOMENTS: Partial<Record<OrderStatus, StepMoment>> = { NEW: "NEW", CONFIRMED: "CONFIRMED", PICKING: "CONFIRMED", READY: "READY", OUT_FOR_DELIVERY: "OUT_FOR_DELIVERY", CUSTOMER_DECLINED: "CANCELLED", CANCELLED: "CANCELLED", CANCELLED_BY_CUSTOMER: "CANCELLED", REJECTED: "CANCELLED", NO_SHOW: "NO_SHOW" };
const TITLES: Record<MessageMoment, string> = { NEW: "Reservation received", CONFIRMED: "Order confirmed", READY: "Berries are ready", OUT_FOR_DELIVERY: "Berries are on the way", CANCELLED: "Order cancelled", NO_SHOW: "Order was not collected", REVIEW: "Ask for a review" };
const PAGE_SAYS: Record<StepMoment, string> = { NEW: "that the reservation has arrived", CONFIRMED: "that the order is confirmed", READY: "that the berries are ready", OUT_FOR_DELIVERY: "that the berries are on the way", CANCELLED: "that the order is cancelled", NO_SHOW: "that the order was not collected, and asks to call" };

/** Why nobody asks for a review. */
const WHY_NOT: Record<NonNullable<CustomerLink["cannotAsk"]>, string> = {
  PAGE_OFF: "The customer’s order page is turned off in Settings, Storefront. Links that customers have say that they do not work, and show the shop’s phone number.",
  CUSTOMER_ERASED: "The customer’s data was erased, and the link with it.",
  HAS_REVIEW: "This order has a review.",
  REFUNDED: "The money was returned, so there is no need to ask.",
  REVIEWS_HIDDEN: "Reviews are hidden in the shop, so the page only says thank you.",
  CUSTOMER_UNCLEAR: "First choose the customer of this order. Then you can ask for a review.",
  NOT_HANDED_OVER: "The customer does not have the berries yet.",
};

const dayOf = (at: string | Date) => orderDay(dateKeyInTimezone(shopTimezone(), at), { names: false });
/** The last day a link works. The server gives the moment it stops, which is the midnight after. */
const lastDay = (end: string) => dayOf(new Date(Date.parse(end) - 1));
const wasAsked = ({ link, reviewRejected }: CustomerLink) => reviewRejected || (link.state === "OPEN" && (link.formClosed || link.reviewAskedAt !== null));
export const askLabel = (link: CustomerLink) => wasAsked(link) ? "Ask again" : "Ask for a review";

/**
 * A ready message with the order's link, which staff send from their own phone or computer. It asks the server for a link when the
 * order has none. Opening or copying the message to ask for a review counts as asked: the system cannot know if it was sent.
 */
export function LinkMessageDialog({ order, link: given, moment, onLink, onClose }: { order: AdminOrder; link: CustomerLink; moment: MessageMoment; onLink: (link: CustomerLink) => void; onClose: () => void }) {
  const [link, setLink] = useState(given);
  const [text, setText] = useState(() => orderMessage(order, moment, shopToday(), { withLink: true }));
  const [failure, setFailure] = useState<Failure | null>(null);
  const [attempt, setAttempt] = useState(0);
  const [asked, setAsked] = useState<"NO" | "SAVING" | "YES">("NO");
  const name = firstName(order.customerName);
  const address = link.link.state === "NONE" ? null : link.link.path;
  const made = useRef(false);

  useEffect(() => {
    if (address || made.current) return;
    made.current = true;
    getLink(order.id, false).then((answer) => { setLink(answer); onLink(answer); }, (error: unknown) => { made.current = false; setFailure(failureOf(error, "The link is not ready.", { title: "The link is not ready.", text: NO_ANSWER })); });
    // Once for each try: `onLink` is new on every render.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [address, order.id, attempt]);

  async function use() {
    if (moment !== "REVIEW" || asked !== "NO") return;
    setAsked("SAVING");
    setFailure(null);
    try {
      onLink(await getLink(order.id, true));
      setAsked("YES");
    } catch (error) {
      setAsked("NO");
      setFailure(failureOf(error, "Not saved as asked, so the link may not open the review form.", { title: "It is not known if this was saved as asked.", text: `The link may not open the review form. ${NO_ANSWER}` }));
    }
  }

  const contact = contactOf(order);
  return <AdminDialog title={TITLES[moment]} description={`To ${order.customerName}${contact ? `, ${contact}` : ""}. In ${order.locale === "fi" ? "Finnish" : "English"}, like the order.`} onClose={onClose} onSubmit={() => undefined}>
    {failure && <AdminNote kind="blocking-error" {...failure} action={<AdminButton size="small" onClick={() => { setFailure(null); if (address) void use(); else setAttempt(attempt + 1); }}>Try again</AdminButton>} />}
    {address
      ? <ReadyMessage order={order} ways={waysToWrite(order)} text={text} onText={setText} onUse={() => void use()} page={{ path: address, hint: `${LINK_PLACE} becomes ${name}’s own link.${moment === "REVIEW" ? ` It then works for ${ORDER_LINK_MONTHS} months.` : ""} You send the message yourself.` }} />
      : !failure && <p role="status">Getting the link…</p>}
    {moment === "REVIEW" && <p className="ui-field-hint" role="status">{asked === "YES" ? "Saved as asked." : ""}</p>}
  </AdminDialog>;
}

/** What the card says, and the one button that fits. */
function cardContent({ order, customerLink: { link, review, reviewRejected, cannotAsk }, audit }: OrderDetail, turnedOff: boolean): { badge?: ReactNode; text: ReactNode; does: "WRITE" | "ASK" | "MAKE" | "COPY" | null } {
  const noLink = <AdminBadge icon={<Unlink aria-hidden="true" />}>No link</AdminBadge>;
  if (cannotAsk === "PAGE_OFF") return { badge: <AdminBadge icon={<EyeOff aria-hidden="true" />}>Off</AdminBadge>, text: WHY_NOT.PAGE_OFF, does: null };
  if (cannotAsk === "CUSTOMER_ERASED") return { badge: noLink, text: WHY_NOT.CUSTOMER_ERASED, does: null };
  if (review) return { badge: <ReviewStatus review={{ status: review.status, featured: false }} />, text: null, does: null };
  if (cannotAsk === "HAS_REVIEW") return { text: WHY_NOT.HAS_REVIEW, does: null };

  const ended = link.state === "ENDED" && <AdminBadge icon={<Clock aria-hidden="true" />}>Ended</AdminBadge>;
  const worksUntil = link.state === "OPEN" && link.endsAt ? ` It works until ${lastDay(link.endsAt)}.` : "";
  const moment = MOMENTS[order.status];
  if (moment) {
    if (link.state === "ENDED") return { badge: ended, text: `The link worked until ${lastDay(link.endedAt)}.`, does: null };
    if (link.state === "OPEN") return { text: `The page says ${moment === "READY" && order.fulfillmentMethod === "DELIVERY" ? "that the berries are packed" : PAGE_SAYS[moment]}.${worksUntil}`, does: "WRITE" };
    return turnedOff ? { badge: noLink, text: "The old one was turned off. A new link gets a new address.", does: "MAKE" } : { badge: noLink, text: "Writing to the customer makes the link.", does: "WRITE" };
  }

  // The customer has the berries.
  if (cannotAsk) {
    const why = WHY_NOT[cannotAsk];
    if (link.state !== "OPEN") return { badge: ended || noLink, text: why, does: null };
    return { text: `${why}${cannotAsk === "REFUNDED" && !link.formClosed ? " The page still has the review form." : ""}${worksUntil}`, does: "COPY" };
  }
  const rejected = <AdminBadge icon={<Ban aria-hidden="true" />}>Rejected</AdminBadge>;
  if (link.state === "OPEN") {
    // Without `reviews.read` nobody knows here which one it was.
    if (link.formClosed) return { badge: reviewRejected ? rejected : undefined, text: `${reviewRejected ? "The review was rejected." : "The review was rejected or deleted."} The customer can write a new one when you ask again.`, does: "ASK" };
    const asker = link.reviewAskedAt && audit.find(({ action }) => action === "order.review_asked")?.actorName;
    return {
      badge: <AdminBadge icon={<MessageSquare aria-hidden="true" />}>{link.reviewAskedAt ? "Asked" : "Not asked"}</AdminBadge>,
      text: `${reviewRejected ? "The review was rejected. " : ""}${link.reviewAskedAt ? `${asker ? `${asker} asked` : "Asked"} for a review ${dayOf(link.reviewAskedAt)}. ` : ""}The page now shows the review form.${worksUntil}`, does: "ASK",
    };
  }
  const before = reviewRejected ? "The review was rejected. " : "";
  if (link.state === "ENDED") return { badge: ended, text: `${before}The link worked until ${lastDay(link.endedAt)}. Asking for a review opens the same link again for ${ORDER_LINK_MONTHS} months.`, does: "ASK" };
  return { badge: reviewRejected ? rejected : noLink, text: `${before}${turnedOff ? "The old link was turned off. " : ""}Asking for a review makes ${turnedOff ? "a new" : "the"} link.`, does: "ASK" };
}

/** Never the page's main button: that is the order's next step. */
export function CustomerLinkCard({ detail, row, access: { canUpdate, canCreateReviews, canReadCustomers }, onLink, onChanged, onAddAnswer }: {
  detail: OrderDetail; row: AdminOrder; access: CardAccess;
  onLink: (link: CustomerLink) => void;
  /** The activity has a new line. */
  onChanged: () => void;
  onAddAnswer: () => void;
}) {
  const { order, customerLink, audit } = detail;
  const { link, review, cannotAsk } = customerLink;
  const [open, setOpen] = useState<{ kind: "OFF" } | { kind: "MESSAGE"; moment: MessageMoment; link: CustomerLink } | null>(null);
  const [saving, setSaving] = useState(false);
  const [failure, setFailure] = useState<Failure | null>(null);
  const turnedOff = link.state === "NONE" && audit.find(({ action }) => action.startsWith("order.link_"))?.action === "order.link_turned_off";
  const { badge, text, does } = cardContent(detail, turnedOff);
  const address = link.state === "OPEN" ? link.path : null;
  const canAsk = canUpdate && canCreateReviews;

  const write = (moment: MessageMoment) => { setFailure(null); setOpen({ kind: "MESSAGE", moment, link: customerLink }); };
  async function change(send: () => Promise<CustomerLink>, done: string) {
    setSaving(true);
    setFailure(null);
    try {
      onLink(await send());
      showAdminToast(done);
    } catch (error) {
      setFailure(failureOf(error, "Not changed.", { title: "It is not known if this was changed.", text: `See what the card says now. ${NO_ANSWER}` }));
    }
    setSaving(false);
    setOpen(null);
    onChanged();
  }
  // The address is private, so the message does not repeat it.
  const copy = () => void navigator.clipboard.writeText(`${window.location.origin}${address}`).then(() => showAdminToast("Link copied"), () => showAdminToast("The link was not copied. Try again."));

  const menu: ActionMenuItem[] = address ? [
    { id: "open", label: "Open the page", onClick: () => window.open(address, "_blank", "noopener,noreferrer") },
    ...(does === "COPY" ? [] : [{ id: "copy", label: "Copy the link", onClick: copy }]),
    // After a review there is nothing left to protect.
    ...(review ? [] : [{ id: "off", label: "Turn off the link", danger: true, onClick: () => { setFailure(null); setOpen({ kind: "OFF" }); } }]),
  ] : [];
  const button = review ? <AdminButtonLink href={`/admin/reviews?status=all&open=${encodeURIComponent(review.id)}`}>Open the review</AdminButtonLink>
    : !canUpdate ? null
    : does === "WRITE" ? <AdminButton icon={<MessageSquare aria-hidden="true" />} onClick={() => write(MOMENTS[order.status]!)}>Write to {firstName(order.customerName)}</AdminButton>
    : does === "ASK" && canAsk ? <AdminButton icon={<MessageSquare aria-hidden="true" />} onClick={() => write("REVIEW")}>{askLabel(customerLink)}</AdminButton>
    : does === "MAKE" ? <AdminButton icon={<Link2 aria-hidden="true" />} saving={saving} onClick={() => void change(() => getLink(order.id, false), "New link made")}>Make a link</AdminButton>
    : does === "COPY" && address ? <AdminButton icon={<Copy aria-hidden="true" />} onClick={copy}>Copy the link</AdminButton>
    : null;
  const off = cannotAsk === "PAGE_OFF";

  return <section className="ui-order-card ui-order-box" aria-label="Customer’s link">
    <div className="ui-order-line"><h2>Customer’s link</h2>{badge}</div>
    {failure && <AdminNote kind="blocking-error" {...failure} />}
    {review && <ReviewStars rating={review.rating} />}
    {text && <p className="ui-order-quiet">{text}</p>}
    {!off && (button || menu.length > 0) && <div className="ui-order-link-actions">{button}{menu.length > 0 && <AdminRowActionMenu compact="header" label="More for the link" items={menu} />}</div>}
    {does === "ASK" && canCreateReviews && canReadCustomers && <AdminButton kind="quiet" size="small" className="ui-order-link-answer" icon={<Plus aria-hidden="true" />} onClick={onAddAnswer}>Add their answer</AdminButton>}

    {open?.kind === "MESSAGE" && overPage(<LinkMessageDialog order={row} link={open.link} moment={open.moment} onLink={onLink} onClose={() => { setOpen(null); onChanged(); }} />)}
    {open?.kind === "OFF" && overPage(<AdminConfirmDialog open title={`Turn off ${firstName(order.customerName)}’s link?`} description="The address stops working at once. Do this when the message went to the wrong person. You can make a new link for the order." confirmLabel="Turn off the link" cancelLabel="Keep the link" destructive onCancel={() => setOpen(null)} onConfirm={() => change(() => turnOff(order.id), "Link turned off")} />)}
  </section>;
}

/** From the customer's page: the order is read when somebody asks, because the list has no contact details of the order. */
export function AskForReviewDialog({ orderId, onAsked, onClose }: { orderId: string; onAsked: () => void; onClose: () => void }) {
  const [detail, setDetail] = useState<OrderDetail | null>(null);
  const [failure, setFailure] = useState<Failure | null>(null);
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    let current = true;
    adminRequest<OrderDetail>(`/api/admin/orders/${orderId}`, { cache: "no-store" }).then((loaded) => {
      if (!current) return;
      setDetail(loaded);
      // The list was older than the order: somebody answered or got the money back meanwhile.
      if (loaded.customerLink.cannotAsk) onAsked();
    }, (error: unknown) => { if (current) setFailure(failureOf(error, "The order did not load.", { title: "The order did not load.", text: NO_ANSWER })); });
    return () => { current = false; };
    // Once for each try: `onAsked` is new on every render.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [orderId, attempt]);
  const cannotAsk = detail?.customerLink.cannotAsk;
  if (detail && !cannotAsk) return overPage(<LinkMessageDialog order={detail.order} link={detail.customerLink} moment="REVIEW" onLink={onAsked} onClose={onClose} />);
  return overPage(<AdminDialog title={TITLES.REVIEW} onClose={onClose} onSubmit={() => undefined}>
    {cannotAsk ? <p>{WHY_NOT[cannotAsk]}</p> : failure ? <AdminNote kind="blocking-error" {...failure} action={<AdminButton size="small" onClick={() => { setFailure(null); setAttempt(attempt + 1); }}>Try again</AdminButton>} /> : <p role="status">Loading the order…</p>}
  </AdminDialog>);
}
