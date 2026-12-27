import type { HarvestSale, SaleGap } from "@/domain/harvest-sale-state";
import { addCalendarDays, addCalendarYears, isSupportedCalendarDate } from "@/lib/calendar-date";
import { bilingualName, formatDateRange, formatLitres, formatStorefrontDate } from "@/lib/format";
import { adminRequest, AdminRequestError } from "../shared/admin-response";

export { bilingualName };

export type SeasonStatus = "UPCOMING" | "ACTIVE" | "PAUSED" | "COMPLETED";

export type SharedSeason = {
  id: string;
  nameFi: string;
  nameEn: string;
  startDate: string;
  endDate: string;
  status: SeasonStatus;
  notes: string | null;
  version: number;
  archivedAt: string | null;
  /** Why it is paused now; not in the season list. */
  pauseReason?: string | null;
};

/** A season as a filter choice. */
export type SeasonOption = Pick<SharedSeason, "id" | "nameFi" | "nameEn" | "startDate" | "endDate">;

/** `activeCount` and `pausedCount` follow the state each product behaves with; `progress` is null when the viewer may not read orders. */
export type SeasonListItem = SharedSeason & { productCount: number; activeCount: number; pausedCount: number; progress: { targetCount: number; targetVolumeMl: number; fulfilledTowardsTargetMl: number } | null };

export type SeasonAssignment = {
  id: string;
  productId: string;
  product: { id: string; nameFi: string; nameEn: string } | null;
  startDate: string;
  endDate: string;
  status: SeasonStatus;
  effectiveStatus: SeasonStatus | "ARCHIVED" | "NO_SEASON";
  /** Whether customers can order it now, and every step still missing. */
  sale: HarvestSale;
  targetVolumeMl: number | null;
  notes: string | null;
  version: number;
  archivedAt: string | null;
  /** Why the harvest itself is paused now. */
  pauseReason?: string | null;
  /** Season detail only. */
  plannedVolumeMl?: number;
  lastPlannedDate?: string | null;
  reservedVolumeMl?: number;
  /** Season detail only; null when the viewer may not read orders. */
  orderMetrics?: OrderMetrics | null;
  /** Null when the viewer can neither change seasons nor read orders. */
  usage: { hasUnfinishedOrders: boolean; hasSales: boolean; hasOrders: boolean; /** Null when the viewer may not read orders. */ orderCount: number | null; plannedDays: number } | null;
};

type OrderMetrics = { orderCount: number; orderedVolumeMl: number; fulfilledVolumeMl: number };
export type SeasonTotals = {
  harvestCount: number;
  targetCount: number;
  targetVolumeMl: number;
  reservedVolumeMl: number;
  orderMetrics: (OrderMetrics & { fulfilledTowardsTargetMl: number }) | null;
};
export type SeasonDetail = { season: SharedSeason; totals: SeasonTotals; assignments: SeasonAssignment[] };
export type SeasonAction = "ACTIVE" | "PAUSED" | "COMPLETED" | "ARCHIVE" | "DELETE";

export const SEASON_STATUS_LABELS: Record<SeasonAssignment["effectiveStatus"], string> = {
  UPCOMING: "Upcoming", ACTIVE: "Active", PAUSED: "Paused", COMPLETED: "Completed", ARCHIVED: "Archived", NO_SEASON: "No season",
};

/** The badge of a season. One past its last day says so until staff complete it (#828). */
export function seasonBadge(season: SharedSeason, today: string) {
  if (season.archivedAt) return { status: "ARCHIVED", label: "Archived" };
  return hasEnded(season, today) ? { status: "ENDED", label: `Ended ${formatStorefrontDate(season.endDate, "en")}` } : { status: season.status, label: SEASON_STATUS_LABELS[season.status] };
}

/** Its last day has passed and nobody has completed it. */
export const hasEnded = (season: SharedSeason, today: string) => !season.archivedAt && season.status !== "COMPLETED" && season.endDate < today;

