import type { ReactNode } from "react";
import { Ban, CheckCheck, CircleCheck, CircleDot, PackageCheck, PackageOpen, RotateCcw, Truck, type LucideIcon } from "lucide-react";
import { getLegalOrderTransitions, isCapacityReleasingStatus, isClosedOrderStatus, type OrderStatus } from "@/domain/order-transitions";
import { dateKeyInTimezone, formatLitres, formatStorefrontDate, localTimeInTimezone, subtractCalendarDays } from "@/lib/format";
import { AdminBadge, AdminProductName } from "../../ui/admin-controls";
import { NOTHING_OWED_LABEL } from "../detail/order-detail-capabilities";
import type { AdminOrder } from "../types/admin-order";
import { shopTimezone, shopToday } from "../../shared/shop-location";

/** How the orders list and the order page say what an order is and what it needs. */

export type ProductLabel = { id: string; nameFi: string; nameEn: string; color: Parameters<typeof AdminProductName>[0]["color"] };

const STATUS: Record<OrderStatus, { label: string; Icon: LucideIcon; tone?: "new" | "good" }> = {
  NEW: { label: "New", Icon: CircleDot, tone: "new" },
  CONFIRMED: { label: "Confirmed", Icon: CircleCheck },
  PICKING: { label: "Picking", Icon: PackageOpen },
  READY: { label: "Ready", Icon: PackageCheck, tone: "good" },
  OUT_FOR_DELIVERY: { label: "On its way", Icon: Truck, tone: "good" },
  PICKED_UP: { label: "Picked up", Icon: CheckCheck },
  DELIVERED: { label: "Delivered", Icon: CheckCheck },
  CUSTOMER_DECLINED: { label: "Declined", Icon: Ban },
  CANCELLED: { label: "Cancelled", Icon: Ban },
  CANCELLED_BY_CUSTOMER: { label: "Customer cancelled", Icon: Ban },
  REJECTED: { label: "Rejected", Icon: Ban },
  NO_SHOW: { label: "No-show", Icon: Ban },
  REFUNDED: { label: "Refunded", Icon: RotateCcw },
};
const statusOptions = (...statuses: OrderStatus[]) => statuses.map((value) => ({ value: value as string, label: STATUS[value].label }));
/** Every status, as the status filter groups them (#1167). */
export const ORDER_STATUS_GROUPS = [
  { label: "Open", options: statusOptions("NEW", "CONFIRMED", "PICKING", "READY", "OUT_FOR_DELIVERY") },
  { label: "Handed over", options: statusOptions("PICKED_UP", "DELIVERED") },
  { label: "Ended", options: statusOptions("CANCELLED", "CANCELLED_BY_CUSTOMER", "CUSTOMER_DECLINED", "REJECTED", "NO_SHOW", "REFUNDED") },
];
export const ORDER_STATUS_OPTIONS = ORDER_STATUS_GROUPS.flatMap(({ options }) => options);

export const orderStatusLabel = (status: OrderStatus) => STATUS[status].label;
export function OrderStatusIcon({ status }: { status: OrderStatus }) {
  const { Icon } = STATUS[status];
  return <Icon aria-hidden="true" />;
}

export function OrderStatusBadge({ status }: { status: OrderStatus }) {
  const { label, Icon, tone } = STATUS[status];
  return <AdminBadge tone={tone} icon={<Icon aria-hidden="true" />}>{label}</AdminBadge>;
}

/** 40 € or 11,50 €. */
export function orderMoney(cents: number) {
  return new Intl.NumberFormat("fi-FI", { style: "currency", currency: "EUR", minimumFractionDigits: cents % 100 ? 2 : 0 }).format(cents / 100);
}
export const orderTotal = (order: AdminOrder) => order.finalTotalCents === null ? "Fee missing" : orderMoney(order.finalTotalCents);

/** The list leaves payment status out without payment access (#455); then only the total shows. */
export function OrderPayment({ order }: { order: AdminOrder }) {
  const { paymentStatus } = order;
  if (paymentStatus === undefined) return orderTotal(order);
  if ((paymentStatus === "UNPAID" || paymentStatus === "PENDING_FEE") && isCapacityReleasingStatus(order.status)) return NOTHING_OWED_LABEL;
  if (paymentStatus === "UNPAID") return <strong className="ui-order-due">{orderMoney(order.outstandingCents ?? order.finalTotalCents ?? order.itemSubtotalCents)} due</strong>;
  if (paymentStatus === "PENDING_FEE") return <strong className="ui-order-due">Fee missing</strong>;
  if (order.toReturnCents) return <strong className="ui-order-due">{orderMoney(order.toReturnCents)} to return</strong>;
  return paymentStatus === "PAID" ? "Paid" : paymentStatus === "REFUNDED" ? "Refunded" : "Partly refunded";
}

/** Written as money is, "1 400 L" beside "1 978 €", though the admin is in English. */
export const orderLitres = (ml: number) => `${formatLitres(ml, "fi")} L`;
export function OrderBerries({ order, products }: { order: AdminOrder; products: ProductLabel[] }): ReactNode {
  return <AdminProductName color={berryColor(order, products)} amount={orderLitres(order.volumeMl)}>{order.productNameEn}</AdminProductName>;
}

