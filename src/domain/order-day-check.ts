import { and, desc, eq, gte, isNull, lte, sql } from "drizzle-orm";
import type { Database } from "@/db/client";
import { auditEntries, availability, harvestSeasons, orders, packages, products, seasons, shops } from "@/db/schema";
import { subtractCalendarDays } from "@/lib/format";
import { effectiveAssignmentStatus } from "./availability-resolver";
import { DomainError } from "./errors";
import { NOT_ENOUGH_LITRES, resolveSale, type SaleRequest } from "./order-intake";
import { planOrderChange, planReservation } from "./orders";
import { takesLitres } from "./order-transitions";

type Refusal = { code: string; message: string };
type Order = typeof orders.$inferSelect;
type DayRequest = Omit<SaleRequest, "allowOverride" | "forStaff">;

/**
 * The pause of the web shop, or null while customers can order; staff can order in both cases (#928). `id` tells this
 * pause from an earlier one: it is the audit entry that recorded it, or "unknown" when no entry did.
 */
export async function findWebShopPause(database: Database, shopId: string): Promise<{ id: string } | null> {
  const shop = await database.query.shops.findFirst({ columns: { active: true }, where: eq(shops.id, shopId) });
  if (shop?.active !== false) return null;
  const [entry] = await database.select({ id: auditEntries.id }).from(auditEntries)
    .where(and(eq(auditEntries.shopId, shopId), eq(auditEntries.action, "shop.settings_updated"), sql`json_extract(${auditEntries.detailsJson}, '$.after.active') = 0`))
    .orderBy(desc(auditEntries.createdAt)).limit(1);
  return { id: entry?.id ?? "unknown" };
}

async function findOrder(database: Database, shopId: string, orderId: string | undefined) {
  if (!orderId) return undefined;
  const order = await database.query.orders.findFirst({ where: and(eq(orders.id, orderId), eq(orders.shopId, shopId)) });
  if (!order) throw new DomainError("NOT_FOUND", "Order not found", 404);
  return order;
}

/** Why saving would refuse: a new order by `resolveSale`, a change to `order` by `planOrderChange` and `planReservation`, as saving does. */
async function refusalFor(database: Database, input: DayRequest, order: Order | undefined, allowOverride: boolean): Promise<Refusal | null> {
  try {
    if (order) {
      const { productId, packageId, quantity, fulfillmentDate } = input;
      await planReservation(database, order, await planOrderChange(database, order, { productId, packageId, quantity, fulfillmentDate }));
      return null;
    }
    const { current, totalVolumeMl } = await resolveSale(database, { ...input, allowOverride, forStaff: true });
    return current && current.capacityMl - current.reservedMl < totalVolumeMl ? { code: "CAPACITY_CHANGED", message: NOT_ENOUGH_LITRES } : null;
  } catch (error) {
    if (error instanceof DomainError) return { code: error.code, message: error.message };
    throw error;
  }
}

/** The harvest and the litres left of a day. The litres `order` holds there count as free. */
async function dayState(database: Database, { shopId, productId, fulfillmentDate }: Pick<DayRequest, "shopId" | "productId" | "fulfillmentDate">, order: Order | undefined) {
  const harvests = await database.select({ harvest: harvestSeasons, season: seasons }).from(harvestSeasons)
    .leftJoin(seasons, and(eq(seasons.id, harvestSeasons.sharedSeasonId), eq(seasons.shopId, harvestSeasons.shopId)))
    .where(and(eq(harvestSeasons.shopId, shopId), eq(harvestSeasons.productId, productId), lte(harvestSeasons.startDate, fulfillmentDate), gte(harvestSeasons.endDate, fulfillmentDate)));
  // Several harvests on one day exist only in old data; the refusal then says so.
  const covering = harvests.length === 1 ? harvests[0] : null;
  // An order moves only inside its own harvest, or between days without one.
  const seasonId = order?.productId === productId ? order.seasonId : harvests.length > 1 ? undefined : covering?.harvest.id ?? null;
  const row = seasonId === undefined ? undefined : await database.query.availability.findFirst({
    where: and(
      eq(availability.shopId, shopId), eq(availability.productId, productId), eq(availability.businessDate, fulfillmentDate),
      seasonId ? eq(availability.seasonId, seasonId) : isNull(availability.seasonId),
    ),
  });
  const ownMl = order && takesLitres(order) && order.productId === productId && order.fulfillmentDate === fulfillmentDate ? order.volumeMl : 0;
  /** Null when no capacity is planned; only the order's own litres when the day is sold out by hand. */
  const remainingMl = row ? row.manualSoldOut ? ownMl : Math.max(0, row.capacityMl - row.reservedMl + ownMl) : null;
  return { covering, remainingMl };
}

/**
 * What staff should know about a day before they save an order (#825) or, with `orderId`, a change to one (#920): its
 * season, the litres left, and why saving would refuse, without and with "Take this order anyway". An edit has no such
 * override. It decides as saving does and reserves nothing, so saving still decides again.
 */
export async function checkOrderDay(database: Database, { orderId, ...input }: DayRequest & { orderId?: string }) {
  const order = await findOrder(database, input.shopId, orderId);
  const [{ covering, remainingMl }, refusal, overrideRefusal] = await Promise.all([
    dayState(database, input, order),
    refusalFor(database, input, order, false),
    refusalFor(database, input, order, true),
  ]);
  return {
    season: covering?.season ? { nameFi: covering.season.nameFi, nameEn: covering.season.nameEn } : null,
    /** The state the harvest behaves with, its season included; null when no single harvest covers the day. */
    status: covering ? effectiveAssignmentStatus(covering.harvest, covering.season ?? undefined) : null,
    remainingMl,
    refusal,
    overrideRefusal,
  };
}

/**
 * The litres left of every product on the days from `from`, for the form of a new or, with `orderId`, a saved order
 * (#947). `refusal` says why not even the product's smallest package can go to that day; `checkOrderDay` answers for
 * the chosen package and quantity.
 */
export async function listOrderDays(database: Database, { shopId, from, days, orderId }: { shopId: string; from: string; days: number; orderId?: string }) {
  const [order, onSale] = await Promise.all([
    findOrder(database, shopId, orderId),
    database.select({ productId: products.id, packageId: packages.id, volumeMl: packages.volumeMl }).from(products)
      .innerJoin(packages, and(eq(packages.productId, products.id), eq(packages.shopId, products.shopId)))
      .where(and(eq(products.shopId, shopId), eq(products.active, true), eq(packages.active, true)))
      .orderBy(products.nameEn, packages.volumeMl),
  ]);
  const smallest = new Map<string, { productId: string; packageId: string; quantity: number }>();
  for (const { productId, packageId } of onSale) if (!smallest.has(productId)) smallest.set(productId, { productId, packageId, quantity: 1 });
  // An order keeps berries that are no longer sold, and can still change its day.
  if (order && !smallest.has(order.productId)) smallest.set(order.productId, { productId: order.productId, packageId: order.packageId, quantity: order.quantity });
  const dates = Array.from({ length: days }, (_, index) => subtractCalendarDays(from, -index));
  return Promise.all([...smallest.values()].flatMap((least) => dates.map(async (date) => {
    const input = { ...least, shopId, fulfillmentDate: date };
    const [{ remainingMl }, refusal] = await Promise.all([dayState(database, input, order), refusalFor(database, input, order, false)]);
    return { productId: least.productId, date, remainingMl, refusal };
  })));
}
