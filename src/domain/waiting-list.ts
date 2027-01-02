import { createHash, randomUUID } from "node:crypto";
import { and, asc, countDistinct, eq, getTableColumns, gt, gte, inArray, isNull, notInArray, or, sql } from "drizzle-orm";
import type { Database } from "@/db/client";
import { auditEntries, availability, conversations, customerIdentityKeys, customers, harvestSeasons, notifications, orders, packages, products, seasons, shops, waitingListEntries } from "@/db/schema";
import { addCalendarDays } from "@/lib/calendar-date";
import { paged, type AdminListQuery } from "@/lib/admin-list-query";
import { dateKeyInTimezone, formatStorefrontDate, localTimeInTimezone, todayInTimezone } from "@/lib/format";
import { env } from "@/lib/env";
import { assertAdminActionContext, type AdminActionContext } from "./admin-action-context";
import { getPublicCatalog } from "./availability";
import { customerSaleRow } from "./availability-resolver";
import { findClaimHolders, mobileClaimHash } from "./customer-identity";
import { DomainError } from "./errors";
import { DELETION_REASON_LENGTH } from "./order-deletion";
import { normalizeMobile } from "./order-input";
import { resolveSaleDay } from "./order-intake";
import { CLOSED_ORDER_STATUSES } from "./order-transitions";
import { shopCountry } from "./shop-location";
import { shopTimezone } from "./shop-time";
import { canOrderProduct, canTakeSeveral, reserveProducts } from "./storefront-offer";
import { ARCHIVE_DAYS, MAX_OPEN_PLACES, WAITING_LIST_FREE, WAITING_LIST_VIEWS, type WAITING_LIST_ASKED_VIA, type WAITING_LIST_STAFF_SOURCES, type WaitingListAction, type WaitingListView } from "./waiting-list-values";
import { realOrder } from "./test-orders";

/**
 * The waiting list (#1195): people who want litres of a full day. It works without the inbox; what knows both is in
 * `inbox/waiting-link.ts` (#1207). What is saved is the wish and the last question. The place in line, the view and who fits now are
 * worked out on reading, so every way litres come free counts and nothing is held for anybody.
 */

type Transaction = Parameters<Parameters<Database["transaction"]>[0]>[0];
type Reader = Database | Transaction;
type Entry = typeof waitingListEntries.$inferSelect;
/** `seasonEnd`: the last day of the harvest that a place without a day waits in, "" when staff completed or archived it, null for a place with a day. */
type Kept = Entry & { seasonEnd: string | null };

/** `fulfillmentDate` is null for any new day of one harvest, which `waitWindow` names as the shop's page showed it (#1209). */
/** `shownVolumeMl`: the litres of the whole wish as the shop's form showed them, which refuses a size changed meanwhile (#1369). */
export type WaitingWish = { productId: string; packageId: string; quantity: number; fulfillmentDate: string | null; waitWindow?: string; name: string; phone: string; language: "fi" | "en"; shownVolumeMl?: number };

export const placeChanged = () => new DomainError("STALE_VERSION", "Somebody else changed this place in line. Reload and try again.", 409);
const notFound = () => new DomainError("NOT_FOUND", "Place in line not found", 404);
/** One place has one conversation (#1207). */
export const placeLinked = () => new DomainError("WAITING_PLACE_LINKED", "This place in line is linked to another conversation. Unlink it first.", 409);

/**
 * When the harvest of a place without a day ends. A place that was made while the berry had no harvest keeps the date it
 * was made with, whatever harvests come later; it ends earlier only when staff shorten the berry's own sale dates.
 */
const seasonEnd = sql<string | null>`case
  when ${waitingListEntries.fulfillmentDate} is not null then null
  when ${waitingListEntries.harvestId} is not null then coalesce((
    select case when h.archived_at is not null or h.status = 'COMPLETED' or s.archived_at is not null or s.status = 'COMPLETED' then '' else h.end_date end
    from ${harvestSeasons} h left join ${seasons} s on s.id = h.shared_season_id where h.id = ${waitingListEntries.harvestId}), '')
  else coalesce(min(${waitingListEntries.waitsThrough}, (
    select p.available_through from ${products} p where p.id = ${waitingListEntries.productId}
      and not exists (select 1 from ${harvestSeasons} h where h.product_id = p.id and h.archived_at is null))), ${waitingListEntries.waitsThrough}, '')
end`;
const placeColumns = { ...getTableColumns(waitingListEntries), seasonEnd };

/** The first day of the Archive: when staff archived it, or the day after the day it waited for, whichever came first. */
function archivedOn(entry: Pick<Entry, "archivedAt" | "fulfillmentDate">, timezone: string) {
  const days = [entry.archivedAt && dateKeyInTimezone(timezone, entry.archivedAt), entry.fulfillmentDate && addCalendarDays(entry.fulfillmentDate, 1)].filter((day): day is string => !!day);
  return days.length ? days.sort()[0] : null;
}

/** The day the place is deleted, or null while it is open. Without a day, the end of its harvest deletes it at once, also from the Archive. */
function deletedOn(entry: Pick<Kept, "archivedAt" | "fulfillmentDate" | "seasonEnd">, timezone: string, today: string) {
  const from = archivedOn(entry, timezone);
  const archiveEnd = from && from <= today ? addCalendarDays(from, ARCHIVE_DAYS) : null;
  if (entry.seasonEnd === null) return archiveEnd;
  if (entry.seasonEnd < today) return today;
  const afterSeason = addCalendarDays(entry.seasonEnd, 1);
  return archiveEnd && (archiveEnd < afterSeason ? archiveEnd : afterSeason);
}

const NO_ANSWER_AFTER_MS = 2 * 60 * 60 * 1000;

export const isOpen = (entry: Pick<Kept, "archivedAt" | "fulfillmentDate" | "seasonEnd">, today: string) => !entry.archivedAt && (entry.fulfillmentDate ?? entry.seasonEnd ?? "") >= today;
const openPlaces = (shopId: string, today: string) => and(eq(waitingListEntries.shopId, shopId), isNull(waitingListEntries.archivedAt), or(gte(waitingListEntries.fulfillmentDate, today), sql`${seasonEnd} >= ${today}`));

export async function shopClock(reader: Pick<Database, "select">, shopId: string, now = new Date()) {
  const timezone = await shopTimezone(reader, shopId);
  return { timezone, today: todayInTimezone(timezone, now) };
}

/**
 * The litres free on the day, by the rules of an order without "Take this order anyway": a customer's on the website,
 * staff's in the admin, who may also order while the shop is paused and a berry hidden from the reservation page.
 * Throws why nobody can wait for the day: closed, past, today after the cutoff, or marked sold out.
 */
async function dayRoom(reader: Reader, shopId: string, wish: Pick<WaitingWish, "productId" | "packageId" | "quantity"> & { fulfillmentDate: string }, forStaff: boolean) {
  const { current, totalVolumeMl } = await resolveSaleDay(reader, { shopId, ...wish, allowOverride: false, forStaff });
  // Without an override a day without a plan is refused, so `current` is set. Staff already got the reason for a day sold out by hand.
  if (!current || current.manualSoldOut) throw new DomainError("DATE_CLOSED", "This day is marked sold out", 409);
  return { freeMl: Math.max(0, current.capacityMl - current.reservedMl), wantedMl: totalVolumeMl };
}

