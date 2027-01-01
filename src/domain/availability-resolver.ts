import { and, asc, eq, gte, inArray, lte, or } from "drizzle-orm";
import type { Database } from "@/db/client";
import { harvestSeasons, seasons } from "@/db/schema";
import { formatStorefrontDate } from "@/lib/format";
import { DomainError } from "./errors";

type AvailabilityDatabase = Database | Parameters<Parameters<Database["transaction"]>[0]>[0];
/** Stored as the sold-out reason of a day closed for the shared-seasons cutover, unless staff had given their own. */
export const CUTOVER_CLOSE_REASON = "Season cutover";

type HarvestDates = { productId: string; startDate: string; endDate: string };
type SeasonWindow = HarvestDates & { id: string };

export function resolveSeasonForAvailabilityFromRows<T extends SeasonWindow>(
  seasons: T[],
  input: { productId: string; businessDate: string; seasonId?: string | null },
): T | null {
  const matches = matchAssignmentsForDate(seasons, input);
  if (matches.length > 1) throw new DomainError("SEASON_MISMATCH", "More than one harvest season matches the selected date", 409);
  const season = matches[0] ?? null;
  if (input.seasonId && (!season || season.id !== input.seasonId)) {
    throw new DomainError("SEASON_MISMATCH", "The selected season does not match the availability date", 409);
  }
  return season;
}

export async function resolveSeasonForAvailability(
  database: AvailabilityDatabase,
  input: { shopId: string; productId: string; businessDate: string; seasonId?: string | null },
) {
  const seasons = await database
    .select()
    .from(harvestSeasons)
    .where(and(eq(harvestSeasons.shopId, input.shopId), eq(harvestSeasons.productId, input.productId), lte(harvestSeasons.startDate, input.businessDate), gte(harvestSeasons.endDate, input.businessDate)));
  return resolveSeasonForAvailabilityFromRows(seasons, input);
}

// Shared-seasons eligibility (#481). Matching, new sales, planning and reservation lookup are separate on purpose:
// a date can match a window that may not sell, plan, or still hold reservations from before an archive.

export type AssignmentWindow = SeasonWindow & {
  sharedSeasonId: string | null;
  status: "UPCOMING" | "ACTIVE" | "PAUSED" | "COMPLETED";
  archivedAt: string | null;
};
export type ParentSeason = { id: string; status: AssignmentWindow["status"]; archivedAt: string | null };

/** Every harvest window of the product whose inclusive dates cover the business date, whatever its state. */
export function matchAssignmentsForDate<T extends HarvestDates>(assignments: T[], input: { productId: string; businessDate: string }): T[] {
  return assignments.filter((assignment) => assignment.productId === input.productId && assignment.startDate <= input.businessDate && assignment.endDate >= input.businessDate);
}

/** Which level a pause stops new sales at, whatever the rollout mode (ADR-0021); the harvest's own pause comes first. */
export function salePause(assignment: Pick<AssignmentWindow, "status">, parent: Pick<ParentSeason, "status"> | undefined): "ASSIGNMENT_NOT_ACTIVE" | "SEASON_NOT_ACTIVE" | null {
  if (assignment.status === "PAUSED") return "ASSIGNMENT_NOT_ACTIVE";
  return parent?.status === "PAUSED" ? "SEASON_NOT_ACTIVE" : null;
}

/**
 * Who may use a window that is not ACTIVE: a staff date override sells UPCOMING ones, an existing order also keeps
 * moving inside a PAUSED one. A pause stops every new order (ADR-0021).
 */
export type SaleException = "STAFF_OVERRIDE" | "EXISTING_ORDER";

export type SaleBlock = "NO_ASSIGNMENT" | "AMBIGUOUS_ASSIGNMENT" | "MISSING_PARENT" | "ARCHIVED" | "ASSIGNMENT_NOT_ACTIVE" | "SEASON_NOT_ACTIVE";

/**
 * Whether a new sale may use a date once shared seasons are enforced: exactly one covering window, in a shared
 * season, neither archived, both ACTIVE. A future date inside such a window is an advance sale and is allowed.
 * `exception` relaxes only the ACTIVE requirement (see `SaleException`), never for COMPLETED ones (a completed
 * season must hold no unfinished orders), and never skips matching, parent or archive.
 * The sale then uses only that window's own daily row (never a legacy or sibling row); capacity, sold-out,
 * closed dates and cutoff stay with that row and are checked by the caller.
 */
