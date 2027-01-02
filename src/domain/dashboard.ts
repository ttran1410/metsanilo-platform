import { and, asc, eq, inArray, isNotNull, isNull, lt, notInArray, or, sql } from "drizzle-orm";
import type { Database } from "@/db/client";
import { orders } from "@/db/schema";
import { env } from "@/lib/env";
import { cameFromChat } from "@/lib/order-sources";
import type { AdminActionContext } from "./admin-action-context";
import { cleanUpOnce } from "./data-cleanup";
import { loadDailyStock } from "./daily-stock";
import { hasConversations, listConversations, type ReadRights } from "./inbox/views";
import { staffChat } from "./inbox/visitor";
import { pendingOrderIdentityReview } from "./order-customer-identity-review";
import { orderKeptCentsSql, orderRevenueCentsSql, orderSettledCentsSql, orderToReturnCentsSql } from "./order-payment-summary";
import { BEFORE_DISPATCH_STATUSES, FULFILLED_STATUSES, isCapacityReleasingStatus } from "./order-transitions";
import { needsActionRank, needsActionReason, TRIAGE_CLOSED_STATUSES, TRIAGE_EXCEPTION_STATUSES, TRIAGE_PAYMENT_STATUSES } from "./order-triage";
import { shopToday } from "./shop-time";
import { waitingToContact } from "./waiting-list";
import { realOrder } from "./test-orders";

type DashboardAccess = {
  /** `orders.read`: without it customer names are null (#604 B9). */
  canReadOrders: boolean;
  /** Payment read or write: without it there are no amounts and no unpaid orders (#455). */
  canReadPayments: boolean;
  /** `waiting_list.read`: without it there are no rows "Free on …" (#1197). */
  canReadWaitingList?: boolean;
  /** Set with `inbox.read`: who reads, and whether they may see saved customers (#1203). */
  inbox?: ReadRights & { context: AdminActionContext };
};

/** More than anybody works through on this page; the Orders list has the rest. */
const NEEDS_ACTION_LIMIT = 50;
const DAYS_AHEAD = 7;

/**
 * The dashboard's figures. A part that fails is null, so it does not hide the others (#949).
 * Opening it also deletes what is too old, because nothing runs on a schedule (ADR-0006, ADR-0025).
 */
export async function getDashboard(database: Database, access: DashboardAccess) {
  const businessDate = await shopToday(database, env().SHOP_ID);
  const [needsAction, waitingList, inbox, today, stock] = await Promise.all([
    part("needsAction", loadNeedsAction(database, access, businessDate)),
    access.canReadWaitingList ? part("waitingList", waitingToContact(database, env().SHOP_ID)) : undefined,
    access.inbox && part("inbox", loadInbox(database, access.inbox)),
    part("today", loadToday(database, businessDate)),
    part("stock", loadStock(database, businessDate)),
    part("cleanup", cleanUpOnce(database, "DASHBOARD")),
  ]);
  return {
    businessDate,
    asOf: new Date().toISOString(),
    needsAction,
    ...onePersonOneRow(waitingList, inbox),
    funnel: today && today.funnel,
    // Left out without payment access.
    financials: access.canReadPayments ? today && today.financials : undefined,
    volume: stock && stock.volume,
    lookahead: stock && stock.lookahead,
  };
}
export type Dashboard = Awaited<ReturnType<typeof getDashboard>>;

async function part<Result>(name: string, load: Promise<Result>): Promise<Result | null> {
  try {
    return await load;
  } catch (error) {
    // Only the type: a database error's text can hold customer data.
    console.error("Dashboard part failed", { part: name, errorType: error instanceof Error ? error.name : typeof error });
    return null;
  }
}

type InboxPart = NonNullable<Awaited<ReturnType<typeof loadInbox>>>;
type InLine = Awaited<ReturnType<typeof waitingToContact>>;

/**
 * Somebody whose berries are free and who also waits for an answer in the linked conversation has one row, the inbox's
 * (#1207). Only somebody with both rights sees it; the same number without a link stays two rows.
 */
