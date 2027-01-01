import type { HarvestSale, SaleGap } from "@/domain/harvest-sale-state";
import { soldOut } from "@/domain/sale-periods";
import type { products } from "@/db/schema";
import { addCalendarDays, addCalendarYears, isSupportedCalendarDate } from "@/lib/calendar-date";
import { bilingualName, formatDateRange, formatLitres } from "@/lib/format";
import { shortRange } from "../availability/day-model";
import { availabilityUrl } from "../availability/url-state";
import { adminRequest, AdminRequestError } from "../shared/admin-response";
import { conflictOf, conflictText } from "../shared/conflict-text";
import { fitDays, rangeWithYear as seasonDates, type CalendarLimits, type DateRange } from "../ui/calendar-limits";

export { bilingualName, seasonDates, type DateRange };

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
  updatedAt?: string;
  archivedAt: string | null;
  /** Why it is paused now; not in the season list. */
  pauseReason?: string | null;
};

/** A season as a filter choice. */
export type SeasonOption = Pick<SharedSeason, "id" | "nameFi" | "nameEn" | "startDate" | "endDate">;

/** `pausedCount` follows the state each product behaves with; `progress` is null when the viewer may not read orders. */
export type SeasonListItem = SharedSeason & { productCount: number; pausedCount: number; progress: { targetCount: number; targetVolumeMl: number; fulfilledTowardsTargetMl: number } | null };

/** The days another harvest of the same berry holds, and the season it is in. */
export type HeldDays = DateRange & { seasonName: string };

export type SeasonAssignment = {
  id: string;
  productId: string;
  product: { id: string; nameFi: string; nameEn: string; color: typeof products.$inferSelect["color"] } | null;
  startDate: string;
  endDate: string;
  status: SeasonStatus;
  effectiveStatus: SeasonStatus | "ARCHIVED" | "NO_SEASON";
  /** Whether customers can order it now, and every step still missing. */
  sale: HarvestSale;
  /** The runs of its days with litres, where fewer than 7 days without litres do not end one (#1248). */
  salePeriods: DateRange[];
  /** Its days from today on that staff closed. Selling again leaves them closed. */
  closedDays: string[];
  targetVolumeMl: number | null;
  notes: string | null;
  version: number;
  updatedAt?: string;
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
  usage: { hasUnfinishedOrders: boolean; hasSales: boolean; hasOrders: boolean; /** Null when the viewer may not read orders. */ orderCount: number | null; plannedDays: number; /** The first and the last day with an order, which new dates may not leave out. */ orderDays: { first: string; last: string } | null } | null;
  /** How many people wait for any new day of it; null when the viewer may not read the waiting list. */
  peopleWaiting?: number | null;
  /** Season detail only. */
  otherHarvests?: HeldDays[];
};

type OrderMetrics = { orderCount: number; orderedVolumeMl: number; fulfilledVolumeMl: number };
export type SeasonTotals = {
  harvestCount: number;
  targetCount: number;
  targetVolumeMl: number;
  reservedVolumeMl: number;
  orderMetrics: (OrderMetrics & { fulfilledTowardsTargetMl: number }) | null;
};
export type SeasonDetail = { season: SharedSeason; totals: SeasonTotals; /** How many people wait for any new day in it; null when the viewer may not read the waiting list. */ peopleWaiting: number | null; assignments: SeasonAssignment[] };
export type SeasonAction = "ACTIVE" | "PAUSED" | "COMPLETED" | "ARCHIVE" | "DELETE";

export const SEASON_STATUS_LABELS: Record<SeasonAssignment["effectiveStatus"], string> = {
  UPCOMING: "Upcoming", ACTIVE: "Active", PAUSED: "Paused", COMPLETED: "Completed", ARCHIVED: "Archived", NO_SEASON: "No season",
};

/** Its last day has passed and nobody has completed it. */
export const hasEnded = (season: SharedSeason, today: string) => !season.archivedAt && season.status !== "COMPLETED" && season.endDate < today;