async function readPhone(reader: Pick<Database, "select">, shopId: string, phone: string) {
  const saved = normalizeMobile(phone, await shopCountry(reader, shopId));
  if (!saved) throw new DomainError("VALIDATION_ERROR", "Invalid phone number", 422, { phone: "REQUIRED" });
  return saved;
}

// Never the name or the number: the audit log is kept longer than the place.
const auditRow = (shopId: string, actor: string, action: string, entryId: string, details: Record<string, unknown>, createdAt: string) =>
  ({ id: randomUUID(), shopId, actor, action: `waiting_list.${action}`, entityType: "waiting_list_entry", entityId: entryId, detailsJson: JSON.stringify(details), createdAt });
export const audit = (tx: Pick<Database, "insert">, ...row: Parameters<typeof auditRow>) => tx.insert(auditEntries).values(auditRow(...row));

const sameWish = (entry: Entry, wish: WaitingWish & { phone: string }) =>
  entry.productId === wish.productId && entry.packageId === wish.packageId && entry.quantity === wish.quantity && entry.fulfillmentDate === wish.fulfillmentDate
  && entry.name === wish.name && entry.phone === wish.phone && entry.language === wish.language;

/** The harvest or sale dates of a place without a day. `startDate` is missing when only its end is known. */
type Period = { harvestId: string | null; waitsThrough: string | null; startDate?: string };
/** One number has one place without a day for the same time: a place from before the berry had a harvest counts for the harvest that began in its time. */
const samePeriod = (a: Period, b: Period) => a.harvestId && b.harvestId ? a.harvestId === b.harvestId
  : (!a.startDate || !b.waitsThrough || a.startDate <= b.waitsThrough) && (!b.startDate || !a.waitsThrough || b.startDate <= a.waitsThrough);

/** The number's open places, for the limit and for the one place per berry and day, or per berry and harvest. */
const openPlacesOf = (tx: Transaction, shopId: string, today: string, phone: string) => tx.select({ ...placeColumns, harvestStart: harvestSeasons.startDate }).from(waitingListEntries)
  .leftJoin(harvestSeasons, and(eq(harvestSeasons.id, waitingListEntries.harvestId), eq(harvestSeasons.shopId, waitingListEntries.shopId)))
  .where(and(openPlaces(shopId, today), eq(waitingListEntries.phone, phone)));

/** Before the place is looked for, so the answer says nothing about who waits. */
function assertShown({ shownVolumeMl }: WaitingWish, wantedMl: number) {
  if (shownVolumeMl !== undefined && shownVolumeMl !== wantedMl) throw new DomainError("PACKAGE_CHANGED", "The litres of this size have changed", 409);
}

/** The litres wanted and the harvest of a wish without a day. Refused when the harvest is another than the page showed, or any size fits a day now. */
async function newDaysRoom(tx: Transaction, wish: WaitingWish) {
  const catalog = await getPublicCatalog(tx);
  if (catalog && !catalog.shop.active) throw new DomainError("SHOP_PAUSED", "The web shop is paused", 409);
  const berry = catalog && reserveProducts(catalog, wish.language).find(({ id }) => id === wish.productId);
  const size = berry?.packages.find(({ id }) => id === wish.packageId);
  if (!catalog || !berry || !size) throw new DomainError("NOT_AVAILABLE", "Product is unavailable", 404);
  if (!canTakeSeveral(size) && wish.quantity !== 1) throw new DomainError("INVALID_QUANTITY", "Only the 10 litre package supports a selectable quantity", 422);
  assertShown(wish, size.volumeMl * wish.quantity);
  const window = catalog.newDayWindows[berry.id];
  if (!window || window.key !== wish.waitWindow) throw new DomainError("DATE_CLOSED", "This harvest is no longer the one that was shown", 409);
  if (canOrderProduct(berry)) throw new DomainError("DAY_HAS_ROOM", "There are free days now", 409);
  const { harvestId, startDate, endDate } = window;
  return { wantedMl: size.volumeMl * wish.quantity, period: { harvestId, waitsThrough: harvestId ? null : endDate, startDate } };
}

type Saving = { shopId: string; actor: string; createdBy: string | null; source: Entry["source"]; idempotencyKey: string; forStaff: boolean; /** The conversation of the same person (#1207). */ conversationId?: string | null };

/**
 * Saves a wish for a full day, or without a day for one harvest (#1209). The same number, berry and day again changes the first place and keeps its turn and its
 * question. Returns null when the number already waits for `MAX_OPEN_PLACES` days and nothing was saved.
 * Only staff link a place that exists (#1207): otherwise somebody who types another person's number in a chat and in the
 * form could turn that person's messages to themselves.
 */
async function savePlace(database: Database, wish: WaitingWish, saving: Saving): Promise<Entry | null> {
  const { shopId } = saving;
  const name = wish.name.trim();
  if (name.length < 2) throw new DomainError("VALIDATION_ERROR", "Write a name", 422, { name: "REQUIRED" });
  const wanted = { ...wish, name, phone: await readPhone(database, shopId, wish.phone) };
  return database.transaction(async (tx) => {
    const prior = await tx.query.waitingListEntries.findFirst({ where: and(eq(waitingListEntries.shopId, shopId), eq(waitingListEntries.idempotencyKey, saving.idempotencyKey)) });
    if (prior) {
      // A key is saved only with a new place. Refusing another wish under it would tell a customer whether the number
      // already waited, so the shop's form answers as if it was saved; staff are told.
      if (!sameWish(prior, wanted) && saving.forStaff) throw new DomainError("IDEMPOTENCY_CONFLICT", "Idempotency key already used with different data", 409);
      return prior;
    }
    let wantedMl: number;
    let period: Period = { harvestId: null, waitsThrough: null };
    if (wanted.fulfillmentDate === null) ({ wantedMl, period } = await newDaysRoom(tx, wanted));
    else {
      const room = await dayRoom(tx, shopId, { ...wanted, fulfillmentDate: wanted.fulfillmentDate }, saving.forStaff);
      assertShown(wanted, room.wantedMl);
      if (room.freeMl >= room.wantedMl) throw new DomainError("DAY_HAS_ROOM", "This day has enough litres. Reserve it now.", 409);
      wantedMl = room.wantedMl;
    }
    const { today } = await shopClock(tx, shopId);
    const now = new Date().toISOString();
    const details = { productId: wanted.productId, fulfillmentDate: wanted.fulfillmentDate, volumeMl: wantedMl, source: saving.source };
    // The transaction holds the write lock from its start (BEGIN IMMEDIATE), so two sends at the same moment are read one after the other.
    const open = await openPlacesOf(tx, shopId, today, wanted.phone);
    const same = open.find((entry) => entry.productId === wanted.productId && entry.fulfillmentDate === wanted.fulfillmentDate
      && (entry.fulfillmentDate !== null || samePeriod(period, { ...entry, startDate: entry.harvestStart ?? undefined })));
    const conversationId = saving.conversationId ?? null;
    if (same) {
      const link = saving.forStaff && conversationId !== null && same.conversationId !== conversationId;
      if (link && same.conversationId) throw placeLinked();
      const [updated] = await tx.update(waitingListEntries)
        .set({ ...(link && { conversationId }), packageId: wanted.packageId, quantity: wanted.quantity, requestedMl: wantedMl, name: wanted.name, language: wanted.language, version: same.version + 1, updatedAt: now })
        .where(and(eq(waitingListEntries.id, same.id), eq(waitingListEntries.shopId, shopId), eq(waitingListEntries.version, same.version))).returning();
      if (!updated) throw placeChanged();
      await audit(tx, shopId, saving.actor, "updated", same.id, details, now);
      if (link) await audit(tx, shopId, saving.actor, "linked", same.id, { conversationId }, now);
      return updated;
    }
    if (open.length >= MAX_OPEN_PLACES) return null;
    const id = randomUUID();
    const [created] = await tx.insert(waitingListEntries).values({
      id, shopId, productId: wanted.productId, packageId: wanted.packageId, quantity: wanted.quantity, requestedMl: wantedMl, fulfillmentDate: wanted.fulfillmentDate,
      harvestId: period.harvestId, waitsThrough: period.waitsThrough, name: wanted.name, phone: wanted.phone, language: wanted.language, source: saving.source, createdBy: saving.createdBy,
      idempotencyKey: saving.idempotencyKey, createdAt: now, updatedAt: now,
      // Empty when the conversation was deleted at the same moment: the column has no key of its own.
      conversationId: conversationId && sql`(select ${conversations.id} from ${conversations} where ${conversations.id} = ${conversationId})`,
    }).onConflictDoNothing().returning();
    // Another request saved the same key or place at the same moment.
    if (!created) throw placeChanged();
    // One statement with and without a link, so the time the shop's form takes does not tell whether the number waited. Nobody pressed anything for that link.
    await tx.insert(auditEntries).values([auditRow(shopId, saving.actor, "created", id, details, now),
      ...(created.conversationId ? [auditRow(shopId, saving.forStaff ? saving.actor : "system", "linked", id, { conversationId: created.conversationId }, now)] : [])]);
    return created;
  });
}

