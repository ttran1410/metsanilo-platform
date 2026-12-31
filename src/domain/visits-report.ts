import { and, asc, eq, gte, isNotNull, isNull, lt, lte, max, min, sql } from "drizzle-orm";
import type { Database } from "@/db/client";
import { auditEntries, orders, pageVisitCounts, products, shops } from "@/db/schema";
import { addCalendarDays } from "@/lib/calendar-date";
import { env } from "@/lib/env";
import { dateKeyInTimezone, instantInTimezone } from "@/lib/format";
import type { VisitPage, VisitSource } from "./page-visits";
import { csvFile, dateKey, previousPeriod, reportPeriod, type ReportFilters } from "./reports";
import { VISIT_PAGE_NAMES, VISIT_SOURCE_NAMES } from "./visit-names";

export type VisitsReportFilters = Pick<ReportFilters, "from" | "to" | "sharedSeasonId" | "groupBy">;
type Opening = Pick<typeof pageVisitCounts.$inferSelect, "day" | "page" | "source" | "productId" | "visits">;
/** Openings and the reservations made on the same days. Nothing connects one with the other. */
type Counts = { openings: Opening[]; reservations: Array<{ day: string; productId: string }> };

const PAGES = Object.keys(VISIT_PAGE_NAMES) as VisitPage[];
const SOURCES = Object.keys(VISIT_SOURCE_NAMES) as VisitSource[];
const DELETED_BERRY = { id: "deleted", name: "Deleted berry" };

const opened = ({ openings }: Counts, which: Partial<Opening> = {}) => openings
  .filter((row) => Object.entries(which).every(([key, value]) => row[key as keyof Opening] === value))
  .reduce((sum, { visits }) => sum + visits, 0);
const reserved = ({ reservations }: Counts, productId?: string) => reservations.filter((row) => !productId || row.productId === productId).length;

async function loadVisits(database: Database, filters: VisitsReportFilters) {
  const shopId = env().SHOP_ID;
  const { from, to, season } = await reportPeriod(database, filters);
  const [[shop], berries] = await Promise.all([
    database.select({ timezone: shops.timezone, counting: shops.visitCountingEnabled }).from(shops).where(eq(shops.id, shopId)),
    database.select({ id: products.id, name: products.nameEn }).from(products).where(eq(products.shopId, shopId)).orderBy(asc(products.sortOrder), asc(products.nameEn), asc(products.id)),
  ]);
  const midnight = (date: string) => instantInTimezone(date, "00:00", shop.timezone).toISOString();

  async function countsOf(days: { from: string; to: string }): Promise<Counts> {
    const [openings, made] = await Promise.all([
      database.select({ day: pageVisitCounts.day, page: pageVisitCounts.page, source: pageVisitCounts.source, productId: pageVisitCounts.productId, visits: pageVisitCounts.visits }).from(pageVisitCounts)
        .where(and(eq(pageVisitCounts.shopId, shopId), gte(pageVisitCounts.day, days.from), lte(pageVisitCounts.day, days.to))),
      // Not by order source, because staff can also give an order the source Website. The history knows who made it.
      // Orders from the website chat (#1210) are "public" too, but nobody opened the reservation page for them.
      database.select({ productId: orders.productId, madeAt: auditEntries.createdAt }).from(auditEntries)
        .innerJoin(orders, and(eq(orders.id, auditEntries.entityId), eq(orders.shopId, shopId), isNull(orders.entryPoint)))
        .where(and(
          eq(auditEntries.shopId, shopId), eq(auditEntries.action, "order.created"), eq(auditEntries.actor, "public"),
          gte(auditEntries.createdAt, midnight(days.from)), lt(auditEntries.createdAt, midnight(addCalendarDays(days.to, 1))),
        )),
    ]);
    return {
      // A berry can be deleted and its totals stay.
      openings: openings.map((row) => ({ ...row, productId: !row.productId || berries.some(({ id }) => id === row.productId) ? row.productId : DELETED_BERRY.id })),
      reservations: made.map(({ productId, madeAt }) => ({ productId, day: dateKeyInTimezone(shop.timezone, madeAt) })),
    };
  }

  const all = await countsOf({ from, to });
  const steps = new Map<string, Counts>();
  const step = (day: string) => {
    const key = dateKey(day, filters.groupBy);
    if (!steps.has(key)) steps.set(key, { openings: [], reservations: [] });
    return steps.get(key)!;
  };
  for (const opening of all.openings) step(opening.day).openings.push(opening);
  for (const reservation of all.reservations) step(reservation.day).reservations.push(reservation);

  return {
    meta: { from, to, season, groupBy: filters.groupBy ?? "day", currency: "EUR", timezone: shop.timezone },
    counting: shop.counting, countsOf, all,
    /** Each day, week or month that has something. */
    steps: [...steps].sort(([a], [b]) => a.localeCompare(b)),
    berries: [...berries, DELETED_BERRY].filter(({ id }) => opened(all, { productId: id }) || reserved(all, id)),
  };
}

