import { randomUUID } from "node:crypto";
import { and, asc, count, eq, gte, inArray, sql } from "drizzle-orm";
import type { Database } from "@/db/client";
import { auditEntries, pickerPrices, pickers, pickingTripAnswers, pickingTrips, products, shops } from "@/db/schema";
import { assertAdminActionContext, type AdminActionContext } from "./admin-action-context";
import { assertNoLitresOnTrip, litresOnTrip } from "./berry-purchases";
import { DomainError } from "./errors";
import { withBusyRetry } from "./payment-retry";
import { lowersPrice, tripDetailProblems, tripHasStarted, tripPriceProblems, type TripAnswer, type TripDetails, type TripPrices } from "./picking-trip-values";
import { settingsConflict } from "./settings-conflict";
import { shopTimezone, shopToday } from "./shop-time";
import { withoutFields } from "./without-fields";

/**
 * Picking trips and who is coming (#1189). A trip copies the usual prices when it is made, so a later change of the usual
 * prices never touches it. Only a change of the trip raises its version; an answer never does, so two people who write
 * answers for two pickers do not refuse each other.
 */

type Tx = Pick<Database, "select" | "insert" | "update" | "delete" | "run" | "query">;
type Expected = { expectedVersion: number; expectedUpdatedAt?: string };

const holds = sql`${pickingTripAnswers.answer} in ('COMING', 'ASKED_AGAIN')`;
const sum = (condition: ReturnType<typeof sql>) => sql<number>`coalesce(sum(case when ${condition} then 1 else 0 end), 0)`.mapWith(Number);

function audit(context: AdminActionContext, action: string, tripId: string, details: Record<string, unknown>, createdAt: string) {
  // Picker IDs only: never a name or phone, because the audit log is kept longer than the picker.
  return { id: randomUUID(), shopId: context.shop.id, actor: context.actor.id, action, entityType: "picking_trip", entityId: tripId, detailsJson: JSON.stringify(details), createdAt };
}

const invalid = (problems: Record<string, string>) => new DomainError("VALIDATION_ERROR", "Invalid picking trip", 422, problems);
const cancelled = () => new DomainError("TRIP_CANCELLED", "This trip is cancelled.", 409);
const past = () => new DomainError("TRIP_PAST", "This trip has passed and cannot change.", 409);
const started = () => new DomainError("TRIP_STARTED", "This trip has started. Call the shop if something changed.", 409);

/** The trip, after the checks every change needs: it is this shop's, planned, today or later, and the one the person read. */
async function openTrip(tx: Tx, context: AdminActionContext, id: string, expected?: Expected) {
  const trip = await tx.query.pickingTrips.findFirst({ where: and(eq(pickingTrips.id, id), eq(pickingTrips.shopId, context.shop.id)) });
  if (!trip) throw new DomainError("NOT_FOUND", "Trip not found", 404);
  if (trip.status === "CANCELLED") throw cancelled();
  if (trip.businessDate < await shopToday(tx, context.shop.id)) throw past();
  if (expected && trip.version !== expected.expectedVersion) throw await stale(tx, context, id, expected.expectedUpdatedAt);
  return trip;
}

const stale = (tx: Pick<Database, "select" | "query">, context: AdminActionContext, id: string, since?: string) =>
  settingsConflict(tx, { shopId: context.shop.id, entityType: "picking_trip", entityId: id, message: "This trip changed. Reload and try again.", since });

async function heldPlaces(tx: Pick<Database, "select">, tripId: string) {
  const [row] = await tx.select({ value: count() }).from(pickingTripAnswers).where(and(eq(pickingTripAnswers.tripId, tripId), holds));
  return row.value;
}

/** Everybody who said yes is asked again, and keeps the place. Returns how many. */
async function askAgain(tx: Tx, context: AdminActionContext, tripId: string, now: string) {
  const asked = await tx.update(pickingTripAnswers).set({ answer: "ASKED_AGAIN", updatedAt: now, version: sql`${pickingTripAnswers.version} + 1` })
    .where(and(eq(pickingTripAnswers.tripId, tripId), eq(pickingTripAnswers.shopId, context.shop.id), eq(pickingTripAnswers.answer, "COMING"))).returning({ id: pickingTripAnswers.id });
  return asked.length;
}

