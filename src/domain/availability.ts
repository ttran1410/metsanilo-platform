import { randomUUID } from "node:crypto";
import { and, asc, eq, gt, gte, inArray, isNull, lte, or, sql } from "drizzle-orm";
import type { Database } from "@/db/client";
import { auditEntries, availability, harvestSeasons, mediaAttachments, mediaAssets, orders, packages, products, seasons, shops } from "@/db/schema";
import { DomainError } from "./errors";
import { env } from "@/lib/env";
import { todayInTimezone } from "@/lib/format";
import { isSupportedCalendarDate, isSupportedCalendarDateRange } from "@/lib/calendar-date";
import {
  classifyPlanningAssignment,
  classifySaleAssignment,
  effectiveAssignmentStatus,
  matchAssignmentsForDate,
  planningBlockedError,
  requirePlanningAssignment,
  resolveSeasonForAvailabilityFromRows,
  selectAvailabilityRowForSeason,
  type EffectiveAssignmentStatus,
  type PlanDateBlock,
  salePause,
} from "./availability-resolver";
import { AVAILABILITY_PLAN_LIMITS } from "./availability-plan-limits";
import { getDaysInMonth, getStartOfMonth, getStartOfWeek } from "./availability-calendar";
export { calculateCapacityAdjustment } from "./capacity";
export { AVAILABILITY_PLAN_LIMITS } from "./availability-plan-limits";
export { getDaysInMonth, getStartOfMonth, getStartOfWeek };

type PlanFrequency = "DAY" | "WEEK" | "MONTH" | "CUSTOM";
type AvailabilityPlanExpectation = {
  date: string;
  availabilityId: string | null;
  version: number | null;
  /** Reviewed harvest window and its season's version; required once shared seasons are enforced (#482). */
  assignmentId?: string | null;
  assignmentVersion?: number | null;
  seasonVersion?: number | null;
};
type AvailabilityDatabase = Database | Parameters<Parameters<Database["transaction"]>[0]>[0];

type PlanAssignment = {
  id: string;
  version: number;
  nameFi: string;
  startDate: string;
  endDate: string;
  effectiveStatus: EffectiveAssignmentStatus;
  seasonNameFi: string | null;
  seasonVersion: number | null;
};

/** Where one plan date writes: the daily row's season_id, or no row at all, and why the date cannot be planned. */
type PlanTarget = {
  date: string;
  rowSeasonId: string | null | undefined;
  assignment: PlanAssignment | null;
  block: PlanDateBlock | null;
};

/**
 * Resolves each plan date to the row it writes. Before the shared-seasons cutover this is the legacy product
 * window and date-matched season. After it, every date needs the product's own harvest window (the one named by
 * `seasonId`, the one in `sharedSeasonId`, or the single window covering the date), never a sibling's or a legacy row.
 */
async function resolvePlanTargets(
  database: AvailabilityDatabase,
  input: { productId: string; seasonId?: string; sharedSeasonId?: string },
  product: { availableFrom: string; availableThrough: string },
  dates: string[],
): Promise<PlanTarget[]> {
  const { SHOP_ID, SHARED_SEASONS_ENFORCED } = env();
  if (!SHARED_SEASONS_ENFORCED) {
    if (input.sharedSeasonId) throw new DomainError("VALIDATION_ERROR", "Planning by shared season starts at the shared-seasons cutover", 422);
    if (input.seasonId) {
      const season = await database.query.harvestSeasons.findFirst({ where: and(eq(harvestSeasons.id, input.seasonId), eq(harvestSeasons.productId, input.productId), eq(harvestSeasons.shopId, SHOP_ID)) });
      if (!season) throw new DomainError("NOT_FOUND", "Harvest season not found for product", 404);
    }
    if (dates.some((date) => date < product.availableFrom || date > product.availableThrough)) {
      throw new DomainError("OUTSIDE_PRODUCT_WINDOW", "A planning date is outside the product window", 409);
    }
    const windows = await database.select().from(harvestSeasons).where(and(eq(harvestSeasons.shopId, SHOP_ID), eq(harvestSeasons.productId, input.productId)));
    return dates.map((date) => {
      const season = resolveSeasonForAvailabilityFromRows(windows, { productId: input.productId, businessDate: date, seasonId: input.seasonId });
      return { date, rowSeasonId: season?.id ?? null, assignment: null, block: null };
    });
  }

  const windows = await database.select().from(harvestSeasons).where(and(eq(harvestSeasons.shopId, SHOP_ID), eq(harvestSeasons.productId, input.productId)));
  const parentIds = [...new Set([input.sharedSeasonId, ...windows.map((window) => window.sharedSeasonId)].filter((id): id is string => Boolean(id)))];
  const parentRows = parentIds.length
    ? await database.select().from(seasons).where(and(eq(seasons.shopId, SHOP_ID), inArray(seasons.id, parentIds)))
    : [];
  const parents = new Map(parentRows.map((parent) => [parent.id, parent]));
  if (input.sharedSeasonId && !parents.has(input.sharedSeasonId)) throw new DomainError("NOT_FOUND", "Season not found", 404);

  // A named window must be this product's own: a sibling product's window ID is never accepted (#482).
  let scoped: typeof windows | null = null;
  if (input.seasonId) {
    const named = windows.find((window) => window.id === input.seasonId);
    if (!named) throw new DomainError("NOT_FOUND", "Harvest season not found for product", 404);
    if (input.sharedSeasonId && named.sharedSeasonId !== input.sharedSeasonId) {
      throw new DomainError("SEASON_MISMATCH", "The harvest window is not part of the selected season", 409);
    }
    scoped = [named];
  } else if (input.sharedSeasonId) {
    scoped = windows.filter((window) => window.sharedSeasonId === input.sharedSeasonId);
  }

  const describe = (window: (typeof windows)[number]): PlanAssignment => {
    const parent = window.sharedSeasonId ? parents.get(window.sharedSeasonId) : undefined;
    return {
      id: window.id,
      version: window.version,
      nameFi: window.nameFi,
      startDate: window.startDate,
      endDate: window.endDate,
      effectiveStatus: effectiveAssignmentStatus(window, parent),
      seasonNameFi: parent?.nameFi ?? null,
      seasonVersion: parent?.version ?? null,
    };
  };

  return dates.map((date) => {
    const candidates = scoped ?? matchAssignmentsForDate(windows, { productId: input.productId, businessDate: date });
    if (candidates.length === 0) return { date, rowSeasonId: undefined, assignment: null, block: "NO_ASSIGNMENT" as const };
    if (candidates.length > 1) return { date, rowSeasonId: undefined, assignment: null, block: "AMBIGUOUS_ASSIGNMENT" as const };
    const window = candidates[0];
    const parent = window.sharedSeasonId ? parents.get(window.sharedSeasonId) : undefined;
    return { date, rowSeasonId: window.id, assignment: describe(window), block: classifyPlanningAssignment(window, parent, [date]) };
  });
}

