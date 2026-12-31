import { randomUUID } from "node:crypto";
import { and, asc, count, desc, eq, inArray, isNotNull, isNull, lte, or, sql, type SQL } from "drizzle-orm";
import { alias } from "drizzle-orm/sqlite-core";
import type { Database } from "@/db/client";
import { auditEntries, berryPurchases, pickerPrices, pickers, pickingTripAnswers, pickingTrips, products, shops, users } from "@/db/schema";
import { paged, type AdminListQuery } from "@/lib/admin-list-query";
import { isSupportedCalendarDate } from "@/lib/calendar-date";
import { csvTextCell } from "@/lib/csv-text-cell";
import { dateKeyInTimezone, subtractCalendarDays, type Locale } from "@/lib/format";
import { assertAdminActionContext, type AdminActionContext } from "./admin-action-context";
import { CANCEL_REASON_MAX, PURCHASE_DAYS_BACK, PURCHASE_KEPT_YEARS, purchaseCents, purchaseNumber, purchaseProblems, type PickerPaymentMethod, type PurchaseListChoice, type PurchaseLitres, type PurchasePrices, type PurchaseView } from "./berry-purchase-values";
import { DomainError } from "./errors";
import { PAYMENT_METHOD_NAMES } from "./payment-method-names";
import { withBusyRetry } from "./payment-retry";
import { shopTimezone, shopToday } from "./shop-time";
import { matchesText } from "./text-search";

/**
 * Berries bought from pickers (#1191): litres after the quality check, what is owed, and what was paid. The shop pays
 * outside the system. The price comes from the trip or the usual prices, never from the browser, and the purchase keeps it.
 */

type Tx = Parameters<Parameters<Database["transaction"]>[0]>[0];
type Reader = Pick<Database, "select">;
type PurchaseRow = typeof berryPurchases.$inferSelect;

/** What both dialogs send. `idempotencyKey` belongs to the open dialog, so saving again never records twice. */
export type PurchaseInput = PurchaseLitres & { pickerId: string; qualityPassed: boolean; /** Paid now. Empty: pay later. */ paidMethod?: PickerPaymentMethod; idempotencyKey: string };

const open = isNull(berryPurchases.cancelledAt);
const invalid = (problems: Record<string, string>) => new DomainError("VALIDATION_ERROR", "Invalid purchase", 422, problems);

function audit(context: AdminActionContext, action: string, id: string, details: Record<string, unknown>, createdAt: string) {
  // Never the name or the reason: the audit log has IDs only, and a reason is free text.
  return { id: randomUUID(), shopId: context.shop.id, actor: context.actor.id, action, entityType: "berry_purchase", entityId: id, detailsJson: JSON.stringify(details), createdAt };
}

const saved = (row: Pick<PurchaseRow, "id" | "recordYear" | "recordNumber">, created: boolean) => ({ id: row.id, number: purchaseNumber(row), created });

/**
 * What an earlier save with this key wrote, or undefined. It is looked up before anything else, so a retry after a lost
 * answer succeeds also when the trip or its price changed meanwhile. The same key with other content is refused.
 */
async function savedBefore(tx: Tx, shopId: string, input: PurchaseInput, about: Partial<PurchaseRow>) {
  const row = await tx.query.berryPurchases.findFirst({ where: and(eq(berryPurchases.shopId, shopId), eq(berryPurchases.idempotencyKey, input.idempotencyKey)) });
  if (!row) return undefined;
  const same = { ...about, pickerId: input.pickerId, cleanMl: input.cleanMl, needsCleaningMl: input.needsCleaningMl };
  // Marked as paid later by somebody: that is not what this form sent.
  const paidThen = row.paidAt === row.createdAt ? row.paidMethod : null;
  if ((Object.keys(same) as Array<keyof typeof same>).some((field) => row[field] !== same[field]) || paidThen !== (input.paidMethod ?? null)) {
    throw new DomainError("IDEMPOTENCY_CONFLICT", "This form already saved a purchase with other details. Close it and look at what was saved.", 409);
  }
  return saved(row, false);
}

