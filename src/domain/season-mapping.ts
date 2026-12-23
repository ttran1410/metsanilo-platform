import { randomUUID } from "node:crypto";
import { and, count, eq, gte, notInArray, sql, sum } from "drizzle-orm";
import { z } from "zod";
import type { Database } from "@/db/client";
import { auditEntries, availability, harvestSeasons, orders, products, seasons, shops } from "@/db/schema";
import { env } from "@/lib/env";
import { todayInTimezone } from "@/lib/format";
import { DomainError, fromZodError } from "./errors";
import { CLOSED_ORDER_STATUSES } from "./order-transitions";
import type { SeasonStatus, SeasonTransaction } from "./seasons";
import { insertSharedSeason } from "./shared-seasons";

/** One group is one transaction with two calls per window; Turso ends an interactive transaction after 5 seconds. */
const MAX_WINDOWS_PER_GROUP = 25;

const id = z.string().min(1);
const date = z.iso.date();
const windowsSchema = z.array(z.strictObject({ id, version: z.number().int().positive() })).min(1).max(MAX_WINDOWS_PER_GROUP);

const newSeasonSchema = z.strictObject({
  nameFi: z.string().trim().max(160),
  nameEn: z.string().trim().max(160),
  startDate: date,
  endDate: date,
  status: z.enum(["UPCOMING", "ACTIVE", "PAUSED", "COMPLETED"]),
}).refine((season) => season.startDate <= season.endDate, { path: ["endDate"], message: "Start date cannot be after end date" });

const mapGroupSchema = z.strictObject({
  action: z.literal("MAP"),
  confirmed: z.boolean(),
  /** An existing season at its reviewed version, or a new one. The new ID is fixed at preview so a retry finds it. */
  season: z.union([
    z.strictObject({ id, version: z.number().int().positive() }),
    z.strictObject({ id, create: newSeasonSchema }),
  ]),
  windows: windowsSchema,
});

const unmapGroupSchema = z.strictObject({
  action: z.literal("UNMAP"),
  confirmed: z.boolean(),
  season: z.strictObject({ id }),
  windows: windowsSchema,
});

const planSchema = z.strictObject({
  shopId: id,
  groups: z.array(z.discriminatedUnion("action", [mapGroupSchema, unmapGroupSchema])),
  /** Harvest windows the operator saw and leaves without a season for now. */
  leftOut: z.array(id),
}).superRefine((plan, context) => {
  const seen = new Set(plan.leftOut);
  const seasonIds = new Set<string>();
  plan.groups.forEach((group, index) => {
    if (seasonIds.has(group.season.id)) context.addIssue({ code: "custom", path: ["groups", index, "season"], message: "Season appears in two groups" });
    seasonIds.add(group.season.id);
    for (const window of group.windows) {
      if (seen.has(window.id)) context.addIssue({ code: "custom", path: ["groups", index, "windows"], message: `Harvest window ${window.id} is listed twice` });
      seen.add(window.id);
    }
    if (group.confirmed && "create" in group.season && (!group.season.create.nameFi || !group.season.create.nameEn)) {
      context.addIssue({ code: "custom", path: ["groups", index, "season"], message: "Name the season in Finnish and English before confirming it" });
    }
  });
});

export type SeasonMappingPlan = z.infer<typeof planSchema>;
type Group = SeasonMappingPlan["groups"][number];
type Window = typeof harvestSeasons.$inferSelect;
type Season = typeof seasons.$inferSelect;
type Reader = Pick<Database, "select">;
export type MappingConflict = { code: string; message: string; windowId?: string; otherWindowId?: string };
type Snapshot = Awaited<ReturnType<typeof loadSnapshot>>;

function parsePlan(input: unknown): SeasonMappingPlan {
  const parsed = planSchema.safeParse(input);
  if (!parsed.success) throw fromZodError(parsed.error, "The season mapping plan is not valid");
  if (parsed.data.shopId !== env().SHOP_ID) throw new DomainError("VALIDATION_ERROR", "The season mapping plan belongs to another shop", 422);
  return parsed.data;
}

