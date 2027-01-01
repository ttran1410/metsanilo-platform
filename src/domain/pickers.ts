import { randomUUID } from "node:crypto";
import { and, asc, count, desc, eq, inArray, sql, type SQL } from "drizzle-orm";
import type { Database } from "@/db/client";
import { auditEntries, notifications, pickers, shops } from "@/db/schema";
import type { AdminListQuery } from "@/lib/admin-list-query";
import { paged } from "@/lib/admin-list-query";
import { env } from "@/lib/env";
import { addCalendarMonths, dateKeyInTimezone, type Locale } from "@/lib/format";
import { assertAdminActionContext, type AdminActionContext } from "./admin-action-context";
import { keepPurchasesOf, pickersOwed } from "./berry-purchases";
import { DomainError } from "./errors";
import { normalizeMobile } from "./order-input";
import { settingsConflict } from "./settings-conflict";
import { shopCountry } from "./shop-location";
import { shopTimezone } from "./shop-time";
import { APPLICATION_KEPT_MONTHS, FORMER_TEAM_KEPT_MONTHS, type PickerStatus, type PickerTime, type PickerView } from "./picker-values";
import { withBusyRetry } from "./payment-retry";
import { countComingTrips, deleteTripAnswersOf, freeComingPlaces, lastAnsweredTripDays } from "./picking-trips";
import { matchesText } from "./text-search";
import { withoutFields } from "./without-fields";

/** People who want to pick berries with the shop (#1185). Kept apart from customers, even when it is the same person. */

type PickerRow = typeof pickers.$inferSelect;
/** What a person wrote in the shop's form, about themselves (#1186). */
export type PickerAnswers = Pick<PickerRow, "name" | "town" | "weekdays" | "evenings" | "weekends" | "hasCar" | "experience" | "message"> & { language: Locale };
export type Picker = Omit<PickerRow, "shopId" | "applicationKey" | "pendingAnswersJson" | "linkToken"> & {
  /** A later sign-up from the same number, until staff use it or keep the old answers. */
  pendingAnswers: PickerAnswers | null;
  /** Planned trips today or later that the person holds a place on (#1189). Only in reads. */
  comingTrips?: number;
};
/** What a person in the admin writes about a picker. The mobile is as typed; the server reads it with the shop's country. */
export type PickerDetails = Pick<Picker, "name" | "mobile" | "town" | "weekdays" | "evenings" | "weekends" | "hasCar" | "experience">;
type Expected = { expectedVersion: number; /** The `updatedAt` read with that version, so a conflict names who changed what. */ expectedUpdatedAt?: string };

const DETAIL_FIELDS = ["name", "mobile", "town", "weekdays", "evenings", "weekends", "hasCar", "experience"] as const satisfies ReadonlyArray<keyof PickerDetails>;

/** Which status can follow which. Nobody goes back to New, which only the shop's form gives. */
const NEXT_STATUSES: Record<PickerStatus, readonly PickerStatus[]> = {
  NEW: ["CALLED", "TEAM", "DECLINED"],
  CALLED: ["TEAM", "DECLINED"],
  TEAM: ["DECLINED"],
  DECLINED: ["TEAM"],
};

const VIEW_STATUSES: Record<PickerView, readonly PickerStatus[] | null> = { all: null, decide: ["NEW", "CALLED"], team: ["TEAM"], declined: ["DECLINED"] };
const STATUS_ORDER = sql`case ${pickers.status} when 'NEW' then 0 when 'CALLED' then 1 when 'TEAM' then 2 else 3 end`;

const ANSWER_FIELDS = ["name", "town", "weekdays", "evenings", "weekends", "hasCar", "experience", "message", "language"] as const satisfies ReadonlyArray<keyof PickerAnswers>;

// Never the link's secret: staff get it only through `getOrMakePickerLink`, which needs `pickers.manage` (#1190).
const shown = (row: PickerRow): Picker => ({ ...withoutFields(row, ["shopId", "applicationKey", "pendingAnswersJson", "linkToken"]), pendingAnswers: row.pendingAnswersJson ? JSON.parse(row.pendingAnswersJson) as PickerAnswers : null });

