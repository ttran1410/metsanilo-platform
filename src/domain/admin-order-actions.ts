import { getWaitingQuestion, pendingOrderIdentityReview } from "./order-customer-identity-review";
import { randomUUID } from "node:crypto";
import { and, count, eq, gte, inArray, isNotNull, isNull, lt, lte, ne, notInArray, or, sql } from "drizzle-orm";
import type { Database } from "@/db/client";
import { auditEntries, customers, orders, orderSources } from "@/db/schema";
import { cameInBy, DEFAULT_ORDER_SOURCES } from "@/lib/order-sources";
import { isCustomerLinkEligible } from "./customer-link-eligibility";
import { nameFits } from "./customer-search";
import { orderOwedSql, orderToReturnCentsSql } from "./order-payment-summary";
import { BEFORE_DISPATCH_STATUSES, CAPACITY_RELEASING_STATUSES, isOrderOwed } from "./order-transitions";
import { DomainError } from "./errors";
import { assertAdminActionContext, type AdminActionContext } from "./admin-action-context";
import { hasUserPermission, listUserPermissions } from "./access";
import { getManagerOrder, getOrderMoveScope, getOrderQueue, listManagerOrdersWithPaymentSummary } from "./orders";
import { listPaymentMethods } from "./payment-methods";
import { listManagerProducts } from "./products";
import { searchManagerOrders } from "./admin-search";
import { includesText } from "./text-search";
import { ADMIN_ORDER_STATUS_GROUPS, matchesAdminOrderStatusFilter } from "./admin-order-status-filter";
import { paged, type AdminListQuery } from "@/lib/admin-list-query";
import { getOrderTriageReasons, TRIAGE_CLOSED_STATUSES, TRIAGE_EXCEPTION_STATUSES, TRIAGE_NEW_MINUTES, TRIAGE_PAYMENT_STATUSES } from "./order-triage";
import { DEFAULT_ADMIN_ORDERS_SORT, type AdminOrdersSort } from "@/lib/admin-orders-query";
import { orderScopeFilter } from "./season-reporting";
import { loadAdminOrderSourceSortOrder, sortAdminOrders } from "./admin-order-sort";
import { conversationsOfOrder } from "./inbox/conversation-orders";
import { customerLinks, getOrMakeOrderLink, turnOffOrderLink, type LinkAccess } from "./order-links";
import { shopCountry } from "./shop-location";
import { shopToday } from "./shop-time";
import { withoutFields } from "./without-fields";
import { realOrder } from "./test-orders";

export type AdminOrdersQueryFilters = { status?: string; fulfillmentMethod?: string; productId?: string; seasonId?: string; sharedSeasonId?: string; archived?: boolean; historicalEntry?: boolean; source?: string; from?: string; to?: string; triage?: boolean; identityReview?: boolean; unpaid?: boolean };

export type AdminOrderQuickViewCounts = {
  TODAY: number; TRIAGE: number; IDENTITY_REVIEW?: number; NEEDS_CONFIRMATION: number; PICKUP_TODAY: number;
  /** Of the asked days, or of every day. */
  IN_PROGRESS: number; READY: number; DELIVERY: number;
  UNPAID?: number; ALL: number; ARCHIVED: number;
};

/** Payment data needs `orders.payment.read`; recording payments (`orders.payment.write`) includes it (#455). */
export async function canReadOrderPayments(database: Database, context: AdminActionContext) {
  const permissions = await listUserPermissions(database, context.actor);
  return permissions.includes("orders.payment.read") || permissions.includes("orders.payment.write");
}

/** Order events whose details are payment or refund amounts; without payment access they show only event, actor and time. */
const PAYMENT_AUDIT_ACTIONS = new Set(["order.payment_recorded", "order.refund_recorded", "order.refund", "order.delivery_fee_set", "order.pricing_updated", "order.price_adjusted", "order.price_override"]);

const withoutPaymentFields = (value: unknown): unknown => Array.isArray(value)
  ? value.map(withoutPaymentFields)
  : value !== null && typeof value === "object"
    ? Object.fromEntries(Object.entries(value).filter(([key]) => !key.endsWith("Cents") && key !== "handedOverUnpaid").map(([key, item]) => [key, withoutPaymentFields(item)]))
    : value;