/** Each missing step, worded to follow "Raspberry:" or "cannot be ordered yet:". */
export const SALE_GAP_REASONS: Record<SaleGap, string> = {
  NO_SEASON: "its harvest is not in a season", SEASON_NOT_STARTED: "the season has not started", SEASON_PAUSED: "the season is paused",
  HARVEST_NOT_STARTED: "its harvest has not started", HARVEST_PAUSED: "its harvest is paused",
  NO_CAPACITY: "no litres are planned", NO_OPEN_DAY: "every planned day is full or closed",
  PRODUCT_INACTIVE: "the product is archived", NO_PACKAGE: "it has no package", STAFF_ONLY: "it is not on the reservation page, so only staff can take orders", SHOP_PAUSED: "the web shop takes no orders",
};
export const gapReasons = (gaps: SaleGap[]) => gaps.map((gap) => SALE_GAP_REASONS[gap]).join(", ");
const HARVEST_STEPS: SaleGap[] = ["HARVEST_NOT_STARTED", "HARVEST_PAUSED"];
const SEASON_STEPS: SaleGap[] = ["SEASON_NOT_STARTED", "SEASON_PAUSED"];
/** What still stops orders once this harvest has started. Staff orders only is a choice, so nothing warns about it. */
export const gapsAfterHarvestStart = ({ missing }: HarvestSale) => missing.filter((gap) => !HARVEST_STEPS.includes(gap) && gap !== "STAFF_ONLY");
/** What still stops orders once the season and this harvest have started. */
export const gapsAfterSeasonStart = (sale: HarvestSale) => gapsAfterHarvestStart(sale).filter((gap) => !SEASON_STEPS.includes(gap));

/** A product as the season pages name it; its Finnish name shows on its own page. */
export const productName = (assignment: SeasonAssignment) => assignment.product?.nameEn || assignment.product?.nameFi || "Unknown product";
export const formatRange = (range: DateRange) => formatDateRange(range, "en");
/** 10 Jul – 31 Aug: the season says the year. */
export const harvestDates = (range: DateRange) => shortRange(range.startDate, range.endDate);

/** "A, B and C". */
export const names = (items: string[]) => new Intl.ListFormat("en-GB").format(items);

/** 1–20 Jul, or 28 Jul – 3 Aug across months. */
const periodDates = ({ startDate, endDate }: DateRange) => startDate !== endDate && startDate.slice(0, 7) === endDate.slice(0, 7) ? `${Number(startDate.slice(8))}–${shortRange(endDate, endDate)}` : shortRange(startDate, endDate);

/**
 * Its days, "1 Jul – 31 Aug". Sold in two or three periods it is "Harvest 1 Jul – 30 Aug" with `onSale` "On sale 1–20 Jul and
 * 10–30 Aug" under it, and in more "On sale in 4 periods" (#1248). `dates` writes the range.
 */
export function harvestSaleText(harvest: DateRange & Pick<SeasonAssignment, "salePeriods">, dates: (range: DateRange) => string) {
  const { salePeriods } = harvest;
  const onSale = salePeriods.length < 2 ? null : salePeriods.length > 3 ? `On sale in ${salePeriods.length} periods` : `On sale ${names(salePeriods.map(periodDates))}`;
  return { dates: onSale ? `Harvest ${dates(harvest)}` : dates(harvest), onSale };
}

/**
 * A harvest that sold and then ran out can be sold again, while its season is active and its last day has not passed
 * (#1248). The server checks the same; the permissions are the caller's.
 */
export function canSellAgain(harvest: Pick<SeasonAssignment, "status" | "archivedAt" | "sale" | "usage">, season: Pick<SharedSeason, "status" | "archivedAt" | "endDate"> | null, today: string) {
  return season !== null && season.status === "ACTIVE" && !season.archivedAt && season.endDate >= today
    && harvest.status === "ACTIVE" && !harvest.archivedAt && Boolean(harvest.usage?.hasSales) && soldOut(harvest.sale);
}

/** Seasons can share a name, so a filter choice also shows the dates. */
export const seasonOptionLabel = (season: SeasonOption) => `${bilingualName(season)} · ${formatRange(season)}`;
export const litres = (volumeMl: number) => `${formatLitres(volumeMl, "fi")} L`;

/** Fulfilled litres against a target, as "70% of 10 L"; rounded down, so 100% always means the target is met. */
export function targetProgress(fulfilledMl: number, targetMl: number | null) {
  if (targetMl === null) return "No target";
  return targetMl > 0 ? `${Math.floor((fulfilledMl * 100) / targetMl)}% of ${litres(targetMl)}` : `Target ${litres(targetMl)}`;
}

export const nextYear = (date: string) => addCalendarYears(date, 1);