export const SALE_STATE_LABELS: Record<HarvestSale["state"], string> = {
  ON_SALE: "On sale", ENDED: "Ended", COMPLETED: "Completed", ARCHIVED: "Archived",
  NO_SEASON: "Not in a season", SEASON_NOT_STARTED: "Not started", HARVEST_NOT_STARTED: "Not started",
  SEASON_PAUSED: "Paused with the season", HARVEST_PAUSED: "Paused (this product only)",
  NO_CAPACITY: "No capacity planned", NO_OPEN_DAY: "Fully booked or closed",
  PRODUCT_INACTIVE: "Product inactive", NO_PACKAGE: "No active package", SHOP_PAUSED: "Shop closed for orders",
};

/** Each missing step, worded to follow "is not on sale yet:". */
export const SALE_GAP_REASONS: Record<SaleGap, string> = {
  NO_SEASON: "its harvest is not in a season", SEASON_NOT_STARTED: "the season is not active", SEASON_PAUSED: "the season is paused",
  HARVEST_NOT_STARTED: "its harvest is not active", HARVEST_PAUSED: "its harvest is paused",
  NO_CAPACITY: "no capacity planned", NO_OPEN_DAY: "every planned day is full or closed",
  PRODUCT_INACTIVE: "the product is inactive", NO_PACKAGE: "it has no active package", SHOP_PAUSED: "the shop is closed for all orders",
};

/** What to add to a success message while a product still cannot be ordered; empty when it can, or is over. */
export const stillMissing = (name: string, { missing }: HarvestSale) => missing.length ? ` ${name} is not on sale yet: ${missing.map((gap) => SALE_GAP_REASONS[gap]).join(", ")}.` : "";

export const productName = (assignment: SeasonAssignment) => assignment.product ? bilingualName(assignment.product) : "Unknown product";
export const formatRange = (range: { startDate: string; endDate: string }) => formatDateRange(range, "en");

/** Seasons can share a name, so a filter choice also shows the dates. */
export const seasonOptionLabel = (season: SeasonOption) => `${bilingualName(season)} · ${formatRange(season)}`;
export const litres = (volumeMl: number) => `${formatLitres(volumeMl, "en")} L`;

/** Fulfilled litres against a target, as "70% of 10 L"; rounded down, so 100% always means the target is met. */
export function targetProgress(fulfilledMl: number, targetMl: number | null) {
  if (targetMl === null) return "No target";
  return targetMl > 0 ? `${Math.floor((fulfilledMl * 100) / targetMl)}% of ${litres(targetMl)}` : `Target ${litres(targetMl)}`;
}

export const nextYear = (date: string) => addCalendarYears(date, 1);

type DateRange = { startDate: string; endDate: string };

/** The harvests new season dates would leave out. Archived ones cannot move, so the server refuses those dates itself. */
export function leftOutHarvests(range: DateRange, harvests: SeasonAssignment[]) {
  if (!isSupportedCalendarDate(range.startDate) || !isSupportedCalendarDate(range.endDate) || range.startDate > range.endDate) return [];
  return harvests.filter((harvest) => !harvest.archivedAt && (harvest.startDate < range.startDate || harvest.endDate > range.endDate));
}

/** A harvest moved by as many days as its season's first day, then cut to fit the season. */
export function suggestHarvestDates(from: DateRange, to: DateRange, harvest: DateRange): DateRange {
  const days = Math.round((Date.parse(to.startDate) - Date.parse(from.startDate)) / 86_400_000);
  const moved = { startDate: addCalendarDays(harvest.startDate, days), endDate: addCalendarDays(harvest.endDate, days) };
  const startDate = moved.startDate < to.startDate ? to.startDate : moved.startDate;
  const endDate = moved.endDate > to.endDate ? to.endDate : moved.endDate;
  return startDate <= endDate ? { startDate, endDate } : { startDate: to.startDate, endDate: to.endDate };
}

export type SeasonBlocker = { assignment: SeasonAssignment; reason: string };

/**
 * The products that stop a season-wide action, as the server will judge it: completing and archiving need every
 * order finished, archiving also needs every harvest completed or archived, deleting needs no products at all.
 */