function withoutPaymentAmounts<T extends { action: string; detailsJson: string }>(entry: T): T {
  if (PAYMENT_AUDIT_ACTIONS.has(entry.action)) return { ...entry, detailsJson: "{}" };
  if (!["order.created", "order.updated", "order.status_changed"].includes(entry.action)) return entry;
  try {
    return { ...entry, detailsJson: JSON.stringify(withoutPaymentFields(JSON.parse(entry.detailsJson))) };
  } catch {
    return { ...entry, detailsJson: "{}" };
  }
}

/** Without `customers.read` the order's history does not say that the customer wants offers either (#1499). */
function withoutOffersTick<T extends { action: string; detailsJson: string }>(entry: T): T {
  if (entry.action !== "order.created") return entry;
  const details = JSON.parse(entry.detailsJson) as Record<string, unknown>;
  return details.wantsOffers === undefined ? entry : { ...entry, detailsJson: JSON.stringify(withoutFields(details, ["wantsOffers"])) };
}

/** Where a delivery left from: kept with the order, but no screen shows it (#963). */
const visibleOrder = <T extends { deliveryOriginSnapshotJson: unknown }>(order: T) => withoutFields(order, ["deliveryOriginSnapshotJson"]);

type ManagerOrderDetail = Awaited<ReturnType<typeof getManagerOrder>>;
/** Payment sections are left out, not emptied, so clients can tell "not allowed" from "none recorded". */
export type AdminOrderDetail = Omit<ManagerOrderDetail, "order" | "payments" | "paymentSummary"> & { order: ReturnType<typeof visibleOrder<ManagerOrderDetail["order"]>> } & Partial<Pick<ManagerOrderDetail, "payments" | "paymentSummary">>;

function visibleOrderDetail(detail: ManagerOrderDetail, canReadPayments: boolean): AdminOrderDetail {
  const order = visibleOrder(detail.order);
  if (canReadPayments) return { ...detail, order };
  return { order, notes: detail.notes, identityReview: detail.identityReview, refundWindowDays: detail.refundWindowDays, audit: detail.audit.map(withoutPaymentAmounts) };
}

const PAYMENT_ROW_FIELDS = ["paidCents", "refundedCents", "outstandingCents", "toReturnCents", "paymentStatus"] as const;
type PaymentRowField = (typeof PAYMENT_ROW_FIELDS)[number];

/** An unpaid order that can leave the shop now, or is on its way: what somebody without payment access is warned about (#924). */
function leavesUnpaid(order: { status: string; fulfillmentMethod: string; paymentStatus: string }) {
  return (order.status === "READY" || order.status === "OUT_FOR_DELIVERY") && isOrderOwed(order);
}

export async function countAdminTriageOrders(database: Database, context: AdminActionContext) {
  assertAdminActionContext(context);
  const canReadPayments = await canReadOrderPayments(database, context);
  const now = new Date();
  const cutoff = (now.getTime() - TRIAGE_NEW_MINUTES * 60_000) / 1000;
  const deliveryIncomplete = and(eq(orders.fulfillmentMethod, "DELIVERY"), or(
    isNull(orders.streetAddress), eq(orders.streetAddress, ""),
    isNull(orders.postalCode), eq(orders.postalCode, ""),
    isNull(orders.city), eq(orders.city, ""),
    isNull(orders.deliveryFeeCents),
  ));
  const [result] = await database.select({ value: count() }).from(orders).where(and(
    eq(orders.shopId, context.shop.id),
    realOrder,
    eq(orders.archived, false),
    or(
      and(eq(orders.status, "NEW"), sql`unixepoch(${orders.createdAt}, 'subsec') <= ${cutoff}`),
      and(notInArray(orders.status, [...TRIAGE_CLOSED_STATUSES]), or(
        lt(orders.fulfillmentDate, await shopToday(database, context.shop.id)),
        deliveryIncomplete,
        pendingOrderIdentityReview,
      )),
      and(isNotNull(orders.cancelAskedAt), inArray(orders.status, BEFORE_DISPATCH_STATUSES)),
      inArray(orders.status, TRIAGE_EXCEPTION_STATUSES),
      canReadPayments ? or(and(inArray(orders.status, TRIAGE_PAYMENT_STATUSES), orderOwedSql), sql`${orderToReturnCentsSql} > 0`) : undefined,
    ),
  ));
  return result?.value ?? 0;
}

