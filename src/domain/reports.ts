import { and, asc, eq, getTableColumns, gte, lt, lte } from "drizzle-orm";
import type { Database } from "@/db/client";
import { orderPayments, orders, orderSources, products, seasons } from "@/db/schema";
import { env } from "@/lib/env";
import { addCalendarDays } from "@/lib/calendar-date";
import { csvTextCell } from "@/lib/csv-text-cell";
import { instantInTimezone } from "@/lib/format";
import { DEFAULT_ORDER_SOURCES } from "@/lib/order-sources";
import { loadDailyStock } from "./daily-stock";
import { DomainError } from "./errors";
import { orderRevenueCentsSql } from "./order-payment-summary";
import { FULFILLED_STATUSES, isCancelledOrderStatus, type OrderStatus } from "./order-transitions";
import { countsTowardsSeason } from "./season-reporting";

export type ReportKey = "sales" | "capacity" | "payments" | "customers";

export type ReportFilters = {
  from: string;
  to: string;
  /** A season replaces the dates: the report covers exactly the orders and capacity of that season (#488). */
  sharedSeasonId?: string;
  productId?: string;
  method?: "PICKUP" | "DELIVERY";
  source?: string;
  outcome?: OrderStatus;
  groupBy?: "day" | "week" | "month";
};

function isFulfilled(status: string) {
  return (FULFILLED_STATUSES as readonly string[]).includes(status);
}

/** The delivery fee inside the money the shop kept, so it never exceeds the order's sales. */
function keptDeliveryFee(row: { deliveryFeeCents: number | null; revenueCents: number }) {
  return Math.min(row.deliveryFeeCents ?? 0, row.revenueCents);
}

function dateKey(date: string, groupBy: ReportFilters["groupBy"] = "day") {
  if (groupBy === "month") return date.slice(0, 7);
  if (groupBy === "week") {
    const d = new Date(`${date}T12:00:00Z`);
    const day = d.getUTCDay() || 7;
    d.setUTCDate(d.getUTCDate() - day + 1);
    return d.toISOString().slice(0, 10);
  }
  return date;
}