export function classifySaleAssignment<T extends AssignmentWindow>(
  assignments: T[],
  parents: ReadonlyMap<string, ParentSeason>,
  input: { productId: string; businessDate: string; exception?: SaleException },
): { assignment: T } | { block: SaleBlock } {
  const matches = matchAssignmentsForDate(assignments, input);
  if (matches.length === 0) return { block: "NO_ASSIGNMENT" };
  if (matches.length > 1) return { block: "AMBIGUOUS_ASSIGNMENT" };
  const assignment = matches[0];
  const parent = assignment.sharedSeasonId ? parents.get(assignment.sharedSeasonId) : undefined;
  if (!parent) return { block: "MISSING_PARENT" };
  if (assignment.archivedAt || parent.archivedAt) return { block: "ARCHIVED" };
  const sells = (status: ParentSeason["status"]) => status === "ACTIVE" || (input.exception !== undefined && status === "UPCOMING") || (input.exception === "EXISTING_ORDER" && status === "PAUSED");
  if (!sells(assignment.status)) return { block: "ASSIGNMENT_NOT_ACTIVE" };
  if (!sells(parent.status)) return { block: "SEASON_NOT_ACTIVE" };
  return { assignment };
}

/**
 * The daily row a customer order on this date takes its litres from, as checkout decides; undefined when no row can
 * sell. Before the cutover any single covering harvest that is not paused sells from its own row, and a date without
 * a harvest from the row without one. The caller checks the row's own litres, sold-out and closed state.
 */
export function selectSaleRow<Row extends { seasonId: string | null }>(
  rows: Row[],
  assignments: AssignmentWindow[],
  parents: ReadonlyMap<string, ParentSeason>,
  input: { productId: string; businessDate: string },
  enforced: boolean,
): Row | undefined {
  if (enforced) {
    const result = classifySaleAssignment(assignments, parents, input);
    return "assignment" in result ? rows.find((row) => row.seasonId === result.assignment.id) : undefined;
  }
  const matches = matchAssignmentsForDate(assignments, input);
  if (matches.length > 1) return undefined;
  const [assignment] = matches;
  if (assignment) return salePause(assignment, parents.get(assignment.sharedSeasonId ?? "")) ? undefined : rows.find((row) => row.seasonId === assignment.id);
  const legacyRows = rows.filter((row) => row.seasonId === null);
  return legacyRows.length === 1 ? legacyRows[0] : undefined;
}

/**
 * The daily row customers can order this berry from on this date: `selectSaleRow` for a berry that is switched on and,
 * before the cutover, only inside its own sale dates. The capacity report, the dashboard and the availability page
 * share it, so they agree on what is left to sell (#1238). The caller checks the row's litres, sold-out and closed state.
 */
export function customerSaleRow<Row extends { seasonId: string | null }>(
  product: { id: string; active: boolean; availableFrom: string; availableThrough: string },
  rows: Row[],
  assignments: AssignmentWindow[],
  parents: ReadonlyMap<string, ParentSeason>,
  businessDate: string,
  enforced: boolean,
): Row | undefined {
  const onSale = product.active && (enforced || (product.availableFrom <= businessDate && businessDate <= product.availableThrough));
  return onSale ? selectSaleRow(rows, assignments, parents, { productId: product.id, businessDate }, enforced) : undefined;
}

/**
 * Why customers never buy from this daily row, whatever its litres: a harvest covers the date and has (or needs) its
 * own row, several harvests cover it, or the row's harvest does not. Null for the one row staff act on for the day
 * (#722), matched as checkout matches it; a pause or closed season does not change which row that is.
 */
export type RowMask = "HARVEST_COVERS" | "AMBIGUOUS" | "OUTSIDE_HARVEST";
export function rowMask(row: { seasonId: string | null; productId: string; businessDate: string }, assignments: SeasonWindow[]): RowMask | null {
  const matches = matchAssignmentsForDate(assignments, row);
  if (matches.length > 1) return "AMBIGUOUS";
  if (matches.length === 1) return row.seasonId === matches[0].id ? null : "HARVEST_COVERS";
  return row.seasonId === null ? null : "OUTSIDE_HARVEST";
}

export type PlanningBlock = "MISSING_PARENT" | "ARCHIVED" | "COMPLETED" | "OUTSIDE_WINDOW";

/**
 * Whether staff may plan capacity on these dates of a window: inside the window, in an unarchived shared season,
 * neither level COMPLETED. UPCOMING and PAUSED windows can be prepared; selling is a separate check.
 */