/** For a sum or a number of orders. A test order is shown with its mark and counted nowhere (#1509). */
export const realOrders = (orders: AdminOrder[]) => orders.filter(({ isTest }) => !isTest);
export const ordersLitres = (orders: AdminOrder[]) => orderLitres(orders.reduce((sum, { volumeMl }) => sum + volumeMl, 0));
export const orderCount = (orders: AdminOrder[]) => `${orders.length} ${orders.length === 1 ? "order" : "orders"}`;
export const berryColor = (order: AdminOrder, products: ProductLabel[]) => products.find(({ id }) => id === order.productId)?.color ?? null;
/** What to pack: "2 × 5 L", because two small packages are not one large. */
export const orderPackages = (order: AdminOrder) => `${order.quantity} × ${orderLitres(order.volumeMl / order.quantity)}`;
/** "1 × 5 L blueberry" behind the berry's colour. */
export function OrderPackages({ order, products }: { order: AdminOrder; products: ProductLabel[] }): ReactNode {
  return <AdminProductName color={berryColor(order, products)}>{orderPackages(order)} {order.productNameEn.charAt(0).toLowerCase()}{order.productNameEn.slice(1)}</AdminProductName>;
}
/** The money still to collect; 0 also when the person may not see payments. */
export const orderDueCents = (order: AdminOrder) => order.paymentStatus === "UNPAID" && !isCapacityReleasingStatus(order.status) ? order.outstandingCents ?? order.finalTotalCents ?? 0 : 0;
export const orderAddress = (order: AdminOrder) => [order.streetAddress, [order.postalCode, order.city].filter(Boolean).join(" ")].filter(Boolean).join(", ");

/** A profile name, a handle or an address, as staff typed it. */
export function facebookLink(profile: string | null) {
  const typed = profile?.trim();
  if (!typed) return null;
  if (/^https?:\/\//.test(typed)) return typed;
  if (/(facebook|fb)\.com\//.test(typed)) return `https://${typed}`;
  const handle = typed.replace(/^@/, "");
  return /^[a-zA-Z0-9.]+$/.test(handle) ? `https://facebook.com/${handle}` : null;
}

export const orderMethod = (order: AdminOrder) => order.fulfillmentMethod === "PICKUP" ? "Pickup" : "Delivery";
export function orderDay(date: string, { names = true } = {}) {
  const today = shopToday();
  if (names && date === today) return "today";
  if (names && date === subtractCalendarDays(today, -1)) return "tomorrow";
  return formatStorefrontDate(date, "en", { day: "numeric", month: "short", ...(date.slice(0, 4) !== today.slice(0, 4) && { year: "numeric" }) });
}
/** For paper, which outlives "today": "Tue, 29 Dec 2026". */
export const paperDay = (date: string) => formatStorefrontDate(date, "en", { weekday: "short", day: "numeric", month: "short", year: "numeric" });

/** 09.12 today, else 28 Dec, 09.12. `dated` always gives the day. */
export function orderMoment(at: string, { dated = false } = {}) {
  const day = dateKeyInTimezone(shopTimezone(), at);
  const time = clock(localTimeInTimezone(shopTimezone(), new Date(at)));
  return !dated && day === shopToday() ? time : `${orderDay(day, { names: false })}, ${time}`;
}
export const clock = (time: string) => time.replace(":", ".");

/** The words for each step: on one order, on several, while it runs, and after. */
export const STEPS = {
  CONFIRMED: { one: "Confirm", many: (n: number) => `Confirm ${n} orders`, doing: "Confirming", past: "confirmed" },
  PICKING: { one: "Start picking", many: (n: number) => `Start picking ${n} orders`, doing: "Starting", past: "being picked" },
  READY: { one: "Mark ready", many: (n: number) => `Mark ${n} orders ready`, doing: "Marking ready", past: "ready" },
  OUT_FOR_DELIVERY: { one: "Send out", many: (n: number) => `Send out ${n} orders`, doing: "Sending out", past: "on the way" },
  PICKED_UP: { one: "Hand over", many: (n: number) => `Hand over ${n} orders`, doing: "Handing over", past: "handed over" },
  DELIVERED: { one: "Mark delivered", many: (n: number) => `Mark ${n} orders delivered`, doing: "Marking delivered", past: "delivered" },
} satisfies Partial<Record<OrderStatus, { one: string; many: (n: number) => string; doing: string; past: string }>>;
export type Step = keyof typeof STEPS;
/** These say that the berries left the shop, which cannot be taken back. */
export const isHandover = (step: Step) => step === "OUT_FOR_DELIVERY" || step === "PICKED_UP" || step === "DELIVERED";
export const stepLabel = (step: Step, count: number) => count === 1 ? STEPS[step].one : STEPS[step].many(count);

/** The step that moves the work forward, or why it has to wait. */
export function nextStep(order: AdminOrder): { step: Step } | { blocked: string; feeMissing?: true } | null {
  if (isClosedOrderStatus(order.status)) return null;
  if (order.status === "NEW" && order.pendingIdentityReview) return { blocked: "Open the order and choose who the customer is before you confirm it." };
  const next = getLegalOrderTransitions(order).find(({ status }) => status in STEPS);
  if (!next) return null;
  return next.available ? { step: next.status as Step } : { blocked: "Set the delivery fee before the order leaves.", feeMissing: true };
}
