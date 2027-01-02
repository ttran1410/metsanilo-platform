import { and, asc, eq, getTableColumns, gte, inArray, lt, lte } from "drizzle-orm";
import type { Database } from "@/db/client";
import { customers, orderPayments, orders, orderSources, products, seasons } from "@/db/schema";
import { env } from "@/lib/env";
import { addCalendarDays } from "@/lib/calendar-date";
import { csvTextCell } from "@/lib/csv-text-cell";
import { instantInTimezone } from "@/lib/format";
import { DEFAULT_ORDER_SOURCES } from "@/lib/order-sources";
import { loadDailyStock } from "./daily-stock";
import { DomainError } from "./errors";
import { orderRevenueCentsSql } from "./order-payment-summary";
import { FULFILLED_STATUSES, type OrderStatus } from "./order-transitions";
import { countsTowardsSeason } from "./season-reporting";
import { shopTimezone } from "./shop-time";
import { withoutFields } from "./without-fields";
import { realOrder } from "./test-orders";

/** The report of visits has its own file, `visits-report.ts`. */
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

/** What a day counts under: itself, the Monday of its week, or its month. */
export function dateKey(date: string, groupBy: ReportFilters["groupBy"] = "day") {
  if (groupBy === "month") return date.slice(0, 7);
  if (groupBy === "week") {
    const d = new Date(`${date}T12:00:00Z`);
    const day = d.getUTCDay() || 7;
    d.setUTCDate(d.getUTCDate() - day + 1);
    return d.toISOString().slice(0, 10);
  }
  return date;
}

/** The days of a report. A season replaces them with its own. */
export async function reportPeriod(database: Database, { from, to, sharedSeasonId }: Pick<ReportFilters, "from" | "to" | "sharedSeasonId">) {
  if (!sharedSeasonId) return { from, to, season: null };
  const found = await database.query.seasons.findFirst({ where: and(eq(seasons.id, sharedSeasonId), eq(seasons.shopId, env().SHOP_ID)), columns: { id: true, nameFi: true, nameEn: true, startDate: true, endDate: true } });
  if (!found) throw new DomainError("NOT_FOUND", "Season not found", 404);
  const { startDate, endDate, ...season } = found;
  return { from: startDate, to: endDate, season };
}