export async function getAdminOrderQuickViewCounts(database: Database, context: AdminActionContext, { from, to }: Pick<AdminOrdersQueryFilters, "from" | "to"> = {}): Promise<AdminOrderQuickViewCounts> {
  assertAdminActionContext(context);
  const date = await shopToday(database, context.shop.id);
  // A test order is in the list with its mark, and in none of the numbers above it (#1509).
  const active = and(realOrder, eq(orders.archived, false));
  const days = and(from ? gte(orders.fulfillmentDate, from) : undefined, to ? lte(orders.fulfillmentDate, to) : undefined);
  const [today, confirmation, pickup, delivery, inProgress, ready, all, archived] = await Promise.all([
    database.select({ value: count() }).from(orders).where(and(eq(orders.shopId, context.shop.id), active, eq(orders.fulfillmentDate, date))),
    database.select({ value: count() }).from(orders).where(and(eq(orders.shopId, context.shop.id), active, eq(orders.status, "NEW"))),
    database.select({ value: count() }).from(orders).where(and(eq(orders.shopId, context.shop.id), active, eq(orders.fulfillmentDate, date), eq(orders.fulfillmentMethod, "PICKUP"))),
    database.select({ value: count() }).from(orders).where(and(eq(orders.shopId, context.shop.id), active, days, eq(orders.fulfillmentMethod, "DELIVERY"))),
    database.select({ value: count() }).from(orders).where(and(eq(orders.shopId, context.shop.id), active, days, inArray(orders.status, [...ADMIN_ORDER_STATUS_GROUPS.IN_PROGRESS]))),
    database.select({ value: count() }).from(orders).where(and(eq(orders.shopId, context.shop.id), active, days, inArray(orders.status, [...ADMIN_ORDER_STATUS_GROUPS.READY_STAGE]))),
    database.select({ value: count() }).from(orders).where(and(eq(orders.shopId, context.shop.id), active)),
    database.select({ value: count() }).from(orders).where(and(eq(orders.shopId, context.shop.id), realOrder, eq(orders.archived, true))),
  ]);
  const [triage, canReadPayments] = await Promise.all([countAdminTriageOrders(database, context), canReadOrderPayments(database, context)]);
  const [unpaid] = canReadPayments ? await database.select({ value: count() }).from(orders)
    .where(and(eq(orders.shopId, context.shop.id), active, orderOwedSql)) : [];
  const [identityReview] = await database.select({ value: count() }).from(orders).where(and(
    eq(orders.shopId, context.shop.id), active, pendingOrderIdentityReview,
    notInArray(orders.status, [...TRIAGE_CLOSED_STATUSES]),
  ));
  return { IDENTITY_REVIEW: Number(identityReview?.value ?? 0), TODAY: Number(today[0]?.value ?? 0), TRIAGE: triage, NEEDS_CONFIRMATION: Number(confirmation[0]?.value ?? 0), PICKUP_TODAY: Number(pickup[0]?.value ?? 0), DELIVERY: Number(delivery[0]?.value ?? 0), IN_PROGRESS: Number(inProgress[0]?.value ?? 0), READY: Number(ready[0]?.value ?? 0), ...(canReadPayments ? { UNPAID: unpaid?.value ?? 0 } : {}), ALL: Number(all[0]?.value ?? 0), ARCHIVED: Number(archived[0]?.value ?? 0) };
}