/** `actor` is `public` for the shop's form. */
function auditEntry(context: { actor: { id: string }; shop: { id: string } }, action: string, pickerId: string, details: Record<string, unknown>, createdAt: string) {
  // Never the name, phone, town, message or note: the audit log is kept longer than the picker.
  return { id: randomUUID(), shopId: context.shop.id, actor: context.actor.id, action, entityType: "picker", entityId: pickerId, detailsJson: JSON.stringify(details), createdAt };
}

function phoneTaken(pickerId: string) {
  return new DomainError("PICKER_PHONE_TAKEN", "Another picker has this phone number", 409, undefined, { pickerId });
}

// Drizzle wraps driver errors, so the SQLite message can sit on `cause`.
function isPhoneViolation(error: unknown) {
  for (let current = error; current instanceof Error; current = current.cause) if (current.message.includes("UNIQUE constraint failed: pickers.shop_id, pickers.mobile")) return true;
  return false;
}

async function assertPhoneFree(database: Pick<Database, "query">, shopId: string, mobile: string, exceptId?: string) {
  const other = await database.query.pickers.findFirst({ columns: { id: true }, where: and(eq(pickers.shopId, shopId), eq(pickers.mobile, mobile)) });
  if (other && other.id !== exceptId) throw phoneTaken(other.id);
}

async function readMobile(database: Pick<Database, "select">, shopId: string, mobile: string) {
  const saved = normalizeMobile(mobile, await shopCountry(database, shopId));
  if (!saved) throw new DomainError("VALIDATION_ERROR", "Invalid phone number", 422, { mobile: "INVALID_PHONE" });
  return saved;
}

/** The row, after a check that it is the one the person read. */
async function current(database: Pick<Database, "query" | "select">, context: AdminActionContext, id: string, { expectedVersion, expectedUpdatedAt }: Expected) {
  const row = await database.query.pickers.findFirst({ where: and(eq(pickers.id, id), eq(pickers.shopId, context.shop.id)) });
  if (!row) throw new DomainError("NOT_FOUND", "Picker not found", 404);
  if (row.version !== expectedVersion) throw await settingsConflict(database, { shopId: context.shop.id, entityType: "picker", entityId: id, message: "This picker changed. Reload and try again.", since: expectedUpdatedAt });
  return row;
}

/** Writes the change only if nobody else did meanwhile, then its audit entry. */
async function write(tx: Pick<Database, "update" | "insert" | "query">, context: AdminActionContext, before: PickerRow, values: Partial<PickerRow>, action: string, details: Record<string, unknown>) {
  const now = new Date().toISOString();
  const [updated] = await tx.update(pickers).set({ ...values, version: before.version + 1, updatedAt: now })
    .where(and(eq(pickers.id, before.id), eq(pickers.shopId, context.shop.id), eq(pickers.version, before.version))).returning()
    .catch(async (error: unknown) => { if (isPhoneViolation(error) && values.mobile) await assertPhoneFree(tx, context.shop.id, values.mobile, before.id); throw error; });
  if (!updated) throw new DomainError("STALE_VERSION", "This picker changed. Reload and try again.", 409);
  await tx.insert(auditEntries).values(auditEntry(context, action, before.id, details, now));
  return shown(updated);
}