async function insertPurchase(tx: Tx, context: AdminActionContext, input: PurchaseInput, values: PurchasePrices & Pick<PurchaseRow, "tripId" | "productId" | "businessDate" | "sellerName">, today: string) {
  const shopId = context.shop.id;
  const id = randomUUID();
  const now = new Date().toISOString();
  const recordYear = Number(today.slice(0, 4));
  const totalCents = purchaseCents(input, values);
  const paid = input.paidMethod ? { paidAt: now, paidOn: today, paidMethod: input.paidMethod, paidBy: context.actor.id } : {};
  const [row] = await tx.insert(berryPurchases).values({
    id, shopId, recordYear,
    // Nothing is deleted within its year, so the next number after the highest is never one that was used.
    recordNumber: sql`(select coalesce(max(p.record_number), 0) + 1 from berry_purchases p where p.shop_id = ${shopId} and p.record_year = ${recordYear})`,
    pickerId: input.pickerId, ...values, cleanMl: input.cleanMl, needsCleaningMl: input.needsCleaningMl, totalCents,
    recordedBy: context.actor.id, ...paid, idempotencyKey: input.idempotencyKey, createdAt: now, updatedAt: now,
  }).returning();
  await tx.insert(auditEntries).values(audit(context, "berry_purchase.recorded", id, {
    pickerId: input.pickerId, tripId: values.tripId, productId: values.productId, businessDate: values.businessDate, number: purchaseNumber(row),
    cleanMl: input.cleanMl, needsCleaningMl: input.needsCleaningMl, cleanPriceCents: values.cleanPriceCents, needsCleaningPriceCents: values.needsCleaningPriceCents, totalCents, method: input.paidMethod ?? null,
  }, now));
  return saved(row, true);
}

/** Litres of one picker on a trip, from the trip's day on. The answer to the trip stays as it is. */
export async function recordTripPurchase(database: Database, context: AdminActionContext, tripId: string, input: PurchaseInput & { /** The trip's version, so the sum saved is the sum the person saw. */ expectedVersion: number }) {
  assertAdminActionContext(context);
  const shopId = context.shop.id;
  return withBusyRetry(() => database.transaction(async (tx) => {
    const done = await savedBefore(tx, shopId, input, { tripId });
    if (done) return done;
    const trip = await tx.query.pickingTrips.findFirst({ where: and(eq(pickingTrips.id, tripId), eq(pickingTrips.shopId, shopId)) });
    if (!trip) throw new DomainError("NOT_FOUND", "Trip not found", 404);
    if (trip.status === "CANCELLED") throw new DomainError("TRIP_CANCELLED", "This trip is cancelled.", 409);
    const today = await shopToday(tx, shopId);
    if (trip.businessDate > today) throw new DomainError("TRIP_NOT_YET", "Litres can be recorded from the day of the trip.", 409);
    const picker = await tx.query.pickers.findFirst({ columns: { name: true, status: true }, where: and(eq(pickers.id, input.pickerId), eq(pickers.shopId, shopId)) });
    if (!picker) throw new DomainError("NOT_FOUND", "Picker not found", 404);
    if (picker.status !== "TEAM") {
      const answer = await tx.query.pickingTripAnswers.findFirst({ columns: { id: true }, where: and(eq(pickingTripAnswers.tripId, tripId), eq(pickingTripAnswers.shopId, shopId), eq(pickingTripAnswers.pickerId, input.pickerId)) });
      if (!answer) throw new DomainError("PICKER_NOT_IN_TEAM", "Only people in the team, or who answered this trip, can sell berries on it.", 409);
    }
    const exists = await tx.query.berryPurchases.findFirst({ columns: { id: true }, where: and(eq(berryPurchases.shopId, shopId), eq(berryPurchases.tripId, tripId), eq(berryPurchases.pickerId, input.pickerId), open) });
    if (exists) throw new DomainError("PURCHASE_EXISTS", `${picker.name} already has litres on this trip. A wrong record must be cancelled in To pay first.`, 409);
    if (trip.version !== input.expectedVersion) throw new DomainError("STALE_VERSION", "This trip changed. Check the prices, then save again.", 409);
    const prices = { cleanPriceCents: trip.cleanCents, needsCleaningPriceCents: trip.needsCleaningCents };
    const problems = purchaseProblems(input, prices);
    if (Object.keys(problems).length) throw invalid(problems);
    return insertPurchase(tx, context, input, { ...prices, tripId, productId: trip.productId, businessDate: trip.businessDate, sellerName: picker.name }, today);
  }));
}

