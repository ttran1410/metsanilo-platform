"use client";

import { useState, type ReactNode } from "react";
import Link from "next/link";
import { Copy, Mail } from "lucide-react";
import type { CustomerLink } from "@/domain/order-links";
import { isCapacityReleasingStatus, type OrderStatus } from "@/domain/order-transitions";
import { secondNamesText } from "@/domain/customer-search";
import { formatPhone } from "@/domain/phone-number";
import { AskForReviewDialog, askLabel } from "../../orders/detail/customer-link";
import { ConversationRows, Entry, copyToClipboard } from "../../orders/detail/order-cards";
import { facebookLink } from "../../orders/list/order-presentation";
import { orderDay, orderLitres, orderMoment, orderMoney, OrderStatusBadge, type ProductLabel } from "../../orders/list/order-presentation";
import { ReviewStars, ReviewStatus } from "../../reviews/review-preview";
import { bilingualName, formatRange } from "../../seasons/season-model";
import { AdminButton, AdminIconButton, AdminProductName } from "../../ui/admin-controls";
import { addressText, berryOf, ContactButtons, countOrders, languageText, LevelBadge, methodText, orderedBy, orderValue, OrderLine, sentence, whatsAppLink, type CustomerPermissions } from "../customer-presentation";
import type { CustomerProfile, OrderItem, SeasonTimelineGroup } from "../types/customer-profile";
import type { CustomerRow } from "../types/customer-row";
import { describeCustomerActivity } from "./customer-activity";
import "../../reviews/reviews.css";

export const Fact = ({ label, children }: { label: string; children: ReactNode }) => <div><dt>{label}</dt><dd>{children}</dd></div>;

export function ContactCard({ profile: { customer, metrics, anonymized, audit, conversations }, phone }: { profile: CustomerProfile; phone: boolean }) {
  if (anonymized) {
    const erasedAt = audit.find(({ action }) => action === "customer.anonymized")?.createdAt;
    return <section className="ui-order-card ui-order-box"><h2>Contact</h2><p>Name, phone, email and address were erased{erasedAt && ` on ${orderMoment(erasedAt, { dated: true })}`}.</p></section>;
  }
  const facebook = facebookLink(customer.facebookProfile ?? null);
  const address = addressText(customer);
  const secondNames = secondNamesText(customer);
  return (
    <section className="ui-order-card ui-order-box">
      <div className="ui-order-line"><h2>Contact</h2>{!phone && <ContactButtons customer={customer} />}</div>
      <dl className="ui-order-money ui-customer-facts">
        {!phone && <Fact label="Phone">{customer.mobile ? <>{formatPhone(customer.mobile)}<AdminIconButton kind="quiet" size="small" label="Copy the phone number" icon={<Copy aria-hidden="true" />} onClick={() => copyToClipboard(customer.mobile!)} /></> : "None"}</Fact>}
        {!phone && secondNames && <Fact label="Also orders">{secondNames}</Fact>}
        <Fact label="Email">{customer.email ? <a href={`mailto:${customer.email}`}>{customer.email}</a> : "None"}</Fact>
        {customer.facebookProfile && <Fact label="Facebook">{facebook ? <a href={facebook} target="_blank" rel="noreferrer">{customer.facebookProfile}</a> : customer.facebookProfile}</Fact>}
        <Fact label="Address">{address || (metrics.primaryAddress ? <>{metrics.primaryAddress}<small>From an order</small></> : "None")}</Fact>
        {customer.preferredFulfillmentMethod && <Fact label="Wants">{methodText(customer.preferredFulfillmentMethod)}</Fact>}
        {customer.preferredLanguage && <Fact label="Language">{languageText(customer.preferredLanguage)}</Fact>}
      </dl>
      {!phone && (customer.mobile || customer.email) && <p className="ui-order-contacts">
        {customer.mobile && <a href={whatsAppLink(customer.mobile)} target="_blank" rel="noreferrer">WhatsApp</a>}
        {customer.email && <a href={`mailto:${customer.email}`}><Mail aria-hidden="true" />Write an email</a>}
      </p>}
      <ConversationRows conversations={conversations} />
    </section>
  );
}