export async function listPickingTrips(database: Database, context: AdminActionContext) {
  assertAdminActionContext(context);
  const rows = await database.select({
    id: pickingTrips.id, productId: pickingTrips.productId, berry: products.nameEn, color: products.color,
    businessDate: pickingTrips.businessDate, startTime: pickingTrips.startTime, endTime: pickingTrips.endTime, meetingPlace: pickingTrips.meetingPlace,
    places: pickingTrips.places, status: pickingTrips.status,
    coming: sum(sql`${pickingTripAnswers.answer} = 'COMING'`), askedAgain: sum(sql`${pickingTripAnswers.answer} = 'ASKED_AGAIN'`),
  }).from(pickingTrips)
    .innerJoin(products, and(eq(products.id, pickingTrips.productId), eq(products.shopId, pickingTrips.shopId)))
    .leftJoin(pickingTripAnswers, and(eq(pickingTripAnswers.tripId, pickingTrips.id), eq(pickingTripAnswers.shopId, pickingTrips.shopId)))
    .where(eq(pickingTrips.shopId, context.shop.id))
    .groupBy(pickingTrips.id)
    .orderBy(asc(pickingTrips.businessDate), asc(pickingTrips.startTime));
  return { items: rows, today: await shopToday(database, context.shop.id) };
}

/** The trip, the usual prices now, what the levels mean, and everybody in the team, with an answer or with litres. */
export async function getPickingTrip(database: Database, context: AdminActionContext, id: string) {
  assertAdminActionContext(context);
  const shopId = context.shop.id;
  const [trip] = await database.select({ trip: pickingTrips, berry: products.nameEn, berryFi: products.nameFi, color: products.color, usualCleanCents: pickerPrices.cleanCents, usualNeedsCleaningCents: pickerPrices.needsCleaningCents })
    .from(pickingTrips)
    .innerJoin(products, and(eq(products.id, pickingTrips.productId), eq(products.shopId, pickingTrips.shopId)))
    .leftJoin(pickerPrices, and(eq(pickerPrices.productId, pickingTrips.productId), eq(pickerPrices.shopId, pickingTrips.shopId)))
    .where(and(eq(pickingTrips.id, id), eq(pickingTrips.shopId, shopId)));
  if (!trip) throw new DomainError("NOT_FOUND", "Trip not found", 404);
  const answers = await database.select().from(pickingTripAnswers).where(and(eq(pickingTripAnswers.tripId, id), eq(pickingTripAnswers.shopId, shopId)));
  const litres = await litresOnTrip(database, shopId, id);
  const answered = [...answers, ...litres].flatMap(({ pickerId }) => pickerId ?? []);
  const levels = await database.query.shops.findFirst({ columns: { pickerCleanEn: true, pickerNeedsCleaningEn: true }, where: eq(shops.id, shopId) });
  const people = await database.select({ id: pickers.id, name: pickers.name, status: pickers.status }).from(pickers)
    .where(and(eq(pickers.shopId, shopId), answered.length ? sql`(${pickers.status} = 'TEAM' or ${inArray(pickers.id, answered)})` : eq(pickers.status, "TEAM")))
    .orderBy(asc(pickers.name), asc(pickers.id));
  return {
    ...withoutFields(trip.trip, ["shopId", "idempotencyKey"]), berry: trip.berry, berryFi: trip.berryFi, color: trip.color,
    usual: { cleanCents: trip.usualCleanCents ?? null, needsCleaningCents: trip.usualNeedsCleaningCents ?? null },
    levels: { clean: levels?.pickerCleanEn ?? "", needsCleaning: levels?.pickerNeedsCleaningEn ?? "" },
    today: await shopToday(database, shopId),
    /** Litres of people whose details were deleted. No name: it is kept for the bookkeeping only (#1191). */
    deletedSellers: litres.filter(({ pickerId }) => !pickerId).map(({ cleanMl, needsCleaningMl }) => ({ cleanMl, needsCleaningMl })),
    people: people.map((person) => {
      const own = litres.find(({ pickerId }) => pickerId === person.id);
      const answer = answers.find(({ pickerId }) => pickerId === person.id);
      return { pickerId: person.id, name: person.name, inTeam: person.status === "TEAM", answer: answer?.answer ?? null, answeredAt: answer?.answeredAt ?? null, byPhone: answer?.source === "STAFF", litres: own ? { cleanMl: own.cleanMl, needsCleaningMl: own.needsCleaningMl } : null };
    }),
  };
}