/** The harvests new season dates would leave out. Archived ones cannot move, so the server refuses those dates itself. */
export function leftOutHarvests(range: DateRange, harvests: SeasonAssignment[]) {
  if (!isSupportedCalendarDate(range.startDate) || !isSupportedCalendarDate(range.endDate) || range.startDate > range.endDate) return [];
  return harvests.filter((harvest) => !harvest.archivedAt && (harvest.startDate < range.startDate || harvest.endDate > range.endDate));
}

/** The last day before the first. A year still being typed is not a wrong order yet. */
export function dayOrderError([first, last]: readonly [string, string], { startDate, endDate }: DateRange) {
  const complete = [startDate, endDate].every((date) => isSupportedCalendarDate(date) && date >= "1000");
  return complete && endDate < startDate ? `The ${last.toLowerCase()} cannot be before the ${first.toLowerCase()}` : undefined;
}

/** The months a season touches, and where a harvest lies in them, in percent. Every month is as wide as the next. */
export function seasonMonths({ startDate, endDate }: DateRange) {
  const index = (date: string) => Number(date.slice(0, 4)) * 12 + Number(date.slice(5, 7)) - 1;
  const first = index(startDate);
  const count = Math.max(1, index(endDate) - first + 1);
  const at = (date: string, days: number) => {
    const month = index(date);
    const length = new Date(Date.UTC(Math.floor(month / 12), (month % 12) + 1, 0)).getUTCDate();
    return Math.min(100, Math.max(0, ((month - first + (Number(date.slice(8, 10)) - 1 + days) / length) * 100) / count));
  };
  return {
    months: Array.from({ length: count }, (_, offset) => `${Math.floor((first + offset) / 12)}-${String(((first + offset) % 12) + 1).padStart(2, "0")}-01`),
    place: (harvest: DateRange) => { const left = at(harvest.startDate, 0); return { left, width: at(harvest.endDate, 1) - left }; },
  };
}

/** The days one harvest of `berry` can have: inside its season, beside the berry's other harvests, and around its own orders (#1246). */
export function harvestLimits({ season, berry, others, orderDays }: { season?: (DateRange & { nameEn: string }) | null; berry: string; others: HeldDays[]; orderDays?: { first: string; last: string } | null }): CalendarLimits {
  return {
    season: season ? { startDate: season.startDate, endDate: season.endDate, name: season.nameEn } : undefined,
    taken: others.map(({ startDate, endDate, seasonName }) => ({ startDate, endDate, by: `${berry} is in ${seasonName}` })),
    kept: orderDays ? { ...orderDays, of: "harvest" } : null,
  };
}

/** The days of a season that its harvests' orders need. */
export function seasonLimits(harvests: SeasonAssignment[]): CalendarLimits {
  const days = harvests.flatMap(({ usage }) => usage?.orderDays ? [usage.orderDays.first, usage.orderDays.last] : []).sort();
  return { kept: days.length > 0 ? { first: days[0], last: days[days.length - 1], of: "season" } : null };
}

export const NO_DAYS: DateRange = { startDate: "", endDate: "" };
/** Values of a form with their days cut to what `limits` still allow. Empty days when none is free. */
export const withFittingDays = <Values extends DateRange>(values: Values, limits: CalendarLimits): Values => ({ ...values, ...(fitDays(values, limits) ?? NO_DAYS) });

/**
 * What a form shows after its record's latest version loaded (#1287): a field somebody else changed has their value, the
 * others keep what was typed. Days that then run backwards are the latest ones.
 */
export function onLatestVersion<Values extends DateRange>(typed: Values, before: Values, latest: Values): Values {
  const kept = { ...typed };
  for (const name of Object.keys(typed) as Array<keyof Values>) if (latest[name] !== before[name]) kept[name] = latest[name];
  return kept.endDate && kept.endDate < kept.startDate ? { ...kept, startDate: latest.startDate, endDate: latest.endDate } : kept;
}

/** Whether a form about a harvest still makes sense on its latest version. */
export function stillApplies(action: "edit" | "pause" | "again", harvest: Omit<SeasonAssignment, "product">, season: SharedSeason | null, today: string) {
  if (harvest.archivedAt || season?.archivedAt) return false;
  return action === "edit" || (action === "pause" ? harvest.status === "ACTIVE" : canSellAgain(harvest, season, today));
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
    if (action === "DELETE") return [{ assignment, reason: "still in this season" }];
    if (action !== "COMPLETED" && action !== "ARCHIVE") return [];
    const reasons = [
      ...(assignment.usage?.hasUnfinishedOrders ? ["has unfinished orders"] : []),
      ...(action === "ARCHIVE" && !assignment.archivedAt && assignment.status !== "COMPLETED" ? [`its harvest is ${SEASON_STATUS_LABELS[assignment.status].toLowerCase()}, not completed`] : []),
    ];
    return reasons.length ? [{ assignment, reason: reasons.join(" and ") }] : [];
  });
}

