import { randomUUID } from "node:crypto";
import { and, asc, eq, gte, isNull, sql } from "drizzle-orm";
import type { Database } from "@/db/client";
import { auditEntries, pickers, pickingTripAnswers, pickingTrips, products, shops } from "@/db/schema";
import { env } from "@/lib/env";
import { dateKeyInTimezone, type Locale } from "@/lib/format";
import { PrivateLinkToken } from "@/lib/private-link";
import { assertAdminActionContext, type AdminActionContext } from "./admin-action-context";
import { ownPurchases, type OwnPurchases } from "./berry-purchases";
import { DomainError } from "./errors";
import { firstName } from "./order-message";
import { withBusyRetry } from "./payment-retry";
import { tripHasStarted, type TripAnswer, type TripDetails, type TripPrices } from "./picking-trip-values";
import { answerTrip } from "./picking-trips";
import { shopTimezone } from "./shop-time";

/**
 * The picker's private link and their own page (#1190). The rules are in docs/product/pickers.md; the parts that every
 * kind of private link shares are in `src/lib/private-link.ts` (ADR-0028). A link works while the person is in the team:
 * a new link, or leaving the team (`changePickerStatus`), stops it at once.
 */

/**
 * Requests counted per connection (#1194). Agreed on 31 December 2026: phones on one mobile network can share an address,
 * and a group text makes many people open the page at once, so opening allows many more than answering.
 */
export const PICKER_PAGE_LIMIT = { kind: "picker_page", max: 120, windowMinutes: 15 };
export const PICKER_ANSWER_LIMIT = { kind: "picker_answer", max: 30, windowMinutes: 15 };

type Tx = Parameters<Parameters<Database["transaction"]>[0]>[0];

/** The day, time, place and prices that a picker says yes to. */
type Agreed = Omit<TripDetails, "places"> & TripPrices;

/** What the page may know about one trip. Nothing about other pickers but the number of free places. */
export type PickerTrip = Agreed & {
  id: string;
  /** The trip's version, which an answer must name: an answer to an older price, day or place is refused. */
  version: number;
  berry: Record<Locale, string>;
  /** `STARTED` and `CANCELLED` take no answers. */
  state: "OPEN" | "STARTED" | "CANCELLED";
  answer: TripAnswer | null;
  /** Places nobody holds. The picker's own place is not among them. */
  free: number;
  /** Asked again: what they said yes to, only where it differs from the trip now. */
  before: Partial<Agreed> | null;
};

/** All that the picker's page shows. A link can be passed on, so there is no surname, phone, town, note or other person. */
export type PickerPage = {
  firstName: string;
  /** What the two quality levels mean, as staff wrote them in Settings, Picker prices. */
  levels: { clean: Record<Locale, string>; needsCleaning: Record<Locale, string> };
  trips: PickerTrip[];
  /** What the shop bought from them (#1191). */
  purchases: OwnPurchases;
};

/** Every link that does not work gets this one answer: unknown, replaced, out of the team, deleted or of another shop. */
const linkNotWorking = () => new DomainError("NOT_FOUND", "This link does not work.", 404);

/** The person of a working link, or null. A value that cannot be a secret never reaches the database. */
async function pickerOfLink(database: Pick<Database, "select">, value: unknown) {
  const token = PrivateLinkToken.read(value);
  if (!token) return null;
  const [picker] = await token.inQuery((secret) => database.select({ id: pickers.id, name: pickers.name }).from(pickers)
    .where(and(eq(pickers.shopId, env().SHOP_ID), eq(pickers.linkToken, secret), eq(pickers.status, "TEAM"))));
  return picker ?? null;
}

const AGREED = {
  businessDate: "agreedDate", startTime: "agreedStartTime", endTime: "agreedEndTime", meetingPlace: "agreedPlace", cleanCents: "agreedCleanCents", needsCleaningCents: "agreedNeedsCleaningCents",
} as const;