/** The customer's earlier orders, without those that ended without a handover. */
async function customerHistory(database: Database, { id, shopId, customerId, createdAt }: ManagerOrderDetail["order"]) {
  if (!customerId) return undefined;
  const [row] = await database.select({ ordersBefore: count(), pickups: sql<number>`coalesce(sum(${orders.fulfillmentMethod} = 'PICKUP'), 0)` }).from(orders)
    .where(and(eq(orders.shopId, shopId), realOrder, eq(orders.customerId, customerId), ne(orders.id, id), lt(orders.createdAt, createdAt), notInArray(orders.status, [...CAPACITY_RELEASING_STATUSES])));
  const usually: "PICKUP" | "DELIVERY" | null = row.pickups * 2 === row.ordersBefore ? null : row.pickups * 2 > row.ordersBefore ? "PICKUP" : "DELIVERY";
  return { ordersBefore: row.ordersBefore, usually };
}

/** The customer's own name, when the order has another one (#1177). */
async function savedUnder(database: Database, { shopId, customerId, customerName }: ManagerOrderDetail["order"]) {
  if (!customerId) return undefined;
  const customer = await database.query.customers.findFirst({ columns: { name: true, mobile: true }, where: and(eq(customers.shopId, shopId), eq(customers.id, customerId)) });
  return isCustomerLinkEligible(customer) && !nameFits(customerName, customer.name) ? customer.name : undefined;
}

/**
 * True when the customer ticked the box for offers and nobody has saved a newer answer on the profile (#1499). The order never
 * changes a saved customer, because anybody can type their number, so staff ask. Undefined in every other case.
 */
async function wantsOffers(database: Database, { order: { shopId, customerId, createdAt }, audit }: ManagerOrderDetail) {
  const created = audit.find(({ action }) => action === "order.created");
  if (!customerId || !created || JSON.parse(created.detailsJson).wantsOffers !== true) return undefined;
  const customer = await database.query.customers.findFirst({ columns: { mobile: true, marketingConsent: true, marketingConsentAt: true }, where: and(eq(customers.shopId, shopId), eq(customers.id, customerId)) });
  const answeredSince = customer?.marketingConsentAt && customer.marketingConsentAt >= createdAt;
  return isCustomerLinkEligible(customer) && !customer.marketingConsent && !answeredSince ? true : undefined;
}

/** The customers that the order's changes of customer name (#1178). One that was joined with another is gone. */
async function customersInActivity(database: Database, { order, audit }: ManagerOrderDetail) {
  const ids = audit.filter(({ action }) => action === "order.customer_changed").flatMap(({ detailsJson }) => {
    const { previousCustomerId, customerId } = JSON.parse(detailsJson) as { previousCustomerId: string | null; customerId: string };
    return previousCustomerId ? [previousCustomerId, customerId] : [customerId];
  });
  if (ids.length === 0) return undefined;
  const rows = await database.select({ id: customers.id, name: customers.name }).from(customers).where(and(eq(customers.shopId, order.shopId), inArray(customers.id, ids)));
  return Object.fromEntries(rows.map(({ id, name }) => [id, name]));
}

/**
 * `whoOrders` is what somebody who may confirm the order answers first (#1177).
 * `paymentMethods` are the enabled ones, also for staff who cannot open Settings (#926). `customerHistory` needs
 * `customers.read`, and is left out when the order has no profile. `handoverUnpaid` warns somebody without payment
 * access who can send out or hand over an unpaid order now; it says no amount, and is left out in every other case (#924).
 * `conversations` are the linked ones, only with `inbox.read` (#1204).
 */