export function classifyPlanningAssignment(assignment: AssignmentWindow, parent: ParentSeason | undefined, dates: string[]): PlanningBlock | null {
  if (!parent || assignment.sharedSeasonId !== parent.id) return "MISSING_PARENT";
  if (assignment.archivedAt || parent.archivedAt) return "ARCHIVED";
  if (assignment.status === "COMPLETED" || parent.status === "COMPLETED") return "COMPLETED";
  if (dates.some((date) => date < assignment.startDate || date > assignment.endDate)) return "OUTSIDE_WINDOW";
  return null;
}

/** A planning date's blocker: no or several covering windows, or a window staff may not plan on. */
export type PlanDateBlock = PlanningBlock | "NO_ASSIGNMENT" | "AMBIGUOUS_ASSIGNMENT";

const PLAN_BLOCK_MESSAGES: Record<PlanDateBlock, string> = {
  NO_ASSIGNMENT: "No harvest window covers this date",
  AMBIGUOUS_ASSIGNMENT: "More than one harvest window covers this date",
  MISSING_PARENT: "This harvest window is not part of a season",
  ARCHIVED: "This harvest window or its season is archived",
  COMPLETED: "This harvest window or its season is completed",
  OUTSIDE_WINDOW: "This date is outside the harvest window",
};

export function planningBlockedError(businessDate: string, reason: PlanDateBlock) {
  return new DomainError("PLANNING_BLOCKED", `${PLAN_BLOCK_MESSAGES[reason]} (${formatStorefrontDate(businessDate, "en")})`, 409, undefined, { date: businessDate, reason });
}

export type EffectiveAssignmentStatus = AssignmentWindow["status"] | "ARCHIVED" | "NO_SEASON";

/** The status a window behaves with: archived or parentless first, else the less open of the window and its season. */
export function effectiveAssignmentStatus(assignment: Pick<AssignmentWindow, "status" | "archivedAt">, parent: ParentSeason | undefined): EffectiveAssignmentStatus {
  if (assignment.archivedAt || parent?.archivedAt) return "ARCHIVED";
  if (!parent) return "NO_SEASON";
  for (const status of ["COMPLETED", "PAUSED", "UPCOMING"] as const) {
    if (assignment.status === status || parent.status === status) return status;
  }
  return "ACTIVE";
}

const statusIn = (parents: ReadonlyMap<string, ParentSeason>) => (window: AssignmentWindow) => effectiveAssignmentStatus(window, window.sharedSeasonId ? parents.get(window.sharedSeasonId) : undefined);

/** The harvests that go on or are still to come, the first one first. */
const pendingHarvests = (windows: AssignmentWindow[], parents: ReadonlyMap<string, ParentSeason>, today: string) => windows
  .filter((window) => window.endDate >= today && ["UPCOMING", "ACTIVE", "PAUSED"].includes(statusIn(parents)(window)))
  .sort((a, b) => a.startDate.localeCompare(b.startDate));

/** Staff paused the harvest that goes on, or else the next one, by itself or with its season (#1463). A season that was never started is not paused. */
export function isNextHarvestPaused(windows: AssignmentWindow[], parents: ReadonlyMap<string, ParentSeason>, today: string): boolean {
  const [next] = pendingHarvests(windows, parents, today);
  return !!next && statusIn(parents)(next) === "PAUSED" && parents.get(next.sharedSeasonId ?? "")?.status !== "UPCOMING";
}

/**
 * The harvest behind a product's storefront label once shared seasons are enforced (#784): the current or next ACTIVE
 * one, or the last one with `ended` when no harvest is still to be sold. Null while a current harvest is paused or not
 * activated, or when only harvests that are not ACTIVE are ahead: customers then learn neither an end nor a start date.
 * A harvest outside any season cannot sell, so it counts only once its dates have passed.
 */
export function storefrontSaleWindow(windows: AssignmentWindow[], parents: ReadonlyMap<string, ParentSeason>, today: string): { startDate: string; endDate: string; ended: boolean } | null {
  const status = statusIn(parents);
  const pending = pendingHarvests(windows, parents, today);
  if (pending.length) {
    const current = pending.filter((window) => window.startDate <= today);
    const next = (current.length ? current : pending).find((window) => status(window) === "ACTIVE");
    return next ? { startDate: next.startDate, endDate: next.endDate, ended: false } : null;
  }
  const last = windows
    .filter((window) => window.endDate < today || (window.startDate <= today && ["COMPLETED", "ARCHIVED"].includes(status(window))))
    .sort((a, b) => b.endDate.localeCompare(a.endDate))[0];
  return last ? { startDate: last.startDate, endDate: last.endDate, ended: true } : null;
}