export async function createPickingTrip(database: Database, context: AdminActionContext, input: TripDetails & { productId: string; cleanCents: number | null; needsCleaningCents: number | null; idempotencyKey: string }) {
  assertAdminActionContext(context);
  const shopId = context.shop.id;
  const problems = { ...tripDetailProblems(input, await shopToday(database, shopId)), ...tripPriceProblems(input) };
  if (Object.keys(problems).length) throw invalid(problems);
  return database.transaction(async (tx) => {
    const values = { productId: input.productId, businessDate: input.businessDate, startTime: input.startTime, endTime: input.endTime, meetingPlace: input.meetingPlace.trim(), places: input.places, cleanCents: input.cleanCents!, needsCleaningCents: input.needsCleaningCents };
    const done = await tx.query.pickingTrips.findFirst({ where: and(eq(pickingTrips.shopId, shopId), eq(pickingTrips.idempotencyKey, input.idempotencyKey)) });
    // A retry after a lost answer finds its trip; the same key with other details would report a trip that was not saved.
    if (done && (Object.keys(values) as Array<keyof typeof values>).some((field) => done[field] !== values[field])) {
      throw new DomainError("IDEMPOTENCY_CONFLICT", "This form already saved a trip with other details. Close it and find the trip in the list.", 409);
    }
    if (done) return { id: done.id, created: false };
    const product = await tx.query.products.findFirst({ columns: { active: true }, where: and(eq(products.id, input.productId), eq(products.shopId, shopId)) });
    if (!product) throw new DomainError("NOT_FOUND", "Berry not found", 404);
    if (!product.active) throw new DomainError("PRODUCT_ARCHIVED", "An archived berry cannot get a new trip.", 409);
    const id = randomUUID();
    const now = new Date().toISOString();
    await tx.insert(pickingTrips).values({ id, shopId, ...values, idempotencyKey: input.idempotencyKey, createdAt: now, updatedAt: now });
    await tx.insert(auditEntries).values(audit(context, "picking_trip.created", id, values, now));
    return { id, created: true };
  });
}

/**
 * Day, time, meeting place and places. Another day, time or place asks everybody who said yes again, in the same
 * transaction, and keeps their places. Fewer places than people holding one is refused. With litres recorded on the trip
 * only its places can change (#1191).
 */
export async function changePickingTrip(database: Database, context: AdminActionContext, id: string, input: TripDetails & Expected) {
  assertAdminActionContext(context);
  const problems = tripDetailProblems(input, await shopToday(database, context.shop.id));
  if (Object.keys(problems).length) throw invalid(problems);
  // Two people writing at the same moment: the later one runs again and sees the first (#1189).
  return withBusyRetry(() => database.transaction(async (tx) => {
    const before = await openTrip(tx, context, id, input);
    const after = { businessDate: input.businessDate, startTime: input.startTime, endTime: input.endTime, meetingPlace: input.meetingPlace.trim(), places: input.places };
    const changed = (Object.keys(after) as Array<keyof typeof after>).filter((field) => before[field] !== after[field]);
    if (!changed.length) return { id, askedAgain: 0 };
    if (changed.some((field) => field !== "places")) await assertNoLitresOnTrip(tx, context.shop.id, id);
    const now = new Date().toISOString();
    // The count is in the statement, so an answer written at the same moment cannot slip past it.
    const [saved] = await tx.update(pickingTrips).set({ ...after, version: before.version + 1, updatedAt: now })
      .where(and(eq(pickingTrips.id, id), eq(pickingTrips.shopId, context.shop.id), eq(pickingTrips.version, before.version),
        sql`(select count(*) from ${pickingTripAnswers} where ${pickingTripAnswers.tripId} = ${id} and ${holds}) <= ${after.places}`))
      .returning({ id: pickingTrips.id });
    if (!saved) {
      const held = await heldPlaces(tx, id);
      if (held > after.places) throw new DomainError("TOO_FEW_PLACES", `${held} people hold a place. Use at least ${held} places.`, 409, { places: `Use at least ${held}.` }, { held });
      throw await stale(tx, context, id, input.expectedUpdatedAt);
    }
    const askedAgain = changed.some((field) => field !== "places") ? await askAgain(tx, context, id, now) : 0;
    await tx.insert(auditEntries).values(audit(context, "picking_trip.changed", id, { before: Object.fromEntries(changed.map((field) => [field, before[field]])), after: Object.fromEntries(changed.map((field) => [field, after[field]])), askedAgain }, now));
    return { id, askedAgain };
  }));
}

