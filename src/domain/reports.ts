import { and, asc, eq, gte, inArray, lte } from "drizzle-orm";
import type { Database } from "@/db/client";
import { availability, harvestSeasons, orderPayments, orders, products, seasons } from "@/db/schema";
import { env } from "@/lib/env";
import { csvTextCell } from "@/lib/csv-text-cell";
import { DomainError } from "./errors";
import { FULFILLED_STATUSES, isCancelledOrderStatus } from "./order-transitions";
import { countsTowardsSeason, dayInsideHarvest } from "./season-reporting";

export type ReportKey = "sales" | "capacity" | "payments" | "customers";

export type ReportFilters = {
  from: string;
  to: string;
  /** A season replaces the dates: the report covers exactly the orders and capacity of that season (#488). */
  sharedSeasonId?: string;
  productId?: string;
  method?: "PICKUP" | "DELIVERY";
  source?: string;
  outcome?: string;
  groupBy?: "day" | "week" | "month";
};

function isFulfilled(status: string) {
  return (FULFILLED_STATUSES as readonly string[]).includes(status);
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
  const orderRows = await database.select().from(orders).where(and(
    eq(orders.shopId, shopId),
    season ? countsTowardsSeason(season.id) : and(gte(orders.fulfillmentDate, filters.from), lte(orders.fulfillmentDate, filters.to)),
    ...(filters.productId ? [eq(orders.productId, filters.productId)] : []),
    ...(filters.method ? [eq(orders.fulfillmentMethod, filters.method)] : []),
    ...(filters.source ? [eq(orders.orderSource, filters.source)] : []),
  ));
  const orderIds = orderRows.map((row) => row.id);
  const paymentRows = orderIds.length
    ? await database.select().from(orderPayments).where(and(eq(orderPayments.shopId, shopId), inArray(orderPayments.orderId, orderIds)))
    : [];
  const orderReferenceById = new Map(orderRows.map((row) => [row.id, row.publicReference]));

  const fulfilled = orderRows.filter((row) => isFulfilled(row.status) && (!filters.outcome || row.status === filters.outcome));
  const cancelled = orderRows.filter((row) => isCancelledOrderStatus(row.status) && (!filters.outcome || row.status === filters.outcome));
  const grouped = new Map<string, { date: string; orders: number; litres: number; salesCents: number; deliveryCents: number }>();
  for (const row of fulfilled) {
    const key = dateKey(row.fulfillmentDate, filters.groupBy);
    const entry = grouped.get(key) ?? { date: key, orders: 0, litres: 0, salesCents: 0, deliveryCents: 0 };
    entry.orders += 1;
    entry.litres += row.volumeMl;
    entry.salesCents += row.finalTotalCents ?? row.itemSubtotalCents;
    entry.deliveryCents += row.deliveryFeeCents ?? 0;
    grouped.set(key, entry);
  }

  const refundsCents = paymentRows.filter((row) => row.kind === "REFUND").reduce((sum, row) => sum + row.amountCents, 0);
  const paymentsCents = paymentRows.filter((row) => row.kind === "PAYMENT").reduce((sum, row) => sum + row.amountCents, 0);
  const productMix = [...new Map(fulfilled.map((row) => [row.productId, { productId: row.productId, label: row.productNameEn, orders: 0, litres: 0, salesCents: 0 }])).values()];
  for (const row of fulfilled) {
    const item = productMix.find((entry) => entry.productId === row.productId);
    if (item) { item.orders += 1; item.litres += row.volumeMl; item.salesCents += row.finalTotalCents ?? row.itemSubtotalCents; }
  }
  const methodMix = ["PICKUP", "DELIVERY"].map((method) => ({ method, orders: fulfilled.filter((row) => row.fulfillmentMethod === method).length, litres: fulfilled.filter((row) => row.fulfillmentMethod === method).reduce((sum, row) => sum + row.volumeMl, 0) }));
  const sourceMix = [...new Set(fulfilled.map((row) => row.orderSource))].map((source) => ({ source, orders: fulfilled.filter((row) => row.orderSource === source).length, litres: fulfilled.filter((row) => row.orderSource === source).reduce((sum, row) => sum + row.volumeMl, 0) }));

  // Date then product, so the table pages and the chart window are stable across requests.
  const capacityRows = await database
    .select({ availability, productName: products.nameEn })
    .from(availability)
    .innerJoin(products, and(eq(products.id, availability.productId), eq(products.shopId, shopId)))
    .leftJoin(harvestSeasons, dayInsideHarvest)
    .where(and(eq(availability.shopId, shopId), season ? eq(harvestSeasons.sharedSeasonId, season.id) : and(gte(availability.businessDate, filters.from), lte(availability.businessDate, filters.to)), ...(filters.productId ? [eq(availability.productId, filters.productId)] : [])))
    .orderBy(asc(availability.businessDate), asc(products.nameEn), asc(availability.id));
  const capacity = capacityRows.map(({ availability: row, productName }) => ({
    date: row.businessDate, productId: row.productId, productName, configuredMl: row.capacityMl, reservedMl: row.reservedMl,
    remainingMl: Math.max(0, row.capacityMl - row.reservedMl), manualSoldOut: row.manualSoldOut, manualSoldOutReason: row.manualSoldOutReason,
  }));

  const customerGroups = new Map<string, { key: string; orders: number; litres: number; salesCents: number; firstFulfilledDate: string }>();
  for (const row of fulfilled) {
    const key = row.customerId ?? "unlinked";
    const entry = customerGroups.get(key) ?? { key, orders: 0, litres: 0, salesCents: 0, firstFulfilledDate: row.fulfillmentDate };
    entry.orders += 1; entry.litres += row.volumeMl; entry.salesCents += row.finalTotalCents ?? row.itemSubtotalCents;
    if (row.fulfillmentDate < entry.firstFulfilledDate) entry.firstFulfilledDate = row.fulfillmentDate;
    customerGroups.set(key, entry);
  }
  const customerRows = [...customerGroups.values()];
  // Unlinked orders share one synthetic key, so they are not one customer and stay out of repeat metrics.
  const linkedCustomerRows = customerRows.filter((row) => row.key !== "unlinked");
  const repeatCustomers = linkedCustomerRows.filter((row) => row.orders > 1).length;

  return {
    meta: { from: season?.startDate ?? filters.from, to: season?.endDate ?? filters.to, season: season ? { id: season.id, nameFi: season.nameFi, nameEn: season.nameEn } : null, groupBy: filters.groupBy ?? "day", currency: "EUR", timezone: "Europe/Helsinki", generatedAt: new Date().toISOString(), formulaVersion: "reporting-v1" },
    sales: { fulfilledOrders: fulfilled.length, fulfilledLitresMl: fulfilled.reduce((sum, row) => sum + row.volumeMl, 0), fulfilledSalesCents: fulfilled.reduce((sum, row) => sum + (row.finalTotalCents ?? row.itemSubtotalCents), 0), averageOrderValueCents: fulfilled.length ? Math.round(fulfilled.reduce((sum, row) => sum + (row.finalTotalCents ?? row.itemSubtotalCents), 0) / fulfilled.length) : 0, deliveryFeeCents: fulfilled.reduce((sum, row) => sum + (row.deliveryFeeCents ?? 0), 0), cancelledOrders: cancelled.length, timeline: [...grouped.values()].sort((a, b) => a.date.localeCompare(b.date)), productMix, methodMix, sourceMix },
    capacity: { rows: capacity, configuredMl: capacity.reduce((sum, row) => sum + row.configuredMl, 0), reservedMl: capacity.reduce((sum, row) => sum + row.reservedMl, 0), remainingMl: capacity.reduce((sum, row) => sum + row.remainingMl, 0), utilizationPercent: capacity.reduce((sum, row) => sum + row.configuredMl, 0) ? Math.round((capacity.reduce((sum, row) => sum + row.reservedMl, 0) / capacity.reduce((sum, row) => sum + row.configuredMl, 0)) * 100) : 0 },
    payments: {
      recordedPaymentsCents: paymentsCents,
      refundsCents,
      netCashCents: paymentsCents - refundsCents,
      paymentCount: paymentRows.filter((row) => row.kind === "PAYMENT").length,
      refundCount: paymentRows.filter((row) => row.kind === "REFUND").length,
      events: paymentRows
        .map((row) => ({ id: row.id, orderId: row.orderId, orderReference: orderReferenceById.get(row.orderId) ?? row.orderId, kind: row.kind, method: row.method, amountCents: row.amountCents, recordedAt: row.recordedAt }))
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
    .select({ id: products.id, nameEn: products.nameEn })
    .from(products)
    .where(eq(products.shopId, env().SHOP_ID))
    .orderBy(asc(products.sortOrder), asc(products.nameEn), asc(products.id));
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
