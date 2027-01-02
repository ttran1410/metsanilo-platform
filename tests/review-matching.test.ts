import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { eq } from "drizzle-orm";
import { migrate } from "drizzle-orm/libsql/migrator";
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createDatabaseConnection, resetDatabaseForTests, type Database } from "@/db/client";
import { auditEntries, customerIdentityKeys, customers, orderCustomerIdentityReviews, orders, packages, products, reviews, shops } from "@/db/schema";
import { searchManagerReviews } from "@/domain/admin-search";
import { claimHashes } from "@/domain/customer-identity";
import { anonymizeCustomer } from "@/domain/customers";
import { ORDER_STATUSES } from "@/domain/order-transitions";
import { searchReviewBuyers } from "@/domain/review-buyers";
import { facebookUsername } from "@/domain/review-contact";
import { matchReviews } from "@/domain/review-matching";
import { bulkModerateReviews, createManualReview, createPublicReview, getManagerReviewDetail, linkReviewToCustomerOrOrder, moderateReview, updateFullReview, updateReviewPublicationIdentity } from "@/domain/reviews";
import { resetEnvForTests } from "@/lib/env";
import { shortName } from "@/lib/short-name";

// #1216: only an order that was handed over verifies a buyer, and one order verifies one review.
const SHOP = "shop-main";
const actor = "admin";
const SENT = "2026-09-01T09:00:00.000Z";
const PHONE = "+358405550101";
const directory = mkdtempSync(join(tmpdir(), "metsanilo-review-matching-"));
let database: Database;
let close: () => void;
let number = 0;

beforeEach(async () => {
  process.env.TURSO_DATABASE_URL = `file:${join(directory, `${++number}.db`)}`;
  process.env.SHOP_ID = SHOP;
  resetEnvForTests();
  resetDatabaseForTests();
  ({ database, close } = createDatabaseConnection(process.env.TURSO_DATABASE_URL));
  await migrate(database, { migrationsFolder: join(process.cwd(), "drizzle") });
  const shop = { nameFi: "Testi", nameEn: "Test", timezone: "Europe/Helsinki", active: true, pickupNameFi: "Nouto", pickupNameEn: "Pickup", pickupAddress: "Katu 1", pickupInstructionsFi: "Ohje", pickupInstructionsEn: "Help", pickupTime: "20:00" };
  await database.insert(shops).values([{ ...shop, id: SHOP, slug: "main" }, { ...shop, id: "shop-other", slug: "other" }]);
  await database.insert(products).values(["shop-main", "shop-other"].map((shopId) => ({ id: `blue-${shopId}`, shopId, code: "BLUE", slug: "blue", nameFi: "Mustikka", nameEn: "Blueberry", availableFrom: "2026-06-01", availableThrough: "2026-09-30" })));
  await database.insert(packages).values(["shop-main", "shop-other"].map((shopId) => ({ id: `box-${shopId}`, shopId, productId: `blue-${shopId}`, labelFi: "10 l", labelEn: "10 l", volumeMl: 10000, priceCents: 5000 })));
});
afterEach(() => { vi.useRealTimers(); close(); resetDatabaseForTests(); });
afterAll(() => rmSync(directory, { recursive: true, force: true }));