/** The prices of this trip only. A lower price asks everybody who said yes again, and keeps their places. */
export async function changePickingTripPrices(database: Database, context: AdminActionContext, id: string, input: { cleanCents: number | null; needsCleaningCents: number | null } & Expected) {
  assertAdminActionContext(context);
  const problems = tripPriceProblems(input);
  if (Object.keys(problems).length) throw invalid(problems);
  const after: TripPrices = { cleanCents: input.cleanCents!, needsCleaningCents: input.needsCleaningCents };
  // Two people writing at the same moment: the later one runs again and sees the first (#1189).
  return withBusyRetry(() => database.transaction(async (tx) => {
    const before = await openTrip(tx, context, id, input);
    const changed = (Object.keys(after) as Array<keyof TripPrices>).filter((field) => before[field] !== after[field]);
    if (!changed.length) return { id, askedAgain: 0 };
    await assertNoLitresOnTrip(tx, context.shop.id, id);
    const now = new Date().toISOString();
    const [saved] = await tx.update(pickingTrips).set({ ...after, version: before.version + 1, updatedAt: now })
      .where(and(eq(pickingTrips.id, id), eq(pickingTrips.shopId, context.shop.id), eq(pickingTrips.version, before.version))).returning({ id: pickingTrips.id });
    if (!saved) throw await stale(tx, context, id, input.expectedUpdatedAt);
    const askedAgain = lowersPrice(before, after) ? await askAgain(tx, context, id, now) : 0;
    await tx.insert(auditEntries).values(audit(context, "picking_trip.prices_changed", id, { before: Object.fromEntries(changed.map((field) => [field, before[field]])), after: Object.fromEntries(changed.map((field) => [field, after[field]])), askedAgain }, now));
    return { id, askedAgain };
  }));
}

/** Nobody can answer a cancelled trip, and it cannot change any more. The answers stay. */
export async function cancelPickingTrip(database: Database, context: AdminActionContext, id: string, input: Expected) {
  assertAdminActionContext(context);
  // Two people writing at the same moment: the later one runs again and sees the first (#1189).
  return withBusyRetry(() => database.transaction(async (tx) => {
    const before = await openTrip(tx, context, id, input);
    await assertNoLitresOnTrip(tx, context.shop.id, id);
    const now = new Date().toISOString();
    const [saved] = await tx.update(pickingTrips).set({ status: "CANCELLED", cancelledAt: now, version: before.version + 1, updatedAt: now })
      .where(and(eq(pickingTrips.id, id), eq(pickingTrips.shopId, context.shop.id), eq(pickingTrips.version, before.version))).returning({ id: pickingTrips.id });
    if (!saved) throw await stale(tx, context, id, input.expectedUpdatedAt);
    await tx.insert(auditEntries).values(audit(context, "picking_trip.cancelled", id, { coming: await heldPlaces(tx, id) }, now));
    return { id };
  }));
}

/**
 * Writes one answer. Staff use it after a call (#1189), the picker on their own page (#1190). A yes is written with one
 * statement that counts the places taken by the others, so two people can never both take the last place. The trip must
 * still be the version the answer was given to; the agreed day, time, place and prices are taken from the trip itself.
 * The picker's own answers stop when the trip starts, by the shop's clock; staff may still write one that day.
 */