/**
 * A customer joins from the shop. The answer is the same whether the number waited before, is already waiting for this
 * day, or already waits for `MAX_OPEN_PLACES` days, so nobody can find out who waits. `conversationId` is only for a new place.
 */
export async function joinWaitingList(database: Database, wish: WaitingWish & { idempotencyKey: string }, conversationId: string | null = null) {
  const { SHOP_ID } = env();
  const shop = await database.query.shops.findFirst({ columns: { waitingListVisible: true }, where: eq(shops.id, SHOP_ID) });
  if (shop?.waitingListVisible !== true) throw new DomainError("NOT_AVAILABLE", "The waiting list is not open", 404);
  const { idempotencyKey, ...rest } = wish;
  await savePlace(database, rest, { shopId: SHOP_ID, actor: "public", createdBy: null, source: "WEBSITE", idempotencyKey, forStaff: false, conversationId });
  return { received: true };
}

/** Staff add somebody who called or wrote. Staff are told when the number already waits for too many days. */
export async function addToWaitingList(database: Database, context: AdminActionContext, wish: WaitingWish & { source: (typeof WAITING_LIST_STAFF_SOURCES)[number] | "WEBSITE"; idempotencyKey: string }, conversationId: string | null = null) {
  assertAdminActionContext(context);
  const { source, idempotencyKey, ...rest } = wish;
  const saved = await savePlace(database, rest, { shopId: context.shop.id, actor: context.actor.id, createdBy: context.actor.id, source, idempotencyKey, forStaff: true, conversationId });
  if (!saved) throw new DomainError("TOO_MANY_PLACES", `This number already waits for ${MAX_OPEN_PLACES} days. Archive one first.`, 409);
  return getWaitingPlace(database, context, saved.id);
}

/** Why staff cannot take an order for the day now, so the screen can say what helps. */
export type DayClosedBecause = "SOLD_OUT_BY_HAND" | "CLOSED" | "NOT_SOLD";
type Room = { open: boolean; freeMl: number; closedBecause: DayClosedBecause | null };
/** Who asked first keeps the offer; who did not answer comes after those who were not asked. */
const turn = (entry: Entry) => entry.noAnswerAt ? 2 : entry.askedAt && !entry.askedOtherDay ? 0 : 1;
/** The order of the line. A wish for an exact day comes before one for "any new day" (#1209). */
export const lineOrder = (a: Entry, b: Entry) =>
  Number(a.fulfillmentDate === null) - Number(b.fulfillmentDate === null) || turn(a) - turn(b) || a.createdAt.localeCompare(b.createdAt) || a.id.localeCompare(b.id);

/** The day's room, with the first size of the line that is still sold: a size taken out of use closes no line. */
async function roomOf(reader: Reader, shopId: string, line: Entry[]): Promise<Room> {
  const day = line[0].fulfillmentDate;
  if (day === null) return { open: false, freeMl: 0, closedBecause: null };
  for (const packageId of new Set(line.map((entry) => entry.packageId))) {
    try {
      return { open: true, freeMl: (await dayRoom(reader, shopId, { productId: line[0].productId, packageId, quantity: 1, fulfillmentDate: day }, true)).freeMl, closedBecause: null };
    } catch (error) {
      if (!(error instanceof DomainError)) throw error;
      if (error.code !== "NOT_AVAILABLE") return { open: false, freeMl: 0, closedBecause: await closedWhy(reader, shopId, line[0].productId, day) };
    }
  }
  return { open: false, freeMl: 0, closedBecause: "NOT_SOLD" };
}

async function closedWhy(reader: Reader, shopId: string, productId: string, day: string): Promise<DayClosedBecause> {
  const soldOut = await reader.query.availability.findFirst({ columns: { id: true }, where: and(eq(availability.shopId, shopId), eq(availability.productId, productId), eq(availability.businessDate, day), eq(availability.manualSoldOut, true)) });
  return soldOut ? "SOLD_OUT_BY_HAND" : "CLOSED";
}

/** `suggestedDate`: the day found for a place without a day. */
type InLine = { place: number; fits: boolean; passedOver: Array<{ id: string; name: string; wantedMl: number }>; room: Room; suggestedDate: string | null };
/** `leftMl`: what stays on a berry's day after everybody in line, by `lineKey`. */
type Lines = { of: Map<string, InLine>; leftMl: Map<string, number> };
type Waiting = Kept & { volumeMl: number; /** The size is on sale. */ sold: boolean };
const lineKey = (productId: string, date: string) => `${productId}|${date}`;

/** Every day from today on that takes orders and has litres, first day first, by the rules a customer's order meets. */
async function openDays(reader: Reader, shopId: string, productIds: string[]) {
  const { timezone, today } = await shopClock(reader, shopId);
  const [shop] = await reader.select({ enabled: shops.sameDayCutoffEnabled, time: shops.sameDayCutoffTime }).from(shops).where(eq(shops.id, shopId));
  const cutoffPassed = !!shop?.enabled && localTimeInTimezone(timezone) >= shop.time;
  const rows = await reader.select({ day: availability, product: products }).from(availability)
    .innerJoin(products, and(eq(products.id, availability.productId), eq(products.shopId, availability.shopId)))
    .where(and(eq(availability.shopId, shopId), inArray(availability.productId, productIds), gte(availability.businessDate, today), eq(availability.acceptsOrders, true), eq(availability.manualSoldOut, false), gt(availability.capacityMl, availability.reservedMl)));
  if (!rows.length) return [];
  const harvests = await reader.select().from(harvestSeasons).where(and(eq(harvestSeasons.shopId, shopId), inArray(harvestSeasons.productId, productIds)));
  const parents = new Map((await reader.select().from(seasons).where(eq(seasons.shopId, shopId))).map((season) => [season.id, season]));
  return rows
    .filter(({ day, product }) => (day.businessDate !== today || !cutoffPassed || day.cutoffOverride === "OPEN") && customerSaleRow(product, [day], harvests, parents, day.businessDate, env().SHARED_SEASONS_ENFORCED))
    .map(({ day }) => ({ productId: day.productId, date: day.businessDate, harvestId: day.seasonId, freeMl: day.capacityMl - day.reservedMl }))
    .sort((a, b) => a.date.localeCompare(b.date));
}
type OpenDay = Awaited<ReturnType<typeof openDays>>[number];
/** A place waits in one harvest, or up to the date it was made with. */
const inItsSeason = (entry: Kept, day: Pick<OpenDay, "productId" | "date" | "harvestId">) => entry.productId === day.productId && (entry.harvestId ? entry.harvestId === day.harvestId : day.date <= (entry.seasonEnd ?? ""));