const planRowKey = (seasonId: string | null, date: string) => `${date}:${seasonId ?? "legacy"}`;

/** The rows the plan would overwrite, read in one call: Turso ends an interactive transaction after 5 seconds (#798). */
async function loadPlanRows(database: AvailabilityDatabase, productId: string, dates: string[]) {
  const sorted = [...dates].sort();
  const rows = await database.select().from(availability).where(and(
    eq(availability.shopId, env().SHOP_ID),
    eq(availability.productId, productId),
    gte(availability.businessDate, sorted[0]),
    lte(availability.businessDate, sorted[sorted.length - 1]),
  ));
  const byKey = new Map(rows.map((row) => [planRowKey(row.seasonId, row.businessDate), row]));
  return (target: PlanTarget) => target.rowSeasonId === undefined ? undefined : byKey.get(planRowKey(target.rowSeasonId, target.date));
}

export async function findAvailabilityDuplicateGroups(database: Database) {
  const { SHOP_ID } = env();
  return database.all<{ productId: string; businessDate: string; rowCount: number }>(sql`
    SELECT product_id as productId, business_date as businessDate, COUNT(*) as rowCount
    FROM availability
    WHERE shop_id = ${SHOP_ID}
    GROUP BY product_id, business_date
    HAVING COUNT(*) > 1
    ORDER BY business_date, product_id
  `);
}

function addDaysWithinSupportedRange(value: string, days: number): string | null {
  const date = new Date(`${value}T00:00:00Z`);
  date.setUTCDate(date.getUTCDate() + days);
  if (date.getUTCFullYear() > 9999) return null;
  const next = date.toISOString().slice(0, 10);
  return isSupportedCalendarDate(next) ? next : null;
}

function addMonths(value: string): string | null {
  const date = new Date(`${value}T00:00:00Z`);
  const day = date.getUTCDate();
  date.setUTCDate(1);
  date.setUTCMonth(date.getUTCMonth() + 1);
  if (date.getUTCFullYear() > 9999) return null;
  const lastDay = new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth() + 1, 0)).getUTCDate();
  date.setUTCDate(Math.min(day, lastDay));
  return date.toISOString().slice(0, 10);
}

function planDates(input: { frequency: PlanFrequency; startDate: string; endDate: string; dates?: string[] }) {
  if (
    !isSupportedCalendarDate(input.startDate)
    || !isSupportedCalendarDate(input.endDate)
    || input.startDate > input.endDate
  ) {
    throw new DomainError("VALIDATION_ERROR", "Planning dates are invalid", 422);
  }
  const tooManyDates = () => new DomainError("VALIDATION_ERROR", `A plan can include at most ${AVAILABILITY_PLAN_LIMITS.maxDatesPerPlan} dates`, 422);
  if (input.frequency === "CUSTOM") {
    const requestedDates = input.dates ?? [];
    if (requestedDates.length > AVAILABILITY_PLAN_LIMITS.maxDatesPerPlan) throw tooManyDates();
    const dates = [...new Set(requestedDates)].sort();
    if (!dates.length || dates.some((date) => !isSupportedCalendarDate(date) || date < input.startDate || date > input.endDate)) {
      throw new DomainError("VALIDATION_ERROR", "Custom dates must be valid and inside the planning window", 422);
    }
    return dates;
  }
  const dates: string[] = [];
  let cursor = input.startDate;
  while (cursor <= input.endDate) {
    dates.push(cursor);
    if (dates.length > AVAILABILITY_PLAN_LIMITS.maxDatesPerPlan) throw tooManyDates();
    if (cursor === input.endDate) break;
    const next = input.frequency === "DAY"
      ? addDaysWithinSupportedRange(cursor, 1)
      : input.frequency === "WEEK"
        ? addDaysWithinSupportedRange(cursor, 7)
        : addMonths(cursor);
    if (!next || next <= cursor || next > input.endDate) break;
    cursor = next;
  }
  return dates;
}