export async function answerTrip(tx: Tx, context: { shopId: string; actorId: string | null }, input: { tripId: string; pickerId: string; answer: Exclude<TripAnswer, "ASKED_AGAIN">; tripVersion: number; source: "STAFF" | "PICKER" }) {
  const { shopId } = context;
  const trip = await tx.query.pickingTrips.findFirst({ where: and(eq(pickingTrips.id, input.tripId), eq(pickingTrips.shopId, shopId)) });
  if (!trip) throw new DomainError("NOT_FOUND", "Trip not found", 404);
  if (trip.status === "CANCELLED") throw cancelled();
  if (trip.businessDate < await shopToday(tx, shopId)) throw past();
  if (input.source === "PICKER" && tripHasStarted(trip, await shopTimezone(tx, shopId))) throw started();
  const picker = await tx.query.pickers.findFirst({ columns: { status: true }, where: and(eq(pickers.id, input.pickerId), eq(pickers.shopId, shopId)) });
  if (!picker) throw new DomainError("NOT_FOUND", "Picker not found", 404);
  const before = await tx.query.pickingTripAnswers.findFirst({ where: and(eq(pickingTripAnswers.tripId, trip.id), eq(pickingTripAnswers.pickerId, input.pickerId)) });
  // Somebody out of the team can only give a place back.
  if (picker.status !== "TEAM" && (input.answer === "COMING" || !before)) throw new DomainError("PICKER_NOT_IN_TEAM", "Only people in the team can come on a trip.", 409);
  const now = new Date().toISOString();
  const coming = input.answer === "COMING";
  const by = input.source === "STAFF" ? context.actorId : null;
  const agreed = coming
    ? sql`t.business_date, t.start_time, t.end_time, t.meeting_place, t.clean_cents, t.needs_cleaning_cents`
    : sql`null, null, null, null, null, null`;
  const room = coming
    ? sql`and (select count(*) from picking_trip_answers a where a.trip_id = t.id and a.picker_id <> ${input.pickerId} and a.answer in ('COMING', 'ASKED_AGAIN')) < t.places`
    : sql``;
  const result = await tx.run(sql`
    insert into picking_trip_answers (id, shop_id, trip_id, picker_id, answer, answered_at, agreed_date, agreed_start_time, agreed_end_time, agreed_place, agreed_clean_cents, agreed_needs_cleaning_cents, source, recorded_by, version, created_at, updated_at)
    select ${randomUUID()}, t.shop_id, t.id, ${input.pickerId}, ${input.answer}, ${now}, ${agreed}, ${input.source}, ${by}, 1, ${now}, ${now}
    from picking_trips t
    where t.id = ${trip.id} and t.shop_id = ${shopId} and t.status = 'PLANNED' and t.version = ${input.tripVersion} ${room}
    on conflict (trip_id, picker_id) do update set answer = excluded.answer, answered_at = excluded.answered_at,
      agreed_date = excluded.agreed_date, agreed_start_time = excluded.agreed_start_time, agreed_end_time = excluded.agreed_end_time, agreed_place = excluded.agreed_place,
      agreed_clean_cents = excluded.agreed_clean_cents, agreed_needs_cleaning_cents = excluded.agreed_needs_cleaning_cents,
      source = excluded.source, recorded_by = excluded.recorded_by, version = picking_trip_answers.version + 1, updated_at = excluded.updated_at`);
  if (result.rowsAffected === 0) {
    const latest = await tx.query.pickingTrips.findFirst({ columns: { status: true, version: true }, where: and(eq(pickingTrips.id, trip.id), eq(pickingTrips.shopId, shopId)) });
    if (latest?.status === "CANCELLED") throw cancelled();
    if (latest?.version !== input.tripVersion) throw new DomainError("STALE_VERSION", "This trip changed. Look at it again before you write the answer.", 409);
    throw new DomainError("TRIP_FULL", "This trip is full. Add a place first, then write the answer.", 409);
  }
  await tx.insert(auditEntries).values({ id: randomUUID(), shopId, actor: context.actorId ?? "picker", action: "picking_trip.answer_recorded", entityType: "picking_trip", entityId: trip.id, createdAt: now, detailsJson: JSON.stringify({ pickerId: input.pickerId, from: before?.answer ?? null, to: input.answer, source: input.source }) });
  return { tripId: trip.id, pickerId: input.pickerId, answer: input.answer };
}

/** A yes or a no that somebody said on the phone. */
export async function recordTripAnswerByPhone(database: Database, context: AdminActionContext, tripId: string, pickerId: string, input: { answer: "COMING" | "NOT_COMING"; expectedVersion: number }) {
  assertAdminActionContext(context);
  return withBusyRetry(() => database.transaction((tx) => answerTrip(tx, { shopId: context.shop.id, actorId: context.actor.id }, { tripId, pickerId, answer: input.answer, tripVersion: input.expectedVersion, source: "STAFF" })));
}