/** Berries somebody in the team picked alone, at the usual price of today. */
export async function recordPurchaseWithoutTrip(database: Database, context: AdminActionContext, input: PurchaseInput & { productId: string; businessDate: string; /** The version of the usual price the person saw. */ priceVersion: number }) {
  assertAdminActionContext(context);
  const shopId = context.shop.id;
  return withBusyRetry(() => database.transaction(async (tx) => {
    const done = await savedBefore(tx, shopId, input, { tripId: null, productId: input.productId, businessDate: input.businessDate });
    if (done) return done;
    const picker = await tx.query.pickers.findFirst({ columns: { name: true, status: true }, where: and(eq(pickers.id, input.pickerId), eq(pickers.shopId, shopId)) });
    if (!picker) throw new DomainError("NOT_FOUND", "Picker not found", 404);
    if (picker.status !== "TEAM") throw new DomainError("PICKER_NOT_IN_TEAM", "Only people in the team can sell berries without a trip. Add the person to the team first.", 409);
    const [berry] = await tx.select({ active: products.active, cleanCents: pickerPrices.cleanCents, needsCleaningCents: pickerPrices.needsCleaningCents, version: pickerPrices.version }).from(products)
      .leftJoin(pickerPrices, and(eq(pickerPrices.productId, products.id), eq(pickerPrices.shopId, products.shopId)))
      .where(and(eq(products.id, input.productId), eq(products.shopId, shopId)));
    if (!berry) throw new DomainError("NOT_FOUND", "Berry not found", 404);
    if (!berry.active) throw new DomainError("PRODUCT_ARCHIVED", "An archived berry can be bought only on a trip.", 409);
    if (berry.cleanCents === null) throw new DomainError("PRICE_MISSING", "This berry has no usual price. Add one in Settings, Picker prices.", 409);
    if (berry.version !== input.priceVersion) throw new DomainError("STALE_VERSION", "The usual price changed. Check it, then save again.", 409);
    const today = await shopToday(tx, shopId);
    const prices = { cleanPriceCents: berry.cleanCents, needsCleaningPriceCents: berry.needsCleaningCents };
    const problems = { ...purchaseDayProblem(input.businessDate, today), ...purchaseProblems(input, prices) };
    if (Object.keys(problems).length) throw invalid(problems);
    return insertPurchase(tx, context, input, { ...prices, tripId: null, productId: input.productId, businessDate: input.businessDate, sellerName: picker.name }, today);
  }));
}

function purchaseDayProblem(day: string, today: string): Record<string, string> {
  const inRange = isSupportedCalendarDate(day) && day <= today && day >= subtractCalendarDays(today, PURCHASE_DAYS_BACK);
  return inRange ? {} : { businessDate: `Choose today or a day at most ${PURCHASE_DAYS_BACK} days ago.` };
}

async function current(tx: Tx, shopId: string, id: string) {
  const row = await tx.query.berryPurchases.findFirst({ where: and(eq(berryPurchases.id, id), eq(berryPurchases.shopId, shopId)) });
  if (!row) throw new DomainError("NOT_FOUND", "Purchase not found", 404);
  return row;
}

async function nameOf(tx: Tx, shopId: string, userId: string | null) {
  const user = userId ? await tx.query.users.findFirst({ columns: { displayName: true }, where: and(eq(users.id, userId), eq(users.shopId, shopId)) }) : undefined;
  return user?.displayName ?? "Somebody";
}

const stale = () => new DomainError("STALE_VERSION", "Somebody changed this record. Look at it again.", 409);
const alreadyCancelled = async (tx: Tx, row: PurchaseRow) => new DomainError("PURCHASE_CANCELLED", `${await nameOf(tx, row.shopId, row.cancelledBy)} already cancelled this record.`, 409);