export async function getPublicCatalog(database: Database) {
  const { SHOP_ID, SHARED_SEASONS_ENFORCED } = env();
  const shop = await database.query.shops.findFirst({
    where: and(eq(shops.id, SHOP_ID), eq(shops.active, true)),
  });
  if (!shop) return null;
  const today = todayInTimezone(shop.timezone);
  const rows = await database
    .select({ product: products, package: packages, availability })
    .from(products)
    .innerJoin(
      packages,
      and(eq(packages.productId, products.id), eq(packages.shopId, products.shopId)),
    )
    .leftJoin(availability, and(eq(availability.productId, products.id), eq(availability.shopId, products.shopId), gte(availability.businessDate, today)))
    .where(
      and(
        eq(products.shopId, SHOP_ID),
        eq(products.active, true),
        eq(packages.active, true),
        or(eq(products.showOnHomepage, true), eq(products.showOnReserve, true)),
        // After the cutover the harvest windows decide which dates sell, not the product's single window (#483).
        SHARED_SEASONS_ENFORCED ? undefined : or(sql`${availability.id} IS NULL`, and(lte(products.availableFrom, availability.businessDate), gte(products.availableThrough, availability.businessDate))),
      ),
    )
    .orderBy(asc(products.sortOrder), asc(products.nameFi), asc(availability.businessDate));
  const harvestWindows = await database
    .select()
    .from(harvestSeasons)
    .where(eq(harvestSeasons.shopId, SHOP_ID));
  const parentSeasons = new Map((await database.select({ id: seasons.id, status: seasons.status, archivedAt: seasons.archivedAt }).from(seasons).where(eq(seasons.shopId, SHOP_ID))).map((parent) => [parent.id, parent]));
  const seasonsByProduct = new Map<string, typeof harvestWindows>();
  for (const season of harvestWindows) {
    seasonsByProduct.set(season.productId, [...(seasonsByProduct.get(season.productId) ?? []), season]);
  }
  const availabilityGroups = new Map<string, {
    productId: string;
    businessDate: string;
    rows: Map<string, typeof availability.$inferSelect>;
  }>();
  for (const row of rows) {
    if (!row.availability) continue;
    const key = `${row.product.id}:${row.availability.businessDate}`;
    const group = availabilityGroups.get(key) ?? {
      productId: row.product.id,
      businessDate: row.availability.businessDate,
      rows: new Map<string, typeof availability.$inferSelect>(),
    };
    group.rows.set(row.availability.id, row.availability);
    availabilityGroups.set(key, group);
  }
  const selectedAvailabilityIds = new Map<string, string>();
  for (const [key, group] of availabilityGroups) {
    if (SHARED_SEASONS_ENFORCED) {
      // Customers see only dates they can order now: one covering window, both levels ACTIVE, its own row (#483).
      const result = classifySaleAssignment(seasonsByProduct.get(group.productId) ?? [], parentSeasons, { productId: group.productId, businessDate: group.businessDate });
      const selected = "assignment" in result ? [...group.rows.values()].find((row) => row.seasonId === result.assignment.id) : undefined;
      if (selected) selectedAvailabilityIds.set(key, selected.id);
      continue;
    }
    try {
      const resolvedSeason = resolveSeasonForAvailabilityFromRows(seasonsByProduct.get(group.productId) ?? [], {
        productId: group.productId,
        businessDate: group.businessDate,
      });
      // A pause stops every new order before the cutover too, so its dates are not offered (#757).
      if (resolvedSeason && salePause(resolvedSeason, parentSeasons.get(resolvedSeason.sharedSeasonId ?? ""))) continue;
      const selected = selectAvailabilityRowForSeason([...group.rows.values()], resolvedSeason);
      if (selected) selectedAvailabilityIds.set(key, selected.id);
    } catch (error) {
      if (!(error instanceof DomainError) || !["SEASON_MISMATCH", "AMBIGUOUS_AVAILABILITY"].includes(error.code)) throw error;
    }
  }
  const localTime = new Intl.DateTimeFormat("en-GB", { timeZone: shop.timezone, hour: "2-digit", minute: "2-digit", hour12: false }).format(new Date());
  const cutoffActive = shop.sameDayCutoffEnabled && localTime >= shop.sameDayCutoffTime;
  const keptProductPackages = new Set<string>();
  for (const row of rows) {
    if (!row.availability) continue;
    const key = `${row.product.id}:${row.availability.businessDate}`;
    if (selectedAvailabilityIds.get(key) === row.availability.id) {
      keptProductPackages.add(`${row.product.id}:${row.package.id}`);
    }
  }
  const placeholderProductPackages = new Set<string>();
  const publicRows = [];
  for (const row of rows) {
    const productPackageKey = `${row.product.id}:${row.package.id}`;
    if (!row.availability) {
      publicRows.push(row);
      continue;
    }
    const key = `${row.product.id}:${row.availability.businessDate}`;
    if (selectedAvailabilityIds.get(key) === row.availability.id) {
      publicRows.push(row);
      continue;
    }
    if (!keptProductPackages.has(productPackageKey) && !placeholderProductPackages.has(productPackageKey)) {
      placeholderProductPackages.add(productPackageKey);
      publicRows.push({ ...row, availability: null });
    }
  }
  const adjustedPublicRows = publicRows.map((row) => row.availability && row.availability.businessDate === today && cutoffActive && row.availability.cutoffOverride !== "OPEN"
    ? { ...row, availability: { ...row.availability, acceptsOrders: false } }
    : row);
  const media = await database.select({ attachment: mediaAttachments, asset: mediaAssets }).from(mediaAttachments).innerJoin(mediaAssets, eq(mediaAssets.id, mediaAttachments.assetId)).where(and(eq(mediaAttachments.shopId, SHOP_ID), eq(mediaAssets.active, true))).orderBy(asc(mediaAttachments.sortOrder));
  // The window behind the homepage labels: the current or next window customers can order from ("season starts"),
  // else the last one that ended ("ended"); null when neither exists.
  const saleWindows = SHARED_SEASONS_ENFORCED
    ? Object.fromEntries([...new Set(rows.map((row) => row.product.id))].map((productId) => {
      const windows = seasonsByProduct.get(productId) ?? [];
      const next = windows
        .filter((window) => window.endDate >= today && effectiveAssignmentStatus(window, window.sharedSeasonId ? parentSeasons.get(window.sharedSeasonId) : undefined) === "ACTIVE")
        .sort((a, b) => a.startDate.localeCompare(b.startDate))[0];
      const ended = windows.filter((window) => window.endDate < today).sort((a, b) => b.endDate.localeCompare(a.endDate))[0];
      const shown = next ?? ended;
      return [productId, shown ? { startDate: shown.startDate, endDate: shown.endDate } : null];
    }))
    : null;
  return { shop, today, rows: adjustedPublicRows, saleWindows, media: media.map((row) => ({ ...row.asset, productId: row.attachment.productId, sortOrder: row.attachment.sortOrder, isPrimary: row.attachment.isPrimary })) };
}

export async function listManagerAvailability(database: Database) {
  const { SHOP_ID } = env();
  const shop = await database.query.shops.findFirst({ where: eq(shops.id, SHOP_ID) });
  if (!shop) return [];
  const today = todayInTimezone(shop.timezone);
  return database
    .select({ availability, product: products })
    .from(availability)
    .innerJoin(
      products,
      and(eq(products.id, availability.productId), eq(products.shopId, availability.shopId)),
    )
    .where(and(eq(availability.shopId, SHOP_ID), gte(availability.businessDate, today)))
    .orderBy(asc(availability.businessDate));
}