/** Before the cutover a harvest change re-syncs its product's sale dates and closes days outside them. */
export const SALE_DATES_WARNING = "Seasons do not control sales yet, so this can change the dates the berry sells on and close days outside them.";

/** Puts the products a refused season command is about (`detail.productId(s)`) in front of the server's reason. */
export function nameProducts(error: unknown, assignments: SeasonAssignment[]) {
  if (!(error instanceof AdminRequestError) || typeof error.detail !== "object" || error.detail === null) return error;
  const { productIds, productId } = error.detail as { productIds?: string[]; productId?: string };
  const ids = productIds ?? (productId ? [productId] : []);
  const names = assignments.filter((assignment) => ids.includes(assignment.productId)).map(productName);
  return names.length ? new AdminRequestError(`${names.join(", ")}: ${error.message}`, error.status, error.code, error.correlationId, error.fieldErrors, { ...error.detail, productNames: names.join(", ") }) : error;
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

/** The week where work on a harvest begins: today, or its first day. `plan` opens the form that plans its litres. */
export function availabilityHref({ productId, startDate, endDate }: Pick<SeasonAssignment, "productId"> & DateRange, today: string, plan = false) {
  return availabilityUrl({ productId, startDate: today >= startDate && today <= endDate ? today : startDate, plan });
}


/** The orders that count towards one product's harvest in a season, archived ones included as the totals do. */
export function ordersHref(assignment: SeasonAssignment, seasonId: string) {
  return `/admin/orders?${new URLSearchParams({ view: "ALL", sharedSeasonId: seasonId, productId: assignment.productId, archive: "ALL" })}`;
}

export type FormFailure = { /** "Not saved." when left out. */ title?: string; message: string; stale: boolean; /** Who changed what, when it is stale. */ changed: string; fields: Record<string, string> };

/** What the API calls each field, in the words of the forms. */
const FIELD_NAMES: Record<string, string> = { nameFi: "name in Finnish", nameEn: "name in English", startDate: "first day", endDate: "last day", notes: "note", targetVolumeMl: "target", status: "state", archivedAt: "state", sharedSeasonId: "season" };

/** `what` is what somebody else changed, when the server does not name the fields. */
export function toFormFailure(error: unknown, what = "this"): FormFailure {
  if (!(error instanceof AdminRequestError)) return { message: "The server did not answer. Check your connection and whether the change was saved, then try again.", stale: false, changed: "", fields: {} };
  // A record that is gone was removed, or removed and added again, since the page loaded (#761).
  const stale = error.code === "STALE_VERSION" || error.code === "NOT_FOUND";
  const named = (error.detail as { productNames?: string } | null | undefined)?.productNames;
  const changed = stale ? conflictText(conflictOf(error) ?? { changedFields: [], updatedBy: null, updatedAt: null }, FIELD_NAMES, what) : "";
  const message = stale ? `${named ? `${named}: ` : ""}${changed} Load the latest version before you save.` : error.message;
  return { message: error.correlationId && error.status >= 500 ? `${message} (Reference: ${error.correlationId})` : message, stale, changed, fields: error.fieldErrors ?? {} };
}

/** Which version of a record a command is for, and its `updatedAt`, so a refusal can name who changed it since. */
export type Loaded = { expectedVersion: number; expectedUpdatedAt?: string };
export const loadedOf = ({ version, updatedAt }: { version: number; updatedAt?: string }): Loaded => ({ expectedVersion: version, expectedUpdatedAt: updatedAt });
/** The same for a DELETE, which has no body. */
export const loadedQuery = ({ version, updatedAt }: { version: number; updatedAt?: string }) => new URLSearchParams({ expectedVersion: String(version), ...(updatedAt && { expectedUpdatedAt: updatedAt }) }).toString();

const base = "/api/admin/seasons";

export function sendSeasonCommand<T = unknown>(path: string, method: "POST" | "PATCH" | "DELETE", body?: object) {
  return adminRequest<T>(`${base}${path}`, { method, headers: { "content-type": "application/json" }, body: body && JSON.stringify(body) }, "The season could not be saved");
}