const customer = (id: string, values: Partial<typeof customers.$inferInsert> = {}) => database.insert(customers).values({ id, shopId: SHOP, name: `Name of ${id}`, mobile: PHONE, createdAt: SENT, updatedAt: SENT, ...values });
const order = (id: string, values: Partial<typeof orders.$inferInsert> = {}) => {
  const shopId = values.shopId ?? SHOP;
  return database.insert(orders).values({
    id, shopId, publicReference: `R-${id.toUpperCase()}`, idempotencyKey: id, customerId: "aino", productId: `blue-${shopId}`, packageId: `box-${shopId}`, productNameFi: "Mustikka", productNameEn: "Blueberry", packageLabelFi: "10 l", packageLabelEn: "10 l",
    quantity: 1, volumeMl: 10000, itemSubtotalCents: 5000, fulfillmentDate: "2026-08-20", completedAt: "2026-08-20T15:00:00.000Z", fulfillmentMethod: "PICKUP", customerName: "Aino Esimerkki", mobile: PHONE, locale: "fi", status: "PICKED_UP", createdAt: SENT, updatedAt: SENT, ...values,
  });
};
const review = (id: string, values: Partial<typeof reviews.$inferInsert> = {}) => database.insert(reviews).values({ id, shopId: SHOP, displayName: "Aino", rating: 5, originalText: "Good berries", contact: PHONE, status: "PENDING", publicationAcknowledgement: true, createdAt: SENT, updatedAt: SENT, ...values });
const matchOf = async (contact: string | null, createdAt = SENT) => (await matchReviews(database, SHOP, [{ id: "asked", contact, createdAt }])).get("asked")!;
const kindOf = async (contact: string | null, createdAt?: string) => { const { match } = await matchOf(contact, createdAt); return [match.kind, "order" in match ? match.order.id : null]; };
const stored = async (id: string) => (await database.query.reviews.findFirst({ where: eq(reviews.id, id) }))!;
const publish = (id: string, more: Partial<Parameters<typeof moderateReview>[1]> = {}) => moderateReview(database, { id, status: "APPROVED", actor, ...more });

describe("which order counts", () => {
  beforeEach(async () => { await customer("aino"); });

  const HANDED_OVER = ["PICKED_UP", "DELIVERED", "REFUNDED"];
  const OPEN = ["NEW", "CONFIRMED", "PICKING", "READY", "OUT_FOR_DELIVERY"];
  it.each(ORDER_STATUSES)("knows what an order that is %s means", async (status) => {
    await order("one", { status });
    const kind = HANDED_OVER.includes(status) ? "FOUND" : OPEN.includes(status) ? "NOT_HANDED_OVER" : "NONE";
    expect(await kindOf(PHONE)).toEqual([kind, kind === "NONE" ? null : "one"]);
    expect(await kindOf("R-ONE")).toEqual([kind, kind === "NONE" ? null : "one"]);
  });

  it("takes the newest order without a review, and says how many there were", async () => {
    await order("old", { completedAt: "2026-07-20T15:00:00.000Z" });
    await order("new", { completedAt: "2026-08-25T15:00:00.000Z" });
    await order("open", { status: "CONFIRMED", completedAt: null, fulfillmentDate: "2026-09-04" });
    expect((await matchOf(PHONE)).match).toMatchObject({ kind: "FOUND", by: "PHONE", order: { id: "new" }, choices: 2 });
    await review("first", { orderId: "new", status: "APPROVED", contact: null });
    expect((await matchOf(PHONE)).match).toMatchObject({ kind: "FOUND", order: { id: "old" }, choices: 1 });
  });

  it.each(["PENDING", "PENDING_CONFIRMATION", "APPROVED", "HIDDEN", "ARCHIVED"] as const)("does not take an order that a review that is %s has, and says which review", async (status) => {
    await order("one");
    await review("first", { orderId: "one", status, contact: null });
    for (const contact of [PHONE, "R-ONE"]) expect((await matchOf(contact)).match).toMatchObject({ kind: "TAKEN", order: { id: "one" }, reviewId: "first" });
  });

  it("gets the order of a rejected review back", async () => {
    await order("one");
    await review("first", { orderId: "one", status: "REJECTED", contact: null });
    expect(await kindOf(PHONE)).toEqual(["FOUND", "one"]);
  });

  describe("[REV-04] A phone number or email finds an order for 3 months after the customer got the berries. An order number always finds it", () => {
    it("counts three months from the handover to the day the review was sent, in the shop's time", async () => {
      // 21:30 in Helsinki, still the same day in both places; the last day ends at midnight in Helsinki (22:00 in winter).
      await order("one", { completedAt: "2026-08-20T18:30:00.000Z" });
      expect(await kindOf(PHONE, "2026-11-20T21:59:00.000Z")).toEqual(["FOUND", "one"]);
      expect(await kindOf(PHONE, "2026-11-20T22:01:00.000Z")).toEqual(["OLDER", "one"]);
      for (const later of ["2026-11-20T22:01:00.000Z", "2027-11-20T22:01:00.000Z", "2036-11-20T22:01:00.000Z"]) expect(await kindOf("#r-one", later), later).toEqual(["FOUND", "one"]);
    });

    it.each([PHONE, "aino@example.fi", "aino.esimerkki"])("has the same last day for %s", async (contact) => {
      await database.update(customers).set({ email: "aino@example.fi", facebookProfile: "facebook.com/aino.esimerkki" });
      await order("one");
      expect(await kindOf(contact, "2026-11-20T21:59:00.000Z")).toEqual(["FOUND", "one"]);
      expect(await kindOf(contact, "2026-11-20T22:01:00.000Z")).toEqual(["OLDER", "one"]);
    });

    it("takes the day of the handover from the shop's clock", async () => {
      // 20 August in UTC, but half past one on 21 August in Helsinki.
      await order("one", { completedAt: "2026-08-20T22:30:00.000Z" });
      expect(await kindOf(PHONE, "2026-11-21T12:00:00.000Z")).toEqual(["FOUND", "one"]);
    });
  });

  it("counts a past order that staff typed in later from its own day", async () => {
    await order("typed", { historicalEntry: true, fulfillmentDate: "2025-08-20", completedAt: SENT });
    expect(await kindOf(PHONE)).toEqual(["OLDER", "typed"]);
  });

  it("does not take an order whose customer is still unclear", async () => {
    await order("unclear", { customerId: null });
    await database.insert(orderCustomerIdentityReviews).values({ id: "x", shopId: SHOP, orderId: "unclear", reason: "CONFLICTING_IDENTIFIERS", candidateIdsJson: "[]", status: "PENDING", createdAt: SENT });
    for (const contact of [PHONE, "R-UNCLEAR"]) expect(await kindOf(contact)).toEqual(["NONE", null]);
  });
});