/**
 * Read model for the Operations availability workspace. This deliberately
 * composes the existing catalog, availability and order tables instead of
 * introducing a second source of truth for capacity.
 */
export async function getAvailabilityWorkspace(
  database: Database,
  options?: {
    startDate?: string;
    days?: number;
    productId?: string;
    seasonId?: string;
    /** A shared season: shows each product's own harvest window in it (#482). */
    sharedSeasonId?: string;
    /** Without `orders.read`, orders show as counts and litres only: no reference, customer, phone, or price (#604 C3). */
    canReadOrders?: boolean;
  }
) {
  const startDate = options?.startDate;
  const canReadOrders = options?.canReadOrders ?? true;
  const days = options?.days ?? 7;
  if (
    (startDate !== undefined && !isSupportedCalendarDateRange(startDate, days))
    || !Number.isSafeInteger(days)
    || days < 1
    || days > 60
  ) {
    throw new DomainError("VALIDATION_ERROR", "Availability date range is invalid", 422);
  }

  const { SHOP_ID, SHARED_SEASONS_ENFORCED } = env();
  const shop = await database.query.shops.findFirst({ where: eq(shops.id, SHOP_ID) });
  const today = todayInTimezone(shop?.timezone ?? env().SHOP_TIMEZONE);
  if (!shop) return { startDate: today, endDate: today, dates: [], rows: [], products: [], sharedSeasons: [], sharedSeasonsEnforced: SHARED_SEASONS_ENFORCED, ordersByDate: {}, queues: { picking: [], pickup: [], delivery: [] }, today };
  const start = startDate ?? today;
  if (!isSupportedCalendarDateRange(start, days)) {
    throw new DomainError("VALIDATION_ERROR", "Availability date range is invalid", 422);
  }
  const dates = [start];
  while (dates.length < days) {
    const next = addDaysWithinSupportedRange(start, dates.length);
    if (!next) throw new DomainError("VALIDATION_ERROR", "Availability date range is invalid", 422);
    dates.push(next);
  }
  const endDate = dates[dates.length - 1];

  const [productRows, packageRows, seasonRows, sharedSeasonRows, availabilityRows, orderRows] = await Promise.all([
    database.select().from(products).where(eq(products.shopId, SHOP_ID)),
    database.select().from(packages).where(eq(packages.shopId, SHOP_ID)),
    database.select().from(harvestSeasons).where(eq(harvestSeasons.shopId, SHOP_ID)),
    database.select().from(seasons).where(eq(seasons.shopId, SHOP_ID)).orderBy(asc(seasons.startDate)),
    database.select().from(availability).where(and(eq(availability.shopId, SHOP_ID), gte(availability.businessDate, start), lte(availability.businessDate, endDate), options?.seasonId ? eq(availability.seasonId, options.seasonId) : undefined)),
    database.select().from(orders).where(and(eq(orders.shopId, SHOP_ID), gte(orders.fulfillmentDate, start), lte(orders.fulfillmentDate, endDate), options?.seasonId ? eq(orders.seasonId, options.seasonId) : undefined)),
  ]);
  const sharedSeasonById = new Map(sharedSeasonRows.map((season) => [season.id, season]));
  // A shared season resolves to each product's own window in it; rows and orders of other windows drop out.
  const inSharedSeason = options?.sharedSeasonId
    ? new Set(seasonRows.filter((season) => season.sharedSeasonId === options.sharedSeasonId).map((season) => season.id))
    : null;
  const inScope = (seasonId: string | null) => !inSharedSeason || (seasonId !== null && inSharedSeason.has(seasonId));

  const packageByProduct = new Map<string, typeof packageRows>();
  for (const item of packageRows) packageByProduct.set(item.productId, [...(packageByProduct.get(item.productId) ?? []), item]);
  const productById = new Map(productRows.map((item) => [item.id, item]));

  const rows = availabilityRows
    .filter((item) => inScope(item.seasonId))
    .map((item) => {
      const productPackages = (packageByProduct.get(item.productId) ?? []).filter((pkg) => pkg.active).sort((a, b) => b.volumeMl - a.volumeMl);
      const largestPackageMl = productPackages[0]?.volumeMl ?? 0;
      const remainingMl = Math.max(0, item.capacityMl - item.reservedMl);
      return {
        availability: item,
        product: productById.get(item.productId)!,
        remainingMl,
        utilization: item.capacityMl > 0 ? Math.round((item.reservedMl / item.capacityMl) * 100) : 0,
        nearCapacity: remainingMl <= item.capacityMl * 0.2 || (largestPackageMl > 0 && remainingMl < largestPackageMl),
        soldOut: item.manualSoldOut || !item.acceptsOrders || remainingMl <= 0,
        packages: productPackages.map((pkg) => ({ id: pkg.id, labelFi: pkg.labelFi, labelEn: pkg.labelEn, volumeMl: pkg.volumeMl, active: pkg.active, isDefault: pkg.isDefault, availableUnits: pkg.volumeMl > 0 ? Math.floor(remainingMl / pkg.volumeMl) : 0 })),
      };
    })
    .filter((row) => row.product && (!options?.productId || options.productId === "ALL" || row.product.id === options.productId));

  const orderIdentity = (order: typeof orderRows[number]) => canReadOrders
    ? { id: order.id, publicReference: order.publicReference, customerName: order.customerName }
    : { id: null, publicReference: null, customerName: null };

  // Build per-date orders breakdown map
  const ordersByDate: Record<
    string,
    {
      pickupVolumeMl: number;
      pickupCount: number;
      deliveryVolumeMl: number;
      deliveryCount: number;
      totalRevenueCents: number | null;
      orders: Array<{
        id: string | null;
        publicReference: string | null;
        customerName: string | null;
        mobile: string | null;
        productId: string;
        productNameFi: string;
        packageLabelFi: string;
        volumeMl: number;
        priceCents: number | null;
        status: string;
        fulfillmentMethod: "PICKUP" | "DELIVERY";
      }>;
    }
  > = {};

  for (const date of dates) {
    ordersByDate[date] = {
      pickupVolumeMl: 0,
      pickupCount: 0,
      deliveryVolumeMl: 0,
      deliveryCount: 0,
      totalRevenueCents: canReadOrders ? 0 : null,
      orders: [],
    };
  }

  const scopedOrderRows = orderRows.filter((order) => inScope(order.seasonId));
  for (const order of scopedOrderRows) {
    const entry = ordersByDate[order.fulfillmentDate];
    if (entry && (!options?.productId || options.productId === "ALL" || order.productId === options.productId)) {
      if (order.fulfillmentMethod === "PICKUP") {
        entry.pickupVolumeMl += order.volumeMl;
        entry.pickupCount += 1;
      } else {
        entry.deliveryVolumeMl += order.volumeMl;
        entry.deliveryCount += 1;
      }
      if (entry.totalRevenueCents !== null) entry.totalRevenueCents += order.finalTotalCents ?? order.itemSubtotalCents;
      entry.orders.push({
        ...orderIdentity(order),
        mobile: canReadOrders ? order.mobile : null,
        productId: order.productId,
        productNameFi: order.productNameFi,
        packageLabelFi: order.packageLabelFi,
        volumeMl: order.volumeMl,
        priceCents: canReadOrders ? order.finalTotalCents ?? order.itemSubtotalCents : null,
        status: order.status,
        fulfillmentMethod: order.fulfillmentMethod,
      });
    }
  }

  const queueOrder = (order: typeof orderRows[number]) => ({
    ...orderIdentity(order),
    productNameFi: order.productNameFi,
    packageLabelFi: order.packageLabelFi,
    fulfillmentDate: order.fulfillmentDate,
    fulfillmentMethod: order.fulfillmentMethod,
    status: order.status,
    quantity: order.quantity,
  });

  return {
    startDate: start,
    endDate,
    today,
    dates,
    rows,
    products: productRows
      .filter((product) => product.active || rows.some((row) => row.product.id === product.id))
      .map((product) => ({
        id: product.id,
        nameFi: product.nameFi,
        nameEn: product.nameEn,
        active: product.active,
        availableFrom: product.availableFrom,
        availableThrough: product.availableThrough,
        showOnHomepage: product.showOnHomepage,
        showOnReserve: product.showOnReserve,
        seasons: seasonRows
          .filter((season) => season.productId === product.id)
          .map((season) => ({ ...season, effectiveStatus: effectiveAssignmentStatus(season, season.sharedSeasonId ? sharedSeasonById.get(season.sharedSeasonId) : undefined) })),
      })),
    sharedSeasons: sharedSeasonRows.map((season) => ({ id: season.id, nameFi: season.nameFi, nameEn: season.nameEn, startDate: season.startDate, endDate: season.endDate, status: season.status, archivedAt: season.archivedAt })),
    sharedSeasonsEnforced: SHARED_SEASONS_ENFORCED,
    ordersByDate,
    canReadOrders,
    queues: {
      picking: scopedOrderRows.filter((order) => order.status === "CONFIRMED" || order.status === "PICKING").map(queueOrder),
      pickup: scopedOrderRows.filter((order) => order.status === "READY" && order.fulfillmentMethod === "PICKUP").map(queueOrder),
      delivery: scopedOrderRows.filter((order) => (order.status === "READY" || order.status === "OUT_FOR_DELIVERY") && order.fulfillmentMethod === "DELIVERY").map(queueOrder),
    },
  };
}