export async function listPickers(database: Database, context: AdminActionContext, query: AdminListQuery, filters: { view?: PickerView; canCome?: PickerTime; hasCar?: boolean } = {}) {
  assertAdminActionContext(context);
  const shopId = context.shop.id;
  const statuses = VIEW_STATUSES[filters.view ?? "all"];
  const where = and(
    eq(pickers.shopId, shopId),
    statuses ? inArray(pickers.status, [...statuses]) : undefined,
    filters.canCome ? eq(pickers[filters.canCome], true) : undefined,
    filters.hasCar === undefined ? undefined : eq(pickers.hasCar, filters.hasCar),
    query.q ? matchesText(query.q, [pickers.name, pickers.town], { column: pickers.mobile, country: await shopCountry(database, shopId) }) : undefined,
  );
  const [{ total }] = await database.select({ total: count() }).from(pickers).where(where);
  const page = Math.min(query.page, Math.max(1, Math.ceil(total / query.pageSize)));
  const effective = { ...query, page, offset: (page - 1) * query.pageSize };
  const rows = await database.select().from(pickers).where(where).orderBy(STATUS_ORDER, desc(pickers.createdAt), asc(pickers.id)).limit(query.pageSize).offset(effective.offset);
  // The tabs count the whole shop, whatever the search and filters.
  const sum = (condition: SQL) => sql<number>`coalesce(sum(case when ${condition} then 1 else 0 end), 0)`.mapWith(Number);
  const [summary] = await database.select({
    all: count(),
    decide: sum(inArray(pickers.status, ["NEW", "CALLED"])),
    team: sum(eq(pickers.status, "TEAM")),
    declined: sum(eq(pickers.status, "DECLINED")),
  }).from(pickers).where(eq(pickers.shopId, shopId));
  // Whether people can sign up in the shop. A value that cannot be read counts as off, as in the shop.
  const shop = await database.query.shops.findFirst({ columns: { pickersVisible: true }, where: eq(shops.id, shopId) });
  const coming = await countComingTrips(database, shopId, rows.map(({ id }) => id));
  return { ...paged(rows.map((row) => ({ ...shown(row), comingTrips: coming.get(row.id) ?? 0 })), total, effective), summary, pageVisible: shop?.pickersVisible === true };
}

export async function getPicker(database: Database, context: AdminActionContext, id: string) {
  assertAdminActionContext(context);
  const row = await database.query.pickers.findFirst({ where: and(eq(pickers.id, id), eq(pickers.shopId, context.shop.id)) });
  if (!row) throw new DomainError("NOT_FOUND", "Picker not found", 404);
  return { ...shown(row), comingTrips: (await countComingTrips(database, context.shop.id, [id])).get(id) ?? 0 };
}

/** For the menu: people who wait for a yes or a no. */
export async function countPickersToDecide(database: Pick<Database, "select">, shopId: string) {
  const [{ total }] = await database.select({ total: count() }).from(pickers).where(and(eq(pickers.shopId, shopId), inArray(pickers.status, ["NEW", "CALLED"])));
  return total;
}

/**
 * Somebody who called or asked in person, so they start as Called. Only an adult who lives in Finland may pick with the
 * shop: the person in the admin confirms it, and it is not stored, because nobody is saved without it.
 */
export async function createPicker(database: Database, context: AdminActionContext, input: PickerDetails & { confirmedAdultInFinland: boolean }) {
  assertAdminActionContext(context);
  const { confirmedAdultInFinland, ...details } = input;
  if (confirmedAdultInFinland !== true) throw new DomainError("VALIDATION_ERROR", "A picker must be 18 or over and live in Finland", 422, { confirmedAdultInFinland: "REQUIRED" });
  return database.transaction(async (tx) => {
    const shopId = context.shop.id;
    const mobile = await readMobile(tx, shopId, details.mobile);
    await assertPhoneFree(tx, shopId, mobile);
    const now = new Date().toISOString();
    const [created] = await tx.insert(pickers).values({ ...details, id: randomUUID(), shopId, mobile, status: "CALLED", createdAt: now, updatedAt: now }).returning()
      .catch(async (error: unknown) => { if (isPhoneViolation(error)) await assertPhoneFree(tx, shopId, mobile); throw error; });
    await tx.insert(auditEntries).values(auditEntry(context, "picker.created", created.id, { status: created.status }, now));
    return shown(created);
  });
}