/**
 * Walks each line with the litres free now. Somebody who was asked keeps their litres. A person who wants more than is
 * left is passed over, and those after them who fit are told so. Then those without a day get the first day of their
 * harvest that still has enough after the people who want exactly that day (#1209). `open` must have everybody who waits
 * for a berry when somebody waits for it without a day.
 */
async function walkLines(reader: Reader, shopId: string, open: Waiting[]): Promise<Lines> {
  const lines: Lines = { of: new Map(), leftMl: new Map() };
  const groups = new Map<string, Waiting[]>();
  for (const entry of open) {
    if (!entry.fulfillmentDate) continue;
    const key = lineKey(entry.productId, entry.fulfillmentDate);
    groups.set(key, [...groups.get(key) ?? [], entry]);
  }
  for (const [key, group] of groups) {
    const line = [...group].sort(lineOrder);
    const room = await roomOf(reader, shopId, line);
    let left = room.freeMl;
    const passed: InLine["passedOver"] = [];
    line.forEach((entry, index) => {
      const wantedMl = entry.volumeMl * entry.quantity;
      const fits = room.open && wantedMl <= left;
      lines.of.set(entry.id, { place: index + 1, fits, passedOver: fits ? [...passed] : [], room, suggestedDate: null });
      if (fits || turn(entry) === 0) left = Math.max(0, left - wantedMl);
      else if (room.open) passed.push({ id: entry.id, name: entry.name, wantedMl });
    });
    lines.leftMl.set(key, left);
  }

  const anyDay = open.filter((entry) => !entry.fulfillmentDate).sort(lineOrder);
  if (!anyDay.length) return lines;
  const placeIn = new Map<string, number>();
  for (const entry of anyDay) {
    const season = `${entry.productId}|${entry.harvestId}`;
    placeIn.set(season, (placeIn.get(season) ?? 0) + 1);
    lines.of.set(entry.id, { place: placeIn.get(season)!, fits: false, passedOver: [], room: { open: false, freeMl: 0, closedBecause: entry.sold ? null : "NOT_SOLD" }, suggestedDate: null });
  }
  for (const day of await openDays(reader, shopId, [...new Set(anyDay.map(({ productId }) => productId))])) {
    const key = lineKey(day.productId, day.date);
    let left = lines.leftMl.get(key) ?? day.freeMl;
    const passed: InLine["passedOver"] = [];
    for (const entry of anyDay) {
      const mine = lines.of.get(entry.id)!;
      if (mine.fits || !entry.sold || !inItsSeason(entry, day)) continue;
      const wantedMl = entry.volumeMl * entry.quantity;
      if (wantedMl <= left) {
        left -= wantedMl;
        lines.of.set(entry.id, { ...mine, fits: true, passedOver: [...passed], room: { open: true, freeMl: day.freeMl, closedBecause: null }, suggestedDate: day.date });
      } else if (turn(entry) !== 0) passed.push({ id: entry.id, name: entry.name, wantedMl });
    }
    lines.leftMl.set(key, left);
  }
  return lines;
}

function viewOf(entry: Kept, fits: boolean, today: string): WaitingListView {
  if (!isOpen(entry, today)) return "archive";
  // Offered another day, and the day they wanted has room again: staff can now offer that one.
  if ((entry.askedAt || entry.noAnswerAt) && !(entry.askedOtherDay && fits)) return "contacted";
  return fits ? "to_contact" : "waiting";
}

export type WaitingPlace = Awaited<ReturnType<typeof readPlaces>>[number];

/** Every place the shop still keeps, with its line, newest data first. A place past its deletion day is never shown. */
export async function readPlaces(database: Database, context: AdminActionContext, onlyIds?: string[]) {
  const shopId = context.shop.id;
  const { timezone, today } = await shopClock(database, shopId);
  const rows = await database.select({ entry: placeColumns, product: { nameFi: products.nameFi, nameEn: products.nameEn }, pack: { labelFi: packages.labelFi, labelEn: packages.labelEn, volumeMl: packages.volumeMl, priceCents: packages.priceCents, active: packages.active } })
    .from(waitingListEntries)
    .innerJoin(products, and(eq(products.id, waitingListEntries.productId), eq(products.shopId, waitingListEntries.shopId)))
    .innerJoin(packages, and(eq(packages.id, waitingListEntries.packageId), eq(packages.shopId, waitingListEntries.shopId)))
    .where(eq(waitingListEntries.shopId, shopId));
  const kept = rows.filter(({ entry }) => { const end = deletedOn(entry, timezone, today); return !end || end > today; });
  const lines = await walkLines(database, shopId, kept.filter(({ entry }) => isOpen(entry, today)).map(({ entry, pack }) => ({ ...entry, volumeMl: pack.volumeMl, sold: pack.active })));
  return kept.filter(({ entry }) => !onlyIds || onlyIds.includes(entry.id)).map(({ entry, product, pack }) => {
    const line = lines.of.get(entry.id);
    const fits = line?.fits ?? false;
    return {
      id: entry.id,
      version: entry.version,
      view: viewOf(entry, fits, today),
      productId: entry.productId,
      productName: { fi: product.nameFi, en: product.nameEn },
      packageId: entry.packageId,
      packageLabel: { fi: pack.labelFi, en: pack.labelEn },
      quantity: entry.quantity,
      /** In the size as it is now, which is what can be ordered. */
      wantedMl: pack.volumeMl * entry.quantity,
      /** What the person asked for, which differs after staff changed the size (#1369). */
      requestedMl: entry.requestedMl ?? pack.volumeMl * entry.quantity,
      /** At today's price. */
      priceCents: pack.priceCents * entry.quantity,
      fulfillmentDate: entry.fulfillmentDate,
      /** For any new day: the first day that has enough litres after everybody before. Null while there is none. */
      suggestedDate: line?.suggestedDate ?? null,
      name: entry.name,
      phone: entry.phone,
      language: entry.language,
      source: entry.source,
      /** Null in the Archive. */
      place: line?.place ?? null,
      fits,
      /** Whether staff can take an order for that day now. */
      dayOpen: line?.room.open ?? false,
      /** Null while the day is open, in the Archive and for "any new day". */
      dayClosedBecause: line?.room.closedBecause ?? null,
      freeMl: line?.room.freeMl ?? 0,
      passedOver: line?.passedOver ?? [],
      askedAt: entry.askedAt,
      askedVia: entry.askedVia,
      askedOtherDay: entry.askedOtherDay,
      noAnswerAt: entry.noAnswerAt,
      /** Asked about two hours ago without an answer: staff may press "No answer" and ask the next. Nothing runs by itself. */
      noAnswerDue: !!entry.askedAt && !entry.noAnswerAt && isOpen(entry, today) && Date.parse(entry.askedAt) <= Date.now() - NO_ANSWER_AFTER_MS,
      archivedAt: entry.archivedAt,
      orderId: entry.orderId,
      createdAt: entry.createdAt,
      deletesOn: deletedOn(entry, timezone, today),
    };
  });
}

