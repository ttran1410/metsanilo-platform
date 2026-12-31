"use client";

import { useEffect, useId, useRef, useState, type ReactNode } from "react";
import { flushSync } from "react-dom";
import { CircleCheck, Clock, Info, Link2, Search, Users } from "lucide-react";
import { isEnoughToSearch } from "@/domain/customer-search";
import { formatPhone } from "@/domain/phone-number";
import type { ReviewBuyerCustomer, ReviewBuyerOrder, ReviewBuyers } from "@/domain/review-buyers";
import type { describeMatch } from "@/domain/review-matching";
import { orderDay, orderLitres } from "../orders/list/order-presentation";
import { adminRequest } from "../shared/admin-response";
import { AdminBadge, AdminButton } from "../ui/admin-controls";
import { AdminNote } from "../ui/admin-messages";
import type { Review } from "./review-preview";

/** Who bought the berries (#1216). A waiting review shows the order that its contact finds, and the server works it out again each time. */
export type ReviewMatch = ReturnType<typeof describeMatch>;

const CONTACT = { PHONE: "phone number", EMAIL: "email", FACEBOOK: "Facebook username", ORDER_NUMBER: "order number" };
export const matchedBy = (match: ReviewMatch) => CONTACT[match.by ?? "PHONE"];
export const boughtText = ({ productNameEn, volumeMl, fulfillmentDate }: Pick<ReviewBuyerOrder, "productNameEn" | "volumeMl" | "fulfillmentDate">) => `${productNameEn} ${orderLitres(volumeMl)}, ${orderDay(fulfillmentDate, { names: false })}`;

export const isWaiting = ({ status }: Pick<Review, "status">) => status === "PENDING" || status === "PENDING_CONFIRMATION";
/** Saved, or found and saved when staff publish. */
export const hasVerifiedBuyer = (review: Pick<Review, "verifiedBuyer" | "match">) => review.verifiedBuyer || review.match?.kind === "FOUND";

export function BuyerBadge({ review }: { review: Pick<Review, "verifiedBuyer" | "match" | "status"> }) {
  if (hasVerifiedBuyer(review)) return <AdminBadge icon={<CircleCheck aria-hidden="true" />}>Verified buyer</AdminBadge>;
  if (isWaiting(review) && review.match?.kind === "OLDER") return <AdminBadge tone="needs" icon={<Clock aria-hidden="true" />}>Older order</AdminBadge>;
  if (isWaiting(review) && review.match?.kind === "SEVERAL_CUSTOMERS") return <AdminBadge tone="needs" icon={<Users aria-hidden="true" />}>Choose buyer</AdminBadge>;
  return <small>Not matched</small>;
}

/** Stays until the reason is gone, so it has no Close button. */
const MatchNote = ({ tone, icon, title, action, children }: { tone: "needs" | "new"; icon: ReactNode; title: string; action?: ReactNode; children: ReactNode }) =>
  <div className={`ui-note ui-note-${tone} ui-review-match`} role="status">{icon}<div><p><strong>{title}</strong> {children}</p>{action}</div></div>;

