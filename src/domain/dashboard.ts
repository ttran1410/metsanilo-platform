import { pendingOrderIdentityReview } from "./order-customer-identity-review";
import { and, desc, eq, inArray, isNull, lt, notInArray, or, sql } from "drizzle-orm";
import type { Database } from "@/db/client";
import { auditEntries, orders } from "@/db/schema";
import { env } from "@/lib/env";
import { loadDailyStock } from "./daily-stock";
import { todayInTimezone } from "@/lib/format";
import { getOrderTriageReasons, helsinkiDate, TRIAGE_CLOSED_STATUSES, TRIAGE_EXCEPTION_STATUSES, TRIAGE_NEW_MINUTES, TRIAGE_PAYMENT_STATUSES } from "./order-triage";
import { orderRefundedCentsSql, orderRevenueCentsSql } from "./order-payment-summary";
import { FULFILLED_STATUSES } from "./order-transitions";
import { countUnreadNotifications } from "./notifications";

/**
 * Money figures follow what each one is for (#455): recognized sales needs `canReadSales` (`reports.sales.read`);
 * today's payment figures and unpaid-balance attention items need `canReadPayments` (payment read or write).
 * Figures the user can't see are left out.
 */
export async function getDashboard(database: Database, options: { actorId: string; canReadNotifications: boolean; canReadOrders: boolean; canReadPayments: boolean; canReadSales: boolean }) {
  const shopId = env().SHOP_ID;
  const shop = await database.query.shops.findFirst({ where: (table, { eq }) => eq(table.id, shopId) });
  const date = shop ? todayInTimezone(shop.timezone) : new Date().toISOString().slice(0, 10);

  const now = new Date();
  const cutoff = (now.getTime() - TRIAGE_NEW_MINUTES * 60_000) / 1000;
  const paymentSum = sql<number>`coalesce((select sum("order_payments"."amount_cents") from "order_payments"
    where "order_payments"."shop_id" = "orders"."shop_id"
      and "order_payments"."order_id" = "orders"."id"
      and "order_payments"."kind" = 'PAYMENT'), 0)`;
  const deliveryIncomplete = and(eq(orders.fulfillmentMethod, "DELIVERY"), or(
    isNull(orders.streetAddress), eq(orders.streetAddress, ""),
    isNull(orders.postalCode), eq(orders.postalCode, ""),
    isNull(orders.city), eq(orders.city, ""),
    isNull(orders.deliveryFeeCents),
  ));
  const triagePredicate = and(eq(orders.archived, false), or(
    and(eq(orders.status, "NEW"), sql`unixepoch(${orders.createdAt}, 'subsec') <= ${cutoff}`),
    and(notInArray(orders.status, [...TRIAGE_CLOSED_STATUSES]), or(
      lt(orders.fulfillmentDate, helsinkiDate(now)), deliveryIncomplete, pendingOrderIdentityReview,
    )),
    inArray(orders.status, TRIAGE_EXCEPTION_STATUSES),
    options.canReadPayments ? and(inArray(orders.status, TRIAGE_PAYMENT_STATUSES), sql`${orders.finalTotalCents} > ${paymentSum}`) : undefined,
  ));
  const [dailyRows, triageRows] = await Promise.all([
    database.select({ order: orders, paidCents: paymentSum, refundedCents: orderRefundedCentsSql, revenueCents: orderRevenueCentsSql, pendingIdentityReview: pendingOrderIdentityReview.mapWith(Boolean) }).from(orders)
      .where(and(eq(orders.shopId, shopId), eq(orders.fulfillmentDate, date))),
    database.select({ order: orders, paidCents: paymentSum, refundedCents: orderRefundedCentsSql, revenueCents: orderRevenueCentsSql, pendingIdentityReview: pendingOrderIdentityReview.mapWith(Boolean) }).from(orders)
      .where(and(eq(orders.shopId, shopId), triagePredicate)),
  ]);
  const enrich = ({ order, paidCents, refundedCents, revenueCents, pendingIdentityReview }: (typeof dailyRows)[number]) => {
    const finalCents = order.finalTotalCents ?? order.itemSubtotalCents ?? 0;
    // A refunded order is settled, also when it was never paid in full.
    const outstandingCents = order.status === "REFUNDED" ? 0 : Math.max(0, finalCents - paidCents);
    // Without payment access, triage leaves out the unpaid-balance reason.
    const paymentStatus = !options.canReadPayments ? null : order.finalTotalCents === null ? "PENDING_FEE" : outstandingCents > 0 ? "UNPAID" : "PAID";
    return { ...order, pendingIdentityReview, paidCents, refundedCents, revenueCents, finalCents, outstandingCents, paymentStatus };
  };
  const todayRows = dailyRows.map(enrich);
  const triageCandidates = triageRows.map(enrich);

  // Filter today's active orders
  const todayOrders = todayRows;
  const activeToday = todayOrders.filter(
    (row) => !["CANCELLED", "CANCELLED_BY_CUSTOMER", "REJECTED", "CUSTOMER_DECLINED"].includes(row.status)
  );
  // Archive policy: archived orders leave the open workflow (as in triage and the Orders active views),
  // but their fulfilled sales, volume, and payments stay in today's totals, as in Reports.
  const workflowToday = activeToday.filter((row) => !row.archived);

  const fulfilledToday = todayOrders.filter((row) => (FULFILLED_STATUSES as readonly string[]).includes(row.status));

  // 1. URGENT EXCEPTION TRIAGE
  const nowMs = now.getTime();
  // Customer names and contact details need `orders.read`; `dashboard.read` alone sees references and ages (#604 B9).
  const contact = (row: (typeof workflowToday)[number]) => options.canReadOrders
    ? { customerName: row.customerName, mobile: row.mobile, email: row.email, facebookProfile: row.facebookProfile }
    : { customerName: null, mobile: null, email: null, facebookProfile: null };
  const overdueNew = workflowToday
    .filter((row) => row.status === "NEW" && nowMs - new Date(row.createdAt).getTime() >= 15 * 60 * 1000)
    .map((row) => ({
      id: row.id,
      publicReference: row.publicReference,
      createdAt: row.createdAt,
      ageMinutes: Math.floor((nowMs - new Date(row.createdAt).getTime()) / 60000),
      ...contact(row),
      orderSource: row.orderSource,
      version: row.version,
      pendingIdentityReview: row.pendingIdentityReview,
    }));

  const unconfirmedDelivery = workflowToday.filter(
    (row) => row.fulfillmentMethod === "DELIVERY" && (!row.streetAddress || row.deliveryFeeCents === null)
  );

  const unreadNotifications = options.canReadNotifications
    ? await countUnreadNotifications(database, options.actorId, options.canReadOrders)
    : 0;

  // 2. FULFILLMENT FUNNEL (Stage Counts + Volume in Litres)
  const funnel = {
    intake: {
      count: workflowToday.filter((r) => r.status === "NEW").length,
      volumeLitres: workflowToday.filter((r) => r.status === "NEW").reduce((s, r) => s + r.volumeMl, 0) / 1000,
    },
    confirm: {
      count: workflowToday.filter((r) => r.status === "CONFIRMED").length,
      volumeLitres: workflowToday.filter((r) => r.status === "CONFIRMED").reduce((s, r) => s + r.volumeMl, 0) / 1000,
    },
    packing: {
      count: workflowToday.filter((r) => r.status === "PICKING").length,
      volumeLitres: workflowToday.filter((r) => r.status === "PICKING").reduce((s, r) => s + r.volumeMl, 0) / 1000,
    },
    ready: {
      count: workflowToday.filter((r) => r.status === "READY" || r.status === "OUT_FOR_DELIVERY").length,
      volumeLitres:
        workflowToday
          .filter((r) => r.status === "READY" || r.status === "OUT_FOR_DELIVERY")
          .reduce((s, r) => s + r.volumeMl, 0) / 1000,
    },
    done: {
      count: fulfilledToday.length,
      volumeLitres:
        fulfilledToday
          .reduce((s, r) => s + r.volumeMl, 0) / 1000,
    },
  };

  // 3. TODAY'S HARVEST VOLUME & CHANNEL SPLIT (from the same per-day totals as the lookahead)
  const day1 = new Date(`${date}T00:00:00.000Z`);
  const day2 = new Date(day1);
  day2.setUTCDate(day2.getUTCDate() + 1);
  const day3 = new Date(day1);
  day3.setUTCDate(day3.getUTCDate() + 2);

  const date1 = date;
  const date2 = day2.toISOString().slice(0, 10);
  const date3 = day3.toISOString().slice(0, 10);

  const stock = await loadDailyStock(database, { from: date1, to: date3 });
  const capacityOn = (businessDate: string) => stock.filter((row) => row.date === businessDate).reduce(
    (sum, row) => ({ capacityMl: sum.capacityMl + row.configuredMl, reservedMl: sum.reservedMl + row.reservedMl, remainingMl: sum.remainingMl + row.remainingMl }),
    { capacityMl: 0, reservedMl: 0, remainingMl: 0 },
  );

  const totalCapacityLitres = capacityOn(date).capacityMl / 1000;
  const totalReservedLitres = capacityOn(date).reservedMl / 1000;

  const pickupVolumeLitres = activeToday.filter((r) => r.fulfillmentMethod === "PICKUP").reduce((s, r) => s + r.volumeMl, 0) / 1000;
  const deliveryVolumeLitres = activeToday.filter((r) => r.fulfillmentMethod === "DELIVERY").reduce((s, r) => s + r.volumeMl, 0) / 1000;

  // 4. FINANCIAL HEALTH & CASH FLOW (Today)
  // Booked and collected leave out refunded money, so they agree with recognized sales (ADR-0022).
  const grossBookedCents = activeToday.reduce((sum, r) => sum + r.revenueCents, 0);
  const collectedCents = activeToday.reduce((sum, r) => sum + r.paidCents - r.refundedCents, 0);
  // Each order's balance is clamped on its own, so an overpayment on one order never settles another order's debt.
  const outstandingCents = activeToday.reduce((sum, r) => sum + r.outstandingCents, 0);

  // 5. 48-HOUR LOOKAHEAD DEMAND CARDS
  const lookahead = [date1, date2, date3].map((businessDate, idx) => {
    const capL = capacityOn(businessDate).capacityMl / 1000;
    const resL = capacityOn(businessDate).reservedMl / 1000;
    const remL = capacityOn(businessDate).remainingMl / 1000;
    const percent = capL > 0 ? Math.round((resL / capL) * 100) : 0;

    return {
      label: idx === 0 ? `Today (${date1})` : idx === 1 ? `Tomorrow (${date2})` : `Day After (${date3})`,
      date: businessDate,
      capacityLitres: capL,
      reservedLitres: resL,
      remainingLitres: remL,
      percentage: percent,
    };
  });

  // 6. RECENT ACTIVITY AUDIT FEED
  const audits = await database
    .select()
    .from(auditEntries)
    .where(eq(auditEntries.shopId, shopId))
    .orderBy(desc(auditEntries.createdAt))
    .limit(15);
  const auditOrderIds = audits.filter((entry) => entry.entityType === "order").map((entry) => entry.entityId);
  const auditOrders = auditOrderIds.length ? await database.select({ id: orders.id, publicReference: orders.publicReference })
    .from(orders).where(and(eq(orders.shopId, shopId), inArray(orders.id, auditOrderIds))) : [];
  const byId = new Map(auditOrders.map((row) => [row.id, row.publicReference]));
  const activity = audits.map((entry) => ({
    id: entry.id,
    actor: entry.actor,
    action: entry.action,
    entityType: entry.entityType,
    entityId: entry.entityId,
    reference: entry.entityType === "order" ? byId.get(entry.entityId) ?? null : null,
    createdAt: entry.createdAt,
  }));

  const triageOrders = triageCandidates.filter((row) => getOrderTriageReasons(row, now).length > 0);

  const attention = triageOrders
    .flatMap((row) =>
      getOrderTriageReasons(row, now).map((reason) => ({
        id: `${row.id}-${reason.code}`,
        orderId: row.id,
        publicReference: row.publicReference,
        customerName: options.canReadOrders ? row.customerName : null,
        fulfillmentDate: row.fulfillmentDate,
        status: row.status,
        ...reason,
      }))
    )
    .sort((a, b) => b.score - a.score)
    .slice(0, 12);

  return {
    businessDate: date,
    asOf: new Date().toISOString(),
    unreadNotifications,
    attentionCount: triageOrders.length,
    overdueNew,
    unconfirmedDeliveryCount: unconfirmedDelivery.length,
    funnel,
    volume: {
      capacityLitres: totalCapacityLitres,
      reservedLitres: totalReservedLitres,
      remainingLitres: capacityOn(date).remainingMl / 1000,
      percentage: totalCapacityLitres > 0 ? Math.round((totalReservedLitres / totalCapacityLitres) * 100) : 0,
      pickupVolumeLitres,
      pickupCrates: Math.ceil(pickupVolumeLitres / 10),
      deliveryVolumeLitres,
      deliveryCrates: Math.ceil(deliveryVolumeLitres / 10),
    },
    financials: {
      ...(options.canReadPayments ? {
        grossBookedCents,
        collectedCents,
        outstandingCents,
        collectedPercentage: grossBookedCents > 0 ? Math.round((collectedCents / grossBookedCents) * 100) : 100,
      } : {}),
      ...(options.canReadSales ? { fulfilledSalesCents: fulfilledToday.reduce((sum, row) => sum + row.revenueCents, 0) } : {}),
      fulfilledLitres: fulfilledToday.reduce((sum, row) => sum + row.volumeMl, 0) / 1000,
    },
    lookahead,
    attention,
    activity,
  };
}