function onePersonOneRow(waitingList: InLine | null | undefined, inbox: InboxPart | null | undefined) {
  const freeFor = (id: string) => waitingList?.find(({ conversationId }) => conversationId === id);
  const listed = new Set(inbox?.items.map(({ id }) => id));
  return {
    /** The people on the waiting list who can get their berries now, by day and place in line. Left out without the right. */
    ...(waitingList !== undefined && { waitingList: waitingList && waitingList.flatMap(({ conversationId, ...person }) => conversationId && listed.has(conversationId) ? [] : [person]) }),
    /** Who waits for staff in the inbox, and whether nobody watches the chat today. Left out without the right and before the first conversation. */
    ...(inbox !== undefined && { inbox: inbox && { ...inbox, items: inbox.items.map((item) => {
      const free = freeFor(item.id);
      return { ...item, /** The berries that are free for them now. */ ...(free && { free: { productId: free.productId, productNameEn: free.productNameEn, wantedMl: free.wantedMl } }) };
    }) } }),
  };
}

/** The people under Needs reply, the longest wait first. An inbox without conversations stays out, as in the menu. */
async function loadInbox(database: Database, { context, ...rights }: NonNullable<DashboardAccess["inbox"]>) {
  if (!(await hasConversations(database, context.shop.id))) return undefined;
  const [{ items, total, watcher }, canWrite] = await Promise.all([
    listConversations(database, context, { q: "", page: 1, pageSize: NEEDS_ACTION_LIMIT, offset: 0 }, "needs_reply", rights),
    staffChat(database),
  ]);
  return { total, items: items.map(({ id, name, answerNotSeen, lateSince }) => ({ id, name, answerNotSeen, late: lateSince !== null })), /** Only while customers can write (#1205): in the winter nobody needs to watch. */ nobodyWatches: canWrite && watcher === null };
}

/** A refunded order is settled, also when it was never paid in full. */
const outstandingCents = (order: typeof orders.$inferSelect, settledCents: number) =>
  order.status === "REFUNDED" ? 0 : Math.max(0, (order.finalTotalCents ?? order.itemSubtotalCents) - settledCents);

/** Open work on every day, one row per order. The SQL finds at least every order `needsActionReason` names. */
async function loadNeedsAction(database: Database, { canReadOrders, canReadPayments }: DashboardAccess, businessDate: string) {
  const now = new Date();
  const deliveryIncomplete = and(eq(orders.fulfillmentMethod, "DELIVERY"), or(
    isNull(orders.streetAddress), eq(orders.streetAddress, ""),
    isNull(orders.postalCode), eq(orders.postalCode, ""),
    isNull(orders.city), eq(orders.city, ""),
    isNull(orders.deliveryFeeCents),
  ));
  const rows = await database.select({ order: orders, settledCents: orderSettledCentsSql, toReturnCents: orderToReturnCentsSql, pendingIdentityReview: pendingOrderIdentityReview.mapWith(Boolean) }).from(orders)
    .where(and(eq(orders.shopId, env().SHOP_ID), realOrder, eq(orders.archived, false), or(
      eq(orders.status, "NEW"),
      and(notInArray(orders.status, [...TRIAGE_CLOSED_STATUSES]), or(lt(orders.fulfillmentDate, businessDate), deliveryIncomplete, pendingOrderIdentityReview)),
      and(isNotNull(orders.cancelAskedAt), inArray(orders.status, BEFORE_DISPATCH_STATUSES)),
      inArray(orders.status, TRIAGE_EXCEPTION_STATUSES),
      canReadPayments ? or(and(inArray(orders.status, TRIAGE_PAYMENT_STATUSES), sql`${orders.finalTotalCents} > ${orderSettledCentsSql}`), sql`${orderToReturnCentsSql} > 0`) : undefined,
    ))).orderBy(asc(orders.createdAt), asc(orders.id));
  const items = rows.flatMap(({ order, settledCents, toReturnCents, pendingIdentityReview }) => {
    const owedCents = canReadPayments && order.finalTotalCents !== null ? outstandingCents(order, settledCents) : 0;
    const reason = needsActionReason({ ...order, pendingIdentityReview, paymentStatus: owedCents > 0 ? "UNPAID" : null, ...(canReadPayments && { toReturnCents }) }, businessDate, now);
    if (!reason) return [];
    return [{
      orderId: order.id,
      publicReference: order.publicReference,
      customerName: canReadOrders ? order.customerName : null,
      productId: order.productId,
      productNameEn: order.productNameEn,
      volumeMl: order.volumeMl,
      version: order.version,
      status: order.status,
      fulfillmentDate: order.fulfillmentDate,
      reason,
      ...(reason === "NEW" && { waitingMinutes: Math.max(0, Math.floor((now.getTime() - new Date(order.createdAt).getTime()) / 60_000)), ...(cameFromChat(order) && { fromChat: true as const }) }),
      ...(reason === "READY_UNPAID" && { outstandingCents: owedCents }),
      ...(reason === "MONEY_TO_RETURN" && { toReturnCents }),
    }];
  });
  // The rows come oldest first: new orders stay so, and the others go by their day.
  items.sort((a, b) => needsActionRank(a.reason) - needsActionRank(b.reason) || (a.reason === "NEW" ? 0 : a.fulfillmentDate.localeCompare(b.fulfillmentDate)));
  return { total: items.length, items: items.slice(0, NEEDS_ACTION_LIMIT) };
}