async function loadSnapshot(reader: Reader) {
  const { SHOP_ID } = env();
  const windows = await reader.select().from(harvestSeasons).where(eq(harvestSeasons.shopId, SHOP_ID)).orderBy(harvestSeasons.startDate, harvestSeasons.id);
  const seasonRows = await reader.select().from(seasons).where(eq(seasons.shopId, SHOP_ID)).orderBy(seasons.startDate, seasons.id);
  const openOrders = await reader.select({ windowId: orders.seasonId, total: count() }).from(orders)
    .where(and(eq(orders.shopId, SHOP_ID), notInArray(orders.status, [...CLOSED_ORDER_STATUSES])))
    .groupBy(orders.seasonId);
  return {
    windows: new Map(windows.map((window) => [window.id, window])),
    seasons: new Map(seasonRows.map((season) => [season.id, season])),
    /** Unfinished orders per harvest window; the null key holds legacy orders without one. */
    openOrders: new Map(openOrders.map((row) => [row.windowId, row.total])),
  };
}

const overlaps = (a: Window, b: Window) => a.startDate <= b.endDate && b.startDate <= a.endDate;

function isApplied(snapshot: Snapshot, group: Group) {
  const target = group.action === "MAP" ? group.season.id : null;
  return group.windows.every((window) => {
    const row = snapshot.windows.get(window.id);
    return row !== undefined && row.sharedSeasonId === target;
  });
}

/** What changed since the plan was reviewed. Applied groups are done, so later edits to them do not count. */
function findStaleRows(snapshot: Snapshot, plan: SeasonMappingPlan) {
  const stale: Array<{ kind: "WINDOW_CHANGED" | "SEASON_CHANGED" | "WINDOW_NOT_REVIEWED"; id: string; currentVersion: number | null }> = [];
  for (const group of plan.groups) {
    if (isApplied(snapshot, group)) continue;
    const season = snapshot.seasons.get(group.season.id);
    const seasonFresh = "create" in group.season ? !season : "version" in group.season ? season?.version === group.season.version : Boolean(season);
    if (!seasonFresh) stale.push({ kind: "SEASON_CHANGED", id: group.season.id, currentVersion: season?.version ?? null });
    for (const window of group.windows) {
      const row = snapshot.windows.get(window.id);
      if (row?.version !== window.version || (group.action === "UNMAP" && row.sharedSeasonId !== group.season.id)) {
        stale.push({ kind: "WINDOW_CHANGED", id: window.id, currentVersion: row?.version ?? null });
      }
    }
  }
  // A new window can only affect mapping; it must not stand in the way of an undo.
  if (!plan.groups.some((group) => group.action === "MAP")) return stale;
  const reviewed = new Set([...plan.leftOut, ...plan.groups.flatMap((group) => group.windows.map((window) => window.id))]);
  for (const window of snapshot.windows.values()) {
    if (!window.sharedSeasonId && !reviewed.has(window.id)) stale.push({ kind: "WINDOW_NOT_REVIEWED", id: window.id, currentVersion: window.version });
  }
  return stale;
}

/** Every reason a group cannot be written, by the same rules as `assertAssignmentWindow` (R1, R4) and season completion (R6). */
function findConflicts(snapshot: Snapshot, group: Group): MappingConflict[] {
  const existing: Season | undefined = snapshot.seasons.get(group.season.id);
  const conflicts: MappingConflict[] = [];
  if (existing?.archivedAt) conflicts.push({ code: "SEASON_ARCHIVED", message: "Products in an archived season cannot change" });
  if (group.action === "UNMAP") {
    if (env().SHARED_SEASONS_ENFORCED) conflicts.push({ code: "SEASON_REQUIRED", message: "A harvest window without a season cannot sell after the cutover" });
    return conflicts;
  }

  const season = "create" in group.season ? group.season.create : existing;
  const all = [...snapshot.windows.values()];
  const members = new Map(all.filter((window) => window.sharedSeasonId === group.season.id).map((window) => [window.productId, window.id]));
  for (const { id: windowId } of group.windows) {
    const window = snapshot.windows.get(windowId);
    if (!window || !season) continue; // Reported as stale.
    if (window.sharedSeasonId) conflicts.push({ code: "WINDOW_ALREADY_MAPPED", message: "The harvest window already belongs to a season", windowId });
    if (window.startDate < season.startDate || window.endDate > season.endDate) {
      conflicts.push({ code: "SEASON_OUTSIDE_PARENT", message: `Harvest dates ${window.startDate} to ${window.endDate} lie outside the season`, windowId });
    }
    const sibling = members.get(window.productId);
    if (sibling && sibling !== windowId) {
      conflicts.push({ code: "SEASON_ASSIGNMENT_EXISTS", message: "The season already has harvest dates for this product", windowId, otherWindowId: sibling });
    }
    members.set(window.productId, windowId);
    for (const other of all) {
      if (other.id !== windowId && other.productId === window.productId && overlaps(window, other)) {
        conflicts.push({ code: "SEASON_WINDOW_CONFLICT", message: `Harvest dates overlap ${other.startDate} to ${other.endDate} of the same product`, windowId, otherWindowId: other.id });
      }
    }
    if (season.status === "COMPLETED" && snapshot.openOrders.get(windowId)) {
      conflicts.push({ code: "SEASON_HAS_UNFINISHED_ORDERS", message: "A completed season cannot take a harvest window with unfinished orders", windowId });
    }
  }
  return conflicts;
}