/** The money moved outside the system. Two people can never mark one purchase in two ways: only an unpaid one takes the mark. */
export async function payPurchase(database: Database, context: AdminActionContext, id: string, input: { method: PickerPaymentMethod; paidOn: string; expectedVersion: number }) {
  assertAdminActionContext(context);
  const shopId = context.shop.id;
  return withBusyRetry(() => database.transaction(async (tx) => {
    const row = await current(tx, shopId, id);
    if (row.cancelledAt) throw await alreadyCancelled(tx, row);
    if (row.paidAt) {
      // The same person again after a lost answer.
      if (row.paidBy === context.actor.id && row.paidMethod === input.method && row.paidOn === input.paidOn) return saved(row, false);
      throw new DomainError("PURCHASE_PAID", `${await nameOf(tx, shopId, row.paidBy)} already marked this as paid with ${PAYMENT_METHOD_NAMES[row.paidMethod!]}.`, 409);
    }
    const today = await shopToday(tx, shopId);
    if (!isSupportedCalendarDate(input.paidOn) || input.paidOn > today || input.paidOn < row.businessDate) throw invalid({ paidOn: "Choose a day from the day of the berries to today." });
    const now = new Date().toISOString();
    const [updated] = await tx.update(berryPurchases).set({ paidAt: now, paidOn: input.paidOn, paidMethod: input.method, paidBy: context.actor.id, version: row.version + 1, updatedAt: now })
      .where(and(eq(berryPurchases.id, id), eq(berryPurchases.shopId, shopId), eq(berryPurchases.version, input.expectedVersion), isNull(berryPurchases.paidAt), open)).returning();
    if (!updated) throw stale();
    await tx.insert(auditEntries).values(audit(context, "berry_purchase.paid", id, { pickerId: row.pickerId, number: purchaseNumber(row), totalCents: row.totalCents, method: input.method, paidOn: input.paidOn }, now));
    return saved(updated, true);
  }));
}

/** A wrong record leaves every sum and stays in the list. What was paid stays on it: the money is agreed with the picker. */
export async function cancelPurchase(database: Database, context: AdminActionContext, id: string, input: { reason: string; expectedVersion: number }) {
  assertAdminActionContext(context);
  const shopId = context.shop.id;
  const reason = input.reason.trim();
  if (reason.length < 2 || reason.length > CANCEL_REASON_MAX) throw invalid({ reason: reason.length < 2 ? "Write a short reason." : `Use at most ${CANCEL_REASON_MAX} letters.` });
  return withBusyRetry(() => database.transaction(async (tx) => {
    const row = await current(tx, shopId, id);
    if (row.cancelledAt) {
      if (row.cancelledBy === context.actor.id && row.cancelReason === reason) return saved(row, false);
      throw await alreadyCancelled(tx, row);
    }
    const now = new Date().toISOString();
    // Paid meanwhile is another version, so the person first sees that money has moved.
    const [updated] = await tx.update(berryPurchases).set({ cancelledAt: now, cancelledBy: context.actor.id, cancelReason: reason, version: row.version + 1, updatedAt: now })
      .where(and(eq(berryPurchases.id, id), eq(berryPurchases.shopId, shopId), eq(berryPurchases.version, input.expectedVersion), open)).returning();
    if (!updated) throw stale();
    await tx.insert(auditEntries).values(audit(context, "berry_purchase.cancelled", id, { pickerId: row.pickerId, tripId: row.tripId, number: purchaseNumber(row), totalCents: row.totalCents, method: row.paidMethod }, now));
    return saved(updated, true);
  }));
}

/* Lists */

const VIEW_WHERE: Record<PurchaseView, SQL> = {
  to_pay: and(open, isNull(berryPurchases.paidAt))!,
  paid: and(open, isNotNull(berryPurchases.paidAt))!,
  cancelled: isNotNull(berryPurchases.cancelledAt),
};
/** Who has waited longest comes first; the other views start from the newest. */
const VIEW_ORDER: Record<PurchaseView, SQL[]> = {
  to_pay: [asc(berryPurchases.businessDate), asc(berryPurchases.recordYear), asc(berryPurchases.recordNumber)],
  paid: [desc(berryPurchases.paidOn), desc(berryPurchases.recordYear), desc(berryPurchases.recordNumber)],
  cancelled: [desc(berryPurchases.cancelledAt), desc(berryPurchases.recordNumber)],
};
const yearOfBerries = sql<number>`cast(substr(${berryPurchases.businessDate}, 1, 4) as integer)`.mapWith(Number);
const [recorder, payer, canceller] = [alias(users, "recorder"), alias(users, "payer"), alias(users, "canceller")];