/**
 * Stages and money of the orders planned for today. Archived orders have left the open work, but what they sold and
 * paid stays in the day's totals, as in Reports.
 */
async function loadToday(database: Database, businessDate: string) {
  const rows = await database.select({ order: orders, settledCents: orderSettledCentsSql, keptCents: orderKeptCentsSql, revenueCents: orderRevenueCentsSql }).from(orders)
    .where(and(eq(orders.shopId, env().SHOP_ID), realOrder, eq(orders.fulfillmentDate, businessDate)));
  const stage = (statuses: readonly string[], { archived = false } = {}) => {
    const inStage = rows.filter(({ order }) => statuses.includes(order.status) && (archived || !order.archived));
    return { count: inStage.length, volumeMl: inStage.reduce((sum, { order }) => sum + order.volumeMl, 0) };
  };
  // Cancelled, declined, rejected and no-show orders are owed nothing (#814).
  const active = rows.filter(({ order }) => !isCapacityReleasingStatus(order.status));
  const sum = (cents: (row: (typeof rows)[number]) => number) => active.reduce((total, row) => total + cents(row), 0);
  return {
    funnel: {
      intake: stage(["NEW"]),
      confirm: stage(["CONFIRMED"]),
      packing: stage(["PICKING"]),
      ready: stage(["READY", "OUT_FOR_DELIVERY"]),
      done: stage(FULFILLED_STATUSES, { archived: true }),
    },
    financials: {
      // Booked and collected leave out refunded money, so they agree with recognized sales (ADR-0022).
      grossBookedCents: sum(({ revenueCents }) => revenueCents),
      collectedCents: sum(({ keptCents }) => keptCents),
      // Each order's balance is clamped on its own, so an overpayment on one order never settles another order's debt.
      outstandingCents: sum(({ order, settledCents }) => outstandingCents(order, settledCents)),
      pendingFeeCount: active.filter(({ order }) => order.finalTotalCents === null).length,
    },
  };
}

/** Litres of today per berry, and of today and the six days after it, from the same rows as the capacity report. */
async function loadStock(database: Database, businessDate: string) {
  const days = Array.from({ length: DAYS_AHEAD }, (_, offset) => {
    const day = new Date(`${businessDate}T00:00:00.000Z`);
    day.setUTCDate(day.getUTCDate() + offset);
    return day.toISOString().slice(0, 10);
  });
  const stock = await loadDailyStock(database, { from: days[0], to: days[DAYS_AHEAD - 1] });
  const lookahead = days.map((date) => stock.filter((row) => row.date === date).reduce(
    (sum, row) => ({ date, configuredMl: sum.configuredMl + row.configuredMl, reservedMl: sum.reservedMl + row.reservedMl, remainingMl: sum.remainingMl + row.remainingMl }),
    { date, configuredMl: 0, reservedMl: 0, remainingMl: 0 },
  ));
  const { configuredMl, reservedMl, remainingMl } = lookahead[0];
  return {
    volume: {
      configuredMl, reservedMl, remainingMl,
      byProduct: stock.filter((row) => row.date === businessDate).map(({ productId, productName, remainingMl, configuredMl }) => ({ productId, productName, remainingMl, configuredMl })),
    },
    lookahead,
  };
}