/** Changes the details. A number that was not changed is not read again, and nothing changed writes nothing. */
export async function updatePicker(database: Database, context: AdminActionContext, id: string, input: Partial<PickerDetails> & Expected) {
  assertAdminActionContext(context);
  return database.transaction(async (tx) => {
    const before = await current(tx, context, id, input);
    const values: Partial<PickerDetails> = Object.fromEntries(DETAIL_FIELDS.filter((field) => input[field] !== undefined).map((field) => [field, input[field]]));
    if (values.mobile !== undefined) {
      values.mobile = await readMobile(tx, context.shop.id, values.mobile);
      await assertPhoneFree(tx, context.shop.id, values.mobile, id);
    }
    const changedFields = DETAIL_FIELDS.filter((field) => values[field] !== undefined && values[field] !== before[field]);
    if (!changedFields.length) return shown(before);
    return write(tx, context, before, values, "picker.updated", { changedFields });
  });
}

export async function savePickerNote(database: Database, context: AdminActionContext, id: string, input: { note: string | null } & Expected) {
  assertAdminActionContext(context);
  return database.transaction(async (tx) => {
    const before = await current(tx, context, id, input);
    const note = input.note?.trim() || null;
    if (note === before.note) return shown(before);
    return write(tx, context, before, { note }, "picker.note_saved", { changedFields: ["note"] });
  });
}

export async function changePickerStatus(database: Database, context: AdminActionContext, id: string, input: { status: PickerStatus } & Expected) {
  assertAdminActionContext(context);
  // The picker may answer a trip on their own page at the same moment: the later one runs again and sees the first (#1495).
  return withBusyRetry(() => database.transaction(async (tx) => {
    const before = await current(tx, context, id, input);
    if (!NEXT_STATUSES[before.status].includes(input.status)) throw new DomainError("INVALID_TRANSITION", `A picker cannot go from ${before.status} to ${input.status}`, 409);
    // Keep `from` and `to`: `findOldPickers` reads them to know who was in the team and when they left it.
    // Leaving the team stops the private link for good: coming back needs a new one (#1190).
    if (before.status === "TEAM") await freeComingPlaces(tx, context, id, new Date().toISOString());
    return write(tx, context, before, { status: input.status, ...(before.status === "TEAM" && { linkToken: null }) }, "picker.status_changed", { changedFields: ["status"], from: before.status, to: input.status });
  }));
}

/** Staff use the answers of a later sign-up, or keep the old ones. Either way the new answers are gone after it (#1186). */
export async function settlePickerAnswers(database: Database, context: AdminActionContext, id: string, input: { choice: "use" | "keep" } & Expected) {
  assertAdminActionContext(context);
  return database.transaction(async (tx) => {
    const before = await current(tx, context, id, input);
    if (!before.pendingAnswersJson) throw new DomainError("NO_NEW_ANSWERS", "This picker has no new answers. Reload and try again.", 409);
    if (input.choice === "keep") return write(tx, context, before, { pendingAnswersJson: null }, "picker.answers_kept", {});
    const sent = JSON.parse(before.pendingAnswersJson) as PickerAnswers;
    // A sign-up without a message keeps the old one: the preview shows no message then, so staff would not see it go.
    const answers = { ...sent, message: sent.message ?? before.message };
    const changedFields = ANSWER_FIELDS.filter((field) => answers[field] !== before[field]);
    return write(tx, context, before, { ...answers, pendingAnswersJson: null }, "picker.answers_used", { changedFields });
  });
}

/** What somebody sends in the shop's form. Only an adult who lives in Finland can send it, so that is not stored. */
export type PickerApplication = Omit<PickerAnswers, "message"> & { message?: string | null; mobile: string; idempotencyKey: string; /** The form's trap field was filled: thanked, and nothing saved. */ robot?: boolean };

/**
 * Somebody signs up in the shop (#1186). The answer is the same for a new number and a known one, so nobody can find out
 * from the form who is a picker. A known number keeps its details: the new answers wait for staff, somebody in Not now is
 * back in New, and the 12 months of the privacy notice start again. The same request key again changes nothing,
 * whatever it carries, so sending again never signs up twice.
 */