/** The saved customer with this number, only for a reader of customers. A place itself never has one. */
async function withSavedCustomers<T extends { phone: string }>(database: Database, context: AdminActionContext, rows: T[], canReadCustomers: boolean) {
  if (!canReadCustomers) return rows;
  const holders = new Map<string, string | null>();
  for (const phone of new Set(rows.map((row) => row.phone))) holders.set(phone, (await findClaimHolders(database, context.shop.id, { mobile: phone })).mobile ?? null);
  return rows.map((row) => ({ ...row, savedCustomerId: holders.get(row.phone) ?? null }));
}

/** The day a place is about now: the one wanted, or the one found for "any new day". */
const dayOf = (row: Pick<WaitingPlace, "fulfillmentDate" | "suggestedDate">) => row.fulfillmentDate ?? row.suggestedDate;

const digitsOf = (text: string) => text.replace(/\D/g, "");
function matches(row: WaitingPlace, q: string) {
  if (!q) return true;
  if (row.name.toLowerCase().includes(q.toLowerCase())) return true;
  const digits = digitsOf(q).replace(/^0/, "");
  return digits.length >= 4 && digitsOf(row.phone).includes(digits);
}

export async function listWaitingList(database: Database, context: AdminActionContext, query: AdminListQuery, filters: { view?: WaitingListView; productId?: string; date?: string; canReadCustomers: boolean }) {
  assertAdminActionContext(context);
  const all = await readPlaces(database, context);
  const shown = all
    .filter((row) => (!filters.view || row.view === filters.view) && (!filters.productId || row.productId === filters.productId) && (!filters.date || dayOf(row) === filters.date) && matches(row, query.q))
    .sort((a, b) => (dayOf(a) ?? "9999").localeCompare(dayOf(b) ?? "9999") || a.productId.localeCompare(b.productId) || Number(!a.fulfillmentDate) - Number(!b.fulfillmentDate) || (a.place ?? 0) - (b.place ?? 0) || b.createdAt.localeCompare(a.createdAt));
  const page = Math.min(query.page, Math.max(1, Math.ceil(shown.length / query.pageSize)));
  const effective = { ...query, page, offset: (page - 1) * query.pageSize };
  const items = await withSavedCustomers(database, context, shown.slice(effective.offset, effective.offset + query.pageSize), filters.canReadCustomers);
  // The tabs count the whole shop, whatever the search and filters.
  const summary = Object.fromEntries(WAITING_LIST_VIEWS.map((view) => [view, all.filter((row) => row.view === view).length])) as Record<WaitingListView, number>;
  return { ...paged(items, shown.length, effective), summary };
}

export async function getWaitingPlace(database: Database, context: AdminActionContext, id: string, canReadCustomers = false) {
  assertAdminActionContext(context);
  const [row] = await readPlaces(database, context, [id]);
  if (!row) throw notFound();
  return (await withSavedCustomers(database, context, [row], canReadCustomers))[0];
}

/** Open places with the litres of their size. */
const readWaiting = async (reader: Reader, where: ReturnType<typeof and>): Promise<Array<Waiting & { productNameEn: string }>> =>
  (await reader.select({ entry: placeColumns, volumeMl: packages.volumeMl, sold: packages.active, productNameEn: products.nameEn }).from(waitingListEntries)
    .innerJoin(packages, and(eq(packages.id, waitingListEntries.packageId), eq(packages.shopId, waitingListEntries.shopId)))
    .innerJoin(products, and(eq(products.id, waitingListEntries.productId), eq(products.shopId, waitingListEntries.shopId)))
    .where(where)).map(({ entry, ...rest }) => ({ ...entry, ...rest }));

/** Days ahead that "Offer another day" may name. */
export const OTHER_DAYS_AHEAD = 14;

/**
 * The days in the next two weeks with enough litres for this wish now, besides the day it waits for. Litres are never held,
 * so the message names what anybody could reserve at this moment.
 */
export async function otherWaitingDays(database: Database, context: AdminActionContext, id: string) {
  assertAdminActionContext(context);
  const shopId = context.shop.id;
  const [entry] = await database.select(placeColumns).from(waitingListEntries).where(and(eq(waitingListEntries.id, id), eq(waitingListEntries.shopId, shopId)));
  const { timezone, today } = await shopClock(database, shopId);
  const end = entry && deletedOn(entry, timezone, today);
  if (!entry || (end && end <= today)) throw notFound();
  if (!isOpen(entry, today)) return { days: [] };
  if (!entry.fulfillmentDate) {
    // Every day of the harvest is theirs, so only what the line leaves can be offered instead of the day already found.
    const waiting = await readWaiting(database, and(openPlaces(shopId, today), eq(waitingListEntries.productId, entry.productId)));
    const lines = await walkLines(database, shopId, waiting);
    const wantedMl = waiting.filter((item) => item.id === id).reduce((_, item) => item.volumeMl * item.quantity, Infinity);
    const until = addCalendarDays(today, OTHER_DAYS_AHEAD);
    return { days: (await openDays(database, shopId, [entry.productId]))
      .map((day) => ({ ...day, freeMl: lines.leftMl.get(lineKey(day.productId, day.date)) ?? day.freeMl }))
      .filter((day) => day.date < until && inItsSeason(entry, day) && day.date !== lines.of.get(id)?.suggestedDate && day.freeMl >= wantedMl)
      .map(({ date, freeMl }) => ({ date, freeMl })) };
  }
  const days: Array<{ date: string; freeMl: number }> = [];
  for (let offset = 0; offset < OTHER_DAYS_AHEAD; offset += 1) {
    const date = addCalendarDays(today, offset);
    if (date === entry.fulfillmentDate) continue;
    try {
      const { freeMl, wantedMl } = await dayRoom(database, shopId, { ...entry, fulfillmentDate: date }, true);
      if (freeMl >= wantedMl) days.push({ date, freeMl });
    } catch (error) {
      if (!(error instanceof DomainError)) throw error;
    }
  }
  return { days };
}

/**
 * The people under To contact, for the menu and the dashboard's rows "Free on …", which ask every 30 seconds. One query first finds the days
 * that have somebody nobody asked and litres left. Only those lines are walked, which gives the same people as the list.
 * `only` limits it to some days of some berries, for the alert after litres came free.
 */