/** The season status its windows imply: a paused berry does not pause the whole season. */
function suggestedStatus(windows: Window[]): SeasonStatus {
  if (windows.every((window) => window.archivedAt || window.status === "COMPLETED")) return "COMPLETED";
  return windows.some((window) => !window.archivedAt && (window.status === "ACTIVE" || window.status === "PAUSED")) ? "ACTIVE" : "UPCOMING";
}

/**
 * Proposes groups from dates and products only, never from names. A window goes to the one season that contains it
 * (never a completed one while its own harvest is open), else to a new season with windows of other products it shares days with. Nothing is confirmed or named.
 */
function suggestPlan(snapshot: Snapshot): SeasonMappingPlan {
  const all = [...snapshot.windows.values()];
  const existingGroups = new Map<string, Window[]>();
  const newGroups: Window[][] = [];
  const fits = (group: Window[], window: Window) => group.length < MAX_WINDOWS_PER_GROUP && !group.some((member) => member.productId === window.productId);
  for (const window of all.filter((row) => !row.sharedSeasonId)) {
    const finished = Boolean(window.archivedAt) || window.status === "COMPLETED";
    const containing = [...snapshot.seasons.values()].filter((season) => !season.archivedAt && (finished || season.status !== "COMPLETED") && season.startDate <= window.startDate && window.endDate <= season.endDate
      && fits([...(existingGroups.get(season.id) ?? []), ...all.filter((row) => row.sharedSeasonId === season.id)], window));
    if (containing.length === 1) {
      existingGroups.set(containing[0].id, [...(existingGroups.get(containing[0].id) ?? []), window]);
      continue;
    }
    const group = newGroups.find((members) => fits(members, window) && members.some((member) => overlaps(member, window)));
    if (group) group.push(window);
    else newGroups.push([window]);
  }

  const reviewed = (windows: Window[]) => windows.map((window) => ({ id: window.id, version: window.version }));
  return {
    shopId: env().SHOP_ID,
    groups: [
      ...[...existingGroups].map(([seasonId, windows]) => ({
        action: "MAP" as const, confirmed: false, season: { id: seasonId, version: snapshot.seasons.get(seasonId)!.version }, windows: reviewed(windows),
      })),
      ...newGroups.map((windows) => ({
        action: "MAP" as const,
        confirmed: false,
        season: {
          id: randomUUID(),
          create: {
            nameFi: "",
            nameEn: "",
            startDate: windows.map((window) => window.startDate).sort()[0],
            endDate: windows.map((window) => window.endDate).sort().at(-1)!,
            status: suggestedStatus(windows),
          },
        },
        windows: reviewed(windows),
      })),
    ],
    leftOut: [],
  };
}

function countWindows(snapshot: Snapshot) {
  const windows = [...snapshot.windows.values()];
  const mapped = windows.filter((window) => window.sharedSeasonId).length;
  return { seasons: snapshot.seasons.size, windows: windows.length, mapped, unmapped: windows.length - mapped };
}

/** Totals the mapping must never change. */
export async function getMappingInvariants(reader: Reader) {
  const { SHOP_ID } = env();
  const [orderTotals] = await reader.select({
    orders: count(),
    volumeMl: sum(orders.volumeMl).mapWith(Number),
    itemSubtotalCents: sum(orders.itemSubtotalCents).mapWith(Number),
    finalTotalCents: sum(orders.finalTotalCents).mapWith(Number),
  }).from(orders).where(eq(orders.shopId, SHOP_ID));
  const [capacityTotals] = await reader.select({
    availabilityRows: count(),
    capacityMl: sum(availability.capacityMl).mapWith(Number),
    reservedMl: sum(availability.reservedMl).mapWith(Number),
  }).from(availability).where(eq(availability.shopId, SHOP_ID));
  return { ...orderTotals, ...capacityTotals };
}