describe("what the contact can be", () => {
  it.each([
    ["PHONE", "040 555 0101"], ["PHONE", "+358 40 555 0101"], ["PHONE", "00358405550101"], ["EMAIL", " AINO@example.fi "], ["ORDER_NUMBER", "#r-one"], ["ORDER_NUMBER", "R-ONE"],
    ["FACEBOOK", "aino.esimerkki"], ["FACEBOOK", "@Aino.Esimerkki"], ["FACEBOOK", "https://www.facebook.com/aino.esimerkki?ref=x"], ["FACEBOOK", "m.facebook.com/Aino.Esimerkki/"], ["FACEBOOK", "fb.com/aino.esimerkki"],
  ])("finds the order by %s %j", async (by, contact) => {
    await customer("aino", { email: "aino@example.fi", facebookProfile: "facebook.com/aino.esimerkki" });
    await customer("other", { mobile: "+358405550999" });
    await order("one", { mobile: "+358400000000" });
    expect(await matchOf(contact)).toMatchObject({ customerId: "aino", match: { kind: "FOUND", by, order: { id: "one" } } });
  });

  it("finds a numeric Facebook account in every way to write it", async () => {
    await customer("aino", { facebookProfile: "https://www.facebook.com/profile.php?id=100012345678901" });
    await order("one");
    for (const contact of ["100012345678901@", "facebook.com/profile.php?id=100012345678901", "facebook.com/100012345678901"]) {
      expect(await kindOf(contact), contact).toEqual(contact.endsWith("@") ? ["NONE", null] : ["FOUND", "one"]);
    }
  });

  it("finds by a contact that only the order has, and by one that came from a joined customer", async () => {
    await customer("aino");
    await order("one", { mobile: "040 555 0777", email: "Old@Example.fi" });
    for (const contact of ["0405550777", "old@example.fi"]) expect(await matchOf(contact), contact).toMatchObject({ customerId: "aino", match: { kind: "FOUND" } });
    await database.insert(customerIdentityKeys).values({ id: "claim", shopId: SHOP, customerId: "aino", identifierType: "MOBILE", identifierHash: claimHashes({ mobile: "+358405550888", email: null, facebookId: null })[0], createdAt: SENT, updatedAt: SENT } as typeof customerIdentityKeys.$inferInsert);
    expect(await kindOf("0405550888")).toEqual(["FOUND", "one"]);
  });

  it("finds an order that has no customer by the contact on it", async () => {
    await order("alone", { customerId: null });
    expect(await matchOf(PHONE)).toMatchObject({ customerId: null, match: { kind: "FOUND", order: { id: "alone" } } });
  });

  it.each([null, "", "Aino Esimerkki", "Aino", "+358405559999", "nobody@example.fi", "R-NOTHING", "facebook.com/groups/marjat", "https://facebook.com/share/1abcDEF", "aino.esim"])("finds nothing by %j", async (contact) => {
    await customer("aino", { email: "aino@example.fi", facebookProfile: "facebook.com/aino.esimerkki" });
    await order("one");
    expect(await matchOf(contact)).toEqual({ customerId: null, match: { kind: "NONE" } });
  });

  it("never reads a saved name as a username", () => {
    expect([facebookUsername("Aino Esimerkki"), facebookUsername("Aino"), facebookUsername(null), facebookUsername("https://facebook.com/shareholder.aino")]).toEqual([null, null, null, "shareholder.aino"]);
  });

  it.each(["https://www.facebook.com/marketplace/profile/111/", "facebook.com/marketplace", "facebook.com/p/Aino-Laine-10006/", "facebook.com/messages/t/100002", "facebook.com/stories/123", "facebook.com/home.php", "facebook.com/me", "facebook.com/aino.esimerkki/photos"])("reads no username from %s, which is not somebody's own page", (address) => {
    expect(facebookUsername(address)).toBeNull();
  });

  it("does not join two people whose addresses only begin the same", async () => {
    await customer("aino", { facebookProfile: "https://www.facebook.com/marketplace/profile/111/" });
    await order("one");
    expect(await matchOf("https://www.facebook.com/marketplace/profile/222/")).toMatchObject({ customerId: null, match: { kind: "NONE" } });
  });

  it("chooses nobody when two customers have the same contact, also with an order number of one of them", async () => {
    await customer("aino", { facebookProfile: "facebook.com/marja.tili" });
    await customer("ville", { mobile: "+358405550202", facebookProfile: "marja.tili" });
    await order("one");
    expect(await matchOf("@marja.tili")).toEqual({ customerId: null, match: { kind: "SEVERAL_CUSTOMERS", by: "FACEBOOK", customers: [{ id: "aino", name: "Name of aino" }, { id: "ville", name: "Name of ville" }] } });
    expect(await kindOf("R-ONE")).toEqual(["FOUND", "one"]);
  });

  it("never finds an erased customer or another shop's order", async () => {
    await customer("gone", { mobile: "ANONYMIZED-gone", name: "Anonymized customer" });
    await order("one", { customerId: "gone" });
    await order("foreign", { shopId: "shop-other", customerId: null, mobile: "+358405550333" });
    for (const contact of [PHONE, "R-ONE", "+358405550333", "R-FOREIGN"]) expect(await kindOf(contact), contact).toEqual(["NONE", null]);
  });

  it("works out many reviews at once, each by itself", async () => {
    await customer("aino");
    await customer("ville", { mobile: "+358405550202" });
    await order("one");
    await order("two", { customerId: "ville", mobile: "+358405550202", status: "READY" });
    const found = await matchReviews(database, SHOP, [["a", PHONE], ["b", "0405550202"], ["c", "Nobody Here"], ["d", null]].map(([id, contact]) => ({ id: id!, contact, createdAt: SENT })));
    expect([...found].map(([id, { match }]) => [id, match.kind])).toEqual([["a", "FOUND"], ["b", "NOT_HANDED_OVER"], ["c", "NONE"], ["d", "NONE"]]);
  });
});