export async function applyAsPicker(database: Database, application: PickerApplication) {
  const { SHOP_ID: shopId } = env();
  const shop = await database.query.shops.findFirst({ columns: { pickersVisible: true }, where: eq(shops.id, shopId) });
  if (shop?.pickersVisible !== true) throw new DomainError("NOT_AVAILABLE", "The shop takes no new pickers now", 404);
  const { mobile: typed, idempotencyKey, robot, ...rest } = application;
  // After the page check, so a robot cannot tell an open page from a closed one either.
  if (robot) return { received: true as const };
  const answers: PickerAnswers = { name: rest.name.trim(), town: rest.town.trim(), weekdays: rest.weekdays, evenings: rest.evenings, weekends: rest.weekends, hasCar: rest.hasCar, experience: rest.experience, message: rest.message?.trim() || null, language: rest.language };
  const mobile = await readMobile(database, shopId, typed);
  const save = () => database.transaction(async (tx) => {
    if (await tx.query.pickers.findFirst({ columns: { id: true }, where: and(eq(pickers.shopId, shopId), eq(pickers.applicationKey, idempotencyKey)) })) return;
    const known = await tx.query.pickers.findFirst({ where: and(eq(pickers.shopId, shopId), eq(pickers.mobile, mobile)) });
    const now = new Date().toISOString();
    const audit = (action: string, pickerId: string, details: Record<string, unknown>) => tx.insert(auditEntries).values(auditEntry({ actor: { id: "public" }, shop: { id: shopId } }, action, pickerId, details, now));
    let pickerId: string;
    if (!known) {
      pickerId = randomUUID();
      await tx.insert(pickers).values({ ...answers, id: pickerId, shopId, mobile, status: "NEW", applicationKey: idempotencyKey, createdAt: now, updatedAt: now });
      await audit("picker.applied", pickerId, { status: "NEW" });
    } else {
      pickerId = known.id;
      // Back to New only from Not now: somebody who was called or is in the team keeps their place.
      const status = known.status === "DECLINED" ? "NEW" : known.status;
      await tx.update(pickers).set({ pendingAnswersJson: JSON.stringify(answers), pendingAt: now, applicationKey: idempotencyKey, status, version: known.version + 1, updatedAt: now })
        .where(and(eq(pickers.id, known.id), eq(pickers.shopId, shopId)));
      await audit("picker.applied_again", pickerId, { status });
      // Keep `from` and `to`, as staff's moves do: `findOldPickers` reads them.
      if (status !== known.status) await audit("picker.status_changed", pickerId, { changedFields: ["status"], from: known.status, to: status });
    }
    // The same words for a new and a known number, and no name: notifications are never deleted.
    await tx.insert(notifications).values({ id: randomUUID(), shopId, eventKey: `picker:${pickerId}:applied:${randomUUID()}`, category: "NEW_PICKER", title: "New picker application", body: "Somebody signed up in the shop.", pickerId, createdAt: now });
  });
  // Two sends at the same moment: the second finds the first by its key or its number.
  await save().catch((error: unknown) => isUniqueViolation(error) ? save() : Promise.reject(error));
  return { received: true as const };
}

function isUniqueViolation(error: unknown) {
  for (let current = error; current instanceof Error; current = current.cause) if (current.message.includes("UNIQUE constraint failed: pickers.")) return true;
  return false;
}

export type OldPicker = Pick<Picker, "id" | "name" | "version"> & {
  /**
   * Never in the team: counted from the day they were added (`ADDED`), our last answer (`ANSWERED`) or their last sign-up
   * in the shop (`SIGNED_UP_AGAIN`). Was in the team: from leaving it (`LEFT_TEAM`), the day of a later trip they answered
   * (`LAST_TRIP`), or a later sign-up, whichever keeps them longest.
   */
  reason: "ADDED" | "ANSWERED" | "SIGNED_UP_AGAIN" | "LEFT_TEAM" | "LAST_TRIP";
  /** The shop's day the time counts from. */
  since: string;
};