export async function getAdminOrderDetail(database: Database, context: AdminActionContext, orderId: string) {
  assertAdminActionContext(context);
  const [detail, canReadPayments, canReadCustomers, canTransition, canReadInbox, methods, links] = await Promise.all([getManagerOrder(database, orderId), canReadOrderPayments(database, context), hasUserPermission(database, context.actor, "customers.read"), hasUserPermission(database, context.actor, "orders.transition"), hasUserPermission(database, context.actor, "inbox.read"), listPaymentMethods(database), linkAccess(database, context).then((access) => customerLinks(database, [orderId], access))]);
  const { order, identityReview } = detail;
  const visible = visibleOrderDetail(detail, canReadPayments);
  return {
    ...visible,
    audit: canReadCustomers ? visible.audit : visible.audit.map(withoutOffersTick),
    paymentMethods: methods.filter(({ enabled }) => enabled).map(({ method }) => method),
    handoverUnpaid: !canReadPayments && canTransition && leavesUnpaid({ ...detail.order, paymentStatus: detail.paymentSummary.status }) ? true : undefined,
    customerHistory: canReadCustomers ? await customerHistory(database, order) : undefined,
    savedUnder: canReadCustomers ? await savedUnder(database, order) : undefined,
    wantsOffers: canReadCustomers ? await wantsOffers(database, detail) : undefined,
    customerNames: canReadCustomers ? await customersInActivity(database, detail) : undefined,
    customerLink: links.get(orderId)!,
    conversations: canReadInbox ? await conversationsOfOrder(database, context.shop.id, orderId) : undefined,
    whoOrders: identityReview && canTransition && order.status === "NEW" ? await getWaitingQuestion(database, order, canReadCustomers) : undefined,
  };
}

/** Who may see and give away the private address of an order, and who may see its review (#1217). */
export async function linkAccess(database: Database, context: AdminActionContext): Promise<LinkAccess> {
  const permissions = await listUserPermissions(database, context.actor);
  return { canUpdate: permissions.includes("orders.update"), canReadReviews: permissions.includes("reviews.read") };
}

export async function getOrMakeAdminOrderLink(database: Database, context: AdminActionContext, input: { orderId: string; askForReview: boolean }) {
  assertAdminActionContext(context);
  return getOrMakeOrderLink(database, { ...input, actor: context.actor.id, access: await linkAccess(database, context) });
}

export async function turnOffAdminOrderLink(database: Database, context: AdminActionContext, orderId: string) {
  assertAdminActionContext(context);
  return turnOffOrderLink(database, { orderId, actor: context.actor.id, access: await linkAccess(database, context) });
}

export async function getAdminOrderEditData(database: Database, context: AdminActionContext, orderId: string) {
  assertAdminActionContext(context);
  const [detail, products, canReadPayments, today] = await Promise.all([
    getManagerOrder(database, orderId),
    listManagerProducts(database),
    canReadOrderPayments(database, context),
    shopToday(database, context.shop.id),
  ]);
  const moveScope = await getOrderMoveScope(database, detail.order);
  // The form takes "today" from the shop's timezone, not the browser clock (#688).
  return { detail: visibleOrderDetail(detail, canReadPayments), products, moveScope, shopToday: today };
}

export async function getAdminOrderQueue(database: Database, context: AdminActionContext, filters: Parameters<typeof getOrderQueue>[1] = {}) {
  assertAdminActionContext(context);
  return getOrderQueue(database, filters);
}

/**
 * The selected orders, else every order the list shows for the same search, filters and sort, across all its pages (#701).
 * Rows come from the full record, because the list leaves payment status out for staff without payment access.
 * Test orders are never in the file, also when somebody selects them (#1509).
 */
export async function getAdminOrdersForExport(database: Database, context: AdminActionContext, query: { selectedIds: string[]; q: string; sort: AdminOrdersSort; filters: AdminOrdersQueryFilters }) {
  assertAdminActionContext(context);
  const [orderRows, sources] = await Promise.all([
    listManagerOrdersWithPaymentSummary(database, realOrder),
    database.select({ key: orderSources.key, labelEn: orderSources.labelEn }).from(orderSources).where(eq(orderSources.shopId, context.shop.id)),
  ]);
  const all = orderRows.map((order) => ({ ...order, cameIn: cameInBy(order, sources.length ? sources : DEFAULT_ORDER_SOURCES) }));
  if (query.selectedIds.length) {
    const selected = new Set(query.selectedIds);
    return all.filter((order) => selected.has(order.id));
  }
  const listed = await getAdminOrders(database, context, { list: { q: query.q, page: 1, pageSize: Math.max(1, all.length), offset: 0 }, sort: query.sort, filters: query.filters });
  const byId = new Map(all.map((order) => [order.id, order]));
  return ("items" in listed ? listed.items : listed).flatMap(({ id }) => byId.get(id) ?? []);
}