async function loadInventory(reader: Reader, snapshot: Snapshot) {
  const { SHOP_ID, SHOP_TIMEZONE } = env();
  const [shop] = await reader.select({ timezone: shops.timezone }).from(shops).where(eq(shops.id, SHOP_ID));
  const productRows = await reader.select({ id: products.id, nameFi: products.nameFi }).from(products).where(eq(products.shopId, SHOP_ID));
  const futureRows = await reader.select({
    windowId: availability.seasonId,
    productId: availability.productId,
    days: count(),
    capacityMl: sum(availability.capacityMl).mapWith(Number),
    reservedMl: sum(availability.reservedMl).mapWith(Number),
  }).from(availability)
    .where(and(eq(availability.shopId, SHOP_ID), gte(availability.businessDate, todayInTimezone(shop?.timezone ?? SHOP_TIMEZONE))))
    .groupBy(availability.seasonId, availability.productId);
  const productNames = new Map(productRows.map((product) => [product.id, product.nameFi]));
  const future = new Map(futureRows.map((row) => [row.windowId, { days: row.days, capacityMl: row.capacityMl, reservedMl: row.reservedMl }]));
  const windows = [...snapshot.windows.values()];
  return {
    unmappedWindows: windows.filter((window) => !window.sharedSeasonId).map((window) => ({
      id: window.id,
      version: window.version,
      product: productNames.get(window.productId) ?? window.productId,
      nameFi: window.nameFi,
      nameEn: window.nameEn,
      startDate: window.startDate,
      endDate: window.endDate,
      status: window.status,
      archived: Boolean(window.archivedAt),
      openOrders: snapshot.openOrders.get(window.id) ?? 0,
      futureCapacity: future.get(window.id) ?? { days: 0, capacityMl: 0, reservedMl: 0 },
    })),
    overlappingWindows: windows.flatMap((window, index) => windows.slice(index + 1)
      .filter((other) => other.productId === window.productId && overlaps(window, other))
      .map((other) => ({ product: productNames.get(window.productId) ?? window.productId, windowIds: [window.id, other.id] }))),
    existingSeasons: [...snapshot.seasons.values()].map((season) => ({
      id: season.id, version: season.version, nameFi: season.nameFi, nameEn: season.nameEn, startDate: season.startDate, endDate: season.endDate, status: season.status, archived: Boolean(season.archivedAt),
    })),
    /** Orders and future capacity that belong to no harvest window. Mapping leaves them alone; #486 and #489 handle them. */
    withoutHarvestWindow: {
      openOrders: snapshot.openOrders.get(null) ?? 0,
      futureCapacity: futureRows.filter((row) => row.windowId === null).map((row) => ({
        product: productNames.get(row.productId) ?? row.productId, days: row.days, capacityMl: row.capacityMl, reservedMl: row.reservedMl,
      })),
    },
  };
}

/** Read-only report. Without a plan it suggests one; with a plan it rechecks the operator's edits. */
export async function previewSeasonMapping(database: Database, planInput?: unknown) {
  const reviewedPlan = planInput === undefined ? undefined : parsePlan(planInput);
  const snapshot = await loadSnapshot(database);
  const plan = reviewedPlan ?? suggestPlan(snapshot);
  const groups = plan.groups.map((group) => {
    const applied = isApplied(snapshot, group);
    const conflicts = applied ? [] : findConflicts(snapshot, group);
    return { seasonId: group.season.id, action: group.action, confirmed: group.confirmed, windows: group.windows.length, state: applied ? "ALREADY_APPLIED" as const : conflicts.length ? "BLOCKED" as const : "READY" as const, conflicts };
  });
  const before = countWindows(snapshot);
  const after = { ...before };
  plan.groups.forEach((group, index) => {
    if (groups[index].state !== "READY") return;
    const change = group.action === "MAP" ? group.windows.length : -group.windows.length;
    after.mapped += change;
    after.unmapped -= change;
    if ("create" in group.season) after.seasons += 1;
  });
  return {
    plan,
    stale: findStaleRows(snapshot, plan),
    groups,
    counts: { before, afterReadyGroups: after },
    invariants: await getMappingInvariants(database),
    inventory: await loadInventory(database, snapshot),
  };
}