function selectPurchases(database: Reader) {
  return database.select({
    id: berryPurchases.id, version: berryPurchases.version, recordYear: berryPurchases.recordYear, recordNumber: berryPurchases.recordNumber,
    sellerName: berryPurchases.sellerName, tripId: berryPurchases.tripId, berry: products.nameEn, color: products.color, businessDate: berryPurchases.businessDate,
    cleanMl: berryPurchases.cleanMl, needsCleaningMl: berryPurchases.needsCleaningMl, cleanPriceCents: berryPurchases.cleanPriceCents, needsCleaningPriceCents: berryPurchases.needsCleaningPriceCents, totalCents: berryPurchases.totalCents,
    recordedBy: recorder.displayName, createdAt: berryPurchases.createdAt,
    paidOn: berryPurchases.paidOn, paidMethod: berryPurchases.paidMethod, paidBy: payer.displayName,
    cancelledAt: berryPurchases.cancelledAt, cancelledBy: canceller.displayName, cancelReason: berryPurchases.cancelReason,
  }).from(berryPurchases)
    .innerJoin(products, and(eq(products.id, berryPurchases.productId), eq(products.shopId, berryPurchases.shopId)))
    .leftJoin(recorder, and(eq(recorder.id, berryPurchases.recordedBy), eq(recorder.shopId, berryPurchases.shopId)))
    .leftJoin(payer, and(eq(payer.id, berryPurchases.paidBy), eq(payer.shopId, berryPurchases.shopId)))
    .leftJoin(canceller, and(eq(canceller.id, berryPurchases.cancelledBy), eq(canceller.shopId, berryPurchases.shopId)));
}
type SelectedPurchase = Awaited<ReturnType<ReturnType<typeof selectPurchases>["execute"]>>[number];
const shown = ({ recordYear, recordNumber, ...row }: SelectedPurchase) => ({ ...row, number: purchaseNumber({ recordYear, recordNumber }) });
export type BerryPurchase = ReturnType<typeof shown>;

export async function listBerryPurchases(database: Database, context: AdminActionContext, query: AdminListQuery, { view = "to_pay", berry }: { view?: PurchaseView; berry?: string } = {}) {
  assertAdminActionContext(context);
  const ofShop = eq(berryPurchases.shopId, context.shop.id);
  const where = and(ofShop, VIEW_WHERE[view], berry ? eq(berryPurchases.productId, berry) : undefined, query.q ? matchesText(query.q, [berryPurchases.sellerName]) : undefined);
  const [{ total, totalCents }] = await database.select({ total: count(), totalCents: sql<number>`coalesce(sum(${berryPurchases.totalCents}), 0)`.mapWith(Number) }).from(berryPurchases).where(where);
  const page = Math.min(query.page, Math.max(1, Math.ceil(total / query.pageSize)));
  const effective = { ...query, page, offset: (page - 1) * query.pageSize };
  const rows = await selectPurchases(database).where(where).orderBy(...VIEW_ORDER[view]).limit(query.pageSize).offset(effective.offset);
  // The tabs count the whole shop, whatever the search and filter.
  const countOf = (condition: SQL) => sql<number>`coalesce(sum(case when ${condition} then 1 else 0 end), 0)`.mapWith(Number);
  const [summary] = await database.select({ toPay: countOf(VIEW_WHERE.to_pay), paid: countOf(VIEW_WHERE.paid), cancelled: countOf(VIEW_WHERE.cancelled) }).from(berryPurchases).where(ofShop);
  const berries = await database.selectDistinct({ id: products.id, name: products.nameEn }).from(berryPurchases)
    .innerJoin(products, and(eq(products.id, berryPurchases.productId), eq(products.shopId, berryPurchases.shopId))).where(ofShop).orderBy(asc(products.nameEn));
  const years = await database.selectDistinct({ year: yearOfBerries }).from(berryPurchases).where(ofShop).orderBy(desc(yearOfBerries));
  return { ...paged(rows.map(shown), total, effective), /** Of every purchase that matches, not only this page. */ totalCents, summary, berries, /** With purchases, by the day of the berries, the newest first. */ years: years.map(({ year }) => year) };
}

export async function getBerryPurchase(database: Database, context: AdminActionContext, id: string) {
  assertAdminActionContext(context);
  const [row] = await selectPurchases(database).where(and(eq(berryPurchases.id, id), eq(berryPurchases.shopId, context.shop.id)));
  if (!row) throw new DomainError("NOT_FOUND", "Purchase not found", 404);
  return shown(row);
}