/** Without payment access the list leaves out payment fields, ignores the unpaid filter and payment sort, and triage skips the unpaid reason (#455). `handoverUnpaid` is as in `getAdminOrderDetail`. */
export async function getAdminOrders(database: Database, context: AdminActionContext, query?: { list?: AdminListQuery; sort?: AdminOrdersSort; filters?: AdminOrdersQueryFilters }) {
  assertAdminActionContext(context);
  const canReadPayments = await canReadOrderPayments(database, context);
  const warns = !canReadPayments && await hasUserPermission(database, context.actor, "orders.transition");
  const hidePayments = <T extends Record<PaymentRowField, unknown> & Parameters<typeof leavesUnpaid>[0]>(order: T): Omit<T, PaymentRowField> & { handoverUnpaid?: true } =>
    ({ ...withoutFields(order, PAYMENT_ROW_FIELDS), ...(warns && leavesUnpaid(order) && { handoverUnpaid: true as const }) });
  if (query?.list) {
    const requestedSort = query.sort ?? DEFAULT_ADMIN_ORDERS_SORT;
    const sort = !canReadPayments && requestedSort.field === "payment" ? DEFAULT_ADMIN_ORDERS_SORT : requestedSort;
    const filters = canReadPayments ? query.filters : { ...query.filters, unpaid: false };
    if (filters?.triage || filters?.unpaid || filters?.identityReview) {
      const withPayments = await listManagerOrdersWithPaymentSummary(database, and(orderScopeFilter(filters), realOrder));
      const all = canReadPayments ? withPayments : withPayments.map(hidePayments);
      const [today, country] = await Promise.all([shopToday(database, context.shop.id), shopCountry(database, context.shop.id)]);
      const filtered = all.filter((order) => {
        if (filters?.identityReview && (!order.pendingIdentityReview || TRIAGE_CLOSED_STATUSES.some((status) => status === order.status))) return false;
        if (filters?.triage && getOrderTriageReasons(order, today).length === 0) return false;
        if (filters?.unpaid && !isOrderOwed(order)) return false;
        if (query.list?.q && !includesText(query.list.q, [order.publicReference, order.customerName, order.mobile, order.email], { number: order.mobile, country })) return false;
        if (filters?.status && !matchesAdminOrderStatusFilter(order.status, filters.status)) return false;
        if (filters?.fulfillmentMethod && order.fulfillmentMethod !== filters.fulfillmentMethod) return false;
        if (filters?.source && !((filters.source === "FACEBOOK_MESSAGE" || filters.source === "FACEBOOK") ? (order.orderSource === "FACEBOOK_MESSAGE" || order.orderSource === "FACEBOOK") : (filters.source === "MANUAL" || filters.source === "PHONE") ? (order.orderSource === "MANUAL" || order.orderSource === "PHONE") : order.orderSource === filters.source)) return false;
        if (filters?.historicalEntry !== undefined && Boolean(order.historicalEntry) !== filters.historicalEntry) return false;
        if (filters?.from && order.fulfillmentDate < filters.from) return false;
        if (filters?.to && order.fulfillmentDate > filters.to) return false;
        if (filters?.archived !== undefined && Boolean(order.archived) !== filters.archived) return false;
        return true;
      });
      const sourceSortOrderByKey = sort.field === "fulfillment"
        ? await loadAdminOrderSourceSortOrder(database, context.shop.id)
        : undefined;
      const sorted = sortAdminOrders(filtered, sort, filters?.triage ? today : null, sourceSortOrderByKey);
      const result = paged(sorted.slice(query.list.offset, query.list.offset + query.list.pageSize).map(visibleOrder), filtered.length, query.list);
      return result;
    }
    const result = await searchManagerOrders(database, query.list, filters, sort);
    const items = result.items.map(visibleOrder);
    return { ...result, items: canReadPayments ? items : items.map(hidePayments) };
  }
  const all = (await listManagerOrdersWithPaymentSummary(database)).map(visibleOrder);
  return canReadPayments ? all : all.map(hidePayments);
}
import type { OrderDeletion } from "./order-deletion";
import { addDeliveryException, addOrderNote, archiveManagerOrder, assertDeliveryFeeChangeAllowed, assertOrderNotLocked, deleteManagerOrder, handOverOrder, keepOrder, orderTotalCents, recordPayment, recordRefund, setDeliveryFee, transitionOrder, unarchiveManagerOrder, updateManagerOrder } from "./orders";
import type { PaymentMethod } from "./payment-methods";