async function pageOf(database: Pick<Database, "select">, picker: { id: string; name: string }, now: Date): Promise<PickerPage> {
  const shopId = env().SHOP_ID;
  const timezone = await shopTimezone(database, shopId);
  const today = dateKeyInTimezone(timezone, now);
  const [shop] = await database.select({ cleanFi: shops.pickerCleanFi, cleanEn: shops.pickerCleanEn, needsCleaningFi: shops.pickerNeedsCleaningFi, needsCleaningEn: shops.pickerNeedsCleaningEn }).from(shops).where(eq(shops.id, shopId));
  const held = sql<number>`(select count(*) from ${pickingTripAnswers} a where a.shop_id = ${pickingTrips.shopId} and a.trip_id = ${pickingTrips.id} and a.answer in ('COMING', 'ASKED_AGAIN'))`.mapWith(Number);
  const rows = await database.select({ trip: pickingTrips, berryFi: products.nameFi, berryEn: products.nameEn, held, own: pickingTripAnswers }).from(pickingTrips)
    .innerJoin(products, and(eq(products.id, pickingTrips.productId), eq(products.shopId, pickingTrips.shopId)))
    .leftJoin(pickingTripAnswers, and(eq(pickingTripAnswers.tripId, pickingTrips.id), eq(pickingTripAnswers.shopId, pickingTrips.shopId), eq(pickingTripAnswers.pickerId, picker.id)))
    .where(and(eq(pickingTrips.shopId, shopId), gte(pickingTrips.businessDate, today)))
    .orderBy(asc(pickingTrips.businessDate), asc(pickingTrips.startTime), asc(pickingTrips.id));
  const trips = rows.flatMap(({ trip, berryFi, berryEn, held, own }): PickerTrip[] => {
    const answer = own?.answer ?? null;
    const holdsPlace = answer === "COMING" || answer === "ASKED_AGAIN";
    // A cancelled trip matters only to those who were coming.
    if (trip.status === "CANCELLED" && !holdsPlace) return [];
    const details: Agreed = { businessDate: trip.businessDate, startTime: trip.startTime, endTime: trip.endTime, meetingPlace: trip.meetingPlace, cleanCents: trip.cleanCents, needsCleaningCents: trip.needsCleaningCents };
    const before = answer === "ASKED_AGAIN" && own
      ? Object.fromEntries((Object.keys(AGREED) as Array<keyof typeof AGREED>).filter((field) => own[AGREED[field]] !== details[field]).map((field) => [field, own[AGREED[field]]])) as Partial<Agreed>
      : null;
    return [{
      id: trip.id, version: trip.version, berry: { fi: berryFi, en: berryEn }, ...details,
      state: trip.status === "CANCELLED" ? "CANCELLED" : tripHasStarted(trip, timezone, now) ? "STARTED" : "OPEN",
      answer, free: Math.max(0, trip.places - held), before,
    }];
  });
  return {
    firstName: firstName(picker.name),
    levels: { clean: { fi: shop?.cleanFi ?? "", en: shop?.cleanEn ?? "" }, needsCleaning: { fi: shop?.needsCleaningFi ?? "", en: shop?.needsCleaningEn ?? "" } },
    trips,
    purchases: await ownPurchases(database, shopId, picker.id, today),
  };
}

/** The picker's own page, or null for every link that does not work. */
export async function readPickerPage(database: Database, link: unknown, now = new Date()) {
  const picker = await pickerOfLink(database, link);
  return picker && pageOf(database, picker, now);
}

/** "I'm coming" or "I can't come" from the picker's own page. Answers the page as it is after the answer. */
export async function answerOwnTrip(database: Database, link: unknown, input: { tripId: string; answer: "COMING" | "NOT_COMING"; tripVersion: number }, now = new Date()) {
  return withBusyRetry(() => database.transaction(async (tx) => {
    // The link is read in the same transaction, so a link that stops meanwhile cannot answer.
    const picker = await pickerOfLink(tx, link);
    if (!picker) throw linkNotWorking();
    await answerTrip(tx, { shopId: env().SHOP_ID, actorId: null }, { tripId: input.tripId, pickerId: picker.id, answer: input.answer, tripVersion: input.tripVersion, source: "PICKER" });
    return pageOf(tx, picker, now);
  }));
}

/** The page of a link, for the public route: every link that does not work is the same `NOT_FOUND`. */
export async function pickerPageOrRefuse(database: Database, link: unknown, now = new Date()) {
  const page = await readPickerPage(database, link, now);
  if (!page) throw linkNotWorking();
  return page;
}

/**
 * Gives staff the link of somebody in the team, and makes it when there is none. `renew` makes a new one, which stops the
 * old one at once. Two people who ask at the same moment get the same link: it is written only while there is none, and
 * read again. The picker's version does not change, so an open form about them is not refused.
 */
export async function getOrMakePickerLink(database: Database, context: AdminActionContext, id: string, { renew = false } = {}) {
  assertAdminActionContext(context);
  const shopId = context.shop.id;
  const read = (tx: Tx) => tx.query.pickers.findFirst({ columns: { status: true, linkToken: true, language: true }, where: and(eq(pickers.id, id), eq(pickers.shopId, shopId)) });
  return withBusyRetry(() => database.transaction(async (tx) => {
    const row = await read(tx);
    if (!row) throw new DomainError("NOT_FOUND", "Picker not found", 404);
    if (row.status !== "TEAM") throw new DomainError("PICKER_NOT_IN_TEAM", "Only people in the team have a private link.", 409);
    const locale: Locale = row.language ?? "fi";
    const shop = await tx.query.shops.findFirst({ columns: { nameFi: true, nameEn: true }, where: eq(shops.id, shopId) });
    const answer = (token: PrivateLinkToken) => ({ path: token.path(`/${locale}/picker`), locale, shopName: (locale === "fi" ? shop?.nameFi : shop?.nameEn) ?? "" });
    const existing = PrivateLinkToken.read(row.linkToken);
    if (existing && !renew) return answer(existing);
    const token = PrivateLinkToken.make();
    const saved = await token.inQuery((secret) => tx.update(pickers).set({ linkToken: secret })
      .where(and(eq(pickers.id, id), eq(pickers.shopId, shopId), eq(pickers.status, "TEAM"), renew ? undefined : isNull(pickers.linkToken))).returning({ id: pickers.id }));
    if (!saved.length) {
      // Somebody else made the first link meanwhile: theirs wins.
      const first = PrivateLinkToken.read((await read(tx))?.linkToken);
      if (first && !renew) return answer(first);
      throw new DomainError("PICKER_NOT_IN_TEAM", "Only people in the team have a private link.", 409);
    }
    // Never the secret: the audit log is kept longer than the link.
    await tx.insert(auditEntries).values({ id: randomUUID(), shopId, actor: context.actor.id, action: "picker.link_created", entityType: "picker", entityId: id, detailsJson: JSON.stringify({ renewed: Boolean(existing) }), createdAt: new Date().toISOString() });
    return answer(token);
  }));
}