export async function getReport(database: Database, filters: ReportFilters) {
  const shopId = env().SHOP_ID;
  const season = filters.sharedSeasonId
    ? await database.query.seasons.findFirst({ where: and(eq(seasons.id, filters.sharedSeasonId), eq(seasons.shopId, shopId)), columns: { id: true, nameFi: true, nameEn: true, startDate: true, endDate: true } })
    : undefined;
  if (filters.sharedSeasonId && !season) throw new DomainError("NOT_FOUND", "Season not found", 404);
  const matches = [
    eq(orders.shopId, shopId),
    ...(filters.productId ? [eq(orders.productId, filters.productId)] : []),
    ...(filters.method ? [eq(orders.fulfillmentMethod, filters.method)] : []),
    ...(filters.source ? [eq(orders.orderSource, filters.source)] : []),
    ...(filters.outcome ? [eq(orders.status, filters.outcome)] : []),
  ];
  const orderRows = await database.select({ ...getTableColumns(orders), revenueCents: orderRevenueCentsSql }).from(orders).where(and(
    ...matches,
    season ? countsTowardsSeason(season.id) : and(gte(orders.fulfillmentDate, filters.from), lte(orders.fulfillmentDate, filters.to)),
  ));
  // Money counts on the shop day it was recorded, whatever day its order is for (ADR-0023).
  const midnight = (date: string) => instantInTimezone(date, "00:00", env().SHOP_TIMEZONE).toISOString();
  const paymentRows = await database.select({ ...getTableColumns(orderPayments), orderReference: orders.publicReference }).from(orderPayments)
    .innerJoin(orders, eq(orders.id, orderPayments.orderId))
    .where(and(
      eq(orderPayments.shopId, shopId), ...matches,
      season ? countsTowardsSeason(season.id) : and(gte(orderPayments.recordedAt, midnight(filters.from)), lt(orderPayments.recordedAt, midnight(addCalendarDays(filters.to, 1)))),
    ));

  const fulfilled = orderRows.filter((row) => isFulfilled(row.status));
  const cancelled = orderRows.filter((row) => isCancelledOrderStatus(row.status));
  const grouped = new Map<string, { date: string; orders: number; litres: number; salesCents: number; deliveryCents: number; byProduct: Array<{ productId: string; volumeMl: number }> }>();
  for (const row of fulfilled) {
    const key = dateKey(row.fulfillmentDate, filters.groupBy);
    const entry = grouped.get(key) ?? { date: key, orders: 0, litres: 0, salesCents: 0, deliveryCents: 0, byProduct: [] };
    entry.orders += 1;
    entry.litres += row.volumeMl;
    entry.salesCents += row.revenueCents;
    entry.deliveryCents += keptDeliveryFee(row);
    const product = entry.byProduct.find(({ productId }) => productId === row.productId);
    if (product) product.volumeMl += row.volumeMl;
    else entry.byProduct.push({ productId: row.productId, volumeMl: row.volumeMl });
    grouped.set(key, entry);
  }

  const moneyOf = (kind: "PAYMENT" | "REFUND", method?: string) => paymentRows.filter((row) => row.kind === kind && (!method || row.method === method)).reduce((sum, row) => sum + row.amountCents, 0);
  const refundsCents = moneyOf("REFUND");
  const paymentsCents = moneyOf("PAYMENT");
  const productMix = [...new Map(fulfilled.map((row) => [row.productId, { productId: row.productId, label: row.productNameEn, orders: 0, litres: 0, salesCents: 0 }])).values()];
  for (const row of fulfilled) {
    const item = productMix.find((entry) => entry.productId === row.productId);
    if (item) { item.orders += 1; item.litres += row.volumeMl; item.salesCents += row.revenueCents; }
  }
  const methodMix = ["PICKUP", "DELIVERY"].map((method) => ({ method, orders: fulfilled.filter((row) => row.fulfillmentMethod === method).length, litres: fulfilled.filter((row) => row.fulfillmentMethod === method).reduce((sum, row) => sum + row.volumeMl, 0) }));
  const sourceMix = [...new Set(fulfilled.map((row) => row.orderSource))].map((source) => ({ source, orders: fulfilled.filter((row) => row.orderSource === source).length, litres: fulfilled.filter((row) => row.orderSource === source).reduce((sum, row) => sum + row.volumeMl, 0) }));

  // Date then product, so the table pages and the chart window are stable across requests.
  const capacity = await loadDailyStock(database, { ...(season ? { sharedSeasonId: season.id } : { from: filters.from, to: filters.to }), productId: filters.productId });

  const customerGroups = new Map<string, { key: string; orders: number; litres: number; salesCents: number; firstFulfilledDate: string }>();
  for (const row of fulfilled) {
    const key = row.customerId ?? "unlinked";
    const entry = customerGroups.get(key) ?? { key, orders: 0, litres: 0, salesCents: 0, firstFulfilledDate: row.fulfillmentDate };
    entry.orders += 1; entry.litres += row.volumeMl; entry.salesCents += row.revenueCents;
    if (row.fulfillmentDate < entry.firstFulfilledDate) entry.firstFulfilledDate = row.fulfillmentDate;
    customerGroups.set(key, entry);
  }
  const customerRows = [...customerGroups.values()];
  // Unlinked orders share one synthetic key, so they are not one customer and stay out of repeat metrics.
  const linkedCustomerRows = customerRows.filter((row) => row.key !== "unlinked");
  const repeatCustomers = linkedCustomerRows.filter((row) => row.orders > 1).length;

  return {
    meta: { from: season?.startDate ?? filters.from, to: season?.endDate ?? filters.to, season: season ? { id: season.id, nameFi: season.nameFi, nameEn: season.nameEn } : null, groupBy: filters.groupBy ?? "day", currency: "EUR", timezone: "Europe/Helsinki", generatedAt: new Date().toISOString(), formulaVersion: "reporting-v2" },
    sales: { fulfilledOrders: fulfilled.length, fulfilledLitresMl: fulfilled.reduce((sum, row) => sum + row.volumeMl, 0), fulfilledSalesCents: fulfilled.reduce((sum, row) => sum + row.revenueCents, 0), averageOrderValueCents: fulfilled.length ? Math.round(fulfilled.reduce((sum, row) => sum + row.revenueCents, 0) / fulfilled.length) : 0, deliveryFeeCents: fulfilled.reduce((sum, row) => sum + keptDeliveryFee(row), 0), cancelledOrders: cancelled.length, timeline: [...grouped.values()].sort((a, b) => a.date.localeCompare(b.date)), productMix, methodMix, sourceMix },
    capacity: { rows: capacity, configuredMl: capacity.reduce((sum, row) => sum + row.configuredMl, 0), reservedMl: capacity.reduce((sum, row) => sum + row.reservedMl, 0), remainingMl: capacity.reduce((sum, row) => sum + row.remainingMl, 0), utilizationPercent: capacity.reduce((sum, row) => sum + row.configuredMl, 0) ? Math.round((capacity.reduce((sum, row) => sum + row.reservedMl, 0) / capacity.reduce((sum, row) => sum + row.configuredMl, 0)) * 100) : 0 },
    payments: {
      recordedPaymentsCents: paymentsCents,
      refundsCents,
      netCashCents: paymentsCents - refundsCents,
      paymentCount: paymentRows.filter((row) => row.kind === "PAYMENT").length,
      refundCount: paymentRows.filter((row) => row.kind === "REFUND").length,
      byMethod: orderPayments.method.enumValues.filter((method) => paymentRows.some((row) => row.method === method)).map((method) => ({ method, paymentsCents: moneyOf("PAYMENT", method), refundsCents: moneyOf("REFUND", method) })),
      events: paymentRows
        .map((row) => ({ id: row.id, orderId: row.orderId, orderReference: row.orderReference, kind: row.kind, method: row.method, amountCents: row.amountCents, recordedAt: row.recordedAt }))
        .sort((a, b) => b.recordedAt.localeCompare(a.recordedAt)),
    },
    customers: { fulfilledCustomers: linkedCustomerRows.length, repeatCustomers, repeatRatePercent: linkedCustomerRows.length ? Math.round((repeatCustomers / linkedCustomerRows.length) * 100) : 0, unlinkedOrders: customerRows.find((row) => row.key === "unlinked")?.orders ?? 0, groups: customerRows },
  };
}