describe("from sending to publishing", () => {
  const all = { orders: true, customers: true };
  const shown = async (id: string) => (await getManagerReviewDetail(database, id, all)).match;
  beforeEach(async () => { await customer("aino"); });

  it('[LNK-04] A review written early, without the link, becomes "Verified buyer" after the handover', async () => {
    vi.useFakeTimers({ toFake: ["Date"], now: new Date(SENT) });
    await order("one", { status: "READY", completedAt: null });
    const { id } = await createPublicReview(database, { displayName: "Aino", rating: 5, originalText: "Hyviä marjoja.", contact: "040 555 0101", publicationAcknowledgement: true, locale: "fi" });
    expect(await stored(id)).toMatchObject({ customerId: "aino", orderId: null, verifiedBuyer: false, contact: PHONE });
    expect(await shown(id)).toMatchObject({ kind: "NOT_HANDED_OVER", order: { publicReference: "R-ONE" } });

    await database.update(orders).set({ status: "PICKED_UP", completedAt: "2026-09-02T15:00:00.000Z" }).where(eq(orders.id, "one"));
    expect(await shown(id)).toMatchObject({ kind: "FOUND", orderId: "one" });
    expect(await publish(id, { foundOrderId: "one" })).toMatchObject({ orderId: "one", customerId: "aino", fulfillmentDate: "2026-08-20", verifiedBuyer: true, verificationType: "DIGITAL_ORDER" });
    expect(await shown(id)).toBeNull();
  });

  it("gives the order of two waiting reviews to the one that is published first", async () => {
    await order("one");
    await review("first");
    await review("second");
    expect([await shown("first"), await shown("second")]).toMatchObject([{ kind: "FOUND" }, { kind: "FOUND" }]);
    await publish("first", { foundOrderId: "one" });
    expect(await shown("second")).toMatchObject({ kind: "TAKEN", reviewId: "first" });
    await expect(publish("second", { foundOrderId: "one" })).rejects.toMatchObject({ code: "REVIEW_BUYER_CHANGED", status: 409 });
    expect(await stored("second")).toMatchObject({ status: "PENDING", orderId: null });
    expect(await publish("second", { foundOrderId: null })).toMatchObject({ status: "APPROVED", orderId: null, verifiedBuyer: false });
  });

  it("gives it to one of them also when both are published together", async () => {
    await order("one");
    await review("first");
    await review("second");
    await bulkModerateReviews(database, { reviews: [{ id: "first", expectedUpdatedAt: SENT }, { id: "second", expectedUpdatedAt: SENT }], status: "APPROVED", actor });
    expect([(await stored("first")).orderId, (await stored("second")).orderId].filter(Boolean)).toEqual(["one"]);
  });

  it("does not publish with an order that appeared after the person looked", async () => {
    await review("r1");
    await order("one");
    await expect(publish("r1", { foundOrderId: null })).rejects.toMatchObject({ code: "REVIEW_BUYER_CHANGED" });
  });

  it("publishes without the badge when staff leave it out, and keeps the order free", async () => {
    await order("one");
    await review("r1");
    expect(await publish("r1", { foundOrderId: "one", verifiedBuyer: false })).toMatchObject({ status: "APPROVED", orderId: null, verifiedBuyer: false, verificationType: "UNVERIFIED" });
    expect(await kindOf(PHONE)).toEqual(["FOUND", "one"]);
  });

  it.each([["an older order", { completedAt: "2026-01-05T10:00:00.000Z" }], ["an open order", { status: "NEW" as const, completedAt: null }]])("never takes %s by itself", async (_name, values) => {
    await order("one", values);
    await review("r1");
    expect(await publish("r1")).toMatchObject({ orderId: null, verifiedBuyer: false });
  });

  it("changes a review only when it is published", async () => {
    await order("one");
    await review("r1");
    await moderateReview(database, { id: "r1", status: "REJECTED", rejectionReason: "SPAM", actor });
    expect(await stored("r1")).toMatchObject({ orderId: null, verifiedBuyer: false });
    expect(await publish("r1")).toMatchObject({ orderId: "one", verifiedBuyer: true });
    // Decided once: a published review without a buyer is not matched again.
    await review("r2", { status: "APPROVED" });
    expect(await shown("r2")).toBeNull();
    expect(await moderateReview(database, { id: "r2", featured: true, actor })).toMatchObject({ orderId: null });
  });

  it.each(["APPROVED", "HIDDEN", "ARCHIVED"] as const)("does not let a rejected review become %s with an order that another review has now", async (status) => {
    await order("one");
    await review("first", { status: "REJECTED", orderId: "one", customerId: "aino", verifiedBuyer: true, verificationType: "DIGITAL_ORDER" });
    await review("second", { status: "APPROVED", orderId: "one", customerId: "aino" });
    await expect(moderateReview(database, { id: "first", status, actor })).rejects.toMatchObject({ code: "ORDER_ALREADY_REVIEWED", status: 409 });
  });

  describe("a new name on a rejected review, which brings it back to waiting", () => {
    const named = { isAnonymous: false, reviewerName: "Aino K.", consentSource: "PHONE_CALL", consentNote: "Said yes" };
    beforeEach(async () => {
      await order("one");
      await order("two");
      await review("first", { status: "REJECTED", isAnonymous: true, orderId: "one", customerId: "aino", verifiedBuyer: true, verificationType: "DIGITAL_ORDER" });
    });
    const takeOne = () => review("second", { status: "APPROVED", orderId: "one", customerId: "aino" });

    it("is refused while another review has its order", async () => {
      await takeOne();
      for (const change of [
        () => updateReviewPublicationIdentity(database, { id: "first", actor, ...named }),
        () => updateFullReview(database, { id: "first", actor, publicationIdentity: named }),
        () => updateFullReview(database, { id: "first", actor, publicationIdentity: named, orderId: "R-ONE", verifiedBuyer: true }),
      ]) await expect(change()).rejects.toMatchObject({ code: "ORDER_ALREADY_REVIEWED", status: 409 });
      expect(await stored("first")).toMatchObject({ status: "REJECTED", isAnonymous: true });
    });

    it.each([["another order", { orderId: "two", verifiedBuyer: true }, "two"], ["no buyer", { orderId: "", verifiedBuyer: false }, null]])("is saved together with %s", async (_name, buyer, orderId) => {
      await takeOne();
      await updateFullReview(database, { id: "first", actor, publicationIdentity: named, ...buyer });
      expect(await stored("first")).toMatchObject({ status: "PENDING_CONFIRMATION", reviewerName: "Aino K.", orderId });
    });

    it("is saved while the order is still free", async () => {
      await updateReviewPublicationIdentity(database, { id: "first", actor, ...named });
      expect(await stored("first")).toMatchObject({ status: "PENDING_CONFIRMATION", orderId: "one", verifiedBuyer: true });
    });
  });

  it("gives the order to the review that staff add, also when a waiting one finds it", async () => {
    await order("one");
    await review("waiting");
    const added = await createManualReview(database, { displayName: "Aino", rating: 5, originalText: "Good berries", orderId: "one", actor });
    expect(added).toMatchObject({ orderId: "one", verifiedBuyer: true });
    expect((await matchOf(PHONE)).match).toMatchObject({ kind: "TAKEN", reviewId: added.id });
    await publish("waiting");
    expect(await stored("waiting")).toMatchObject({ status: "APPROVED", orderId: null, verifiedBuyer: false });
  });

  it("holds the choice of staff to the same rules", async () => {
    await order("open", { status: "CONFIRMED", completedAt: null });
    await order("cancelled", { status: "CANCELLED", completedAt: null });
    await order("taken");
    await order("older", { completedAt: "2025-08-20T10:00:00.000Z", fulfillmentDate: "2025-08-20" });
    await review("first", { orderId: "taken", status: "APPROVED", contact: null });
    await review("r1");
    const add = (orderId: string) => createManualReview(database, { displayName: "Aino", rating: 5, originalText: "Good berries", orderId, actor });
    for (const choose of [add, (orderId: string) => linkReviewToCustomerOrOrder(database, { reviewId: "r1", orderId, actor })]) {
      for (const id of ["open", "cancelled"]) await expect(choose(id)).rejects.toMatchObject({ code: "ORDER_NOT_HANDED_OVER", status: 409 });
      await expect(choose("taken")).rejects.toMatchObject({ code: "ORDER_ALREADY_REVIEWED", status: 409 });
    }
    // An older one is for staff to connect.
    expect(await linkReviewToCustomerOrOrder(database, { reviewId: "r1", orderId: "older", actor })).toMatchObject({ orderId: "older", verifiedBuyer: true });
    await expect(add("older")).rejects.toMatchObject({ code: "ORDER_ALREADY_REVIEWED" });
  });

  it("takes the order away when staff choose a customer without one", async () => {
    await customer("ville", { mobile: "+358405550202" });
    await order("one");
    await review("r1", { orderId: "one", customerId: "aino", fulfillmentDate: "2026-08-20", verifiedBuyer: true, verificationType: "DIGITAL_ORDER" });
    expect(await linkReviewToCustomerOrOrder(database, { reviewId: "r1", orderId: "", customerId: "ville", actor })).toMatchObject({ orderId: null, customerId: "ville", fulfillmentDate: null, verificationType: "STAFF_MANUAL" });
  });

  it("writes no contact into the history", async () => {
    await order("one");
    await review("r1");
    await publish("r1", { foundOrderId: "one" });
    const [entry] = await database.select().from(auditEntries).where(eq(auditEntries.entityId, "r1"));
    expect(entry.actor).toBe(actor);
    expect(entry.detailsJson).not.toMatch(/40555|Aino/);
  });
});