export function BuyingCard({ profile: { customer, metrics, levelRule, anonymized }, phone }: { profile: CustomerProfile; phone: boolean }) {
  return (
    <section className="ui-order-card ui-order-box">
      {!phone && <h2>In total</h2>}
      <dl className="ui-order-money ui-customer-facts">
        {phone && metrics.level && <Fact label="Level"><LevelBadge level={metrics.level} rule={levelRule} /></Fact>}
        {phone && !anonymized && <Fact label="Phone">{customer.mobile ? formatPhone(customer.mobile) : "None"}</Fact>}
        {phone && secondNamesText(customer) && <Fact label="Also orders">{secondNamesText(customer)}</Fact>}
        <Fact label="Orders">{metrics.totalOrders}</Fact>
        <Fact label={phone ? "In total" : "Litres"}>{orderLitres(metrics.lifetimeLitres)}</Fact>
        <Fact label="Spent">{orderMoney(metrics.totalSpendCents)}</Fact>
        {metrics.completedOrders > 0 && <Fact label="Usually">{methodText(metrics.preferredMethod)}</Fact>}
        {metrics.noShowCount > 0 && <Fact label="Did not come"><span className="ui-order-due">{metrics.noShowCount} of {metrics.completedOrders + metrics.noShowCount}</span></Fact>}
        {Boolean(metrics.averageRating) && <Fact label="Reviews">{metrics.averageRating} of 5, {metrics.reviewCount} {metrics.reviewCount === 1 ? "review" : "reviews"}</Fact>}
      </dl>
    </section>
  );
}

type Tab = "orders" | "reviews" | "activity";

export function HistoryCard({ profile, products, permissions: { canReadOrders, canAskForReview }, phone, onChanged }: { profile: CustomerProfile; products: ProductLabel[]; permissions: CustomerPermissions; phone: boolean; onChanged: () => void }) {
  const [tab, setTab] = useState<Tab>("orders");
  const { orders, reviews, audit, timelineBySeason, customer } = profile;
  /** The order whose customer is asked for a review. */
  const [asking, setAsking] = useState<string | null>(null);
  const cells: ReviewCells = new Map(orders.flatMap((order) => {
    const cell = reviewCell(order, canAskForReview ? () => setAsking(order.id) : null, order.publicReference);
    return cell ? [[order.id, cell]] : [];
  }));
  const seasonProps = { customer, products, canReadOrders, cells };
  const tabs: Array<{ id: Tab; label: string; count?: number }> = [{ id: "orders", label: "Orders", count: orders.length }, ...(reviews ? [{ id: "reviews" as const, label: "Reviews", count: reviews.length }] : []), { id: "activity", label: "Activity" }];
  return (
    <section className="ui-order-card" aria-label="Orders, reviews and activity">
      <div className="ui-list-views" role="group" aria-label="Show">{tabs.map(({ id, label, count }) => <button key={id} type="button" aria-current={tab === id || undefined} onClick={() => setTab(id)}>{label}{count !== undefined && <> <span>{count}</span></>}</button>)}</div>
      {tab === "orders" && (orders.length === 0 ? <p className="ui-customer-empty">No orders yet.</p>
        : phone ? timelineBySeason.map((group) => <SeasonLines key={group.sharedSeasonId ?? ""} group={group} {...seasonProps} />)
          : <div className="ui-customer-orders-box"><table className="ui-customer-orders">
            <thead><tr><th scope="col">Order</th><th scope="col">Day</th><th scope="col">Berries</th><th scope="col">Status</th>{cells.size > 0 && <th scope="col" className="ui-customer-review-column">Review</th>}<th scope="col">Total</th></tr></thead>
            {timelineBySeason.map((group) => <SeasonRows key={group.sharedSeasonId ?? ""} group={group} {...seasonProps} />)}
          </table></div>)}
      {tab === "reviews" && reviews && (reviews.length === 0 ? <p className="ui-customer-empty">No reviews yet.</p> : <ul className="ui-order-entries ui-order-box">{reviews.map((review) => (
        <li key={review.id} className="ui-customer-review">
          <div className="ui-order-line"><ReviewStars rating={review.rating} /><ReviewStatus review={review} /></div>
          <p>{review.displayText || review.originalText}</p>
          {review.sellerReplyText && <p className="ui-customer-reply"><strong>The shop replied{review.sellerRepliedAt && ` ${orderMoment(review.sellerRepliedAt, { dated: true })}`}</strong><br />{review.sellerReplyText}</p>}
          <small>{orderMoment(review.createdAt, { dated: true })}{review.orderId && canReadOrders && <> · <Link href={`/admin/orders/${review.orderId}`}>Open the order</Link></>} · <Link href={`/admin/reviews?status=all&open=${encodeURIComponent(review.id)}`}>Open the review</Link></small>
        </li>
      ))}</ul>)}
      {tab === "activity" && (audit.length === 0 ? <p className="ui-customer-empty">Nothing was changed yet.</p> : <ul className="ui-order-entries ui-order-box">{audit.map((entry) => {
        const { title, lines } = describeCustomerActivity(entry);
        return <Entry key={entry.id} by={entry} at={entry.createdAt}><p>{title}</p>{lines.map((line) => <p className="ui-order-quiet" key={line}>{line}</p>)}</Entry>;
      })}</ul>)}
      {asking && <AskForReviewDialog orderId={asking} onAsked={onChanged} onClose={() => setAsking(null)} />}
    </section>
  );
}