/** For the dialog without a trip: names only, never a phone, because paying does not give the right to see pickers. */
export async function getPurchaseForm(database: Database, context: AdminActionContext) {
  assertAdminActionContext(context);
  const shopId = context.shop.id;
  const [team, berries, [levels], today] = await Promise.all([
    database.select({ id: pickers.id, name: pickers.name }).from(pickers).where(and(eq(pickers.shopId, shopId), eq(pickers.status, "TEAM"))).orderBy(asc(pickers.name), asc(pickers.id)),
    database.select({ productId: products.id, name: products.nameEn, cleanPriceCents: sql<number>`${pickerPrices.cleanCents}`.mapWith(Number), needsCleaningPriceCents: pickerPrices.needsCleaningCents, priceVersion: pickerPrices.version }).from(products)
      .innerJoin(pickerPrices, and(eq(pickerPrices.productId, products.id), eq(pickerPrices.shopId, products.shopId)))
      .where(and(eq(products.shopId, shopId), eq(products.active, true), isNotNull(pickerPrices.cleanCents))).orderBy(asc(products.sortOrder), asc(products.nameEn)),
    database.select({ clean: shops.pickerCleanEn, needsCleaning: shops.pickerNeedsCleaningEn }).from(shops).where(eq(shops.id, shopId)),
    shopToday(database, shopId),
  ]);
  return { team, berries, levels, today, firstDay: subtractCalendarDays(today, PURCHASE_DAYS_BACK) };
}

/** For the menu: purchases that still wait for the money. */
export async function countPurchasesToPay(database: Reader, shopId: string) {
  const [row] = await database.select({ value: count() }).from(berryPurchases).where(and(eq(berryPurchases.shopId, shopId), VIEW_WHERE.to_pay));
  return row.value;
}

/* The accountant's list */

const LIST_METHODS: Record<PickerPaymentMethod, string> = { MOBILEPAY: "MobilePay", CASH: "Käteinen", BANK_TRANSFER: "Tilisiirto" };
const LIST_WORDS: Record<PurchaseListChoice, string> = { paid: "paid ", to_pay: "unpaid ", cancelled: "cancelled ", all: "" };
const LIST_HEADERS = ["Numero", "Marjojen päivä", "Myyjä", "Marja", "Puhdistetut (l)", "Puhdistetut (€/l)", "Puhdistamattomat (l)", "Puhdistamattomat (€/l)", "Summa (€)", "Tila", "Maksupäivä", "Maksutapa", "Peruttu"];

/**
 * One row for each purchase of a calendar year, by the day of the berries. In Finnish, with semicolons, decimal commas and
 * a byte order mark, because Excel in Finnish puts anything else in one column. Never a phone, who worked, or why a record
 * was cancelled. The audit entry is in the same transaction, so nobody gets a list that the log does not know.
 */
export async function exportBerryPurchases(database: Database, context: AdminActionContext, { year, which }: { year: number; which: PurchaseListChoice }) {
  assertAdminActionContext(context);
  const shopId = context.shop.id;
  return withBusyRetry(() => database.transaction(async (tx) => {
    const rows = await tx.select({ row: berryPurchases, berry: products.nameFi }).from(berryPurchases)
      .innerJoin(products, and(eq(products.id, berryPurchases.productId), eq(products.shopId, berryPurchases.shopId)))
      .where(and(eq(berryPurchases.shopId, shopId), eq(yearOfBerries, year), which === "all" ? undefined : VIEW_WHERE[which]))
      .orderBy(asc(berryPurchases.businessDate), asc(berryPurchases.recordYear), asc(berryPurchases.recordNumber));
    if (!rows.length) throw new DomainError("NO_PURCHASES", `There are no ${LIST_WORDS[which]}purchases in ${year}.`, 404);
    const timezone = await shopTimezone(tx, shopId);
    const euros = (cents: number | null) => cents === null ? "" : (cents / 100).toFixed(2).replace(".", ",");
    const litres = (ml: number) => String(ml / 1000).replace(".", ",");
    const lines = rows.map(({ row, berry }) => [
      csvTextCell(purchaseNumber(row)), csvTextCell(row.businessDate), csvTextCell(row.sellerName), csvTextCell(berry),
      litres(row.cleanMl), euros(row.cleanPriceCents), litres(row.needsCleaningMl), euros(row.needsCleaningPriceCents), euros(row.totalCents),
      csvTextCell(row.cancelledAt ? "Peruttu" : row.paidAt ? "Maksettu" : "Maksamatta"), csvTextCell(row.paidOn ?? ""), csvTextCell(row.paidMethod ? LIST_METHODS[row.paidMethod] : ""),
      csvTextCell(row.cancelledAt ? dateKeyInTimezone(timezone, row.cancelledAt) : ""),
    ]);
    await tx.insert(auditEntries).values(audit(context, "berry_purchase.list_downloaded", randomUUID(), { year, which: which.toUpperCase(), count: rows.length }, new Date().toISOString()));
    return { fileName: `metsanilo-poimijaostot-${year}.csv`, csv: `\uFEFF${[LIST_HEADERS.map(csvTextCell), ...lines].map((cells) => cells.join(";")).join("\r\n")}\r\n` };
  }));
}