/** What a request for "any new day" waits in: one harvest, or the berry's own sale dates. `key` says to the shop's form which one it was. */
export type NewDayWindow = { key: string; startDate: string; endDate: string; harvestId: string | null };

/**
 * The harvest that goes on or comes next, which a customer can wait in without a day (#1209). A berry has its own sale dates
 * only without an unarchived harvest while shared seasons are not enforced. Null when it has ended, is paused, or when it
 * is not certain which harvest is meant: a request belongs to one and never moves.
 */
export function newDayWindow(product: { availableFrom: string; availableThrough: string }, harvests: AssignmentWindow[], parents: ReadonlyMap<string, ParentSeason>, today: string, enforced: boolean): NewDayWindow | null {
  const kept = harvests.filter((harvest) => !harvest.archivedAt);
  if (!enforced && product.availableThrough < today) return null;
  if (!enforced && !kept.length) return { key: `dates:${product.availableFrom}:${product.availableThrough}`, startDate: product.availableFrom, endDate: product.availableThrough, harvestId: null };
  const statusOf = (harvest: AssignmentWindow) => {
    const parent = harvest.sharedSeasonId ? parents.get(harvest.sharedSeasonId) : undefined;
    // Before the cutover a harvest without a season sells too.
    return parent || enforced ? effectiveAssignmentStatus(harvest, parent) : harvest.status;
  };
  const ahead = kept.filter((harvest) => harvest.endDate >= today && ["ACTIVE", "UPCOMING", "PAUSED"].includes(statusOf(harvest))).sort((a, b) => a.startDate.localeCompare(b.startDate));
  // The harvest the pages name, else the first one.
  const named = enforced ? storefrontSaleWindow(harvests, parents, today) : null;
  const next = named && !named.ended ? ahead.find(({ startDate, endDate }) => startDate === named.startDate && endDate === named.endDate) : ahead[0];
  if (!next || statusOf(next) === "PAUSED" || ahead.some((other) => other !== next && other.startDate <= next.endDate && other.endDate >= next.startDate)) return null;
  return { key: `harvest:${next.id}`, startDate: next.startDate, endDate: next.endDate, harvestId: next.id };
}

/** Staff edits on an existing daily row of a window follow the planning rule (#482): completed or archived windows are read-only. */
export async function requirePlanningAssignment(database: AvailabilityDatabase, input: { shopId: string; productId: string; assignmentId: string; businessDate: string }) {
  const assignment = await database.query.harvestSeasons.findFirst({ where: and(eq(harvestSeasons.id, input.assignmentId), eq(harvestSeasons.productId, input.productId), eq(harvestSeasons.shopId, input.shopId)) });
  if (!assignment) throw planningBlockedError(input.businessDate, "NO_ASSIGNMENT");
  const parent = assignment.sharedSeasonId
    ? await database.query.seasons.findFirst({ where: and(eq(seasons.id, assignment.sharedSeasonId), eq(seasons.shopId, input.shopId)) })
    : undefined;
  const block = classifyPlanningAssignment(assignment, parent, [input.businessDate]);
  if (block) throw planningBlockedError(input.businessDate, block);
}

const SALE_BLOCK_MESSAGES: Record<SaleBlock, string> = {
  NO_ASSIGNMENT: "No harvest is planned for this date",
  AMBIGUOUS_ASSIGNMENT: "More than one harvest season matches the selected date",
  MISSING_PARENT: "This harvest is not part of a season",
  ARCHIVED: "This harvest season is archived",
  ASSIGNMENT_NOT_ACTIVE: "This harvest is not taking orders",
  SEASON_NOT_ACTIVE: "This season is not taking orders",
};

const PAUSE_MESSAGES = {
  ASSIGNMENT_NOT_ACTIVE: "This harvest is paused and takes no new orders. Resume it to sell again.",
  SEASON_NOT_ACTIVE: "This season is paused and takes no new orders. Resume it to sell again.",
};

/** Before the cutover other statuses do not control sales, but a pause already stops every new order (#757). */
export async function requireUnpausedAssignment(database: AvailabilityDatabase, shopId: string, assignment: Pick<AssignmentWindow, "status" | "sharedSeasonId">) {
  const parent = assignment.sharedSeasonId
    ? await database.query.seasons.findFirst({ where: and(eq(seasons.id, assignment.sharedSeasonId), eq(seasons.shopId, shopId)), columns: { status: true } })
    : undefined;
  const reason = salePause(assignment, parent);
  if (reason) throw new DomainError("DATE_CLOSED", PAUSE_MESSAGES[reason], 409, undefined, { reason });
}