/** Why a waiting review has no verified buyer yet, and what to do. Names and orders are only there for people who may see them. */
export function BuyerNote({ review, canChoose, busy, onConnect, onChoose, onOpen }: { review: Review; canChoose: boolean; busy: boolean; onConnect: (orderId: string) => void; onChoose: () => void; onOpen: (reviewId: string) => void }) {
  const { match } = review;
  if (!match || !isWaiting(review)) return null;
  const { order } = match;
  if (match.kind === "OLDER") return <MatchNote tone="needs" icon={<Clock aria-hidden="true" />} title={`This ${matchedBy(match)} has an older order.`} action={canChoose && <AdminButton size="small" icon={<Link2 aria-hidden="true" />} disabled={busy} onClick={() => onConnect(match.orderId!)}>Connect this order</AdminButton>}>
    {order && `${order.customerName} bought ${boughtText(order)}. `}It is more than 3 months ago, so {canChoose ? "you decide" : "somebody who can link reviews decides"}.
  </MatchNote>;
  if (match.kind === "SEVERAL_CUSTOMERS") return <MatchNote tone="needs" icon={<Users aria-hidden="true" />} title={`${match.customers.length === 2 ? "Two" : "Several"} customers have this ${matchedBy(match)}.`} action={canChoose && <AdminButton size="small" disabled={busy} onClick={onChoose}>Choose the buyer</AdminButton>}>
    {match.customers.length > 0 && `${new Intl.ListFormat("en-GB").format(match.customers)}.`}
  </MatchNote>;
  if (match.kind === "NOT_HANDED_OVER") return <MatchNote tone="new" icon={<Info aria-hidden="true" />} title="The order is not handed over yet.">
    {order && `${order.customerName} reserved ${boughtText(order)}. `}The buyer is verified by itself after the handover.
  </MatchNote>;
  if (match.kind === "TAKEN") return <MatchNote tone="new" icon={<Info aria-hidden="true" />} title="The order already has a review." action={<AdminButton size="small" onClick={() => onOpen(match.reviewId!)}>Open that review</AdminButton>}>
    {order && `${boughtText(order)}. `}One order verifies one review.
  </MatchNote>;
  return null;
}

/** An order, or a saved customer who bought before the website. */
export type Buyer = { order: Omit<ReviewBuyerOrder, "state" | "customerName"> & { customerName?: string }; customer?: undefined } | { customer: Pick<ReviewBuyerCustomer, "id" | "name">; order?: undefined };
/** What the server saves. A customer takes the place of an order. */
export const buyerFields = (buyer: Buyer) => buyer.order ? { orderId: buyer.order.id } : { orderId: "", customerId: buyer.customer.id };