type OrderActionContext = AdminActionContext;

function canOverrideDeliveryFee(database: Database, context: OrderActionContext) {
  return hasUserPermission(database, context.actor, "delivery.override");
}

/** Agreed item prices other than the catalog or current price need `orders.pricing` (#603). */
function canChangeItemPrice(database: Database, context: OrderActionContext) {
  return hasUserPermission(database, context.actor, "orders.pricing");
}

function prepare(context: OrderActionContext) {
  assertAdminActionContext(context);
  return context.actor.id;
}

/** What a change answers: the order only with `orders.read`, else its number and what the next change needs (#1052). */
export async function visibleChangedOrder(database: Database, context: OrderActionContext, order: typeof orders.$inferSelect) {
  assertAdminActionContext(context);
  if (await hasUserPermission(database, context.actor, "orders.read")) return visibleOrder(order);
  return { id: order.id, publicReference: order.publicReference, status: order.status, version: order.version };
}

export type AdminOrderStatusInput = {
  orderId: string;
  status: Parameters<typeof transitionOrder>[1]["status"];
  expectedVersion: number;
  reason?: string;
  contactChannel?: Parameters<typeof transitionOrder>[1]["contactChannel"];
};

export async function transitionAdminOrder(database: Database, context: OrderActionContext, input: AdminOrderStatusInput) {
  return transitionOrder(database, { ...input, actor: prepare(context) });
}

export async function keepAdminOrder(database: Database, context: OrderActionContext, input: Omit<Parameters<typeof keepOrder>[1], "actor">) {
  return keepOrder(database, { ...input, actor: prepare(context) });
}

export type AdminOrderPaymentInput = { orderId: string; amountCents: number; method: PaymentMethod; reference?: string; idempotencyKey: string };

export async function recordAdminOrderPayment(database: Database, context: OrderActionContext, input: AdminOrderPaymentInput) {
  return recordPayment(database, { ...input, actor: prepare(context) });
}

export type AdminOrderHandoverInput = Omit<Parameters<typeof handOverOrder>[1], "actor">;
export async function handOverAdminOrder(database: Database, context: OrderActionContext, input: AdminOrderHandoverInput) {
  return handOverOrder(database, { ...input, actor: prepare(context) });
}

export type AdminOrderRefundInput = { orderId: string; amountCents: number; method: PaymentMethod; reason: string; idempotencyKey: string };

export async function recordAdminOrderRefund(database: Database, context: OrderActionContext, input: AdminOrderRefundInput) {
  const actor = prepare(context);
  const canOverrideRefundWindow = await hasUserPermission(database, context.actor, "orders.refund.override");
  return recordRefund(database, { ...input, actor, canOverrideRefundWindow });
}

export type AdminOrderNoteInput = { orderId: string; body: string };
export async function addAdminOrderNote(database: Database, context: OrderActionContext, input: AdminOrderNoteInput) { return addOrderNote(database, { ...input, actor: prepare(context) }); }

export type AdminDeliveryFeeInput = { orderId: string; expectedVersion: number; deliveryFeeCents: number };
export async function setAdminDeliveryFee(database: Database, context: OrderActionContext, input: AdminDeliveryFeeInput) {
  const actor = prepare(context);
  return setDeliveryFee(database, { ...input, actor, canOverrideDeliveryFee: await canOverrideDeliveryFee(database, context) });
}

export type AdminDeliveryExceptionInput = { orderId: string; type: string; nextAction: string; note?: string; rescheduledDate?: string };
export async function addAdminDeliveryException(database: Database, context: OrderActionContext, input: AdminDeliveryExceptionInput) { return addDeliveryException(database, { ...input, actor: prepare(context) }); }