/* Old purchases */

/** What the privacy notice says must be deleted by now, by the shop's date. An unpaid purchase is never old. */
async function findOldPurchases(database: Database | Tx, shopId: string, now: Date) {
  const timezone = await shopTimezone(database, shopId);
  const lastYear = Number(dateKeyInTimezone(timezone, now).slice(0, 4)) - PURCHASE_KEPT_YEARS - 1;
  const rows = await database.select({ id: berryPurchases.id, recordYear: berryPurchases.recordYear, paidOn: berryPurchases.paidOn, cancelledAt: berryPurchases.cancelledAt, totalCents: berryPurchases.totalCents }).from(berryPurchases)
    .where(and(eq(berryPurchases.shopId, shopId), lte(berryPurchases.recordYear, lastYear), or(isNotNull(berryPurchases.paidAt), isNotNull(berryPurchases.cancelledAt))));
  return rows.map(({ recordYear, paidOn, cancelledAt, ...row }) => ({
    ...row, cancelled: cancelledAt !== null,
    /** The six years count from the end of this one. */
    year: Math.max(recordYear, ...[paidOn, cancelledAt && dateKeyInTimezone(timezone, cancelledAt)].map((day) => day ? Number(day.slice(0, 4)) : 0)),
  })).filter(({ year }) => year <= lastYear);
}

/** How many old purchases there are of each year, with the money of those that were not cancelled. */
export async function listOldPurchases(database: Database, context: AdminActionContext, { now = new Date() } = {}) {
  assertAdminActionContext(context);
  const old = await findOldPurchases(database, context.shop.id, now);
  const years = [...new Set(old.map(({ year }) => year))].sort((a, b) => a - b).map((year) => {
    const ofYear = old.filter((row) => row.year === year);
    return { year, count: ofYear.length, totalCents: ofYear.reduce((sum, { cancelled, totalCents }) => sum + (cancelled ? 0 : totalCents), 0) };
  });
  return { count: old.length, years };
}

/** Deletes them for good, after deciding again. Another number than the person saw deletes nothing. One audit entry says how many. */
export async function deleteOldPurchases(database: Database, context: AdminActionContext, { count: seen }: { count: number }, { now = new Date() } = {}) {
  assertAdminActionContext(context);
  const shopId = context.shop.id;
  return withBusyRetry(() => database.transaction(async (tx) => {
    const old = await findOldPurchases(tx, shopId, now);
    if (old.length !== seen) throw new DomainError("STALE_VERSION", "Somebody changed one of these purchases. Look at the list again.", 409);
    await tx.delete(berryPurchases).where(and(eq(berryPurchases.shopId, shopId), inArray(berryPurchases.id, old.map(({ id }) => id))));
    await tx.insert(auditEntries).values(audit(context, "berry_purchase.old_deleted", randomUUID(), { count: old.length, years: [...new Set(old.map(({ year }) => year))].sort() }, now.toISOString()));
    return { deleted: old.length };
  }));
}

/* For the other parts that must know about purchases */

/**
 * The litres of each purchase on a trip. No picker ID when that picker was deleted. Never the sum or whether it is paid:
 * `picking.read` does not give that.
 */