export async function waitingToContact(reader: Reader, shopId: string, only?: FreedDays[]) {
  if (only && !only.some(({ dates }) => dates.length)) return [];
  const onlyThere = only && or(...only.map(({ productId, dates }) => and(eq(availability.productId, productId), inArray(availability.businessDate, dates))));
  // The shop's day is read only when somebody could be contacted, so a plan or an order without anybody waiting costs one query.
  const candidates = await reader.selectDistinct({ productId: waitingListEntries.productId, wanted: waitingListEntries.fulfillmentDate, day: availability.businessDate }).from(waitingListEntries)
    .innerJoin(availability, and(eq(availability.shopId, waitingListEntries.shopId), eq(availability.productId, waitingListEntries.productId),
      // Without a day, every day of the berry can be the one.
      or(isNull(waitingListEntries.fulfillmentDate), eq(availability.businessDate, waitingListEntries.fulfillmentDate)),
      eq(availability.acceptsOrders, true), eq(availability.manualSoldOut, false), gt(availability.capacityMl, availability.reservedMl)))
    .where(and(eq(waitingListEntries.shopId, shopId), isNull(waitingListEntries.archivedAt), onlyThere, or(and(isNull(waitingListEntries.askedAt), isNull(waitingListEntries.noAnswerAt)), eq(waitingListEntries.askedOtherDay, true))));
  if (!candidates.length) return [];
  const { today } = await shopClock(reader, shopId);
  const days = candidates.filter(({ day }) => day >= today);
  if (!days.length) return [];
  // Who waits without a day comes after everybody with one, so then the whole berry is read.
  const whole = [...new Set(days.filter(({ wanted }) => wanted === null).map(({ productId }) => productId))];
  const rows = await readWaiting(reader, and(openPlaces(shopId, today), or(
    whole.length ? inArray(waitingListEntries.productId, whole) : undefined,
    ...days.filter(({ productId, wanted }) => wanted !== null && !whole.includes(productId)).map(({ productId, day }) => and(eq(waitingListEntries.productId, productId), eq(waitingListEntries.fulfillmentDate, day))),
  )));
  const { of } = await walkLines(reader, shopId, rows);
  return rows.flatMap((entry) => {
    const line = of.get(entry.id);
    const day = entry.fulfillmentDate ?? line?.suggestedDate;
    if (!day || viewOf(entry, line?.fits ?? false, today) !== "to_contact") return [];
    if (only && !only.some(({ productId, dates }) => productId === entry.productId && dates.includes(day))) return [];
    return [{ entry, day, place: line?.place ?? 0 }];
  })
    .sort((a, b) => a.day.localeCompare(b.day) || Number(!a.entry.fulfillmentDate) - Number(!b.entry.fulfillmentDate) || a.place - b.place)
    /** `fulfillmentDate`: the day they can have now, which for "any new day" is the one found. */
    .map(({ entry, day }) => ({ id: entry.id, name: entry.name, productId: entry.productId, productNameEn: entry.productNameEn, wantedMl: entry.volumeMl * entry.quantity, fulfillmentDate: day, /** Never for the screen: only a reader of the inbox may know. */ conversationId: entry.conversationId }));
}

/** The menu's number: the people under To contact. */
export async function countWaitingToContact(database: Database, shopId: string) {
  return (await waitingToContact(database, shopId)).length;
}

/** Days of one berry on which litres came free. */
export type FreedDays = { productId: string; dates: string[] };

/**
 * After litres came free, inside the same transaction: a bell alert for each berry and day when somebody in line can get them now.
 * Without a name or number (#1197). The same people get one alert, however often litres change. A plan of many berries and days
 * asks once when nobody waits.
 */
export async function noteFreedLitres(tx: Transaction, shopId: string, freed: FreedDays[]) {
  const people = await waitingToContact(tx, shopId, freed);
  if (!people.length) return;
  for (const day of new Set(people.map(({ productId, fulfillmentDate }) => `${productId}|${fulfillmentDate}`))) {
    const here = people.filter(({ productId, fulfillmentDate }) => `${productId}|${fulfillmentDate}` === day);
    const { productId, productNameEn, fulfillmentDate: date } = here[0];
    const key = createHash("sha256").update(here.map(({ id }) => id).sort().join(",")).digest("hex").slice(0, 16);
    await tx.insert(notifications).values({
      id: randomUUID(), shopId, eventKey: `waiting-list:${productId}:${date}:${key}`, category: WAITING_LIST_FREE,
      title: "Litres free for the waiting list",
      body: `${here.length === 1 ? "1 person" : `${here.length} people`} on the waiting list can get ${productNameEn.toLowerCase()} for ${formatStorefrontDate(date, "en", { weekday: "short", day: "numeric", month: "short" })}.`,
      createdAt: new Date().toISOString(),
    }).onConflictDoNothing();
  }
}

/**
 * After the litres of a size changed, inside the same transaction (#1369). A smaller size can let a person fit themselves, a
 * larger one by passing the person ahead, so the bell rings as for freed litres.
 */
export async function noteSizeLitres(tx: Transaction, shopId: string, productId: string) {
  const { today } = await shopClock(tx, shopId);
  const days = await tx.select({ date: availability.businessDate }).from(availability)
    .where(and(eq(availability.shopId, shopId), eq(availability.productId, productId), gte(availability.businessDate, today), gt(availability.capacityMl, availability.reservedMl)));
  await noteFreedLitres(tx, shopId, [{ productId, dates: days.map(({ date }) => date) }]);
}

/** How many people wait for any new day of these harvests, before staff complete one and `forgetPlacesIn` deletes their places (#1464). One number is one person. */
export async function loadPeopleWaiting(database: Database, shopId: string, harvestIds: string[]) {
  const { today } = await shopClock(database, shopId);
  const places = harvestIds.length ? await database.select({ harvestId: waitingListEntries.harvestId, phone: waitingListEntries.phone }).from(waitingListEntries)
    .where(and(openPlaces(shopId, today), inArray(waitingListEntries.harvestId, harvestIds))) : [];
  return (harvestId?: string) => new Set(places.filter((place) => !harvestId || place.harvestId === harvestId).map(({ phone }) => phone)).size;
}

/** How many people still wait for a berry, on any day, before staff archive it (#1504). One number is one person. */
export async function countPeopleWaiting(database: Database, shopId: string, productId: string) {
  const { today } = await shopClock(database, shopId);
  const [row] = await database.select({ value: countDistinct(waitingListEntries.phone) }).from(waitingListEntries).where(and(openPlaces(shopId, today), eq(waitingListEntries.productId, productId)));
  return row.value;
}

/** Deletes the places without a day of harvests that ended, inside the same transaction, as the shop's form promised (#1209). */
export async function forgetPlacesIn(tx: Transaction, shopId: string, harvestIds: string[], startedBy: "SEASON_COMPLETED" | "HARVEST_DELETED") {
  const deleted = await tx.delete(waitingListEntries).where(and(eq(waitingListEntries.shopId, shopId), inArray(waitingListEntries.harvestId, harvestIds))).returning({ id: waitingListEntries.id });
  if (deleted.length) await tx.insert(auditEntries).values({ id: randomUUID(), shopId, actor: "system", action: "data.cleaned_up", entityType: "data_cleanup", entityId: randomUUID(), detailsJson: JSON.stringify({ startedBy, waitingPlaces: deleted.length }), createdAt: new Date().toISOString() });
}

/**
 * After staff completed or activated harvests, inside the same transaction (#1209). Activating can put planned days on
 * sale, so the bell rings as for freed litres.
 */
export async function noteHarvestStatus(tx: Transaction, shopId: string, harvestIds: string[], status: string) {
  if (!harvestIds.length) return;
  if (status === "COMPLETED") await forgetPlacesIn(tx, shopId, harvestIds, "SEASON_COMPLETED");
  else if (status === "ACTIVE") {
    const { today } = await shopClock(tx, shopId);
    const days = await tx.select({ productId: availability.productId, date: availability.businessDate }).from(availability)
      .where(and(eq(availability.shopId, shopId), inArray(availability.seasonId, harvestIds), gte(availability.businessDate, today), gt(availability.capacityMl, availability.reservedMl)));
    await noteFreedLitres(tx, shopId, [...new Set(days.map(({ productId }) => productId))].map((productId) => ({ productId, dates: days.filter((day) => day.productId === productId).map(({ date }) => date) })));
  }
}