export type AvailabilityWorkspace = Awaited<ReturnType<typeof getAvailabilityWorkspace>>;

export type AvailabilityUpdateCommand = { expectedVersion: number } & (
  | { operation: "CAPACITY"; capacityMl: number; source?: "MANUAL_EDIT" | "QUICK_ADJUST" }
  | { operation: "SOLD_OUT"; manualSoldOut: boolean; soldOutReason?: string }
  | { operation: "CUTOFF"; cutoffOverride: "OPEN" | "CLOSED" | null }
);

export async function updateAvailability(
  database: Database,
  input: AvailabilityUpdateCommand & { id: string; actor?: string },
) {
  const { SHOP_ID } = env();
  if (input.operation === "CAPACITY" && (!Number.isSafeInteger(input.capacityMl) || input.capacityMl < 0)) {
    throw new DomainError("VALIDATION_ERROR", "Capacity must be non-negative millilitres", 422);
  }
  if (input.operation === "SOLD_OUT" && input.manualSoldOut && (!input.soldOutReason || input.soldOutReason.trim().length < 2)) {
    throw new DomainError("VALIDATION_ERROR", "Sold-out reason is required", 422);
  }

  return database.transaction(async (tx) => {
    const row = await tx
      .select({ availability, product: products, shop: shops })
      .from(availability)
      .innerJoin(
        products,
        and(eq(products.id, availability.productId), eq(products.shopId, availability.shopId)),
      )
      .innerJoin(shops, eq(shops.id, availability.shopId))
      .where(and(eq(availability.id, input.id), eq(availability.shopId, SHOP_ID)))
      .limit(1);
    const current = row[0];
    if (!current) throw new DomainError("NOT_FOUND", "Availability not found", 404);
    if (current.availability.version !== input.expectedVersion) {
      throw new DomainError("STALE_VERSION", "Availability changed", 409);
    }
    if (current.availability.businessDate < todayInTimezone(current.shop.timezone)) {
      throw new DomainError("HISTORICAL_DATE", "Historical availability cannot be edited", 409);
    }
    // After the cutover a window's own row follows its window (completed or archived ones are read-only);
    // legacy rows with no window keep the product-window check so staff can still close or trim them.
    if (env().SHARED_SEASONS_ENFORCED && current.availability.seasonId) {
      await requirePlanningAssignment(tx, { shopId: SHOP_ID, productId: current.availability.productId, assignmentId: current.availability.seasonId, businessDate: current.availability.businessDate });
    } else if (
      current.availability.businessDate < current.product.availableFrom ||
      current.availability.businessDate > current.product.availableThrough
    ) {
      throw new DomainError("OUTSIDE_PRODUCT_WINDOW", "Date is outside the product window", 409);
    }
    const next = {
      capacityMl: input.operation === "CAPACITY" ? input.capacityMl : current.availability.capacityMl,
      manualSoldOut: input.operation === "SOLD_OUT" ? input.manualSoldOut : current.availability.manualSoldOut,
      manualSoldOutReason: input.operation === "SOLD_OUT" ? (input.manualSoldOut ? input.soldOutReason!.trim() : null) : current.availability.manualSoldOutReason,
      acceptsOrders: input.operation === "SOLD_OUT" ? !input.manualSoldOut : current.availability.acceptsOrders,
      cutoffOverride: input.operation === "CUTOFF" ? input.cutoffOverride : current.availability.cutoffOverride,
      // An explicit staff sold-out command takes ownership of the closure (#492).
      closedByProductWindow: input.operation === "SOLD_OUT" ? false : current.availability.closedByProductWindow,
    };
    if (next.capacityMl < current.availability.reservedMl) {
      throw new DomainError("BELOW_RESERVED", "Capacity cannot be below reserved volume", 409);
    }
    if (input.operation === "SOLD_OUT" && !input.manualSoldOut && next.capacityMl <= current.availability.reservedMl) {
      throw new DomainError("BELOW_RESERVED", "Increase capacity before reopening this date", 409);
    }

    const updatedAt = new Date().toISOString();
    const changed = await tx
      .update(availability)
      .set({
        ...next,
        version: sql`${availability.version} + 1`,
        updatedAt,
      })
      .where(
        and(
          eq(availability.id, input.id),
          eq(availability.shopId, SHOP_ID),
          eq(availability.version, input.expectedVersion),
        ),
      )
      .run();
    if (changed.rowsAffected !== 1) throw new DomainError("STALE_VERSION", "Availability changed", 409);

    const audits: (typeof auditEntries.$inferInsert)[] = [];
    if (input.operation === "CAPACITY") {
      audits.push({
        id: randomUUID(), shopId: SHOP_ID, actor: input.actor ?? "system", action: "capacity.updated",
        entityType: "availability", entityId: input.id,
        detailsJson: JSON.stringify({ fromMl: current.availability.capacityMl, toMl: input.capacityMl, deltaMl: input.capacityMl - current.availability.capacityMl, source: input.source ?? "MANUAL_EDIT" }),
        createdAt: updatedAt,
      });
    }
    if (input.operation === "SOLD_OUT") {
      audits.push({
        id: randomUUID(), shopId: SHOP_ID, actor: input.actor ?? "system",
        action: input.manualSoldOut ? "sold_out.set" : "sold_out.cleared",
        entityType: "availability", entityId: input.id,
        detailsJson: JSON.stringify(input.manualSoldOut ? { reason: input.soldOutReason!.trim() } : {}),
        createdAt: updatedAt,
      });
    }
    if (current.availability.acceptsOrders !== next.acceptsOrders) {
      audits.push({
        id: randomUUID(), shopId: SHOP_ID, actor: input.actor ?? "system",
        action: next.acceptsOrders ? "availability.reopened" : "availability.closed",
        entityType: "availability", entityId: input.id,
        detailsJson: JSON.stringify({ acceptsOrders: next.acceptsOrders }),
        createdAt: updatedAt,
      });
    }
    if (input.operation === "CUTOFF" && current.availability.cutoffOverride !== next.cutoffOverride) {
      audits.push({
        id: randomUUID(), shopId: SHOP_ID, actor: input.actor ?? "system", action: "availability.cutoff_override.updated",
        entityType: "availability", entityId: input.id,
        detailsJson: JSON.stringify({ from: current.availability.cutoffOverride, to: next.cutoffOverride }),
        createdAt: updatedAt,
      });
    }
    if (audits.length > 0) {
      await tx.insert(auditEntries).values(audits);
    }
    return {
      ...current.availability,
      ...next,
      version: current.availability.version + 1,
      updatedAt,
    };
  });
}