export type AdminOrderUpdateInput = Omit<Parameters<typeof updateManagerOrder>[1], "actor" | "canOverrideDeliveryFee" | "canChangeItemPrice" | "canWriteCustomers" | "canReadCustomers">;
export async function updateAdminOrder(database: Database, context: OrderActionContext, input: AdminOrderUpdateInput) {
  const actor = prepare(context);
  return updateManagerOrder(database, { ...input, actor, canOverrideDeliveryFee: await canOverrideDeliveryFee(database, context), canChangeItemPrice: await canChangeItemPrice(database, context), canWriteCustomers: await hasUserPermission(database, context.actor, "customers.write"), canReadCustomers: await hasUserPermission(database, context.actor, "customers.read") });
}

export async function deleteAdminOrder(database: Database, context: OrderActionContext, input: OrderDeletion & { orderId: string }) { const actor = prepare(context); return deleteManagerOrder(database, { ...input, actor }); }
export async function archiveAdminOrder(database: Database, context: OrderActionContext, orderId: string) { const actor = prepare(context); return archiveManagerOrder(database, orderId, actor); }
export async function unarchiveAdminOrder(database: Database, context: OrderActionContext, orderId: string) { const actor = prepare(context); return unarchiveManagerOrder(database, orderId, actor); }

export type AdminOrderPricingInput = { orderId: string; expectedVersion: number; itemSubtotalCents: number; deliveryFeeCents?: number | null; reason: string };
export async function updateAdminOrderPricing(database: Database, context: OrderActionContext, input: AdminOrderPricingInput) {
  const actor = prepare(context);
  const [canOverride, canPrice] = await Promise.all([canOverrideDeliveryFee(database, context), canChangeItemPrice(database, context)]);
  return database.transaction(async (tx) => {
    const current = await tx.query.orders.findFirst({ where: and(eq(orders.id, input.orderId), eq(orders.shopId, context.shop.id)) });
    if (!current) throw new DomainError("NOT_FOUND", "Order not found", 404);
    if (current.version !== input.expectedVersion) throw new DomainError("STALE_VERSION", "Order changed", 409);
    assertOrderNotLocked(current, true);
    if (input.itemSubtotalCents !== current.itemSubtotalCents && !canPrice) throw new DomainError("FORBIDDEN", "Permission required: orders.pricing", 403);

    const fee = input.deliveryFeeCents === undefined ? current.deliveryFeeCents : input.deliveryFeeCents;
    if (current.fulfillmentMethod === "PICKUP" && fee !== 0) throw new DomainError("INVALID_ORDER", "Pickup orders cannot have a delivery fee", 409);
    await assertDeliveryFeeChangeAllowed(tx, current, { fulfillmentMethod: current.fulfillmentMethod, deliveryFeeCents: fee }, canOverride);
    const finalTotalCents = orderTotalCents(input.itemSubtotalCents, fee);
    const now = new Date().toISOString();
    const changed = await tx.update(orders).set({ itemSubtotalCents: input.itemSubtotalCents, deliveryFeeCents: fee, finalTotalCents, version: sql`${orders.version} + 1`, updatedAt: now }).where(and(eq(orders.id, input.orderId), eq(orders.version, input.expectedVersion), eq(orders.shopId, context.shop.id))).run();
    if (changed.rowsAffected !== 1) throw new DomainError("STALE_VERSION", "Order changed", 409);

    await tx.insert(auditEntries).values({ id: randomUUID(), shopId: context.shop.id, actor, action: "order.pricing_updated", entityType: "order", entityId: input.orderId, detailsJson: JSON.stringify({ fromItemSubtotalCents: current.itemSubtotalCents, toItemSubtotalCents: input.itemSubtotalCents, fromDeliveryFeeCents: current.deliveryFeeCents, toDeliveryFeeCents: fee, reason: input.reason }), createdAt: now });
    const [updated] = await tx.select().from(orders).where(and(eq(orders.id, input.orderId), eq(orders.shopId, context.shop.id)));
    return updated;
  });
}