/** What stands under Review, by order. Empty while the order page is off and nothing has a review: then there is no such column. */
type ReviewCells = Map<string, ReactNode>;
/** An order of the customer's history: its review, or the button that asks for one. Null when there is nothing to say. */
function reviewCell({ customerLink, status }: { customerLink?: CustomerLink; status: OrderStatus }, onAsk: (() => void) | null, reference: string): ReactNode {
  if (!customerLink) return null;
  const { review, cannotAsk } = customerLink;
  if (review) return <span className="ui-customer-reviewed"><ReviewStars rating={review.rating} /><ReviewStatus review={{ status: review.status, featured: false }} /></span>;
  if (!cannotAsk) return onAsk && <AdminButton size="small" aria-label={`${askLabel(customerLink)}, ${reference}`} onClick={onAsk}>{askLabel(customerLink)}</AdminButton>;
  return cannotAsk === "NOT_HANDED_OVER" && !isCapacityReleasingStatus(status) ? <small>After the handover</small> : null;
}

type SeasonProps = { group: SeasonTimelineGroup; customer: CustomerRow; products: ProductLabel[]; canReadOrders: boolean; cells: ReviewCells };
const STEP = 20;

/** A long season opens in steps. Its totals already cover every order. */
function useSteps({ orders }: SeasonTimelineGroup) {
  const [shown, setShown] = useState(STEP);
  const left = orders.length - shown;
  const label = `Show ${Math.min(left, STEP)} more (${left} left)`;
  return { shown: orders.slice(0, shown), more: left > 0 && <AdminButton size="small" onClick={() => setShown(shown + STEP)}>{label}</AdminButton> };
}

function SeasonTitle({ group }: { group: SeasonTimelineGroup }) {
  const years = [...new Set(group.orders.map((order) => order.fulfillmentDate.slice(0, 4)))].join(", ");
  const when = group.startDate && group.endDate ? formatRange({ startDate: group.startDate, endDate: group.endDate }) : years;
  return <>
    <span><strong>{group.nameFi && group.nameEn ? bilingualName({ nameFi: group.nameFi, nameEn: group.nameEn }) : "No season"}</strong> <small>{when}{group.archivedAt && ", archived"}</small></span>
    <small>{countOrders(group.orderCount)}, {orderLitres(group.fulfilledMl)} handed over</small>
  </>;
}

const Reference = ({ order, canReadOrders }: { order: OrderItem; canReadOrders: boolean }) => canReadOrders ? <Link href={`/admin/orders/${order.id}`}>{order.publicReference}</Link> : <strong>{order.publicReference}</strong>;

function SeasonRows({ group, customer, products, canReadOrders, cells }: SeasonProps) {
  const { shown, more } = useSteps(group);
  const showReviews = cells.size > 0;
  const columns = showReviews ? 6 : 5;
  return (
    <tbody>
      <tr className="ui-customer-season"><th colSpan={columns} scope="rowgroup"><div><SeasonTitle group={group} /></div></th></tr>
      {shown.map((order) => <tr key={order.id}>
        <td><Reference order={order} canReadOrders={canReadOrders} />{orderedBy(order, customer) && <small className="ui-customer-by">{orderedBy(order, customer)}</small>}</td>
        <td>{sentence(orderDay(order.fulfillmentDate))}</td>
        <td><AdminProductName color={berryOf(order, products)} amount={orderLitres(order.volumeMl)}>{order.productNameEn}</AdminProductName></td>
        {/* A narrow table has no room for one more column, so the review stands under the status there. The style sheet shows one of the two. */}
        <td><OrderStatusBadge status={order.status} />{cells.has(order.id) && <div className="ui-customer-review-under">{cells.get(order.id)}</div>}</td>
        {showReviews && <td className="ui-customer-review-column">{cells.get(order.id)}</td>}
        <td>{orderMoney(order.finalTotalCents ?? order.itemSubtotalCents)}</td>
      </tr>)}
      {more && <tr><td colSpan={columns}>{more}</td></tr>}
    </tbody>
  );
}

function SeasonLines({ group, customer, products, canReadOrders, cells }: SeasonProps) {
  const { shown, more } = useSteps(group);
  return (
    <div className="ui-customer-season-phone">
      <h3><SeasonTitle group={group} /></h3>
      <ul>{shown.map((order) => <li key={order.id}>{canReadOrders ? <Link href={`/admin/orders/${order.id}`} aria-label={`${order.publicReference}, ${orderDay(order.fulfillmentDate)}, ${order.productNameEn} ${orderLitres(order.volumeMl)}, ${orderValue(order)}${orderedBy(order, customer) && `, ${orderedBy(order, customer)}`}`}><OrderLine order={order} products={products} by={orderedBy(order, customer)} /></Link> : <OrderLine order={order} products={products} by={orderedBy(order, customer)} />}{cells.has(order.id) && <div className="ui-customer-review-cell">{cells.get(order.id)}</div>}</li>)}</ul>
      {more}
    </div>
  );
}