/** Reserved legacy rows (no harvest) by date: those litres stay owed even when a harvest gets its own row that day (#703). */
async function findLegacyReservations(database: AvailabilityDatabase, productId: string, dates: string[]) {
  const sorted = [...dates].sort();
  const rows = await database.select({ businessDate: availability.businessDate, capacityMl: availability.capacityMl, reservedMl: availability.reservedMl }).from(availability).where(and(
    eq(availability.shopId, env().SHOP_ID),
    eq(availability.productId, productId),
    isNull(availability.seasonId),
    gt(availability.reservedMl, 0),
    gte(availability.businessDate, sorted[0]),
    lte(availability.businessDate, sorted[sorted.length - 1]),
  ));
  return new Map(rows.map(({ businessDate, capacityMl, reservedMl }) => [businessDate, { capacityMl, reservedMl, remainingMl: Math.max(0, capacityMl - reservedMl) }]));
}

export async function previewAvailabilityUpdate(database: Database, input: { id: string; expectedVersion: number; capacityMl: number; manualSoldOut: boolean; acceptsOrders?: boolean }) {
  const row = await database.query.availability.findFirst({ where: and(eq(availability.id, input.id), eq(availability.shopId, env().SHOP_ID)) });
  if (!row) throw new DomainError("NOT_FOUND", "Availability not found", 404);
  if (row.version !== input.expectedVersion) throw new DomainError("STALE_VERSION", "Availability changed", 409);
  if (!Number.isInteger(input.capacityMl) || input.capacityMl < 0) throw new DomainError("VALIDATION_ERROR", "Capacity must be non-negative millilitres", 422);
  return {
    id: row.id,
    expectedVersion: row.version,
    current: { capacityMl: row.capacityMl, reservedMl: row.reservedMl, acceptsOrders: row.acceptsOrders, manualSoldOut: row.manualSoldOut },
    next: { capacityMl: input.capacityMl, acceptsOrders: input.acceptsOrders ?? row.acceptsOrders, manualSoldOut: input.manualSoldOut },
    impact: { capacityDeltaMl: input.capacityMl - row.capacityMl, reservedMl: row.reservedMl, closesOrders: input.acceptsOrders === false || input.manualSoldOut, reopensOrders: input.acceptsOrders === true && !input.manualSoldOut, canApply: input.capacityMl >= row.reservedMl },
  };
}

