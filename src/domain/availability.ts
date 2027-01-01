import { randomUUID } from "node:crypto";
import { and, asc, eq, gt, gte, inArray, isNull, lte, or, sql } from "drizzle-orm";
import type { Database } from "@/db/client";
import { auditEntries, availability, harvestSeasons, mediaAttachments, mediaAssets, packages, products, seasons, shops } from "@/db/schema";
import { DomainError } from "./errors";
import { isHiddenOffSeason } from "./product-sales";
import { noteFreedLitres } from "./waiting-list";
import { env } from "@/lib/env";
import { formatStorefrontDate, todayInTimezone } from "@/lib/format";
import { isSupportedCalendarDate, isSupportedCalendarDateRange } from "@/lib/calendar-date";
import {
  classifyPlanningAssignment,
  customerSaleRow,
  effectiveAssignmentStatus,
  matchAssignmentsForDate,
  newDayWindow,
  planningBlockedError,
  requirePlanningAssignment,
  resolveSeasonForAvailabilityFromRows,
  selectSaleRow,
  type EffectiveAssignmentStatus,
  type PlanDateBlock,
  rowMask,
  salePause,
  isNextHarvestPaused, storefrontSaleWindow,
} from "./availability-resolver";
import { AVAILABILITY_PLAN_LIMITS } from "./availability-plan-limits";
export { AVAILABILITY_PLAN_LIMITS } from "./availability-plan-limits";