async function writeGroup(tx: SeasonTransaction, group: Group, actor: string) {
  const { SHOP_ID } = env();
  if ("create" in group.season) await insertSharedSeason(tx, { id: group.season.id, ...group.season.create }, actor);
  const from = group.action === "MAP" ? null : group.season.id;
  const to = group.action === "MAP" ? group.season.id : null;
  const now = new Date().toISOString();
  for (const window of group.windows) {
    const [updated] = await tx.update(harvestSeasons)
      .set({ sharedSeasonId: to, updatedAt: now, version: sql`${harvestSeasons.version} + 1` })
      .where(and(eq(harvestSeasons.id, window.id), eq(harvestSeasons.shopId, SHOP_ID), eq(harvestSeasons.version, window.version)))
      .returning({ version: harvestSeasons.version, productId: harvestSeasons.productId });
    if (!updated) throw new DomainError("STALE_VERSION", "Harvest season changed", 409);
    await tx.insert(auditEntries).values({
      id: randomUUID(),
      shopId: SHOP_ID,
      actor,
      action: group.action === "MAP" ? "harvest_season.mapped" : "harvest_season.unmapped",
      entityType: "harvest_season",
      entityId: window.id,
      detailsJson: JSON.stringify({ productId: updated.productId, before: { sharedSeasonId: from, version: window.version }, after: { sharedSeasonId: to, version: updated.version } }),
      createdAt: now,
    });
  }
}

export type MappingGroupResult = {
  seasonId: string;
  action: Group["action"];
  state: "APPLIED" | "ALREADY_APPLIED" | "BLOCKED" | "NOT_CONFIRMED" | "NOT_RUN";
  conflicts: MappingConflict[];
};

/**
 * Applies the confirmed groups, each in its own transaction. Every transaction rechecks the whole plan first, so a row
 * changed or created since the review stops the run before that group writes; the first group's check covers a stale
 * plan before anything is written. Groups already applied are skipped, which makes a retry safe.
 */
export async function applySeasonMapping(database: Database, planInput: unknown, actor: string) {
  const plan = parsePlan(planInput);
  const before = { counts: countWindows(await loadSnapshot(database)), invariants: await getMappingInvariants(database) };
  const results: MappingGroupResult[] = [];
  let stopped: { code: string; message: string; detail?: unknown } | null = null;

  for (const group of plan.groups) {
    const base = { seasonId: group.season.id, action: group.action };
    if (!group.confirmed || stopped) {
      results.push({ ...base, state: group.confirmed ? "NOT_RUN" : "NOT_CONFIRMED", conflicts: [] });
      continue;
    }
    try {
      results.push(await database.transaction(async (tx): Promise<MappingGroupResult> => {
        const snapshot = await loadSnapshot(tx);
        const stale = findStaleRows(snapshot, plan);
        if (stale.length) throw new DomainError("STALE_VERSION", "Harvest windows or seasons changed since the review. Preview again.", 409, undefined, stale);
        if (isApplied(snapshot, group)) return { ...base, state: "ALREADY_APPLIED", conflicts: [] };
        const conflicts = findConflicts(snapshot, group);
        if (conflicts.length) return { ...base, state: "BLOCKED", conflicts };
        await writeGroup(tx, group, actor);
        return { ...base, state: "APPLIED", conflicts: [] };
      }));
    } catch (error) {
      // Earlier groups are committed, so report them instead of only the error.
      if (!results.some((result) => result.state === "APPLIED")) throw error;
      stopped = error instanceof DomainError ? { code: error.code, message: error.message, detail: error.detail } : { code: "UNEXPECTED", message: "The database refused a group. Retry the same plan.", detail: String(error instanceof Error ? error.cause ?? error : error) };
      results.push({ ...base, state: "NOT_RUN", conflicts: [] });
    }
  }

  return {
    results,
    stopped,
    before,
    after: { counts: countWindows(await loadSnapshot(database)), invariants: await getMappingInvariants(database) },
  };
}

/**
 * The plan that reverses this one, for the caller to save before applying: a run that commits and then loses its
 * connection stays reversible. Groups that end up not applied are harmless, because their windows have no season.
 */
export function undoSeasonMapping(planInput: unknown): SeasonMappingPlan | null {
  const plan = parsePlan(planInput);
  // Mapping moves each window exactly one version on, so a later edit by someone else makes the undo stale.
  const groups = plan.groups.filter((group) => group.action === "MAP" && group.confirmed).map((group) => ({
    action: "UNMAP" as const,
    confirmed: false,
    season: { id: group.season.id },
    windows: group.windows.map((window) => ({ id: window.id, version: window.version + 1 })),
  }));
  return groups.length ? { shopId: plan.shopId, groups, leftOut: [] } : null;
}
