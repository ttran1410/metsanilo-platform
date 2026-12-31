import { useId } from "react";
import { CircleAlert, Clock, MessageSquare, Phone, Repeat, Star } from "lucide-react";
import type { DuplicateReason } from "@/domain/customer-duplicates";
import type { CustomerLevel, CustomerLevelRule } from "@/domain/customer-levels";
import { isCustomerLinkEligible } from "@/domain/customer-link-eligibility";
import { isCapacityReleasingStatus } from "@/domain/order-transitions";
import { isSameName, searchedName } from "@/domain/customer-search";
import { formatPhone, isLandline, phoneDigits } from "@/domain/phone-number";
import { AdminBadge, AdminProductName, AdminTooltip } from "../ui/admin-controls";
import { orderDay, orderLitres, orderMoney, orderStatusLabel, type ProductLabel } from "../orders/list/order-presentation";
import { shopCountry, shopToday } from "../shared/shop-location";
import type { OrderItem } from "./types/customer-profile";
import type { CustomerRow } from "./types/customer-row";

/** How the customer list and the profile say who somebody is. */

/** What the person may open or do from a customer. */
export type CustomerPermissions = {
  canEdit: boolean; canWriteConsent: boolean; canResolveIdentity: boolean; canErase: boolean; canRetain: boolean;
  canCreateOrder: boolean; canReadOrders: boolean; canReadReviews: boolean; /** `orders.update` and `reviews.create` (#1219). */ canAskForReview: boolean;
};

export const countOrders = (count: number) => `${count} ${count === 1 ? "order" : "orders"}`;

export function levelText(level: CustomerLevel, { periodMonths, vipMinOrders, vipMinVolumeMl, regularMinOrders }: CustomerLevelRule) {
  const period = periodMonths === null ? "in total" : `in the last ${periodMonths} months`;
  return level === "VIP" ? `VIP: ${countOrders(vipMinOrders)} or ${orderLitres(vipMinVolumeMl)} ${period}` : `Regular: ${countOrders(regularMinOrders)} ${period}`;
}

/** Nothing for a customer without a level. `inRow`: a click belongs to the row, so only pointing at it shows the rule. */
export function LevelBadge({ level, rule, inRow = false }: { level?: CustomerLevel | null; rule?: CustomerLevelRule; inRow?: boolean }) {
  const id = useId();
  if (!level) return null;
  const badge = level === "VIP" ? <AdminBadge tone="vip" icon={<Star aria-hidden="true" />}>VIP</AdminBadge> : <AdminBadge icon={<Repeat aria-hidden="true" />}>Regular</AdminBadge>;
  if (!rule) return badge;
  if (inRow) return <AdminTooltip text={levelText(level, rule)} namesControl>{badge}</AdminTooltip>;
  return <AdminTooltip id={id} text={levelText(level, rule)}><span className="ui-customer-level" tabIndex={0} aria-describedby={id}>{badge}</span></AdminTooltip>;
}

const REASONS: Record<DuplicateReason, { short: string; words: string }> = {
  PHONE: { short: "phone", words: "phone number" }, EMAIL: { short: "email", words: "email" }, FACEBOOK: { short: "Facebook", words: "Facebook profile" },
};
export const duplicateReason = (reasons: DuplicateReason[]) => `Same ${reasons.map((reason) => REASONS[reason].short).join(" and ")}`;
export const duplicateSentence = (reasons: DuplicateReason[]) => `Two profiles have the same ${reasons.map((reason) => REASONS[reason].words).join(" and ")}.`;

/** Says which second name a search found, when the first name does not show why the customer is there (#1175). */
export function foundByName(query: string, customer: CustomerRow) {
  const found = searchedName(query, customer, shopCountry());
  return found === customer.name ? "" : `Also orders: ${found}`;
}
/** The name on an order that somebody else of the same customer made. */
export const orderedBy = (order: OrderItem, customer: CustomerRow) => order.customerName && !isSameName(order.customerName, customer.name) ? order.customerName : "";

/** How long the data is still kept, by the shop's date, and its last day (#1225). */
export function DataEndBadge({ on }: { on: string }) {
  const days = Math.round((Date.parse(on) - Date.parse(shopToday())) / 86_400_000);
  const left = days === 0 ? "Today" : days === 1 ? "Tomorrow" : days < 31 ? `In ${days} days` : `In ${Math.round(days / 7)} weeks`;
  return <span className="ui-customer-end">
    {days < 0 ? <AdminBadge tone="blocked" icon={<CircleAlert aria-hidden="true" />}>Time is over</AdminBadge> : <AdminBadge tone={days < 31 ? "needs" : "neutral"} icon={<Clock aria-hidden="true" />}>{left}</AdminBadge>}
    <span>{orderDay(on, { names: false })}</span>
  </span>;
}

/** The line under a name. The number of an erased customer is a placeholder. */
export const contactLine = (customer: CustomerRow) => isCustomerLinkEligible(customer) ? (customer.mobile && formatPhone(customer.mobile)) || customer.email || customer.facebookProfile || "No contact" : "Personal data erased";
export const addressText = ({ streetAddress, postalCode, city }: Pick<CustomerRow, "streetAddress" | "postalCode" | "city">) => [streetAddress, [postalCode, city].filter(Boolean).join(" ")].filter(Boolean).join(", ");
export const methodText = (method: CustomerRow["preferredFulfillmentMethod"]) => method === "PICKUP" ? "Pickup" : method === "DELIVERY" ? "Delivery" : "";
export const languageText = (language: CustomerRow["preferredLanguage"]) => language === "fi" ? "Finnish" : language === "en" ? "English" : "";

export const whatsAppLink = (mobile: string) => `https://wa.me/${phoneDigits(mobile)}`;

/** Call, and a text message unless the number is a landline. Pickers and the inbox use them too. */
export function ContactButtons({ customer: { name, mobile } }: { customer: { name: string; mobile?: string | null } }) {
  if (!mobile) return null;
  const className = "ui-button ui-button-second ui-button-medium ui-button-icon";
  return <>
    <a className={className} href={`tel:${mobile}`} aria-label={`Call ${name}`} title="Call"><Phone aria-hidden="true" /></a>
    {!isLandline(mobile) && <a className={className} href={`sms:${mobile}`} aria-label={`Send a message to ${name}`} title="Send a message"><MessageSquare aria-hidden="true" /></a>}
  </>;
}

export const berryOf = (order: OrderItem, products: ProductLabel[]) => products.find(({ id }) => id === order.productId)?.color ?? null;
/** The money, or how the order ended when nothing was sold. */
export const orderValue = (order: OrderItem) => isCapacityReleasingStatus(order.status) ? orderStatusLabel(order.status) : orderMoney(order.finalTotalCents ?? order.itemSubtotalCents);
export const sentence = (text: string) => text.charAt(0).toUpperCase() + text.slice(1);

export function OrderLine({ order, products, by }: { order: OrderItem; products: ProductLabel[]; /** Who ordered, when it is not the customer. */ by?: string }) {
  return <>
    <span className="ui-customer-day">{sentence(orderDay(order.fulfillmentDate))}</span>
    <span><AdminProductName color={berryOf(order, products)} amount={orderLitres(order.volumeMl)}>{order.productNameEn}</AdminProductName>{by && <small className="ui-customer-by">{by}</small>}</span>
    <span className="ui-customer-value">{orderValue(order)}</span>
  </>;
}