/**
 * The harvests whose pause stops more litres on an existing order (#880): its own harvest, or for an order without
 * one every paused harvest of the shop, which counts on the products and dates it covers. A level archived while
 * paused still counts, but cannot be resumed (`archived`).
 */
export async function listPausedHarvests(database: AvailabilityDatabase, input: { shopId: string; seasonId: string | null }) {
  const rows = await database.select({ productId: harvestSeasons.productId, startDate: harvestSeasons.startDate, endDate: harvestSeasons.endDate, status: harvestSeasons.status, archivedAt: harvestSeasons.archivedAt, parentStatus: seasons.status, parentArchivedAt: seasons.archivedAt })
    .from(harvestSeasons)
    .leftJoin(seasons, and(eq(seasons.id, harvestSeasons.sharedSeasonId), eq(seasons.shopId, harvestSeasons.shopId)))
    .where(and(
      eq(harvestSeasons.shopId, input.shopId),
      input.seasonId ? eq(harvestSeasons.id, input.seasonId) : undefined,
      or(eq(harvestSeasons.status, "PAUSED"), eq(seasons.status, "PAUSED")),
    ))
    .orderBy(asc(harvestSeasons.startDate), asc(harvestSeasons.id));
  return rows.flatMap(({ status, archivedAt, parentStatus, parentArchivedAt, ...harvest }) => {
    const reason = salePause({ status }, parentStatus ? { status: parentStatus } : undefined);
    return reason ? [{ ...harvest, reason, archived: Boolean(reason === "ASSIGNMENT_NOT_ACTIVE" ? archivedAt : parentArchivedAt) }] : [];
  });
}

/** A pause also stops more litres on an existing order, with the season switch on or off (ADR-0021, #880). */
export async function requireUnpausedForMoreLitres(database: AvailabilityDatabase, input: { shopId: string; seasonId: string | null; productId: string; businessDate: string }) {
  const harvests = await listPausedHarvests(database, input);
  const [paused] = input.seasonId ? harvests : matchAssignmentsForDate(harvests, input);
  if (!paused) return;
  const level = paused.reason === "ASSIGNMENT_NOT_ACTIVE" ? "harvest" : "season";
  throw new DomainError("DATE_CLOSED", paused.archived
    ? `This ${level} was archived while paused, so the order cannot get more litres. Keep or lower the litres.`
    : `This ${level} is paused, so the order cannot get more litres. Keep or lower the litres, or resume the ${level}.`, 409, undefined, { reason: paused.reason });
}

/** Loads the covering windows and their seasons, then requires a sellable window (fails closed). */
export async function requireSaleAssignment(
  database: AvailabilityDatabase,
  input: { shopId: string; productId: string; businessDate: string; exception?: SaleException },
) {
  const assignments = await database.select().from(harvestSeasons).where(and(
    eq(harvestSeasons.shopId, input.shopId),
    eq(harvestSeasons.productId, input.productId),
    lte(harvestSeasons.startDate, input.businessDate),
    gte(harvestSeasons.endDate, input.businessDate),
  ));
  const parentIds = [...new Set(assignments.flatMap((assignment) => assignment.sharedSeasonId ? [assignment.sharedSeasonId] : []))];
  const parentRows = parentIds.length
    ? await database.select({ id: seasons.id, status: seasons.status, archivedAt: seasons.archivedAt }).from(seasons)
      .where(and(eq(seasons.shopId, input.shopId), inArray(seasons.id, parentIds)))
    : [];
  const parents = new Map(parentRows.map((parent) => [parent.id, parent]));
  const result = classifySaleAssignment(assignments, parents, input);
  if ("block" in result) {
    const code = result.block === "AMBIGUOUS_ASSIGNMENT" ? "SEASON_MISMATCH" : "DATE_CLOSED";
    const { block } = result;
    const pause = assignments.length === 1 ? salePause(assignments[0], parents.get(assignments[0].sharedSeasonId ?? "")) : null;
    throw new DomainError(code, block === pause ? PAUSE_MESSAGES[pause] : SALE_BLOCK_MESSAGES[block], 409, undefined, { reason: result.block });
  }
  return result.assignment;
}