describe("the list", () => {
  const list = async (verified?: boolean, canRead = { orders: true, customers: true }) => (await searchManagerReviews(database, { page: 1, pageSize: 10, offset: 0, q: "" } as Parameters<typeof searchManagerReviews>[1], { verified }, canRead)).items;
  beforeEach(async () => {
    await customer("aino");
    await order("one");
    await review("found");
    await review("nobody", { contact: "Aino" });
    await review("saved", { status: "APPROVED", customerId: "aino", verifiedBuyer: true, verificationType: "STAFF_MANUAL", contact: null });
  });

  it("filters by the buyer that is found as well as by the one that is saved", async () => {
    expect((await list(true)).map(({ id }) => id).sort()).toEqual(["found", "saved"]);
    expect((await list(false)).map(({ id }) => id)).toEqual(["nobody"]);
    expect(await list()).toHaveLength(3);
  });

  it.each([{ orders: false, customers: false }, { orders: true, customers: false }, { orders: false, customers: true }])("names no buyer and no order with %o", async (canRead) => {
    const found = (await list(undefined, canRead)).find(({ id }) => id === "found")!;
    expect(found.match).toEqual({ kind: "FOUND", by: "PHONE", orderId: "one", order: null, choices: 1, reviewId: null, customers: [] });
    expect(JSON.stringify(found.match)).not.toMatch(/Aino|R-ONE/);
  });

  it.each([{ orders: false, customers: false }, { orders: true, customers: false }, { orders: false, customers: true }])("does not name two customers with %o", async (canRead) => {
    await customer("ville");
    const rows = await list(undefined, canRead);
    expect(rows.find(({ id }) => id === "found")!.match).toMatchObject({ kind: "SEVERAL_CUSTOMERS", customers: [] });
    expect((await list()).find(({ id }) => id === "found")!.match!.customers).toEqual(["Name of aino", "Name of ville"]);
    expect(rows.find(({ id }) => id === "saved")!.customer).toEqual(canRead.customers ? { id: "aino", name: "Name of aino" } : null);
    if (!canRead.customers) expect(JSON.stringify(rows)).not.toContain("Name of");
  });
});