export async function getReport(database: Database, filters: ReportFilters) {
  const shopId = env().SHOP_ID;
  const { from, to, season } = await reportPeriod(database, filters);
  const matches = [
    eq(orders.shopId, shopId),
    realOrder,
    ...(filters.productId ? [eq(orders.productId, filters.productId)] : []),
    ...(filters.method ? [eq(orders.fulfillmentMethod, filters.method)] : []),
    ...(filters.source ? [eq(orders.orderSource, filters.source)] : []),
    ...(filters.outcome ? [eq(orders.status, filters.outcome)] : []),
  ];
  const orderRows = await database.select({ ...getTableColumns(orders), revenueCents: orderRevenueCentsSql }).from(orders).where(and(
    ...matches,
    season ? countsTowardsSeason(season.id) : and(gte(orders.fulfillmentDate, from), lte(orders.fulfillmentDate, to)),
  ));
  const timezone = await shopTimezone(database, shopId);
  // Money counts on the shop day it was recorded, whatever day its order is for (ADR-0023).
  const midnight = (date: string) => instantInTimezone(date, "00:00", timezone).toISOString();
  const paymentRows = await database.select({ ...getTableColumns(orderPayments), orderReference: orders.publicReference }).from(orderPayments)
    .innerJoin(orders, eq(orders.id, orderPayments.orderId))
    .where(and(
      eq(orderPayments.shopId, shopId), ...matches,
      season ? countsTowardsSeason(season.id) : and(gte(orderPayments.recordedAt, midnight(from)), lt(orderPayments.recordedAt, midnight(addCalendarDays(to, 1)))),
    ));

  const fulfilled = orderRows.filter((row) => isFulfilled(row.status));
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
  const capacity = await loadDailyStock(database, { ...(season ? { sharedSeasonId: season.id } : { from, to }), productId: filters.productId });

  const customerGroups = new Map<string, { key: string; name?: string; orders: number; litres: number; salesCents: number }>();
  for (const row of fulfilled) {
    const key = row.customerId ?? "unlinked";
    const entry = customerGroups.get(key) ?? { key, orders: 0, litres: 0, salesCents: 0 };
    entry.orders += 1; entry.litres += row.volumeMl; entry.salesCents += row.revenueCents;
    customerGroups.set(key, entry);
  }
  const customerRows = [...customerGroups.values()];
  // Unlinked orders share one synthetic key, so they are not one customer and stay out of repeat metrics.
  const linkedCustomerRows = customerRows.filter((row) => row.key !== "unlinked");
  const repeatCustomers = linkedCustomerRows.filter((row) => row.orders > 1).length;

  return {
    meta: { from, to, season, groupBy: filters.groupBy ?? "day", currency: "EUR", timezone },
    sales: { fulfilledOrders: fulfilled.length, fulfilledLitresMl: fulfilled.reduce((sum, row) => sum + row.volumeMl, 0), fulfilledSalesCents: fulfilled.reduce((sum, row) => sum + row.revenueCents, 0), averageOrderValueCents: fulfilled.length ? Math.round(fulfilled.reduce((sum, row) => sum + row.revenueCents, 0) / fulfilled.length) : 0, deliveryFeeCents: fulfilled.reduce((sum, row) => sum + keptDeliveryFee(row), 0), timeline: [...grouped.values()].sort((a, b) => a.date.localeCompare(b.date)), productMix, methodMix, sourceMix },
    capacity: { rows: capacity, configuredMl: capacity.reduce((sum, row) => sum + row.configuredMl, 0), reservedMl: capacity.reduce((sum, row) => sum + row.reservedMl, 0), remainingMl: capacity.reduce((sum, row) => sum + row.remainingMl, 0), utilizationPercent: capacity.reduce((sum, row) => sum + row.configuredMl, 0) ? Math.round((capacity.reduce((sum, row) => sum + row.reservedMl, 0) / capacity.reduce((sum, row) => sum + row.configuredMl, 0)) * 100) : 0 },
    payments: {
      recordedPaymentsCents: paymentsCents,
      refundsCents,
      netCashCents: paymentsCents - refundsCents,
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
    database.selectDistinct({ key: orders.orderSource }).from(orders).where(and(eq(orders.shopId, shopId), realOrder)).orderBy(asc(orders.orderSource)),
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

/** The customers of the report by name, for a person who may see customers. The files never have the names. */
async function withNames<Row extends { key: string }>(database: Database, rows: Row[]) {
  const ids = rows.map(({ key }) => key).filter((key) => key !== "unlinked");
  if (!ids.length) return rows;
  const found = await database.select({ id: customers.id, name: customers.name }).from(customers).where(and(eq(customers.shopId, env().SHOP_ID), inArray(customers.id, ids)));
  const names = new Map(found.map(({ id, name }) => [id, name]));
  return rows.map((row) => ({ ...row, name: names.get(row.key) }));
}

/**
 * One report's section and its own prior-period comparison. Each report has its own permission,
 * so a response must never carry another report's section or comparison figures. A season has no comparison,
 * because the period before it is not another season.
 */
export async function getReportView(database: Database, key: ReportKey, filters: ReportFilters, { customerNames = false } = {}) {
  const current = await getReport(database, filters);
  const { meta } = current;
  // Only the CSV file has the delivery fees of each period.
  const sales = { ...current.sales, timeline: current.sales.timeline.map((entry) => withoutFields(entry, ["deliveryCents"])) };
  if (key === "payments") return { meta, payments: current.payments };
  if (key === "customers") return { meta, customers: customerNames ? { ...current.customers, groups: await withNames(database, current.customers.groups) } : current.customers };
  if (filters.sharedSeasonId) return key === "capacity" ? { meta, capacity: current.capacity } : { meta, sales };
  const period = previousPeriod(filters.from, filters.to);
  const previous = await getReport(database, { ...filters, ...period });
  if (key === "capacity") return { meta, capacity: current.capacity, comparison: { ...period, capacityUtilizationPercent: previous.capacity.utilizationPercent } };
  return { meta, sales, comparison: { ...period, fulfilledSalesCents: previous.sales.fulfilledSalesCents, fulfilledLitresMl: previous.sales.fulfilledLitresMl, fulfilledOrders: previous.sales.fulfilledOrders } };
}

/** The files use the units that people read. The database keeps millilitres and cents. */
const csvLitres = (ml: number) => ml / 1000;
const csvEuros = (cents: number) => ({ decimals: (cents / 100).toFixed(2) });

export function reportCsv(report: Awaited<ReturnType<typeof getReport>>, key: ReportKey) {
  let headers: string[];
  let rows: CsvCell[][];
  switch (key) {
    case "capacity":
      headers = ["Date", "Berry", "Configured (L)", "Reserved (L)", "Remaining (L)", "Annotation"];
      rows = report.capacity.rows.map((row) => [row.date, row.productName, csvLitres(row.configuredMl), csvLitres(row.reservedMl), csvLitres(row.remainingMl), row.manualSoldOut ? "manual sold-out" : ""]);
      break;
    case "sales":
      headers = ["Date", "Orders", "Volume (L)", "Sales (EUR)", "Delivery (EUR)"];
      rows = report.sales.timeline.map((row) => [row.date, row.orders, csvLitres(row.litres), csvEuros(row.salesCents), csvEuros(row.deliveryCents)]);
      break;
    case "payments":
      headers = ["Recorded at", "Order reference", "Kind", "Method", "Amount (EUR)"];
      rows = report.payments.events.map((row) => [row.recordedAt, row.orderReference, row.kind, row.method, csvEuros(row.amountCents)]);
      break;
    case "customers":
      headers = ["Customer key", "Orders", "Volume (L)", "Sales (EUR)"];
      rows = report.customers.groups.map((row) => [row.key, row.orders, csvLitres(row.litres), csvEuros(row.salesCents)]);
      break;
  }
  return csvFile([headers, ...rows]);
}

/** A string is text, and text cannot start a formula. `decimals` is a number that keeps its two decimals. */
type CsvCell = string | number | { decimals: string };

export function csvFile(rows: CsvCell[][]) {
  return rows.map((row) => row.map((cell) => typeof cell === "string" ? csvTextCell(cell) : `"${typeof cell === "number" ? cell : cell.decimals}"`).join(",")).join("\n");
}