export async function previewAvailabilityPlan(
  database: Database,
  input: {
    productId: string;
    seasonId?: string;
    sharedSeasonId?: string;
    frequency: PlanFrequency;
    startDate: string;
    endDate: string;
    dates?: string[];
    capacityMl: number;
    manualSoldOut?: boolean;
  },
) {
  const { SHOP_ID } = env();
  if (!Number.isSafeInteger(input.capacityMl) || input.capacityMl < 0) {
    throw new DomainError("VALIDATION_ERROR", "Capacity must be non-negative millilitres", 422);
  }
  const dates = planDates(input);
  const [product, shop] = await Promise.all([
    database.query.products.findFirst({ where: and(eq(products.id, input.productId), eq(products.shopId, SHOP_ID)) }),
    database.query.shops.findFirst({ where: eq(shops.id, SHOP_ID) }),
  ]);
  if (!product || !shop) throw new DomainError("NOT_FOUND", "Product not found", 404);
  const today = todayInTimezone(shop.timezone);
  if (dates.some((date) => date < today)) throw new DomainError("HISTORICAL_DATE", "Historical availability cannot be edited", 409);
  const targets = await resolvePlanTargets(database, input, product, dates);
  const legacyReservations = await findLegacyReservations(database, input.productId, dates);
  const rowOf = await loadPlanRows(database, input.productId, dates);
  const entries = [];
  const assignments = new Map<string, PlanAssignment>();
  for (const target of targets) {
    const current = rowOf(target);
    if (target.assignment) assignments.set(target.assignment.id, target.assignment);
    entries.push({
      date: target.date,
      operation: current ? "OVERWRITE" as const : "CREATE" as const,
      availabilityId: current?.id ?? null,
      currentCapacityMl: current?.capacityMl ?? null,
      reservedMl: current?.reservedMl ?? 0,
      // Only for a harvest's row that can be planned: a plan that writes the legacy row itself already counts these litres in reservedMl.
      legacyReservation: target.rowSeasonId && !target.block ? legacyReservations.get(target.date) ?? null : null,
      nextCapacityMl: input.capacityMl,
      version: current?.version ?? null,
      assignmentId: target.assignment?.id ?? null,
      assignmentVersion: target.assignment?.version ?? null,
      seasonVersion: target.assignment?.seasonVersion ?? null,
      block: target.block,
      canApply: !target.block && (input.manualSoldOut === false
        ? input.capacityMl > (current?.reservedMl ?? 0)
        : !current || input.capacityMl >= current.reservedMl),
    });
  }
  return {
    productId: product.id,
    productName: product.nameFi,
    assignments: [...assignments.values()],
    entries,
    summary: {
      creates: entries.filter((entry) => entry.operation === "CREATE").length,
      overwrites: entries.filter((entry) => entry.operation === "OVERWRITE").length,
      blocked: entries.filter((entry) => !entry.canApply).length,
    },
  };
}

export type AvailabilityPlanInput = {
  productId: string;
  seasonId?: string;
  sharedSeasonId?: string;
  frequency: PlanFrequency;
  startDate: string;
  endDate: string;
  dates?: string[];
  capacityMl: number;
  manualSoldOut?: boolean;
  expectedRows: AvailabilityPlanExpectation[];
  soldOutReason?: string;
  actor?: string;
};

type AvailabilityTransaction = Parameters<Parameters<Database["transaction"]>[0]>[0];

type PreparedAvailabilityPlan = {
  input: AvailabilityPlanInput;
  dates: string[];
  expectedRows: Map<string, AvailabilityPlanExpectation>;
  soldOutReason: string | null;
};

function prepareAvailabilityPlan(input: AvailabilityPlanInput): PreparedAvailabilityPlan {
  if (!Number.isSafeInteger(input.capacityMl) || input.capacityMl < 0) {
    throw new DomainError("VALIDATION_ERROR", "Capacity must be non-negative millilitres", 422);
  }
  if (input.manualSoldOut && (!input.soldOutReason || input.soldOutReason.trim().length < 2)) {
    throw new DomainError("VALIDATION_ERROR", "Sold-out reason is required", 422);
  }
  if (input.expectedRows.length > AVAILABILITY_PLAN_LIMITS.maxDatesPerPlan) {
    throw new DomainError("VALIDATION_ERROR", `A plan can include at most ${AVAILABILITY_PLAN_LIMITS.maxDatesPerPlan} reviewed rows`, 422);
  }
  const dates = planDates(input);
  const expectedRows = new Map(input.expectedRows.map((entry) => [entry.date, entry]));
  if (
    expectedRows.size !== dates.length ||
    input.expectedRows.length !== dates.length ||
    dates.some((date) => !expectedRows.has(date)) ||
    input.expectedRows.some((entry) =>
      (entry.availabilityId === null) !== (entry.version === null) ||
      (entry.availabilityId !== null && (!entry.availabilityId || !Number.isSafeInteger(entry.version) || entry.version! < 1))
    )
  ) {
    throw new DomainError("VALIDATION_ERROR", "A reviewed row identity and version is required for every planned date", 422);
  }
  return {
    input,
    dates,
    expectedRows,
    soldOutReason: input.manualSoldOut ? input.soldOutReason!.trim() : null,
  };
}