describe("choosing who bought the berries", () => {
  const search = (query: string) => searchReviewBuyers(database, SHOP, query);
  const ids = async (query: string) => { const found = await search(query); return [found.orders.items.map(({ id }) => id), found.customers.items.map(({ id }) => id)]; };
  beforeEach(async () => {
    await customer("aino", { name: "Aino Esimerkki", email: "aino@example.fi", facebookProfile: "https://www.facebook.com/aino.esimerkki" });
    await customer("old", { name: "Eila Esimerkki", mobile: "+358405550303" });
    await customer("gone", { name: "Anonymized customer", mobile: "ANONYMIZED-gone" });
    await order("one", { fulfillmentDate: "2026-08-10" });
    await order("two", { fulfillmentDate: "2026-08-20" });
    await order("open", { fulfillmentDate: "2026-09-10", status: "READY", completedAt: null });
    await order("cancelled", { status: "CANCELLED", completedAt: null });
    await order("erased", { customerId: "gone", customerName: "Aino Esimerkki" });
    await order("foreign", { shopId: "shop-other", customerId: null });
    await review("first", { orderId: "one", status: "APPROVED", contact: null });
  });

  it("shows the orders newest first, says which can be chosen, and the customers without an order", async () => {
    const found = await search("esimerkki");
    expect(found.orders.items.map(({ id, state }) => [id, state])).toEqual([["open", "NOT_HANDED_OVER"], ["two", "FREE"], ["one", "HAS_REVIEW"]]);
    expect(found.orders.items[1]).toEqual({ id: "two", publicReference: "R-TWO", customerName: "Aino Esimerkki", productNameEn: "Blueberry", volumeMl: 10000, fulfillmentDate: "2026-08-20", state: "FREE" });
    expect(found.customers).toEqual({ more: false, items: [{ id: "old", name: "Eila Esimerkki", mobile: "+358405550303", email: null, city: null }] });
  });

  it.each(["0405550101", "040 555 0101", "AINO@example.fi", "@aino.esimerkki", "aino.esimerkki", "https://m.facebook.com/aino.esimerkki?ref=x", "aino esim"])("finds them by %j", async (query) => {
    expect(await ids(query)).toEqual([["open", "two", "one"], []]);
  });

  it("finds one by its number, and nothing by too little or by an erased person", async () => {
    expect(await ids("#r-two")).toEqual([["two"], []]);
    for (const query of ["", "a", "04", "R-ERASED", "R-CANCELLED", "R-FOREIGN", "Anonymized"]) expect(await ids(query), query).toEqual([[], []]);
  });

  it("shows five at a time and says that there are more", async () => {
    for (let day = 1; day <= 5; day += 1) await order(`more-${day}`, { fulfillmentDate: `2026-07-0${day}` });
    const { orders: found } = await search("aino");
    expect([found.items.length, found.more]).toEqual([5, true]);
  });
});