/** The shop's days on which Count visits was turned on or off, oldest first. */
async function loadSwitchDays(database: Database, timezone: string) {
  const on = sql<number>`json_extract(${auditEntries.detailsJson}, '$.after.visitCountingEnabled')`;
  const rows = await database.select({ at: auditEntries.createdAt, on }).from(auditEntries)
    .where(and(eq(auditEntries.shopId, env().SHOP_ID), eq(auditEntries.action, "shop.settings_updated"), isNotNull(on))).orderBy(asc(auditEntries.createdAt));
  return rows.map((row) => ({ day: dateKeyInTimezone(timezone, row.at), on: Boolean(row.on) }));
}

/** How many times the shop was opened, beside the reservations that customers made themselves in the web shop (#1253). */
export async function getVisitsReport(database: Database, filters: VisitsReportFilters) {
  const { meta, counting, countsOf, all, steps, berries } = await loadVisits(database, filters);
  const [{ firstDay, lastDay }] = await database.select({ firstDay: min(pageVisitCounts.day), lastDay: max(pageVisitCounts.day) }).from(pageVisitCounts).where(eq(pageVisitCounts.shopId, env().SHOP_ID));
  const switches = await loadSwitchDays(database, meta.timezone);
  // Turned on before the first day and not touched until after the last one: the day of a change is only partly counted.
  const isWhole = ({ from, to }: { from: string; to: string }) => switches.findLast(({ day }) => day <= to)?.on === true && !switches.some(({ day }) => day >= from && day <= to);
  const whole = isWhole(meta);
  const before = previousPeriod(meta.from, meta.to);
  const earlier = whole && !meta.season && isWhole(before) ? await countsOf(before) : null;
  const totals = (counts: Counts) => ({ openings: opened(counts), reservePageOpenings: opened(counts, { page: "RESERVE" }), reservations: reserved(counts) });
  const listed = <Row extends { openings: number }>(rows: Row[]) => rows.filter(({ openings }) => openings > 0).sort((a, b) => b.openings - a.openings);
  const { reservePageOpenings, ...others } = totals(all);
  return {
    meta,
    visits: {
      counting, firstDay, lastDay, startedOn: switches.findLast(({ on }) => on)?.day ?? null, ...others, reservePageOpenings,
      /** Null when a day was not counted: its reservations are known and its openings are not. */
      reservationsPer100: whole && reservePageOpenings ? Math.round(others.reservations / reservePageOpenings * 100) : null,
      whole,
      timeline: steps.map(([date, counts]) => ({ date, openings: opened(counts) })),
      byPage: listed(PAGES.map((page) => ({ page, openings: opened(all, { page }) }))),
      bySource: listed(SOURCES.filter((source) => source !== "INSIDE").map((source) => ({ source, openings: opened(all, { source }) }))),
      byBerry: berries.map(({ id, name }) => ({ productId: id, name, openings: opened(all, { page: "RESERVE", productId: id }), reservations: reserved(all, id) })).sort((a, b) => b.openings - a.openings),
      withoutBerry: opened(all, { page: "RESERVE", productId: "" }),
    },
    ...(earlier && { comparison: { ...before, ...totals(earlier) } }),
  };
}

/** One row for each day, week or month, with everything that the report shows. */
export async function visitsCsv(database: Database, filters: VisitsReportFilters) {
  const { meta, steps, berries } = await loadVisits(database, filters);
  type Column = [header: string, of: (counts: Counts) => number];
  const columns: Column[] = [
    ["Page openings", (counts) => opened(counts)],
    ...PAGES.map((page): Column => [`Page: ${VISIT_PAGE_NAMES[page]}`, (counts) => opened(counts, { page })]),
    ...SOURCES.map((source): Column => [`From: ${VISIT_SOURCE_NAMES[source]}`, (counts) => opened(counts, { source })]),
    ...berries.map(({ id, name }): Column => [`Reservation page: ${name}`, (counts) => opened(counts, { page: "RESERVE", productId: id })]),
    ["Reservation page: no berry in the link", (counts) => opened(counts, { page: "RESERVE", productId: "" })],
    ["Web shop reservations", (counts) => reserved(counts)],
    ...berries.map(({ id, name }): Column => [`Reserved: ${name}`, (counts) => reserved(counts, id)]),
  ];
  return { meta, csv: csvFile([["Date", ...columns.map(([header]) => header)], ...steps.map(([date, counts]) => [date, ...columns.map(([, of]) => of(counts))])]) };
}