/**
 * Who the privacy notice says must be deleted by now, by the shop's date. Nobody in the team is old. The team history
 * comes from the `picker.status_changed` entries, which nothing deletes. The 24 months count from the later of leaving the
 * team and the day of the last trip they answered (#1190). A purchase needs somebody in the team or an answer
 * to that trip, so its day is never later than both and needs no rule of its own (#1191). Whom the shop still owes money
 * is left out until it is paid: To pay shows them.
 */
async function findOldPickers(database: Pick<Database, "select" | "selectDistinct">, shopId: string, now: Date): Promise<OldPicker[]> {
  const rows = await database.select({ id: pickers.id, name: pickers.name, version: pickers.version, createdAt: pickers.createdAt, pendingAt: pickers.pendingAt }).from(pickers)
    .where(and(eq(pickers.shopId, shopId), inArray(pickers.status, ["NEW", "CALLED", "DECLINED"])));
  if (!rows.length) return [];
  const moves = await database.select({
    pickerId: auditEntries.entityId,
    from: sql<string | null>`json_extract(${auditEntries.detailsJson}, '$.from')`,
    to: sql<string | null>`json_extract(${auditEntries.detailsJson}, '$.to')`,
    createdAt: auditEntries.createdAt,
  }).from(auditEntries).where(and(eq(auditEntries.shopId, shopId), eq(auditEntries.entityType, "picker"), eq(auditEntries.action, "picker.status_changed"), inArray(auditEntries.entityId, rows.map(({ id }) => id))));
  const owed = await pickersOwed(database, shopId, rows.map(({ id }) => id));
  const lastTrips = await lastAnsweredTripDays(database, shopId, rows.map(({ id }) => id));
  const timezone = await shopTimezone(database, shopId);
  const today = dateKeyInTimezone(timezone, now);
  const latest = (times: string[]) => times.sort().at(-1);
  const day = (time: string) => dateKeyInTimezone(timezone, time);
  return rows.filter(({ id }) => !owed.has(id)).flatMap(({ createdAt, pendingAt, ...picker }): OldPicker[] => {
    const own = moves.filter(({ pickerId }) => pickerId === picker.id);
    const leftTeam = latest(own.filter(({ from }) => from === "TEAM").map((move) => move.createdAt));
    const wasInTeam = own.some(({ to }) => to === "TEAM");
    const lastMove = latest(own.map((move) => move.createdAt));
    // A sign-up that moved somebody from Not now to New writes its move at the same moment, so it counts as the sign-up.
    const signedUp = pendingAt && (!lastMove || pendingAt >= lastMove) ? pendingAt : null;
    const application: Omit<OldPicker, "id" | "name" | "version"> = signedUp ? { reason: "SIGNED_UP_AGAIN", since: day(signedUp) } : { reason: own.length ? "ANSWERED" : "ADDED", since: day(latest([createdAt, ...own.map((move) => move.createdAt)])!) };
    const keptAfterApplication = addCalendarMonths(application.since, APPLICATION_KEPT_MONTHS);
    if (!wasInTeam) return today > keptAfterApplication ? [{ ...picker, ...application }] : [];
    const left = day(leftTeam ?? createdAt);
    const lastTrip = lastTrips.get(picker.id);
    const team = lastTrip && lastTrip > left ? { reason: "LAST_TRIP" as const, since: lastTrip } : { reason: "LEFT_TEAM" as const, since: left };
    const keptAfterTeam = addCalendarMonths(team.since, FORMER_TEAM_KEPT_MONTHS);
    // Somebody who left the team and signed up again is kept until the later of the two times.
    const later = pendingAt && keptAfterApplication > keptAfterTeam ? { ...application, kept: keptAfterApplication } : { ...team, kept: keptAfterTeam };
    return today > later.kept ? [{ ...picker, reason: later.reason, since: later.since }] : [];
  }).sort((a, b) => a.since.localeCompare(b.since) || a.id.localeCompare(b.id));
}