describe("erasing a customer", () => {
  beforeEach(async () => {
    await customer("aino", { email: "aino@example.fi", facebookProfile: "facebook.com/marja.tili" });
    await customer("ville", { mobile: "+358405550202", facebookProfile: "marja.tili" });
    await order("one", { mobile: "+358405550777" });
  });

  it("removes their contact from reviews that have no buyer, and leaves the others", async () => {
    const own = { phone: "040 555 0101", email: "AINO@example.fi", shared: "@marja.tili", number: "R-ONE", onOrder: "+358405550777" };
    for (const [id, contact] of Object.entries(own)) await review(id, { contact });
    for (const [id, contact] of Object.entries({ ville: "+358405550202", nobody: "+358405559999", name: "Aino" })) await review(id, { contact });
    await anonymizeCustomer(database, "aino", actor);
    for (const id of Object.keys(own)) expect(await stored(id), id).toMatchObject({ contact: null, displayName: "Aino", originalText: "Good berries" });
    expect([(await stored("ville")).contact, (await stored("nobody")).contact, (await stored("name")).contact]).toEqual(["+358405550202", "+358405559999", "Aino"]);
    for (const id of Object.keys(own)) expect((await getManagerReviewDetail(database, id, { orders: true, customers: true })).match).toBeNull();
  });

  it("clears the name too when the review was sent with a contact of theirs alone", async () => {
    const { id } = await createPublicReview(database, { displayName: "Aino", rating: 5, originalText: "Hyviä marjoja.", contact: "aino@example.fi", publicationAcknowledgement: true, locale: "fi" });
    await anonymizeCustomer(database, "aino", actor);
    expect(await stored(id)).toMatchObject({ contact: null, displayName: "Anonymous customer", isAnonymous: true });
  });
});

it.each([["Päivi Mäki", "Päivi M."], ["Anna-Liisa von Esimerkki", "Anna-Liisa E."], ["  Aino  ", "Aino"], ["aino östman", "aino Ö."]])("shortens %j to %j", (name, short) => expect(shortName(name)).toBe(short));