export function seasonBlockers(action: SeasonAction, assignments: SeasonAssignment[]): SeasonBlocker[] {
  return assignments.flatMap((assignment) => {
    if (action === "DELETE") return [{ assignment, reason: "Still in this season" }];
    if (action !== "COMPLETED" && action !== "ARCHIVE") return [];
    const reasons = [
      ...(assignment.usage?.hasUnfinishedOrders ? ["Has unfinished orders"] : []),
      ...(action === "ARCHIVE" && !assignment.archivedAt && assignment.status !== "COMPLETED" ? [`Harvest is ${SEASON_STATUS_LABELS[assignment.status].toLowerCase()}, not completed`] : []),
    ];
    return reasons.length ? [{ assignment, reason: reasons.join(". ") }] : [];
  });
}

/** Before the cutover a harvest change re-syncs its product's sale dates and closes days outside them. */
export const SALE_DATES_WARNING = "Until seasons control sales, this can change the dates a product sells on and close days outside them.";

/** Puts the products a refused season command is about (`detail.productId(s)`) in front of the server's reason. */
export function nameProducts(error: unknown, assignments: SeasonAssignment[]) {
  if (!(error instanceof AdminRequestError) || typeof error.detail !== "object" || error.detail === null) return error;
  const { productIds, productId } = error.detail as { productIds?: string[]; productId?: string };
  const ids = productIds ?? (productId ? [productId] : []);
  const names = assignments.filter((assignment) => ids.includes(assignment.productId)).map(productName);
  return names.length ? new AdminRequestError(`${names.join(", ")}: ${error.message}`, error.status, error.code, error.correlationId, error.fieldErrors, { productNames: names.join(", ") }) : error;
}

/** A refused season edit about a harvest the form did not show means the form is out of date: report it as stale, so staff can load the latest version. */
export function asStaleSeasonForm(error: unknown, shown: SeasonAssignment[], sentIds: string[]) {
  if (!(error instanceof AdminRequestError)) return error;
  const { assignmentIds = [] } = (error.detail ?? {}) as { assignmentIds?: string[] };
  const unknown = error.code === "SEASON_WINDOW_CONFLICT" && assignmentIds.some((id) => !sentIds.includes(id) && !shown.find((harvest) => harvest.id === id)?.archivedAt);
  return unknown ? new AdminRequestError(error.message, error.status, "STALE_VERSION", error.correlationId) : error;
}

/** Why one product cannot leave the season for good; empty when nothing uses its harvest. */
export function removalBlockers({ usage }: Pick<SeasonAssignment, "usage">) {
  if (!usage) return [];
  const { hasOrders, orderCount, plannedDays } = usage;
  return [
    ...(hasOrders ? [orderCount === null ? "orders" : `${orderCount} ${orderCount === 1 ? "order" : "orders"}`] : []),
    ...(plannedDays > 0 ? [`${plannedDays} ${plannedDays === 1 ? "day" : "days"} with planned or reserved litres`] : []),
  ];
}

export function availabilityHref(assignment: Pick<SeasonAssignment, "id" | "productId" | "startDate" | "endDate">, seasonId: string, options: { today: string; enforced: boolean }) {
  const startDate = options.today >= assignment.startDate && options.today <= assignment.endDate ? options.today : assignment.startDate;
  // The calendar filters by shared season after the cutover, and by the product's own harvest before it.
  const params = new URLSearchParams({ view: "WEEK", productId: assignment.productId, startDate });
  params.set(options.enforced ? "sharedSeasonId" : "seasonId", options.enforced ? seasonId : assignment.id);
  return `/admin/availability?${params}`;
}

/** The orders that count towards one product's harvest in a season, archived ones included as the totals do. */
export function ordersHref(assignment: SeasonAssignment, seasonId: string) {
  return `/admin/orders?${new URLSearchParams({ view: "ALL", sharedSeasonId: seasonId, productId: assignment.productId, archive: "ALL" })}`;
}

const base = "/api/admin/seasons";

export function sendSeasonCommand<T = unknown>(path: string, method: "POST" | "PATCH" | "DELETE", body?: object) {
  return adminRequest<T>(`${base}${path}`, { method, headers: { "content-type": "application/json" }, body: body && JSON.stringify(body) }, "The season could not be saved");
}