async function planAvailabilityInTransaction(tx: AvailabilityTransaction, prepared: PreparedAvailabilityPlan) {
  const { SHOP_ID } = env();
  const { input, dates, expectedRows, soldOutReason } = prepared;
  const product = await tx.query.products.findFirst({ where: and(eq(products.id, input.productId), eq(products.shopId, SHOP_ID)) });
  const shop = await tx.query.shops.findFirst({ where: eq(shops.id, SHOP_ID) });
  if (!product || !shop) throw new DomainError("NOT_FOUND", "Product not found", 404);
  const today = todayInTimezone(shop.timezone);
  if (dates.some((date) => date < today)) throw new DomainError("HISTORICAL_DATE", "Historical availability cannot be edited", 409);
  const targets = await resolvePlanTargets(tx, input, product, dates);
  const rowOf = await loadPlanRows(tx, input.productId, dates);
  const now = new Date().toISOString();
  const reviewedRows: Array<{
    businessDate: string;
    seasonId: string | null;
    current: typeof availability.$inferSelect | undefined;
  }> = [];
  for (const target of targets) {
    const businessDate = target.date;
    const current = rowOf(target);
    const expected = expectedRows.get(businessDate)!;
    if ((current?.id ?? null) !== expected.availabilityId || (current?.version ?? null) !== expected.version) {
      throw new DomainError("STALE_VERSION", `Availability changed for ${businessDate}`, 409);
    }
    // The reviewed window and season must be unchanged too: a move, date change, pause or archive since preview fails the whole batch.
    if (env().SHARED_SEASONS_ENFORCED && (
      (expected.assignmentId ?? null) !== (target.assignment?.id ?? null)
      || (expected.assignmentVersion ?? null) !== (target.assignment?.version ?? null)
      || (expected.seasonVersion ?? null) !== (target.assignment?.seasonVersion ?? null)
    )) {
      throw new DomainError("STALE_VERSION", `Harvest window changed for ${businessDate}`, 409);
    }
    if (target.block) throw planningBlockedError(businessDate, target.block);
    if (current && input.capacityMl < current.reservedMl) {
      throw new DomainError("BELOW_RESERVED", `Capacity for ${businessDate} cannot be below reserved volume`, 409);
    }
    if (input.manualSoldOut === false && input.capacityMl <= (current?.reservedMl ?? 0)) {
      throw new DomainError("BELOW_RESERVED", `Increase capacity before reopening ${businessDate}`, 409);
    }
    reviewedRows.push({ businessDate, seasonId: target.rowSeasonId ?? null, current });
  }

  // One statement per kind of write, whatever the number of dates (#798). Omitted columns keep their value.
  const existing = reviewedRows.flatMap(({ current }) => current ?? []);
  if (existing.length) {
    const result = await tx.update(availability).set({
      capacityMl: input.capacityMl,
      ...(input.manualSoldOut !== undefined && {
        manualSoldOut: input.manualSoldOut,
        manualSoldOutReason: soldOutReason,
        acceptsOrders: !input.manualSoldOut,
        closedByProductWindow: false,
      }),
      version: sql`${availability.version} + 1`,
      updatedAt: now,
    }).where(and(
      eq(availability.shopId, SHOP_ID),
      sql`(${availability.id}, ${availability.version}) in (values ${sql.join(existing.map((row) => sql`(${row.id}, ${row.version})`), sql`, `)})`,
    )).run();
    if (result.rowsAffected !== existing.length) throw new DomainError("STALE_VERSION", "Availability changed while saving the plan", 409);
  }
  const created = reviewedRows.filter(({ current }) => !current).map(({ businessDate, seasonId }) => ({
    id: `${SHOP_ID}:${input.productId}:${seasonId ?? "legacy"}:${businessDate}`,
    shopId: SHOP_ID, productId: input.productId, seasonId, businessDate, capacityMl: input.capacityMl, reservedMl: 0,
    acceptsOrders: input.manualSoldOut !== true, manualSoldOut: input.manualSoldOut ?? false, manualSoldOutReason: soldOutReason, version: 1, updatedAt: now,
  }));
  if (created.length) await tx.insert(availability).values(created);
  const touched = new Set([...existing, ...created].map((row) => row.id));
  await tx.insert(auditEntries).values({ id: randomUUID(), shopId: SHOP_ID, actor: input.actor ?? "system", action: "availability.planned", entityType: "product", entityId: input.productId, detailsJson: JSON.stringify({ frequency: input.frequency, dates, capacityMl: input.capacityMl, manualSoldOut: input.manualSoldOut }), createdAt: now });
  const rows = await tx.select().from(availability).where(and(eq(availability.shopId, SHOP_ID), eq(availability.productId, input.productId), input.seasonId ? eq(availability.seasonId, input.seasonId) : undefined));
  return rows.filter((row) => touched.has(row.id));
}

export async function planAvailability(database: Database, input: AvailabilityPlanInput) {
  const prepared = prepareAvailabilityPlan(input);
  return database.transaction((tx) => planAvailabilityInTransaction(tx, prepared));
}

export async function planAvailabilityBatch(
  database: Database,
  input: { plans: AvailabilityPlanInput[]; actor?: string },
) {
  if (!input.plans.length) throw new DomainError("VALIDATION_ERROR", "At least one availability plan is required", 422);
  if (input.plans.length > AVAILABILITY_PLAN_LIMITS.maxPlans) {
    throw new DomainError("VALIDATION_ERROR", `A batch can include at most ${AVAILABILITY_PLAN_LIMITS.maxPlans} product plans`, 422);
  }
  if (input.plans.reduce((sum, plan) => sum + plan.expectedRows.length, 0) > AVAILABILITY_PLAN_LIMITS.maxBatchRows) {
    throw new DomainError("VALIDATION_ERROR", `A batch can include at most ${AVAILABILITY_PLAN_LIMITS.maxBatchRows} reviewed rows`, 422);
  }
  const productIds = new Set<string>();
  for (const plan of input.plans) {
    if (productIds.has(plan.productId)) {
      throw new DomainError("VALIDATION_ERROR", "Each product can appear at most once in an availability plan batch", 422);
    }
    productIds.add(plan.productId);
  }
  const preparedPlans = input.plans.map((plan) => prepareAvailabilityPlan({ ...plan, actor: plan.actor ?? input.actor }));
  if (preparedPlans.reduce((sum, plan) => sum + plan.dates.length, 0) > AVAILABILITY_PLAN_LIMITS.maxBatchRows) {
    throw new DomainError("VALIDATION_ERROR", `A batch can include at most ${AVAILABILITY_PLAN_LIMITS.maxBatchRows} planned rows`, 422);
  }
  return database.transaction(async (tx) => {
    const results: Array<{ productId: string; rows: typeof availability.$inferSelect[] }> = [];
    for (const prepared of preparedPlans) {
      const rows = await planAvailabilityInTransaction(tx, prepared);
      results.push({ productId: prepared.input.productId, rows });
    }
    return results;
  });
}