/**
 * The people who wait for each berry and day in the range, for Availability and the toast after litres came free:
 * how many wait, the litres they want, and how many could get them now. Somebody without a day counts on the day found for
 * them. `waiting` counts everybody in line for each berry, on any day and without one, also those no day fits yet (#1209).
 */
export async function waitingDays(database: Database, context: AdminActionContext, range: { from: string; to: string; productId?: string }) {
  assertAdminActionContext(context);
  const shopId = context.shop.id;
  const { today } = await shopClock(database, shopId);
  const open = await readWaiting(database, and(openPlaces(shopId, today), range.productId ? eq(waitingListEntries.productId, range.productId) : undefined));
  const waiting = new Map<string, number>();
  for (const { productId } of open) waiting.set(productId, (waiting.get(productId) ?? 0) + 1);
  const whole = new Set(open.filter(({ fulfillmentDate }) => !fulfillmentDate).map(({ productId }) => productId));
  const inRange = (date: string | null) => !!date && date >= range.from && date <= range.to;
  const rows = open.filter(({ productId, fulfillmentDate }) => whole.has(productId) || inRange(fulfillmentDate));
  const { of } = await walkLines(database, shopId, rows);
  const days = new Map<string, { productId: string; date: string; people: number; wantedMl: number; toContact: number; freeMl: number }>();
  for (const entry of rows) {
    const line = of.get(entry.id);
    const date = entry.fulfillmentDate ?? line?.suggestedDate ?? null;
    if (!date || !inRange(date)) continue;
    const key = lineKey(entry.productId, date);
    const day = days.get(key) ?? { productId: entry.productId, date, people: 0, wantedMl: 0, toContact: 0, freeMl: line?.room.freeMl ?? 0 };
    day.people += 1;
    day.wantedMl += entry.volumeMl * entry.quantity;
    if (viewOf(entry, line?.fits ?? false, today) === "to_contact") day.toContact += 1;
    days.set(key, day);
  }
  return {
    days: [...days.values()].sort((a, b) => a.date.localeCompare(b.date) || a.productId.localeCompare(b.productId)),
    waiting: [...waiting].map(([productId, people]) => ({ productId, people })),
  };
}

/** The place, after a check that it is the one the person read. */
export async function currentPlace(tx: Transaction, shopId: string, id: string, expectedVersion: number) {
  const [entry] = await tx.select(placeColumns).from(waitingListEntries).where(and(eq(waitingListEntries.id, id), eq(waitingListEntries.shopId, shopId)));
  const { timezone, today } = await shopClock(tx, shopId);
  const end = entry && deletedOn(entry, timezone, today);
  // Past its deletion day it is never shown, also before the cleanup has run.
  if (!entry || (end && end <= today)) throw notFound();
  if (entry.version !== expectedVersion) throw placeChanged();
  return entry;
}

export const notNow = (message: string) => new DomainError("INVALID_TRANSITION", message, 409);

export type WaitingPlaceChange = { action: WaitingListAction; expectedVersion: number; via?: (typeof WAITING_LIST_ASKED_VIA)[number]; otherDay?: boolean };

/** One step of staff's work with a place. The screen never sets the fields itself. */
export async function changeWaitingPlace(database: Database, context: AdminActionContext, id: string, change: WaitingPlaceChange) {
  assertAdminActionContext(context);
  const shopId = context.shop.id;
  await database.transaction(async (tx) => {
    const before = await currentPlace(tx, shopId, id, change.expectedVersion);
    const { today } = await shopClock(tx, shopId);
    const open = isOpen(before, today);
    const contacted = !!(before.askedAt || before.noAnswerAt);
    const now = new Date().toISOString();
    let values: Partial<Entry>;
    let details: Record<string, unknown> = {};
    switch (change.action) {
      case "ASKED":
        if (!open) throw notNow("This place is in the Archive. Put it back first.");
        if (!change.via) throw new DomainError("VALIDATION_ERROR", "Say how the person was asked", 422, { via: "REQUIRED" });
        // Without a day no day is another one, and an offer of "another" would come back to To contact at once.
        details = { via: change.via, otherDay: change.otherDay === true && before.fulfillmentDate !== null };
        values = { askedAt: now, askedVia: change.via, askedOtherDay: details.otherDay === true, askedMessageId: null, noAnswerAt: null };
        break;
      case "NO_ANSWER":
        if (!open || !before.askedAt) throw notNow("Only a person who was asked can be marked as not answering.");
        values = { noAnswerAt: now };
        break;
      case "KEEP_WAITING":
        if (!open || !contacted) throw notNow("Only a contacted person can go back to waiting.");
        values = { askedAt: null, askedVia: null, askedOtherDay: false, askedMessageId: null, noAnswerAt: null };
        break;
      case "ARCHIVE":
        if (before.archivedAt) throw notNow("This place is already in the Archive.");
        values = { archivedAt: now };
        break;
      case "PUT_BACK": {
        if (!before.archivedAt) throw notNow("This place is not archived.");
        if (before.orderId) throw notNow("This place ended with an order.");
        if (before.fulfillmentDate && before.fulfillmentDate < today) throw new DomainError("DATE_CLOSED", "The day has passed", 409);
        const others = await openPlacesOf(tx, shopId, today, before.phone);
        const [own] = before.harvestId ? await tx.select({ startDate: harvestSeasons.startDate }).from(harvestSeasons).where(and(eq(harvestSeasons.id, before.harvestId), eq(harvestSeasons.shopId, shopId))) : [];
        if (others.some((other) => other.productId === before.productId && other.fulfillmentDate === before.fulfillmentDate
          && (before.fulfillmentDate !== null || samePeriod({ ...before, startDate: own?.startDate }, { ...other, startDate: other.harvestStart ?? undefined })))) {
          throw new DomainError("WAITING_PLACE_TAKEN", "This number already waits for this berry and day", 409);
        }
        if (others.length >= MAX_OPEN_PLACES) throw new DomainError("TOO_MANY_PLACES", `This number already waits for ${MAX_OPEN_PLACES} days. Archive one first.`, 409);
        values = { archivedAt: null };
        break;
      }
    }
    const [updated] = await tx.update(waitingListEntries).set({ ...values, version: before.version + 1, updatedAt: now })
      .where(and(eq(waitingListEntries.id, id), eq(waitingListEntries.shopId, shopId), eq(waitingListEntries.version, before.version))).returning({ id: waitingListEntries.id });
    if (!updated) throw placeChanged();
    const action = { ASKED: "asked", NO_ANSWER: "no_answer", KEEP_WAITING: "kept_waiting", ARCHIVE: "archived", PUT_BACK: "put_back" }[change.action];
    await audit(tx, shopId, context.actor.id, action, id, details, now);
  });
  return getWaitingPlace(database, context, id);
}

/** "Delete now", only from the Archive. The audit entry keeps the reason, never the name or the number (ADR-0016). */
export async function deleteWaitingPlace(database: Database, context: AdminActionContext, id: string, input: { expectedVersion: number; reason: string }) {
  assertAdminActionContext(context);
  const shopId = context.shop.id;
  const reason = input.reason.trim();
  if (reason.length < DELETION_REASON_LENGTH.min || reason.length > DELETION_REASON_LENGTH.max) {
    throw new DomainError("VALIDATION_ERROR", `Give a reason of ${DELETION_REASON_LENGTH.min} to ${DELETION_REASON_LENGTH.max} characters.`, 422, { reason: "Write a short reason." });
  }
  return database.transaction(async (tx) => {
    const before = await currentPlace(tx, shopId, id, input.expectedVersion);
    const { today } = await shopClock(tx, shopId);
    if (isOpen(before, today)) throw notNow("Archive the place before deleting it.");
    const deleted = await tx.delete(waitingListEntries).where(and(eq(waitingListEntries.id, id), eq(waitingListEntries.shopId, shopId), eq(waitingListEntries.version, before.version))).returning({ id: waitingListEntries.id });
    if (!deleted.length) throw placeChanged();
    await audit(tx, shopId, context.actor.id, "deleted", id, { reason, productId: before.productId, fulfillmentDate: before.fulfillmentDate }, new Date().toISOString());
    return { deleted: true, id };
  });
}