/** Only `pickers.manage` sees this, because it leads to deleting. */
export async function listOldPickers(database: Database, context: AdminActionContext, { now = new Date() } = {}) {
  assertAdminActionContext(context);
  return { items: await findOldPickers(database, context.shop.id, now) };
}

/**
 * Deletes the old pickers the person saw, after deciding again what is too old. When one of them changed meanwhile, for
 * example joined the team or has an unpaid purchase, nothing is deleted.
 * What the shop bought from them stays, with the name (#1191). One audit entry says how many, without who (#1187).
 */
export async function deleteOldPickers(database: Database, context: AdminActionContext, input: { pickers: Array<{ id: string; expectedVersion: number }> }, { now = new Date() } = {}) {
  assertAdminActionContext(context);
  const shopId = context.shop.id;
  return database.transaction(async (tx) => {
    const seen = new Map(input.pickers.map(({ id, expectedVersion }) => [id, expectedVersion]));
    const rows = await tx.select({ id: pickers.id, version: pickers.version }).from(pickers).where(and(eq(pickers.shopId, shopId), inArray(pickers.id, [...seen.keys()])));
    const owed = await pickersOwed(tx, shopId, rows.map(({ id }) => id));
    if (rows.some(({ id, version }) => seen.get(id) !== version || owed.has(id))) throw new DomainError("STALE_VERSION", "Somebody changed one of these pickers. Look at the list again.", 409);
    const old = (await findOldPickers(tx, shopId, now)).filter(({ id }) => seen.has(id));
    if (!old.length) return { deleted: 0 };
    // Their answers to trips go with them, also through the foreign key (#1189).
    const answers = await deleteTripAnswersOf(tx, shopId, old.map(({ id }) => id));
    const purchasesKept = await keepPurchasesOf(tx, shopId, old.map(({ id }) => id));
    await tx.delete(pickers).where(and(eq(pickers.shopId, shopId), inArray(pickers.id, old.map(({ id }) => id))));
    const formerTeam = old.filter(({ reason }) => reason === "LEFT_TEAM" || reason === "LAST_TRIP").length;
    const entryId = randomUUID();
    await tx.insert(auditEntries).values({ id: entryId, shopId, actor: context.actor.id, action: "picker.old_deleted", entityType: "picker", entityId: entryId, detailsJson: JSON.stringify({ count: old.length, applications: old.length - formerTeam, formerTeam, tripAnswers: answers, purchasesKept }), createdAt: now.toISOString() });
    return { deleted: old.length };
  });
}

/** Deletes the person for good, in any status, except while the shop owes them money. What it bought from them stays, with the name (#1191). */
export async function deletePicker(database: Database, context: AdminActionContext, id: string, input: Expected) {
  assertAdminActionContext(context);
  return database.transaction(async (tx) => {
    const before = await current(tx, context, id, input);
    if ((await pickersOwed(tx, context.shop.id, [id])).size) throw new DomainError("PICKER_HAS_UNPAID", "The shop still owes this person for berries. Pay it or cancel the record in To pay first.", 409);
    // Their answers to trips go with them, and their places become free (#1189).
    const answers = await deleteTripAnswersOf(tx, context.shop.id, [id]);
    const purchasesKept = await keepPurchasesOf(tx, context.shop.id, [id]);
    const deleted = await tx.delete(pickers).where(and(eq(pickers.id, id), eq(pickers.shopId, context.shop.id), eq(pickers.version, before.version))).returning({ id: pickers.id });
    if (!deleted.length) throw new DomainError("STALE_VERSION", "This picker changed. Reload and try again.", 409);
    await tx.insert(auditEntries).values(auditEntry(context, "picker.deleted", id, { status: before.status, tripAnswers: answers, purchasesKept }, new Date().toISOString()));
    return { deleted: true, id };
  });
}