type PlanFrequency = "DAY" | "WEEK" | "CUSTOM";
/** Litres for single days of a plan that differ from the plan's own capacity. */
type AvailabilityCapacityOverride = { date: string; capacityMl: number };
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
  nameEn: string;
  startDate: string;
  endDate: string;
  effectiveStatus: EffectiveAssignmentStatus;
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
  /** Only planning before the cutover needs it. */
  product: { availableFrom: string; availableThrough: string } | undefined,
  dates: string[],
): Promise<PlanTarget[]> {
  const { SHOP_ID, SHARED_SEASONS_ENFORCED } = env();
  if (!SHARED_SEASONS_ENFORCED) {
    if (input.sharedSeasonId) throw new DomainError("VALIDATION_ERROR", "Planning by shared season starts at the shared-seasons cutover", 422);
    if (input.seasonId) {
      const season = await database.query.harvestSeasons.findFirst({ where: and(eq(harvestSeasons.id, input.seasonId), eq(harvestSeasons.productId, input.productId), eq(harvestSeasons.shopId, SHOP_ID)) });
      if (!season) throw new DomainError("NOT_FOUND", "Harvest season not found for product", 404);
    }
    if (!product || dates.some((date) => date < product.availableFrom || date > product.availableThrough)) {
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
      nameEn: window.nameEn,
      startDate: window.startDate,
      endDate: window.endDate,
      effectiveStatus: effectiveAssignmentStatus(window, parent),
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
    const next = addDaysWithinSupportedRange(cursor, input.frequency === "DAY" ? 1 : 7);
    if (!next || next <= cursor || next > input.endDate) break;
    cursor = next;
  }
  return dates;
}

/** The capacity each planned day gets: its own from `capacityOverrides`, else the plan's. */
function planCapacity(input: { capacityMl: number; capacityOverrides?: AvailabilityCapacityOverride[] }, dates: string[]) {
  const overrides = new Map(input.capacityOverrides?.map(({ date, capacityMl }) => [date, capacityMl]));
  if ([input.capacityMl, ...overrides.values()].some((capacityMl) => !Number.isSafeInteger(capacityMl) || capacityMl < 0)) {
    throw new DomainError("VALIDATION_ERROR", "Capacity must be non-negative millilitres", 422);
  }
  if (overrides.size !== (input.capacityOverrides?.length ?? 0) || [...overrides.keys()].some((date) => !dates.includes(date))) {
    throw new DomainError("VALIDATION_ERROR", "Each day with its own capacity must be a planned day and appear once", 422);
  }
  return (date: string) => overrides.get(date) ?? input.capacityMl;
}

/** What How it works, About us, Reviews, Become a picker, the privacy notice and Cookies show of the shop. Read also while the web shop is paused: `active` only stops web orders (#1158). */
export async function getStorefrontShop(database: Database) {
  return database.query.shops.findFirst({
    where: eq(shops.id, env().SHOP_ID),
    columns: { active: true, businessName: true, businessId: true, contactPhone: true, contactEmail: true, logoUrl: true, storefrontLook: true, storefrontTheme: true, reviewsVisible: true, howItWorksVisible: true, aboutUsVisible: true, pickersVisible: true, orderPageVisible: true, visitCountingEnabled: true, chatEnabled: true, chatStaffEnabled: true, chatOrdersEnabled: true, pickerCleanFi: true, pickerCleanEn: true, pickerNeedsCleaningFi: true, pickerNeedsCleaningEn: true, timezone: true, country: true },
  });
}

/** Also while the web shop is paused, so the pages can say so (#917); null only when the shop does not exist. */
export async function getPublicCatalog(database: Pick<Database, "select" | "query">) {
  const { SHOP_ID, SHARED_SEASONS_ENFORCED } = env();
  const shop = await database.query.shops.findFirst({
    where: eq(shops.id, SHOP_ID),
  });
  if (!shop) return null;
  const today = todayInTimezone(shop.timezone);
  const listedRows = await database
    .select({ product: products, package: packages, availability })
    .from(products)
    .innerJoin(
      packages,
      and(eq(packages.productId, products.id), eq(packages.shopId, products.shopId)),
    )
    .leftJoin(availability, and(
      eq(availability.productId, products.id),
      eq(availability.shopId, products.shopId),
      gte(availability.businessDate, today),
      // Part of the join, so a product whose sale dates ended stays listed without dates (#744). After the cutover
      // the harvest windows decide which dates sell, not the product's single window (#483).
      SHARED_SEASONS_ENFORCED ? undefined : and(lte(products.availableFrom, availability.businessDate), gte(products.availableThrough, availability.businessDate)),
    ))
    .where(
      and(
        eq(products.shopId, SHOP_ID),
        eq(products.active, true),
        eq(packages.active, true),
        or(eq(products.showOnHomepage, true), eq(products.showOnReserve, true)),
      ),
    )
    .orderBy(asc(products.sortOrder), asc(products.nameFi), asc(availability.businessDate));
  const harvestWindows = await database
    .select()
    .from(harvestSeasons)
    .where(eq(harvestSeasons.shopId, SHOP_ID));
  const parentSeasons = new Map((await database.select({ id: seasons.id, status: seasons.status, endDate: seasons.endDate, archivedAt: seasons.archivedAt }).from(seasons).where(eq(seasons.shopId, SHOP_ID))).map((parent) => [parent.id, parent]));
  const seasonsByProduct = new Map<string, typeof harvestWindows>();
  for (const season of harvestWindows) {
    seasonsByProduct.set(season.productId, [...(seasonsByProduct.get(season.productId) ?? []), season]);
  }
  const rows = listedRows.filter(({ product }) => !isHiddenOffSeason(product, (seasonsByProduct.get(product.id) ?? []).map((harvest) => ({ harvest, parent: harvest.sharedSeasonId ? parentSeasons.get(harvest.sharedSeasonId) : null })), today));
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
    // Customers see only dates they can order now (#483, #757).
    const selected = selectSaleRow([...group.rows.values()], seasonsByProduct.get(group.productId) ?? [], parentSeasons, group, SHARED_SEASONS_ENFORCED);
    if (selected) selectedAvailabilityIds.set(key, selected.id);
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
  const media = await database.select({ attachment: mediaAttachments, asset: mediaAssets }).from(mediaAttachments).innerJoin(mediaAssets, and(eq(mediaAssets.id, mediaAttachments.assetId), eq(mediaAssets.shopId, mediaAttachments.shopId))).where(and(eq(mediaAttachments.shopId, SHOP_ID), eq(mediaAssets.active, true))).orderBy(asc(mediaAttachments.sortOrder));
  const saleWindows = SHARED_SEASONS_ENFORCED
    ? Object.fromEntries([...new Set(rows.map((row) => row.product.id))].map((productId) => [productId, storefrontSaleWindow(seasonsByProduct.get(productId) ?? [], parentSeasons, today)]))
    : null;
  const pausedProducts = new Set([...seasonsByProduct].filter(([, harvests]) => isNextHarvestPaused(harvests, parentSeasons, today)).map(([productId]) => productId));
  // The last harvest of every listed product has ended, also of those hidden now, and no season goes on or is planned,
  // not even one that has no berries yet. Staff set it with dates and statuses: a new year changes nothing.
  const seasonAhead = [...parentSeasons.values()].some((season) => !season.archivedAt && season.status !== "COMPLETED" && season.endDate >= today);
  const listed = [...new Map(listedRows.map((row) => [row.product.id, row.product])).values()];
  const seasonOver = !seasonAhead && (SHARED_SEASONS_ENFORCED
    ? !!storefrontSaleWindow(listed.flatMap((product) => seasonsByProduct.get(product.id) ?? []), parentSeasons, today)?.ended
    : listed.length > 0 && listed.every((product) => product.availableThrough < today));
  const newDayWindows = Object.fromEntries(shop.active && shop.waitingListVisible && !seasonOver
    ? listed.flatMap((product) => {
        const window = product.showOnReserve && !pausedProducts.has(product.id) && newDayWindow(product, seasonsByProduct.get(product.id) ?? [], parentSeasons, today, SHARED_SEASONS_ENFORCED);
        return window ? [[product.id, window] as const] : [];
      })
    : []);
  return { shop, today, seasonOver, rows: adjustedPublicRows, saleWindows, pausedProducts, newDayWindows, media: media.map((row) => ({ ...row.asset, productId: row.attachment.productId, sortOrder: row.attachment.sortOrder, isPrimary: row.attachment.isPrimary })) };
}

/** Every product's daily rows and harvests, for the availability page. It holds no orders: their litres are in `reservedMl` (#604 C3). */
export async function getAvailabilityWorkspace(database: Database, { startDate, days = 7 }: { startDate?: string; days?: number } = {}) {
  const invalid = () => new DomainError("VALIDATION_ERROR", "Availability date range is invalid", 422);
  if (!Number.isSafeInteger(days) || days < 1 || days > 60) throw invalid();

  const { SHOP_ID, SHARED_SEASONS_ENFORCED } = env();
  const shop = await database.query.shops.findFirst({ where: eq(shops.id, SHOP_ID) });
  if (!shop) throw new DomainError("NOT_FOUND", "Shop not found", 404);
  const today = todayInTimezone(shop.timezone);
  const start = startDate ?? today;
  if (!isSupportedCalendarDateRange(start, days)) throw invalid();
  const endDate = addDaysWithinSupportedRange(start, days - 1) ?? start;

  const [productRows, harvestRows, seasonRows, availabilityRows] = await Promise.all([
    database.select().from(products).where(eq(products.shopId, SHOP_ID)),
    database.select().from(harvestSeasons).where(eq(harvestSeasons.shopId, SHOP_ID)),
    database.select().from(seasons).where(eq(seasons.shopId, SHOP_ID)),
    database.select().from(availability).where(and(eq(availability.shopId, SHOP_ID), gte(availability.businessDate, start), lte(availability.businessDate, endDate))),
  ]);
  const seasonById = new Map(seasonRows.map((season) => [season.id, season]));
  const productById = new Map(productRows.map((product) => [product.id, product]));

  return {
    startDate: start,
    endDate,
    today,
    rows: availabilityRows.map((row) => ({
      availability: row,
      mask: rowMask(row, harvestRows),
      /** Whether customers can order from the row while it is open and has litres (#1238). */
      sells: customerSaleRow(productById.get(row.productId)!, [row], harvestRows, seasonById, row.businessDate, SHARED_SEASONS_ENFORCED) !== undefined,
    })),
    products: productRows
      .filter((product) => product.active || availabilityRows.some((row) => row.productId === product.id))
      .map((product) => ({
        id: product.id,
        nameFi: product.nameFi,
        nameEn: product.nameEn,
        active: product.active,
        availableFrom: product.availableFrom,
        availableThrough: product.availableThrough,
        seasons: harvestRows
          .filter((harvest) => harvest.productId === product.id)
          .map((harvest) => {
            const season = harvest.sharedSeasonId ? seasonById.get(harvest.sharedSeasonId) : undefined;
            /** `pause` also tells of one that `effectiveStatus` hides, such as in a harvest archived while paused (#1238). */
            return { ...harvest, effectiveStatus: effectiveAssignmentStatus(harvest, season), pause: salePause(harvest, season) };
          }),
      })),
    sharedSeasonsEnforced: SHARED_SEASONS_ENFORCED,
  };
}

export type AvailabilityWorkspace = Awaited<ReturnType<typeof getAvailabilityWorkspace>>;

export type AvailabilityUpdateCommand = { expectedVersion: number } & (
  | { operation: "CAPACITY"; capacityMl: number; source?: "MANUAL_EDIT" | "QUICK_ADJUST" }
  | { operation: "SOLD_OUT"; manualSoldOut: boolean; soldOutReason?: string }
  | { operation: "CUTOFF"; cutoffOverride: "OPEN" | "CLOSED" | null }
);

async function loadDayForEdit(reader: AvailabilityDatabase, input: { id: string; expectedVersion: number }) {
  const [current] = await reader
    .select({ availability, product: products, shop: shops })
    .from(availability)
    .innerJoin(products, and(eq(products.id, availability.productId), eq(products.shopId, availability.shopId)))
    .innerJoin(shops, eq(shops.id, availability.shopId))
    .where(and(eq(availability.id, input.id), eq(availability.shopId, env().SHOP_ID)))
    .limit(1);
  if (!current) throw new DomainError("NOT_FOUND", "Availability not found", 404);
  if (current.availability.version !== input.expectedVersion) throw new DomainError("STALE_VERSION", "Availability changed", 409);
  return current;
}

/** Whether staff may change this day at all; the preview and the save share it (#758). */
async function assertDayEditable(reader: AvailabilityDatabase, { availability: day, product, shop }: Awaited<ReturnType<typeof loadDayForEdit>>) {
  if (day.businessDate < todayInTimezone(shop.timezone)) {
    throw new DomainError("HISTORICAL_DATE", "Historical availability cannot be edited", 409);
  }
  // After the cutover a window's own row follows its window (completed or archived ones are read-only);
  // legacy rows with no window keep the product-window check so staff can still close or trim them.
  if (env().SHARED_SEASONS_ENFORCED && day.seasonId) {
    await requirePlanningAssignment(reader, { shopId: day.shopId, productId: day.productId, assignmentId: day.seasonId, businessDate: day.businessDate });
  } else if (day.businessDate < product.availableFrom || day.businessDate > product.availableThrough) {
    throw new DomainError("OUTSIDE_PRODUCT_WINDOW", "Date is outside the product window", 409);
  }
}

function assertDayCapacity(reservedMl: number, capacityMl: number, reopens: boolean) {
  if (capacityMl < reservedMl) throw new DomainError("BELOW_RESERVED", "Capacity cannot be below reserved volume", 409);
  if (reopens && capacityMl <= reservedMl) throw new DomainError("BELOW_RESERVED", "Increase capacity before reopening this date", 409);
}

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
    const current = await loadDayForEdit(tx, input);
    await assertDayEditable(tx, current);
    const next = {
      capacityMl: input.operation === "CAPACITY" ? input.capacityMl : current.availability.capacityMl,
      manualSoldOut: input.operation === "SOLD_OUT" ? input.manualSoldOut : current.availability.manualSoldOut,
      manualSoldOutReason: input.operation === "SOLD_OUT" ? (input.manualSoldOut ? input.soldOutReason!.trim() : null) : current.availability.manualSoldOutReason,
      acceptsOrders: input.operation === "SOLD_OUT" ? !input.manualSoldOut : current.availability.acceptsOrders,
      cutoffOverride: input.operation === "CUTOFF" ? input.cutoffOverride : current.availability.cutoffOverride,
      // An explicit staff sold-out command takes ownership of the closure (#492).
      closedByProductWindow: input.operation === "SOLD_OUT" ? false : current.availability.closedByProductWindow,
    };
    assertDayCapacity(current.availability.reservedMl, next.capacityMl, input.operation === "SOLD_OUT" && !input.manualSoldOut);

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
    await noteFreedLitres(tx, SHOP_ID, [{ productId: current.availability.productId, dates: [current.availability.businessDate] }]);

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
export async function listLegacyReservations(database: AvailabilityDatabase, { productId, startDate, endDate }: { /** Every product when left out. */ productId?: string; startDate: string; endDate: string }) {
  const rows = await database.select({ productId: availability.productId, date: availability.businessDate, capacityMl: availability.capacityMl, reservedMl: availability.reservedMl }).from(availability).where(and(
    eq(availability.shopId, env().SHOP_ID),
    productId ? eq(availability.productId, productId) : undefined,
    isNull(availability.seasonId),
    gt(availability.reservedMl, 0),
    gte(availability.businessDate, startDate),
    lte(availability.businessDate, endDate),
  )).orderBy(asc(availability.businessDate));
  return rows.map((row) => ({ ...row, remainingMl: Math.max(0, row.capacityMl - row.reservedMl) }));
}

/** Read-only. `blocker` is the refusal the save would give for the same day and versions; the save checks again (#758). */
export async function previewAvailabilityUpdate(database: Database, input: { id: string; expectedVersion: number; capacityMl: number; manualSoldOut: boolean; acceptsOrders?: boolean }) {
  const current = await loadDayForEdit(database, input);
  const row = current.availability;
  if (!Number.isInteger(input.capacityMl) || input.capacityMl < 0) throw new DomainError("VALIDATION_ERROR", "Capacity must be non-negative millilitres", 422);
  // Only a closed day reopens; a day already open may go down to its reserved litres, as in the save.
  const reopensOrders = !input.manualSoldOut && input.acceptsOrders !== false && (row.manualSoldOut || (input.acceptsOrders === true && !row.acceptsOrders));
  let blocker: Pick<DomainError, "code" | "message" | "detail"> | null = null;
  try {
    await assertDayEditable(database, current);
    assertDayCapacity(row.reservedMl, input.capacityMl, reopensOrders);
  } catch (error) {
    if (!(error instanceof DomainError)) throw error;
    blocker = { code: error.code, message: error.message, detail: error.detail };
  }
  return {
    id: row.id,
    expectedVersion: row.version,
    current: { capacityMl: row.capacityMl, reservedMl: row.reservedMl, acceptsOrders: row.acceptsOrders, manualSoldOut: row.manualSoldOut },
    next: { capacityMl: input.capacityMl, acceptsOrders: input.acceptsOrders ?? row.acceptsOrders, manualSoldOut: input.manualSoldOut },
    impact: { capacityDeltaMl: input.capacityMl - row.capacityMl, reservedMl: row.reservedMl, closesOrders: input.acceptsOrders === false || input.manualSoldOut, reopensOrders, canApply: !blocker, blocker },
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
    capacityOverrides?: AvailabilityCapacityOverride[];
    manualSoldOut?: boolean;
  },
) {
  const { SHOP_ID } = env();
  const dates = planDates(input);
  const capacityOn = planCapacity(input, dates);
  const [product, shop] = await Promise.all([
    database.query.products.findFirst({ where: and(eq(products.id, input.productId), eq(products.shopId, SHOP_ID)) }),
    database.query.shops.findFirst({ where: eq(shops.id, SHOP_ID) }),
  ]);
  if (!product || !shop) throw new DomainError("NOT_FOUND", "Product not found", 404);
  const today = todayInTimezone(shop.timezone);
  if (dates.some((date) => date < today)) throw new DomainError("HISTORICAL_DATE", "Historical availability cannot be edited", 409);
  const targets = await resolvePlanTargets(database, input, product, dates);
  // `dates` are in order.
  const legacyReservations = new Map((await listLegacyReservations(database, { productId: input.productId, startDate: dates[0], endDate: dates[dates.length - 1] }))
    .map(({ date, capacityMl, reservedMl, remainingMl }) => [date, { capacityMl, reservedMl, remainingMl }]));
  const rowOf = await loadPlanRows(database, input.productId, dates);
  const entries = [];
  const assignments = new Map<string, PlanAssignment>();
  for (const target of targets) {
    const current = rowOf(target);
    const nextCapacityMl = capacityOn(target.date);
    if (target.assignment) assignments.set(target.assignment.id, target.assignment);
    entries.push({
      date: target.date,
      operation: current ? "OVERWRITE" as const : "CREATE" as const,
      availabilityId: current?.id ?? null,
      currentCapacityMl: current?.capacityMl ?? null,
      reservedMl: current?.reservedMl ?? 0,
      // Only for a harvest's row that can be planned: a plan that writes the legacy row itself already counts these litres in reservedMl.
      legacyReservation: target.rowSeasonId && !target.block ? legacyReservations.get(target.date) ?? null : null,
      nextCapacityMl,
      version: current?.version ?? null,
      assignmentId: target.assignment?.id ?? null,
      assignmentVersion: target.assignment?.version ?? null,
      seasonVersion: target.assignment?.seasonVersion ?? null,
      block: target.block,
      canApply: !target.block && (input.manualSoldOut === false
        ? nextCapacityMl > (current?.reservedMl ?? 0)
        : !current || nextCapacityMl >= current.reservedMl),
    });
  }
  return {
    productId: product.id,
    productName: product.nameFi,
    productNameEn: product.nameEn,
    assignments: [...assignments.values()],
    entries,
    // A blocked date is neither new nor overwritten: nothing can be saved on it (#822).
    summary: {
      creates: entries.filter((entry) => entry.canApply && entry.operation === "CREATE").length,
      overwrites: entries.filter((entry) => entry.canApply && entry.operation === "OVERWRITE").length,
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
  capacityOverrides?: AvailabilityCapacityOverride[];
  manualSoldOut?: boolean;
  expectedRows: AvailabilityPlanExpectation[];
  soldOutReason?: string;
  actor?: string;
};

type AvailabilityTransaction = Parameters<Parameters<Database["transaction"]>[0]>[0];

type PreparedAvailabilityPlan = {
  input: Omit<AvailabilityPlanInput, "expectedRows">;
  dates: string[];
  capacityOn: (date: string) => number;
  /** Null when nobody reviewed the days, because the transaction that writes them made their harvest. */
  expectedRows: Map<string, AvailabilityPlanExpectation> | null;
  soldOutReason: string | null;
};

export function prepareAvailabilityPlan({ expectedRows: reviewed, ...input }: Omit<AvailabilityPlanInput, "expectedRows"> & { expectedRows: AvailabilityPlanExpectation[] | null }): PreparedAvailabilityPlan {
  if (input.manualSoldOut && (!input.soldOutReason || input.soldOutReason.trim().length < 2)) {
    throw new DomainError("VALIDATION_ERROR", "Sold-out reason is required", 422);
  }
  if (reviewed && reviewed.length > AVAILABILITY_PLAN_LIMITS.maxDatesPerPlan) {
    throw new DomainError("VALIDATION_ERROR", `A plan can include at most ${AVAILABILITY_PLAN_LIMITS.maxDatesPerPlan} reviewed rows`, 422);
  }
  const dates = planDates(input);
  const capacityOn = planCapacity(input, dates);
  const expectedRows = reviewed && new Map(reviewed.map((entry) => [entry.date, entry]));
  if (expectedRows && (
    expectedRows.size !== dates.length ||
    reviewed.length !== dates.length ||
    dates.some((date) => !expectedRows.has(date)) ||
    reviewed.some((entry) =>
      (entry.availabilityId === null) !== (entry.version === null) ||
      (entry.availabilityId !== null && (!entry.availabilityId || !Number.isSafeInteger(entry.version) || entry.version! < 1))
    )
  )) {
    throw new DomainError("VALIDATION_ERROR", "A reviewed row identity and version is required for every planned date", 422);
  }
  return {
    input,
    dates,
    capacityOn,
    expectedRows,
    soldOutReason: input.manualSoldOut ? input.soldOutReason!.trim() : null,
  };
}

/** Writes one plan with every planning rule and its audit entry, and returns the IDs of its days. */
export async function writeAvailabilityPlan(tx: AvailabilityTransaction, prepared: PreparedAvailabilityPlan, { product, today }: { product?: { availableFrom: string; availableThrough: string }; today: string }) {
  const { SHOP_ID } = env();
  const { input, dates, capacityOn, expectedRows, soldOutReason } = prepared;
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
    const expected = expectedRows?.get(businessDate);
    if (expected && ((current?.id ?? null) !== expected.availabilityId || (current?.version ?? null) !== expected.version)) {
      throw new DomainError("STALE_VERSION", `Availability changed for ${formatStorefrontDate(businessDate, "en")}`, 409);
    }
    // The reviewed window and season must be unchanged too: a move, date change, pause or archive since preview fails the whole batch.
    if (expected && env().SHARED_SEASONS_ENFORCED && (
      (expected.assignmentId ?? null) !== (target.assignment?.id ?? null)
      || (expected.assignmentVersion ?? null) !== (target.assignment?.version ?? null)
      || (expected.seasonVersion ?? null) !== (target.assignment?.seasonVersion ?? null)
    )) {
      throw new DomainError("STALE_VERSION", `Harvest window changed for ${formatStorefrontDate(businessDate, "en")}`, 409);
    }
    if (target.block) throw planningBlockedError(businessDate, target.block);
    if (current && capacityOn(businessDate) < current.reservedMl) {
      throw new DomainError("BELOW_RESERVED", `Capacity for ${formatStorefrontDate(businessDate, "en")} cannot be below reserved volume`, 409);
    }
    if (input.manualSoldOut === false && capacityOn(businessDate) <= (current?.reservedMl ?? 0)) {
      throw new DomainError("BELOW_RESERVED", `Increase capacity before reopening ${formatStorefrontDate(businessDate, "en")}`, 409);
    }
    reviewedRows.push({ businessDate, seasonId: target.rowSeasonId ?? null, current });
  }

  // One statement per kind of write, whatever the number of dates (#798). Omitted columns keep their value.
  const existing = reviewedRows.flatMap(({ current }) => current ?? []);
  if (existing.length) {
    const result = await tx.update(availability).set({
      capacityMl: input.capacityOverrides?.length
        ? sql`case ${availability.businessDate} ${sql.join(input.capacityOverrides.map(({ date, capacityMl }) => sql`when ${date} then ${capacityMl}`), sql` `)} else ${input.capacityMl} end`
        : input.capacityMl,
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
    shopId: SHOP_ID, productId: input.productId, seasonId, businessDate, capacityMl: capacityOn(businessDate), reservedMl: 0,
    acceptsOrders: input.manualSoldOut !== true, manualSoldOut: input.manualSoldOut ?? false, manualSoldOutReason: soldOutReason, version: 1, updatedAt: now,
  }));
  if (created.length) await tx.insert(availability).values(created);
  await tx.insert(auditEntries).values({ id: randomUUID(), shopId: SHOP_ID, actor: input.actor ?? "system", action: "availability.planned", entityType: "product", entityId: input.productId, detailsJson: JSON.stringify({ frequency: input.frequency, dates, capacityMl: input.capacityMl, capacityOverrides: input.capacityOverrides, manualSoldOut: input.manualSoldOut }), createdAt: now });
  return new Set([...existing, ...created].map((row) => row.id));
}

async function planAvailabilityInTransaction(tx: AvailabilityTransaction, prepared: PreparedAvailabilityPlan) {
  const { SHOP_ID } = env();
  const { input } = prepared;
  const product = await tx.query.products.findFirst({ where: and(eq(products.id, input.productId), eq(products.shopId, SHOP_ID)) });
  const shop = await tx.query.shops.findFirst({ where: eq(shops.id, SHOP_ID) });
  if (!product || !shop) throw new DomainError("NOT_FOUND", "Product not found", 404);
  const touched = await writeAvailabilityPlan(tx, prepared, { product, today: todayInTimezone(shop.timezone) });
  const rows = await tx.select().from(availability).where(and(eq(availability.shopId, SHOP_ID), eq(availability.productId, input.productId), input.seasonId ? eq(availability.seasonId, input.seasonId) : undefined));
  return rows.filter((row) => touched.has(row.id));
}

export async function planAvailability(database: Database, input: AvailabilityPlanInput) {
  const prepared = prepareAvailabilityPlan(input);
  return database.transaction(async (tx) => {
    const rows = await planAvailabilityInTransaction(tx, prepared);
    await noteFreedLitres(tx, env().SHOP_ID, [{ productId: input.productId, dates: rows.map(({ businessDate }) => businessDate) }]);
    return rows;
  });
}

export async function planAvailabilityBatch(
  database: Database,
  input: { plans: AvailabilityPlanInput[]; actor?: string },
) {
  if (!input.plans.length) throw new DomainError("VALIDATION_ERROR", "At least one availability plan is required", 422);
  if (input.plans.length > AVAILABILITY_PLAN_LIMITS.maxPlans) {
    throw new DomainError("VALIDATION_ERROR", `A batch can include at most ${AVAILABILITY_PLAN_LIMITS.maxPlans} products`, 422);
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
    // One look at the waiting list for the whole batch, which keeps its database calls per product (#842).
    await noteFreedLitres(tx, env().SHOP_ID, results.map(({ productId, rows }) => ({ productId, dates: rows.map(({ businessDate }) => businessDate) })));
    return results;
  });
}