export async function litresOnTrip(database: Reader, shopId: string, tripId: string) {
  return database.select({ pickerId: berryPurchases.pickerId, cleanMl: berryPurchases.cleanMl, needsCleaningMl: berryPurchases.needsCleaningMl }).from(berryPurchases)
    .where(and(eq(berryPurchases.shopId, shopId), eq(berryPurchases.tripId, tripId), open)).orderBy(asc(berryPurchases.recordYear), asc(berryPurchases.recordNumber));
}

/** Refuses a change that would make the trip disagree with what was bought on it. */
export async function assertNoLitresOnTrip(database: Reader, shopId: string, tripId: string) {
  if ((await litresOnTrip(database, shopId, tripId)).length) throw new DomainError("TRIP_HAS_PURCHASES", "Litres are recorded on this trip, so its day, time, place and prices cannot change. Cancel those records in To pay first.", 409);
}

/** Whom of these pickers the shop still owes money: staff need the phone to pay, so they cannot be deleted. */
export async function pickersOwed(database: Pick<Database, "selectDistinct">, shopId: string, pickerIds: string[]) {
  if (!pickerIds.length) return new Set<string>();
  const rows = await database.selectDistinct({ pickerId: berryPurchases.pickerId }).from(berryPurchases).where(and(eq(berryPurchases.shopId, shopId), inArray(berryPurchases.pickerId, pickerIds), VIEW_WHERE.to_pay));
  return new Set(rows.map(({ pickerId }) => pickerId!));
}

/**
 * Before these pickers are deleted: their purchases stay for the bookkeeping, with the name, and no longer point to them.
 * Returns how many. An unpaid one keeps pointing, so the database then refuses to delete its picker.
 */
export async function keepPurchasesOf(tx: Pick<Database, "update">, shopId: string, pickerIds: string[]) {
  if (!pickerIds.length) return 0;
  const { rowsAffected } = await tx.update(berryPurchases).set({ pickerId: null })
    .where(and(eq(berryPurchases.shopId, shopId), inArray(berryPurchases.pickerId, pickerIds), or(isNotNull(berryPurchases.paidAt), isNotNull(berryPurchases.cancelledAt))));
  return rowsAffected;
}

/** One purchase on the picker's own page: never who recorded or paid it, and never why it was cancelled. */
export type OwnPurchase = PurchaseLitres & PurchasePrices & { number: string; berry: Record<Locale, string>; businessDate: string; totalCents: number; state: "TO_PAY" | "PAID" | "CANCELLED" };
export type OwnPurchases = { items: OwnPurchase[]; /** The calendar year of `today`, by the day of the berries, without cancelled ones. */ year: { key: string; ml: number; cents: number } };

/** This year's purchases of one picker, and older ones that still wait for the money. */
export async function ownPurchases(database: Reader, shopId: string, pickerId: string, today: string): Promise<OwnPurchases> {
  const year = today.slice(0, 4);
  const thisYear = sql`substr(${berryPurchases.businessDate}, 1, 4) = ${year}`;
  const rows = await database.select({ row: berryPurchases, berryFi: products.nameFi, berryEn: products.nameEn }).from(berryPurchases)
    .innerJoin(products, and(eq(products.id, berryPurchases.productId), eq(products.shopId, berryPurchases.shopId)))
    .where(and(eq(berryPurchases.shopId, shopId), eq(berryPurchases.pickerId, pickerId), or(thisYear, VIEW_WHERE.to_pay)))
    .orderBy(desc(berryPurchases.businessDate), desc(berryPurchases.recordYear), desc(berryPurchases.recordNumber));
  const items = rows.map(({ row, berryFi, berryEn }): OwnPurchase => ({
    number: purchaseNumber(row), berry: { fi: berryFi, en: berryEn }, businessDate: row.businessDate, cleanMl: row.cleanMl, needsCleaningMl: row.needsCleaningMl,
    cleanPriceCents: row.cleanPriceCents, needsCleaningPriceCents: row.needsCleaningPriceCents, totalCents: row.totalCents, state: row.cancelledAt ? "CANCELLED" : row.paidAt ? "PAID" : "TO_PAY",
  }));
  const counted = items.filter(({ state, businessDate }) => state !== "CANCELLED" && businessDate.startsWith(year));
  return { items, year: { key: year, ml: counted.reduce((sum, item) => sum + item.cleanMl + item.needsCleaningMl, 0), cents: counted.reduce((sum, item) => sum + item.totalCents, 0) } };
}