/** The places these pickers hold on trips still to come: planned, and not started yet by the shop's clock. */
async function comingPlaces(database: Pick<Database, "select">, shopId: string, pickerIds: string[]) {
  if (!pickerIds.length) return [];
  const rows = await database.select({
    id: pickingTripAnswers.id, pickerId: pickingTripAnswers.pickerId, answer: pickingTripAnswers.answer,
    tripId: pickingTrips.id, businessDate: pickingTrips.businessDate, startTime: pickingTrips.startTime,
  }).from(pickingTripAnswers)
    .innerJoin(pickingTrips, and(eq(pickingTrips.id, pickingTripAnswers.tripId), eq(pickingTrips.shopId, pickingTripAnswers.shopId)))
    .where(and(eq(pickingTripAnswers.shopId, shopId), inArray(pickingTripAnswers.pickerId, pickerIds), holds, eq(pickingTrips.status, "PLANNED"), gte(pickingTrips.businessDate, await shopToday(database, shopId))));
  const timezone = await shopTimezone(database, shopId);
  return rows.filter((row) => !tripHasStarted(row, timezone));
}

/** For the questions before taking somebody out of the team or deleting them: how many coming trips each holds a place on. */
export async function countComingTrips(database: Pick<Database, "select">, shopId: string, pickerIds: string[]) {
  const counts = new Map<string, number>();
  for (const { pickerId } of await comingPlaces(database, shopId, pickerIds)) counts.set(pickerId, (counts.get(pickerId) ?? 0) + 1);
  return counts;
}

/** Somebody leaves the team, so others can take their places (#1495). Trips that started, passed or were cancelled keep the answer. */
export async function freeComingPlaces(tx: Pick<Database, "select" | "insert" | "update">, context: AdminActionContext, pickerId: string, now: string) {
  const places = await comingPlaces(tx, context.shop.id, [pickerId]);
  if (!places.length) return;
  await tx.update(pickingTripAnswers).set({
    answer: "NOT_COMING", answeredAt: now, agreedDate: null, agreedStartTime: null, agreedEndTime: null, agreedPlace: null, agreedCleanCents: null, agreedNeedsCleaningCents: null,
    // Nobody said this by phone, so the trip must not show "by phone". The audit entry says who did it and why.
    source: "PICKER", recordedBy: null, version: sql`${pickingTripAnswers.version} + 1`, updatedAt: now,
  }).where(and(eq(pickingTripAnswers.shopId, context.shop.id), inArray(pickingTripAnswers.id, places.map(({ id }) => id))));
  await tx.insert(auditEntries).values(places.map(({ tripId, answer }) => audit(context, "picking_trip.answer_recorded", tripId, { pickerId, from: answer, to: "NOT_COMING", source: "LEFT_TEAM" }, now)));
}

/** For the privacy notice's 24 months (#1190): the day of the latest trip each picker has any answer on, cancelled trips and answers by phone too. */
export async function lastAnsweredTripDays(database: Pick<Database, "select">, shopId: string, pickerIds: string[]) {
  if (!pickerIds.length) return new Map<string, string>();
  const rows = await database.select({ pickerId: pickingTripAnswers.pickerId, day: sql<string>`max(${pickingTrips.businessDate})` }).from(pickingTripAnswers)
    .innerJoin(pickingTrips, and(eq(pickingTrips.id, pickingTripAnswers.tripId), eq(pickingTrips.shopId, pickingTripAnswers.shopId)))
    .where(and(eq(pickingTripAnswers.shopId, shopId), inArray(pickingTripAnswers.pickerId, pickerIds)))
    .groupBy(pickingTripAnswers.pickerId);
  return new Map(rows.map(({ pickerId, day }) => [pickerId, day]));
}

/** Deletes the answers of these pickers, before the pickers themselves. Returns how many. */
export async function deleteTripAnswersOf(tx: Pick<Database, "delete">, shopId: string, pickerIds: string[]) {
  if (!pickerIds.length) return 0;
  const deleted = await tx.delete(pickingTripAnswers).where(and(eq(pickingTripAnswers.shopId, shopId), inArray(pickingTripAnswers.pickerId, pickerIds))).returning({ id: pickingTripAnswers.id });
  return deleted.length;
}