/** The orders and customers to choose from, a few at a time (#808). The same in "Link to a buyer", "Add a review" and "Edit review". */
export function BuyerPicker({ start = "", saving, refresh = 0, onChoose }: { /** What is searched first. */ start?: string; /** The ID of the one that is being saved. */ saving?: string; /** Another number searches again. */ refresh?: number; onChoose: (buyer: Buyer) => void }) {
  const [typed, setTyped] = useState(start);
  /** `buyers` is null when the search failed. */
  const [found, setFound] = useState<{ asked: string; buyers: ReviewBuyers | null } | null>(null);
  const [tries, setTries] = useState(0);
  const term = typed.trim();
  const asks = isEnoughToSearch(term.replace(/^#/, ""));
  const asked = `${tries} ${refresh} ${term}`;
  useEffect(() => {
    if (!asks) return;
    const request = new AbortController();
    const timer = window.setTimeout(() => {
      void adminRequest<ReviewBuyers>(`/api/admin/reviews/buyers?${new URLSearchParams({ q: term })}`, { signal: request.signal })
        .then((buyers) => buyers, () => null)
        .then((buyers) => { if (!request.signal.aborted) setFound({ asked, buyers }); });
    }, 300);
    return () => { window.clearTimeout(timer); request.abort(); };
  }, [asks, term, asked]);
  const answer = asks && found?.asked === asked ? found : null;
  const buyers = answer?.buyers;
  const choose = (id: string, name: string, buyer: Buyer) => <AdminButton size="small" aria-label={`Choose ${name}`} saving={saving === id} disabled={Boolean(saving) && saving !== id} onClick={() => onChoose(buyer)}>Choose</AdminButton>;
  const nothing = buyers && buyers.orders.items.length === 0 && buyers.customers.items.length === 0;
  const more = <p>Only the first ones show. Write more to narrow the search.</p>;
  return <div className="ui-review-picker">
    <label className="ui-list-search ui-review-search"><span><Search aria-hidden="true" /></span>
      <input type="search" aria-label="Phone, email, Facebook, name or order number" placeholder="Phone, email, Facebook, name or order number" autoComplete="off" maxLength={160} value={typed} onChange={(event) => setTyped(event.target.value)}
        // Enter would save the form around it.
        onKeyDown={(event) => { if (event.key === "Enter") event.preventDefault(); }} />
    </label>
    <div className="ui-review-found" aria-busy={(asks && !answer) || undefined}>
      <p role="status">{!asks ? "Write at least 2 letters or 3 numbers." : !answer ? "Searching…" : nothing ? "Nothing found. Check the number, or search by name." : ""}</p>
      {answer && !buyers && <AdminNote kind="blocking-error" text="The search did not work." action={<AdminButton size="small" onClick={() => setTries(tries + 1)}>Try again</AdminButton>} />}
      {buyers && buyers.orders.items.length > 0 && <section aria-label="Orders">
        <h3>Orders</h3>
        <ul>{buyers.orders.items.map(({ state, ...order }) => <li key={order.id}><span><strong>{boughtText(order)}</strong><small>{order.customerName}, {order.publicReference}</small></span>
          {state === "FREE" ? choose(order.id, `${boughtText(order)}, ${order.customerName}`, { order }) : <small className="ui-review-closed">{state === "HAS_REVIEW" ? "Has a review" : "Not handed over yet"}</small>}</li>)}</ul>
        {buyers.orders.more && more}
      </section>}
      {buyers && buyers.customers.items.length > 0 && <section aria-label="Customers without an order">
        <h3>Customers without an order</h3>
        <ul>{buyers.customers.items.map((customer) => <li key={customer.id}><span><strong>{customer.name}</strong><small>{[customer.mobile ? formatPhone(customer.mobile) : customer.email, customer.city].filter(Boolean).join(", ")}</small></span>{choose(customer.id, customer.name, { customer })}</li>)}</ul>
        <p>For berries bought before the website.</p>
        {buyers.customers.more && more}
      </section>}
    </div>
  </div>;
}

/** "Who bought the berries?" in a form: the chosen one, or the list to choose from. */
export function BuyerField({ buyer, foundBy, hint, onChange }: { /** `LEGACY` is verified from before the rule, without an order or a customer. */ buyer: Buyer | "LEGACY" | null; /** The contact that found it, when nobody chose it. */ foundBy?: string; /** What happens without a choice. */ hint?: string; /** Without it the buyer is fixed. */ onChange?: (buyer: Buyer | null) => void }) {
  const [name, about] = !buyer ? [] : buyer === "LEGACY" ? ["A buyer from before the website", "No order or customer is linked"]
    : buyer.order ? [boughtText(buyer.order), [buyer.order.customerName, buyer.order.publicReference].filter(Boolean).join(", ")] : [buyer.customer.name, "Saved customer without an order"];
  const aboutId = useId();
  const section = useRef<HTMLElement>(null);
  // The pressed button leaves with its half of the field, so the keyboard goes on in the other half.
  function change(next: Buyer | null) {
    flushSync(() => onChange?.(next));
    section.current?.querySelector<HTMLElement>(next ? "button" : "input[type=search]")?.focus();
  }
  return <section ref={section} className="ui-review-buyer" aria-label="Who bought the berries?">
    {/* The dialog compares its fields to ask before a change is lost, and the choice is in none of them. */}
    <input type="hidden" value={!buyer ? "" : buyer === "LEGACY" ? buyer : buyer.order?.id ?? buyer.customer!.id} readOnly />
    <p className="ui-field-label"><span>Who bought the berries?</span>{onChange && <small>optional</small>}</p>
    {buyer ? <div className="ui-review-chosen" role="status"><p id={aboutId}><strong>{name}</strong><small>{about}</small>{foundBy && <small>Found by the {foundBy}</small>}</p><AdminBadge icon={<CircleCheck aria-hidden="true" />}>Verified buyer</AdminBadge>{onChange && <AdminButton size="small" aria-describedby={aboutId} onClick={() => change(null)}>Change</AdminButton>}</div>
      : <><BuyerPicker onChoose={change} /><p className="ui-field-hint">{hint}</p></>}
  </section>;
}