/**
 * Product choices for the report filter. Report readers may lack catalog access, so this returns
 * only what the filter needs: every product in the shop, including inactive ones that have history.
 */
export async function listReportProductOptions(database: Database) {
  return database
    .select({ id: products.id, nameEn: products.nameEn, color: products.color })
    .from(products)
    .where(eq(products.shopId, env().SHOP_ID))
    .orderBy(asc(products.sortOrder), asc(products.nameEn), asc(products.id));
}

/**
 * Order source choices for the report filter: the shop's own, turned off ones included because their orders remain,
 * then sources that only old orders carry. A shop without its own list has the defaults (#739).
 */
export async function listReportSourceOptions(database: Database) {
  const shopId = env().SHOP_ID;
  const [own, used] = await Promise.all([
    database.select({ key: orderSources.key, label: orderSources.labelEn }).from(orderSources).where(eq(orderSources.shopId, shopId)).orderBy(asc(orderSources.sortOrder), asc(orderSources.key)),
    database.selectDistinct({ key: orders.orderSource }).from(orders).where(eq(orders.shopId, shopId)).orderBy(asc(orders.orderSource)),
  ]);
  const defaults = DEFAULT_ORDER_SOURCES.map(({ key, labelEn }) => ({ key: key as string, label: labelEn as string }));
  const listed = own.length > 0 ? own : defaults;
  return [...listed, ...used.filter(({ key }) => !listed.some((source) => source.key === key)).map(({ key }) => ({ key, label: defaults.find((source) => source.key === key)?.label ?? key }))];
}

/** The same number of days immediately before the given period. */
export function previousPeriod(from: string, to: string) {
  const start = new Date(`${from}T00:00:00Z`);
  const end = new Date(`${to}T00:00:00Z`);
  const days = Math.round((end.getTime() - start.getTime()) / 86400000) + 1;
  end.setUTCDate(end.getUTCDate() - days);
  start.setUTCDate(start.getUTCDate() - days);
  return { from: start.toISOString().slice(0, 10), to: end.toISOString().slice(0, 10) };
}

/**
 * One report's section and its own prior-period comparison. Each report has its own permission,
 * so a response must never carry another report's section or comparison figures. A season has no comparison,
 * because the period before it is not another season.
 */
export async function getReportView(database: Database, key: ReportKey, filters: ReportFilters) {
  const current = await getReport(database, filters);
  const { meta } = current;
  if (key === "payments") return { meta, payments: current.payments };
  if (key === "customers") return { meta, customers: current.customers };
  if (filters.sharedSeasonId) return key === "capacity" ? { meta, capacity: current.capacity } : { meta, sales: current.sales };
  const period = previousPeriod(filters.from, filters.to);
  const previous = await getReport(database, { ...filters, ...period });
  if (key === "capacity") return { meta, capacity: current.capacity, comparison: { ...period, capacityUtilizationPercent: previous.capacity.utilizationPercent } };
  return { meta, sales: current.sales, comparison: { ...period, fulfilledSalesCents: previous.sales.fulfilledSalesCents, fulfilledLitresMl: previous.sales.fulfilledLitresMl, fulfilledOrders: previous.sales.fulfilledOrders } };
}

export function reportCsv(report: Awaited<ReturnType<typeof getReport>>, key: ReportKey) {
  let headers: string[];
  let rows: (string | number)[][];
  switch (key) {
    case "capacity":
      headers = ["Date", "Product ID", "Configured (ml)", "Reserved (ml)", "Remaining (ml)", "Annotation"];
      rows = report.capacity.rows.map((row) => [row.date, row.productId, row.configuredMl, row.reservedMl, row.remainingMl, row.manualSoldOut ? "manual sold-out" : ""]);
      break;
    case "sales":
      headers = ["Date", "Orders", "Volume (ml)", "Sales (cents)", "Delivery (cents)"];
      rows = report.sales.timeline.map((row) => [row.date, row.orders, row.litres, row.salesCents, row.deliveryCents]);
      break;
    case "payments":
      headers = ["Recorded at", "Order reference", "Kind", "Method", "Amount (cents)"];
      rows = report.payments.events.map((row) => [row.recordedAt, row.orderReference, row.kind, row.method, row.amountCents]);
      break;
    case "customers":
      headers = ["Customer key", "Orders", "Volume (ml)", "Sales (cents)"];
      rows = report.customers.groups.map((row) => [row.key, row.orders, row.litres, row.salesCents]);
      break;
  }
  return [headers, ...rows].map((row) => row.map((cell) => typeof cell === "string" ? csvTextCell(cell) : `"${cell}"`).join(",")).join("\n");
}