/** Closes the place with the order that answers it, inside the order's transaction (#1195). A changed place, or one no longer linked to the order's conversation (#1207), refuses the order. */
export async function closeWaitingPlace(tx: Transaction, input: { id: string; expectedVersion: number; conversationId?: string; shopId: string; actor: string; orderId: string; now: string }) {
  const [closed] = await tx.update(waitingListEntries).set({ archivedAt: input.now, orderId: input.orderId, version: input.expectedVersion + 1, updatedAt: input.now })
    .where(and(eq(waitingListEntries.id, input.id), eq(waitingListEntries.shopId, input.shopId), eq(waitingListEntries.version, input.expectedVersion), isNull(waitingListEntries.archivedAt), input.conversationId ? eq(waitingListEntries.conversationId, input.conversationId) : undefined))
    .returning({ id: waitingListEntries.id });
  if (!closed) {
    const exists = await tx.query.waitingListEntries.findFirst({ columns: { id: true }, where: and(eq(waitingListEntries.id, input.id), eq(waitingListEntries.shopId, input.shopId)) });
    throw exists ? placeChanged() : notFound();
  }
  await audit(tx, input.shopId, input.actor, "ordered", input.id, { orderId: input.orderId }, input.now);
}

/**
 * Closes the places that the customer's own order answers (#1414), inside the order's transaction: the same number and
 * berry, at least the litres they wait for, and their day, or any day of their harvest when they wait for any new day.
 * The customer is never told. A cancelled order does not open the place again.
 */
export async function closePlacesOfOwnOrder(tx: Transaction, order: { shopId: string; orderId: string; phone: string; productId: string; harvestId: string | null; date: string; volumeMl: number; now: string }) {
  const { shopId, orderId, now } = order;
  const { today } = await shopClock(tx, shopId);
  const open = (await openPlacesOf(tx, shopId, today, order.phone)).filter((entry) => entry.fulfillmentDate ? entry.productId === order.productId && entry.fulfillmentDate === order.date : inItsSeason(entry, order));
  if (!open.length) return;
  const sizes = new Map((await tx.select({ id: packages.id, volumeMl: packages.volumeMl }).from(packages).where(and(eq(packages.shopId, shopId), eq(packages.productId, order.productId)))).map(({ id, volumeMl }) => [id, volumeMl]));
  for (const entry of open) {
    if (sizes.get(entry.packageId)! * entry.quantity > order.volumeMl) continue;
    await tx.update(waitingListEntries).set({ archivedAt: now, orderId, version: entry.version + 1, updatedAt: now })
      .where(and(eq(waitingListEntries.id, entry.id), eq(waitingListEntries.shopId, shopId)));
    await audit(tx, shopId, "public", "reserved_by_customer", entry.id, { orderId }, now);
  }
}

/**
 * For staff, on a place that is still open: the orders to come of the same number and berry, whoever made them (#1414).
 * They gave another day or fewer litres, so staff decide. Only for a reader of orders.
 */
export async function withOwnOrders<T extends Pick<WaitingPlace, "view" | "phone" | "productId">>(database: Database, shopId: string, places: T[]) {
  const phones = [...new Set(places.filter(({ view }) => view !== "archive").map(({ phone }) => phone))];
  const { today } = await shopClock(database, shopId);
  const found = phones.length ? await database.select({ orderId: orders.id, phone: orders.mobile, productId: orders.productId, fulfillmentDate: orders.fulfillmentDate, volumeMl: orders.volumeMl }).from(orders)
    .where(and(eq(orders.shopId, shopId), realOrder, inArray(orders.mobile, phones), gte(orders.fulfillmentDate, today), notInArray(orders.status, [...CLOSED_ORDER_STATUSES])))
    .orderBy(asc(orders.fulfillmentDate), asc(orders.createdAt)) : [];
  return places.map((place) => ({
    ...place,
    alsoOrdered: place.view === "archive" ? [] : found.filter(({ phone, productId }) => phone === place.phone && productId === place.productId).map(({ orderId, fulfillmentDate, volumeMl }) => ({ orderId, fulfillmentDate, volumeMl })),
  }));
}

/** For erasing a customer: the places with the profile's number or a number it holds a claim on. */
export async function waitingPlacesOf(reader: Pick<Database, "select">, shopId: string, customerId: string) {
  const [profile] = await reader.select({ mobile: customers.mobile }).from(customers).where(and(eq(customers.shopId, shopId), eq(customers.id, customerId)));
  const claims = new Set((await reader.select({ hash: customerIdentityKeys.identifierHash }).from(customerIdentityKeys)
    .where(and(eq(customerIdentityKeys.shopId, shopId), eq(customerIdentityKeys.customerId, customerId), eq(customerIdentityKeys.identifierType, "MOBILE")))).map(({ hash }) => hash));
  const places = await reader.select({ id: waitingListEntries.id, phone: waitingListEntries.phone }).from(waitingListEntries).where(eq(waitingListEntries.shopId, shopId));
  return places.filter(({ phone }) => phone === profile?.mobile || claims.has(mobileClaimHash(phone))).map(({ id }) => id);
}

/** Customers whose number, or a number they hold a claim on, has an active place in line. Their data is kept meanwhile (#1201). */
export async function customersWaiting(reader: Pick<Database, "select">, shopId: string, now = new Date()) {
  const { today } = await shopClock(reader, shopId, now);
  const phones = [...new Set((await reader.select({ phone: waitingListEntries.phone }).from(waitingListEntries).where(openPlaces(shopId, today))).map(({ phone }) => phone))];
  if (!phones.length) return new Set<string>();
  const [byProfile, byClaim] = await Promise.all([
    reader.select({ id: customers.id }).from(customers).where(and(eq(customers.shopId, shopId), inArray(customers.mobile, phones))),
    reader.select({ id: customerIdentityKeys.customerId }).from(customerIdentityKeys)
      .where(and(eq(customerIdentityKeys.shopId, shopId), eq(customerIdentityKeys.identifierType, "MOBILE"), inArray(customerIdentityKeys.identifierHash, phones.map(mobileClaimHash)))),
  ]);
  return new Set([...byProfile, ...byClaim].map(({ id }) => id));
}

/** Places whose 7 days in the Archive are over, or whose harvest has ended when they have no day, for the cleanup. */
export async function expiredWaitingPlaces(reader: Pick<Database, "select">, shopId: string, today: string) {
  const timezone = await shopTimezone(reader, shopId);
  const rows = await reader.select({ id: waitingListEntries.id, archivedAt: waitingListEntries.archivedAt, fulfillmentDate: waitingListEntries.fulfillmentDate, seasonEnd }).from(waitingListEntries).where(eq(waitingListEntries.shopId, shopId));
  return rows.filter((row) => { const end = deletedOn(row, timezone, today); return !!end && end <= today; }).map(({ id }) => id);
}
