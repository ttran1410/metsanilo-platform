import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { inspect } from "node:util";
import { eq, sql } from "drizzle-orm";
import { migrate } from "drizzle-orm/libsql/migrator";
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { POST as keepRoute } from "@/app/api/admin/orders/[id]/keep/route";
import { DELETE as turnOffRoute, POST as linkRoute } from "@/app/api/admin/orders/[id]/link/route";
import { GET as orderRoute } from "@/app/api/admin/orders/[id]/route";
import { GET as customerRoute } from "@/app/api/admin/customers/[id]/route";
import { POST as staffReviewRoute } from "@/app/api/admin/reviews/route";
import { POST as cancelRoute } from "@/app/api/public/orders/cancel-request/route";
import { POST as reviewRoute } from "@/app/api/public/reviews/route";
import { loadOrderPage } from "@/app/[locale]/_shop/load";
import { createDatabaseConnection, resetDatabaseForTests, type Database } from "@/db/client";
import { auditEntries, availability, customers, notifications, orderCustomerIdentityReviews, orderLinks, orderPayments, orders, packages, products, reviews, shops, userPermissions } from "@/db/schema";
import { searchManagerReviews } from "@/domain/admin-search";
import { anonymizeCustomer, mergeCustomers } from "@/domain/customers";
import { customerLinks, getOrMakeOrderLink, readOrderLink, turnOffOrderLink } from "@/domain/order-links";
import { ORDER_STATUSES } from "@/domain/order-transitions";
import { deleteManagerOrder, keepOrder, transitionOrder } from "@/domain/orders";
import { createPublicReview, deleteReview, moderateReview } from "@/domain/reviews";
import { resetEnvForTests } from "@/lib/env";
import type { Role } from "@/lib/permissions";
import { PrivateLinkToken } from "@/lib/private-link";
import { provisionAuthenticatedTestUser } from "./auth-fixture";

// #1217: the customer's private link to one order. All people are made up.
const SHOP = "shop-main";
const NOW = new Date("2026-09-01T09:00:00.000Z");
const PHONE = "+358405550101";
const access = { canUpdate: true, canReadReviews: true };
const directory = mkdtempSync(join(tmpdir(), "metsanilo-order-links-"));
let database: Database;
let close: () => void;
let number = 0;

beforeEach(async () => {
  vi.useFakeTimers({ toFake: ["Date"], now: NOW });
  process.env.TURSO_DATABASE_URL = `file:${join(directory, `${++number}.db`)}`;
  process.env.SHOP_ID = SHOP;
  resetEnvForTests();
  resetDatabaseForTests();
  ({ database, close } = createDatabaseConnection(process.env.TURSO_DATABASE_URL));
  await migrate(database, { migrationsFolder: join(process.cwd(), "drizzle") });
  const shop = { nameFi: "Testi", nameEn: "Test", timezone: "Europe/Helsinki", active: true, orderPageVisible: true, pickupNameFi: "Nouto", pickupNameEn: "Pickup", pickupAddress: "Katu 1", pickupInstructionsFi: "Ohje", pickupInstructionsEn: "Help", pickupTime: "20:00" };
  await database.insert(shops).values([{ ...shop, id: SHOP, slug: "main" }, { ...shop, id: "shop-other", slug: "other" }]);
  for (const shopId of [SHOP, "shop-other"]) {
    await database.insert(products).values({ id: `blue-${shopId}`, shopId, code: "BLUE", slug: "blue", nameFi: "Mustikka", nameEn: "Blueberry", availableFrom: "2026-06-01", availableThrough: "2026-09-30" });
    await database.insert(packages).values({ id: `box-${shopId}`, shopId, productId: `blue-${shopId}`, labelFi: "10 litraa", labelEn: "10 litres", volumeMl: 10000, priceCents: 5000 });
  }
  await customer("aino");
});
afterEach(() => { vi.restoreAllMocks(); vi.useRealTimers(); close(); resetDatabaseForTests(); });
afterAll(() => { resetEnvForTests(); rmSync(directory, { recursive: true, force: true }); });

const at = (date: string) => vi.setSystemTime(new Date(date));
const customer = (id: string, values: Partial<typeof customers.$inferInsert> = {}) => database.insert(customers).values({ id, shopId: SHOP, name: `Name of ${id}`, mobile: PHONE, createdAt: NOW.toISOString(), updatedAt: NOW.toISOString(), ...values });
const order = (id: string, values: Partial<typeof orders.$inferInsert> = {}) => {
  const shopId = values.shopId ?? SHOP;
  return database.insert(orders).values({
    id, shopId, publicReference: `R-${id.toUpperCase()}`, idempotencyKey: id, customerId: "aino", productId: `blue-${shopId}`, packageId: `box-${shopId}`, productNameFi: "Mustikka", productNameEn: "Blueberry", packageLabelFi: "10 litraa", packageLabelEn: "10 litres",
    quantity: 1, volumeMl: 10000, itemSubtotalCents: 5000, fulfillmentDate: "2026-08-19", completedAt: "2026-08-20T15:00:00.000Z", fulfillmentMethod: "PICKUP", customerName: "Aino Kaarina Esimerkki", mobile: PHONE, email: "aino@example.fi", streetAddress: "Salakuja 7", notes: "Ring twice",
    locale: "fi", status: "PICKED_UP", createdAt: NOW.toISOString(), updatedAt: NOW.toISOString(), ...values,
  });
};
const secretOf = async (orderId: string) => (await database.query.orderLinks.findFirst({ where: eq(orderLinks.orderId, orderId) }))!.token;
const make = async (orderId: string, askForReview = false) => { const made = await getOrMakeOrderLink(database, { orderId, askForReview, actor: "boss", access }); return { ...made, secret: await secretOf(orderId) }; };
const linkOf = async (orderId: string) => (await customerLinks(database, [orderId], access)).get(orderId)!;
const page = (secret: string) => readOrderLink(database, PrivateLinkToken.read(secret));
const send = async (linkToken: unknown, more: object = {}, address?: string) => {
  const response = await reviewRoute(new Request("http://localhost/api/public/reviews", { method: "POST", headers: address ? { "x-forwarded-for": address } : {}, body: JSON.stringify({ linkToken, displayName: "Aino E.", rating: 5, reviewText: "Hyviä ja puhtaita marjoja.", publicationAcknowledgement: true, locale: "fi", ...more }) }));
  const body = await response.json();
  return { status: response.status, code: body.code as string | undefined, id: body.data?.id as string, body };
};
const saved = () => database.select().from(reviews);
const audits = async () => (await database.select().from(auditEntries)).filter(({ action }) => action.startsWith("order.")).map(({ action, actor, entityId, detailsJson }) => ({ action, actor, entityId, details: JSON.parse(detailsJson) }));

describe("sending the review", () => {
  describe("[REV-03] A private link takes one review", () => {
    it("saves one review when it is sent twice at the same moment", async () => {
      await order("one");
      const { secret } = await make("one");
      const answers = await Promise.all([send(secret), send(secret), send(secret)]);
      expect(answers.map(({ status, code }) => [status, code]).toSorted()).toEqual([[201, undefined], [409, "ORDER_LINK_REVIEW_SENT"], [409, "ORDER_LINK_REVIEW_SENT"]]);
      expect(await saved()).toHaveLength(1);
    });

    it("takes no other one later, also after it was published", async () => {
      await order("one");
      const { secret } = await make("one");
      const { id } = await send(secret);
      const refused = async () => {
        const before = await saved();
        expect(await page(secret)).toMatchObject({ review: "SENT" });
        expect(await send(secret, { rating: 1, reviewText: "Another opinion" })).toMatchObject({ status: 409, code: "ORDER_LINK_REVIEW_SENT" });
        expect(await saved()).toEqual(before);
      };
      at("2026-09-10T09:00:00.000Z");
      await refused();
      await moderateReview(database, { id, status: "APPROVED", actor: "boss" });
      await refused();
    });
  });

  it("takes the customer, the berry, the day and the badge from the order, and nothing from the request", async () => {
    await customer("eero", { mobile: "+358405550202" });
    await order("one");
    const { secret } = await make("one");
    const { status, id } = await send(secret, { contact: "+358405550202", productId: "strawberry" });
    expect(status).toBe(201);
    expect(await saved()).toEqual([expect.objectContaining({
      id, orderId: "one", customerId: "aino", productId: `blue-${SHOP}`, fulfillmentDate: "2026-08-19", contact: null, verifiedBuyer: true, verificationType: "DIGITAL_ORDER",
      status: "PENDING", source: "ORDER_LINK", acknowledgementSource: "ORDER_LINK", publicNameConsentSource: "ORDER_LINK", reviewerName: "Aino E.", createdAt: NOW.toISOString(),
    })]);
    expect((await linkOf("one")).review).toEqual({ id, rating: 5, status: "PENDING" });
    const found = async (source: string) => (await searchManagerReviews(database, { q: "", page: 1, pageSize: 10, offset: 0 }, { source })).items.map((row) => row.id);
    expect([await found("ORDER_LINK"), await found("PUBLIC_FORM")]).toEqual([[id], []]);
  });

  it("keeps the form open when saving fails", async () => {
    await order("one");
    const { secret } = await make("one");
    const logged = vi.spyOn(console, "error").mockImplementation(() => {});
    await database.run(sql`create trigger refuse before insert on reviews begin select raise(abort, 'no'); end`);
    expect((await send(secret)).status).toBe(500);
    expect(await page(secret)).toMatchObject({ review: "FORM" });
    await database.run(sql`drop trigger refuse`);
    expect((await send(secret)).status).toBe(201);
    expect(inspect(logged.mock.calls, { depth: null })).not.toContain(secret);
  });

  it.each(ORDER_STATUSES)("knows what the page of an order that is %s shows", async (status) => {
    await order("one", { status });
    const { secret } = await make("one");
    const stage = { NEW: "RECEIVED", CONFIRMED: "CONFIRMED", PICKING: "CONFIRMED", READY: "READY", OUT_FOR_DELIVERY: "ON_THE_WAY", PICKED_UP: "HANDED_OVER", DELIVERED: "HANDED_OVER", REFUNDED: "HANDED_OVER", CUSTOMER_DECLINED: "CANCELLED", CANCELLED: "CANCELLED", CANCELLED_BY_CUSTOMER: "CANCELLED", REJECTED: "CANCELLED", NO_SHOW: "NOT_PICKED_UP" }[status];
    const finished = stage === "HANDED_OVER";
    expect(await page(secret)).toMatchObject({ state: "OPEN", stage, review: finished ? "FORM" : "NOT_YET" });
    expect(await send(secret)).toMatchObject(finished ? { status: 201 } : { status: 409, code: "ORDER_NOT_HANDED_OVER" });
    expect(await saved()).toHaveLength(finished ? 1 : 0);
  });

  it("takes no review while nobody knows whose order it is", async () => {
    await order("one", { customerId: null });
    await database.insert(orderCustomerIdentityReviews).values({ id: "q", shopId: SHOP, orderId: "one", reason: "SHARED", candidateIdsJson: "[]", createdAt: NOW.toISOString() });
    const { secret, cannotAsk } = await make("one");
    expect(cannotAsk).toBe("CUSTOMER_UNCLEAR");
    expect(await page(secret)).toMatchObject({ review: "NOT_YET" });
    expect(await send(secret)).toMatchObject({ status: 409, code: "ORDER_NOT_HANDED_OVER" });
    await expect(make("one", true)).rejects.toMatchObject({ code: "CUSTOMER_IDENTITY_PENDING", status: 409 });
    await database.update(orderCustomerIdentityReviews).set({ status: "RESOLVED" });
    expect((await send(secret)).status).toBe(201);
  });

  it("takes a review of an order without a customer", async () => {
    await order("one", { customerId: null });
    expect((await send((await make("one")).secret)).status).toBe(201);
    expect((await saved())[0]).toMatchObject({ orderId: "one", customerId: null, verifiedBuyer: true });
  });

  it("asks the same of the fields as the open form, and names the wrong one", async () => {
    await order("one");
    const { secret } = await make("one");
    const refused = await send(secret, { rating: 9 });
    expect(refused).toMatchObject({ status: 422, code: "VALIDATION_ERROR", body: { fieldErrors: { rating: expect.any(String) } } });
    expect(JSON.stringify(refused.body)).not.toContain(secret);
    expect(await page(secret)).toMatchObject({ review: "FORM" });
  });

  it("never falls back to the open form when the link is wrong", async () => {
    for (const wrong of ["", "x", "0".repeat(32)]) expect(await send(wrong)).toMatchObject({ status: 404, code: "ORDER_LINK_NOT_FOUND" });
    for (const wrong of [null, 5, "0".repeat(101)]) expect(await send(wrong)).toMatchObject({ status: 422, code: "VALIDATION_ERROR" });
    expect(await saved()).toEqual([]);
  });

  it("takes 10 reviews an hour from one connection, from links and the open form together, and counts no mistakes", async () => {
    const open = (more: object = {}) => send(undefined, more);
    for (let sent = 0; sent < 12; sent += 1) expect((await open({ rating: 9 })).status).toBe(422);
    for (const id of ["one", "two"]) { await order(id); expect((await send((await make(id)).secret)).status).toBe(201); }
    for (let sent = 0; sent < 8; sent += 1) expect((await open()).status).toBe(201);
    await order("three");
    const { secret } = await make("three");
    for (const answer of [await open(), await send(secret)]) expect(answer).toMatchObject({ status: 429, code: "TOO_MANY_REQUESTS" });
    expect(await saved()).toHaveLength(10);
    at("2026-09-01T10:00:00.000Z");
    expect((await send(secret)).status).toBe(201);
  });

  it("counts each connection for itself", async () => {
    for (let sent = 0; sent < 10; sent += 1) expect((await send(undefined, {}, "192.0.2.1")).status).toBe(201);
    expect((await send(undefined, {}, "192.0.2.1")).status).toBe(429);
    expect((await send(undefined, {}, "192.0.2.2")).status).toBe(201);
  });

  it("refuses a request that is too large", async () => {
    expect(await send(undefined, { contact: "x".repeat(20_000) })).toMatchObject({ status: 413, code: "PAYLOAD_TOO_LARGE" });
  });

  it("stops while the shop hides its reviews, and only then says so to a working link", async () => {
    await order("one");
    const { secret } = await make("one");
    await database.update(shops).set({ reviewsVisible: false });
    expect(await page(secret)).toMatchObject({ state: "OPEN", review: "HIDDEN" });
    expect(await send(secret)).toMatchObject({ status: 409, code: "REVIEWS_HIDDEN" });
    expect(await send("0".repeat(32))).toMatchObject({ status: 404, code: "ORDER_LINK_NOT_FOUND" });
    await expect(make("one", true)).rejects.toMatchObject({ code: "REVIEWS_HIDDEN" });
  });
});

describe("one review of one order", () => {
  it.each(["REJECTED", "DELETED"])("stays closed after a review is %s, until staff ask again", async (how) => {
    await order("one");
    const { secret } = await make("one");
    const { id } = await send(secret);
    if (how === "REJECTED") await moderateReview(database, { id, status: "REJECTED", rejectionReason: "SPAM", actor: "boss" });
    else await deleteReview(database, { id, actor: "boss" });
    expect(await page(secret)).toMatchObject({ review: "SENT" });
    expect(await send(secret)).toMatchObject({ status: 409, code: "ORDER_LINK_REVIEW_SENT" });
    // Staff may ask, and only then the same address opens again.
    expect(await linkOf("one")).toMatchObject({ review: null, cannotAsk: null });
    expect((await make("one")).secret).toBe(secret);
    expect(await page(secret)).toMatchObject({ review: "SENT" });
    expect((await make("one", true)).secret).toBe(secret);
    expect((await send(secret)).status).toBe(201);
  });

  it.each(["PENDING", "PENDING_CONFIRMATION", "APPROVED", "HIDDEN", "ARCHIVED", "REJECTED"] as const)("knows a review from another way that is %s", async (status) => {
    await order("one");
    const { secret } = await make("one");
    await database.insert(reviews).values({ id: "other", shopId: SHOP, orderId: "one", displayName: "Aino", rating: 3, originalText: "Good berries", status, publicationAcknowledgement: true, createdAt: NOW.toISOString(), updatedAt: NOW.toISOString() });
    const free = status === "REJECTED";
    expect(await linkOf("one")).toMatchObject({ review: free ? null : { id: "other", rating: 3, status }, reviewRejected: free, cannotAsk: free ? null : "HAS_REVIEW" });
    expect(await page(secret)).toMatchObject({ review: free ? "FORM" : "SENT" });
    if (free) return;
    expect(await send(secret)).toMatchObject({ status: 409, code: "ORDER_LINK_REVIEW_SENT" });
    await expect(make("one", true)).rejects.toMatchObject({ code: "ORDER_ALREADY_REVIEWED", status: 409 });
  });
});

describe("the last day", () => {
  const open = async (orderId: string, date: string) => { at(date); return (await linkOf(orderId)).link.state; };
  const lasts = async (orderId: string, end: string) => {
    expect(await open(orderId, new Date(Date.parse(end) - 1000).toISOString())).toBe("OPEN");
    expect((await linkOf(orderId)).link).toMatchObject({ endsAt: end });
    expect(await open(orderId, end)).toBe("ENDED");
    expect((await linkOf(orderId)).link).toEqual({ state: "ENDED", path: `/fi/order/${await secretOf(orderId)}`, endedAt: end });
    expect(await page(await secretOf(orderId))).toEqual({ state: "ENDED" });
    expect(await send(await secretOf(orderId))).toMatchObject({ status: 410, code: "ORDER_LINK_ENDED" });
  };

  it("has none while the order is open", async () => {
    at("2026-08-01T09:00:00.000Z");
    await order("one", { status: "CONFIRMED", completedAt: null });
    await make("one");
    expect((await linkOf("one")).link).toMatchObject({ state: "OPEN", endsAt: null });
    expect(await open("one", "2028-01-01T00:00:00.000Z")).toBe("OPEN");
  });

  it("is three months after the handover, by the shop's clock", async () => {
    at("2026-08-01T09:00:00.000Z");
    // Half past one on 21 August in Helsinki.
    await order("one", { completedAt: "2026-08-20T22:30:00.000Z" });
    await make("one");
    await lasts("one", "2026-11-21T22:00:00.000Z");
  });

  it.each(["NO_SHOW", "CANCELLED", "CUSTOMER_DECLINED", "CANCELLED_BY_CUSTOMER", "REJECTED"] as const)("is three months after the planned day of an order that is %s", async (status) => {
    at("2026-08-01T09:00:00.000Z");
    await order("missed", { status, completedAt: "2026-08-25T10:00:00.000Z" });
    await make("missed");
    await lasts("missed", "2026-11-19T22:00:00.000Z");
  });

  it("starts again on the day staff ask, also after it ended", async () => {
    await order("one");
    const { secret } = await make("one");
    at("2027-03-10T09:00:00.000Z");
    expect(await page(secret)).toEqual({ state: "ENDED" });
    const asked = await make("one", true);
    expect(asked).toMatchObject({ secret, link: { state: "OPEN", endsAt: "2027-06-10T21:00:00.000Z", reviewAskedAt: "2027-03-10T09:00:00.000Z" } });
    await lasts("one", "2027-06-10T21:00:00.000Z");
  });

  it("takes the day staff made it or asked from the shop's clock", async () => {
    await order("made");
    await order("asked");
    // Half past midnight on the next day in Helsinki.
    at("2027-03-10T22:30:00.000Z");
    expect((await make("made")).link).toMatchObject({ endsAt: "2027-06-11T21:00:00.000Z" });
    at("2027-03-12T22:30:00.000Z");
    expect((await make("asked", true)).link).toMatchObject({ endsAt: "2027-06-13T21:00:00.000Z" });
    expect((await make("made", true)).link).toMatchObject({ endsAt: "2027-06-13T21:00:00.000Z" });
  });

  it("is three months after the link was made for an old order (owner, 31 December 2026)", async () => {
    await order("past", { historicalEntry: true, fulfillmentDate: "2025-07-10", completedAt: "2025-07-10T10:00:00.000Z" });
    expect((await make("past")).link).toMatchObject({ state: "OPEN", endsAt: "2026-12-01T22:00:00.000Z" });
    await lasts("past", "2026-12-01T22:00:00.000Z");
  });
});

// The driver for database files keeps its lock after a refused start, so a real wait cannot be tested here.
it.each(["make", "turn off", "send"])("tries again when the database is busy (%s)", async (what) => {
  await order("one");
  const { secret } = await make("one");
  if (what === "make") await turnOffOrderLink(database, { orderId: "one", actor: "boss", access });
  const transaction = vi.spyOn(database, "transaction").mockRejectedValueOnce(Object.assign(new Error("database is locked"), { code: "SQLITE_BUSY" }));
  if (what === "make") expect((await getOrMakeOrderLink(database, { orderId: "one", askForReview: false, actor: "boss", access })).link.state).toBe("OPEN");
  if (what === "turn off") expect((await turnOffOrderLink(database, { orderId: "one", actor: "boss", access })).link.state).toBe("NONE");
  if (what === "send") expect(await createPublicReview(database, { linkToken: secret, displayName: "Aino E.", rating: 5, originalText: "Good and clean berries", publicationAcknowledgement: true, locale: "en" })).toMatchObject({ status: "PENDING" });
  expect(transaction).toHaveBeenCalledTimes(2);
});

describe("a link that does not work", () => {
  it("gives one answer when it is unknown, turned off, of another shop, or the page is off", async () => {
    await order("one");
    await order("foreign", { shopId: "shop-other", customerId: null });
    await database.insert(orderLinks).values({ id: "foreign", shopId: "shop-other", orderId: "foreign", token: "f".repeat(32), createdAt: NOW.toISOString(), createdBy: "x" });
    const { secret } = await make("one");
    await turnOffOrderLink(database, { orderId: "one", actor: "boss", access });
    const answers = async (secrets: string[]) => {
      const all = [];
      for (const one of secrets) { const { status, body } = await send(one); all.push([await page(one), status, { ...body, correlationId: "" }]); }
      return all;
    };
    const [first, ...others] = await answers(["0".repeat(32), "f".repeat(32), secret, "short"]);
    expect(first).toEqual([{ state: "NOT_FOUND" }, 404, expect.objectContaining({ code: "ORDER_LINK_NOT_FOUND" })]);
    for (const answer of others) expect(answer).toEqual(first);

    const { secret: next } = await make("one");
    expect(next).not.toBe(secret);
    await database.update(shops).set({ orderPageVisible: false });
    expect((await answers([next]))[0]).toEqual(first);
    // Turning the page on brings it back.
    await database.update(shops).set({ orderPageVisible: true });
    expect(await page(next)).toMatchObject({ state: "OPEN" });
  });

  it("is off in a shop that never chose", async () => {
    await database.insert(shops).values({ id: "shop-new", slug: "new", nameFi: "T", nameEn: "T", timezone: "Europe/Helsinki", active: true, pickupNameFi: "N", pickupNameEn: "P", pickupAddress: "K", pickupInstructionsFi: "O", pickupInstructionsEn: "H", pickupTime: "20:00" });
    expect(await database.query.shops.findFirst({ where: eq(shops.id, "shop-new") })).toMatchObject({ orderPageVisible: false });
  });

  it("goes with the order", async () => {
    await order("one");
    const { secret } = await make("one");
    // As if the database did not enforce its links (#738).
    await database.run(sql`pragma foreign_keys = off`);
    await deleteManagerOrder(database, { orderId: "one", actor: "boss", publicReference: "R-ONE", reason: "Entered twice" });
    expect(await database.select().from(orderLinks)).toEqual([]);
    expect(await page(secret)).toEqual({ state: "NOT_FOUND" });
  });

  it("goes when the customer is erased, and none can be made again", async () => {
    await customer("eero", { mobile: "+358405550202" });
    await order("one");
    await order("two", { customerId: "eero" });
    const { secret } = await make("one");
    const { secret: other } = await make("two");
    await anonymizeCustomer(database, "aino", "boss");
    expect(await page(secret)).toEqual({ state: "NOT_FOUND" });
    expect(await page(other)).toMatchObject({ state: "OPEN" });
    expect(await linkOf("one")).toMatchObject({ link: { state: "NONE" }, cannotAsk: "CUSTOMER_ERASED" });
    for (const ask of [false, true]) await expect(make("one", ask)).rejects.toMatchObject({ code: "CUSTOMER_ERASED", status: 409 });
    // An older version of the shop erases without deleting the link.
    await database.insert(orderLinks).values({ id: "left", shopId: SHOP, orderId: "one", token: "a".repeat(32), createdAt: NOW.toISOString(), createdBy: "x" });
    expect(await page("a".repeat(32))).toEqual({ state: "NOT_FOUND" });
  });

  it("stays when two customers are joined", async () => {
    await customer("eero", { mobile: "+358405550202" });
    await order("one", { customerId: "eero" });
    const { secret } = await make("one");
    await mergeCustomers(database, "aino", "eero", "boss", "Same person", { keepOtherName: false, confirmProfilePrecedence: true, primaryVersion: 1, duplicateVersion: 1 });
    await send(secret);
    expect((await saved())[0]).toMatchObject({ orderId: "one", customerId: "aino" });
  });
});

describe("privacy", () => {
  it("tells the page a first name and the berries, and no other detail of the customer", async () => {
    await order("one", { quantity: 2, volumeMl: 20000, status: "READY", fulfillmentMethod: "DELIVERY" });
    const { secret } = await make("one");
    expect(await page(secret)).toEqual({
      state: "OPEN", stage: "READY", review: "NOT_YET", firstName: "Aino", shortName: "Aino E.", publicReference: "R-ONE",
      productName: { fi: "Mustikka", en: "Blueberry" }, quantity: 2, volumeMl: 20000, fulfillmentDate: "2026-08-19", fulfillmentMethod: "DELIVERY", handedOverOn: null,
      coming: {
        pickup: null, itemsCents: 5000, deliveryFeeCents: null, totalCents: null, payment: { state: "OPEN" },
        cancel: "CAN_ASK", steps: [{ stage: "RECEIVED", done: true, at: { day: "2026-09-01", time: "12:00" } }, { stage: "CONFIRMED", done: true, at: null }, { stage: "ON_THE_WAY", done: false, at: null }, { stage: "HANDED_OVER", done: false, at: null }],
      },
    });
  });

  it("writes who did it in the audit log, and never the address", async () => {
    await order("one");
    const { secret } = await make("one");
    await make("one");
    await make("one", true);
    await turnOffOrderLink(database, { orderId: "one", actor: "boss", access });
    await turnOffOrderLink(database, { orderId: "one", actor: "boss", access });
    expect(await audits()).toEqual(["order.link_created", "order.review_asked", "order.link_turned_off"].map((action) => ({ action, actor: "boss", entityId: "one", details: { publicReference: "R-ONE" } })));
    expect(JSON.stringify(await database.select().from(auditEntries))).not.toContain(secret);
  });

  it("opens the page and takes the review while the web shop is paused", async () => {
    await order("one");
    const { secret } = await make("one");
    await database.update(shops).set({ active: false });
    expect(await page(secret)).toMatchObject({ state: "OPEN", review: "FORM" });
    expect((await send(secret)).status).toBe(201);
  });

  it("does not show the address when the database fails", async () => {
    await order("one");
    const { secret } = await make("one");
    const logged = [vi.spyOn(console, "error").mockImplementation(() => {}), vi.spyOn(console, "warn"), vi.spyOn(console, "info"), vi.spyOn(console, "log")];
    await database.run(sql`alter table order_links rename to gone`);
    const answer = await send(secret);
    expect(answer.status).toBe(500);
    const thrown = await page(secret).then(() => null, (error: unknown) => error);
    expect(thrown).toBeInstanceOf(Error);
    expect(inspect([answer.body, thrown, logged.map(({ mock }) => mock.calls)], { depth: null, showHidden: true })).not.toContain(secret);
  });
});

describe("the page before the handover (#1220)", () => {
  const comingOf = async (values: Partial<typeof orders.$inferInsert>, taken: Array<["PAYMENT" | "REFUND", number]> = []) => {
    await order("one", { deliveryFeeCents: 0, finalTotalCents: 5000, completedAt: null, ...values });
    for (const [kind, amountCents] of taken) await database.insert(orderPayments).values({ id: `${kind}-${amountCents}`, shopId: SHOP, orderId: "one", kind, method: "CASH", amountCents, actor: "boss", recordedAt: NOW.toISOString() });
    const read = await page((await make("one")).secret);
    return read.state === "OPEN" ? read.coming : undefined;
  };

  it("names the pickup place in both languages, also after the shop moved", async () => {
    const saved = JSON.stringify({ nameFi: "Porin tori", nameEn: "Pori market", address: "Kauppatori 1", instructionsFi: "Punainen auto", instructionsEn: "Red car" });
    const coming = await comingOf({ status: "CONFIRMED", pickupName: "Porin tori", pickupAddress: "Kauppatori 1", pickupInstructions: "Punainen auto", pickupTime: "18:00", pickupLocationSnapshotJson: saved });
    expect(coming!.pickup).toEqual({ name: { fi: "Porin tori", en: "Pori market" }, address: "Kauppatori 1", instructions: { fi: "Punainen auto", en: "Red car" }, time: "18:00" });
  });

  it("shows the saved words when nobody knows the other language", async () => {
    const coming = await comingOf({ status: "NEW", pickupName: "Vanha tori", pickupAddress: "Vanha katu 1", pickupInstructions: "Ohje", pickupTime: "18:00" });
    expect(coming!.pickup).toMatchObject({ name: { fi: "Vanha tori", en: "Vanha tori" }, address: "Vanha katu 1" });
  });

  it("tells the steps with the shop's own day and time", async () => {
    // 22:30 UTC is after midnight in Pori.
    const coming = await comingOf({ status: "READY", createdAt: "2026-08-17T22:30:00.000Z", contactedAt: "2026-08-18T07:05:00.000Z", readyAt: "2026-08-19T06:00:00.000Z" });
    expect(coming!.steps).toEqual([
      { stage: "RECEIVED", done: true, at: { day: "2026-08-18", time: "01:30" } }, { stage: "CONFIRMED", done: true, at: { day: "2026-08-18", time: "10:05" } },
      { stage: "READY", done: true, at: { day: "2026-08-19", time: "09:00" } }, { stage: "HANDED_OVER", done: false, at: null },
    ]);
  });

  it.each<[string, Array<["PAYMENT" | "REFUND", number]>, object, number?]>([
    ["nothing paid", [], { state: "OPEN" }], ["a part paid", [["PAYMENT", 2000]], { state: "PART", leftCents: 3000 }], ["paid", [["PAYMENT", 5000]], { state: "PAID" }],
    ["a part returned, and the order grew again", [["PAYMENT", 5000], ["REFUND", 1000]], { state: "PART", leftCents: 1000 }], ["extra money returned", [["PAYMENT", 6000], ["REFUND", 1000]], { state: "PAID" }], ["a free order", [], { state: "NONE" }, 0],
  ])("knows what is left to pay: %s", async (_case, taken, payment, finalTotalCents = 5000) => {
    expect((await comingOf({ status: "CONFIRMED", finalTotalCents }, taken))!.payment).toEqual(payment);
  });

  it.each(ORDER_STATUSES.filter((status) => ["PICKED_UP", "DELIVERED", "REFUNDED", "CUSTOMER_DECLINED", "CANCELLED", "CANCELLED_BY_CUSTOMER", "REJECTED", "NO_SHOW"].includes(status)))("has no price, place or steps when the order is over: %s", async (status) => {
    expect(await comingOf({ status })).toBeNull();
  });
});

it.each(["CANCELLED", "NO_SHOW"] as const)("offers to reserve again by the rule of the reservation page, for an order that is %s (#1402)", async (status) => {
  await order("one", { status, completedAt: null });
  const { secret } = await make("one");
  const offer = async () => { const { canReserve, seasonOver } = (await loadOrderPage("fi", secret))!; return [canReserve, seasonOver]; };
  expect(await offer()).toEqual([true, false]);
  await database.update(shops).set({ active: false });
  expect(await offer()).toEqual([false, false]);
  await database.update(shops).set({ active: true });
  // The day after the last harvest day.
  at("2026-10-01T09:00:00.000Z");
  expect(await offer()).toEqual([false, true]);
});

describe("asking to cancel (#1221)", () => {
  const OPEN = ["NEW", "CONFIRMED", "PICKING", "READY"];
  const ask = async (linkToken: unknown, { origin = "http://localhost", address }: { origin?: string | null; address?: string } = {}) => {
    const response = await cancelRoute(new Request("http://localhost/api/public/orders/cancel-request", { method: "POST", headers: { ...(origin && { origin }), ...(address && { "x-forwarded-for": address }) }, body: JSON.stringify({ linkToken }) }));
    const { code, data } = await response.json();
    return { status: response.status, code, data };
  };
  const row = async () => (await database.query.orders.findFirst({ where: eq(orders.id, "one") }))!;
  const reserved = async () => (await database.select({ ml: availability.reservedMl }).from(availability))[0].ml;
  const alerts = () => database.select().from(notifications);
  const start = async (values: Partial<typeof orders.$inferInsert> = {}) => {
    await order("one", { status: "READY", completedAt: null, deliveryFeeCents: 0, finalTotalCents: 5000, ...values });
    await database.insert(availability).values({ id: "day", shopId: SHOP, productId: `blue-${SHOP}`, businessDate: "2026-08-19", capacityMl: 50000, reservedMl: 10000, updatedAt: NOW.toISOString() });
    const { secret } = await make("one");
    await database.delete(auditEntries);
    return secret;
  };
  const cancelOf = async (secret: string) => { const read = await page(secret); return read.state === "OPEN" ? read.coming?.cancel : read.state; };

  it.each(ORDER_STATUSES)("is possible only until the berries leave the shop: %s", async (status) => {
    const secret = await start({ status });
    const before = await row();
    if (OPEN.includes(status)) {
      expect(await cancelOf(secret)).toBe("CAN_ASK");
      expect(await ask(secret)).toEqual({ status: 200, code: undefined, data: { asked: true } });
      expect(await cancelOf(secret)).toBe("ASKED");
      // Only the time and the version: the order stays as it was, with its litres.
      expect(await row()).toEqual({ ...before, cancelAskedAt: NOW.toISOString(), updatedAt: NOW.toISOString(), version: before.version + 1 });
      expect(await reserved()).toBe(10000);
    } else {
      expect(await cancelOf(secret) ?? null).toBeNull();
      expect(await ask(secret)).toMatchObject({ status: 409, code: "CANCEL_REQUEST_CLOSED" });
      expect([await row(), await alerts(), await audits()]).toEqual([before, [], []]);
    }
  });

  it.each([["PICKUP", "Customer can’t come"], ["DELIVERY", "Customer can’t take the delivery"]] as const)("tells staff once, also when it is sent three times at the same moment: %s", async (fulfillmentMethod, title) => {
    const secret = await start({ fulfillmentMethod });
    // As on Turso: readers do not stop a save. In the default mode of a file, a reader that is still open does.
    await database.run(sql`PRAGMA journal_mode = WAL`);
    expect((await Promise.all([ask(secret), ask(secret), ask(secret)])).map(({ status }) => status)).toEqual([200, 200, 200]);
    at("2026-09-01T10:00:00.000Z");
    expect((await ask(secret)).status).toBe(200);
    expect(await row()).toMatchObject({ version: 2, cancelAskedAt: NOW.toISOString() });
    expect(await alerts()).toEqual([expect.objectContaining({ category: "CANCEL_ASKED", title, orderId: "one" })]);
    expect(await audits()).toEqual([{ action: "order.cancel_asked", actor: "public", entityId: "one", details: { publicReference: "R-ONE", fulfillmentMethod } }]);
    expect(JSON.stringify([await alerts(), await audits()])).not.toMatch(new RegExp(`${secret}|Aino`));
  });

  it("[LNK-13] Staff keep an order that the customer asked to cancel, and say how they contacted them. The customer can ask again", async () => {
    const secret = await start();
    await ask(secret);
    await expect(keepOrder(database, { orderId: "one", expectedVersion: 2, actor: "boss" })).rejects.toMatchObject({ code: "CONTACT_REQUIRED", status: 422 });
    await expect(keepOrder(database, { orderId: "one", expectedVersion: 1, contactChannel: "PHONE", actor: "boss" })).rejects.toMatchObject({ code: "STALE_VERSION" });
    expect(await keepOrder(database, { orderId: "one", expectedVersion: 2, contactChannel: "PHONE", actor: "boss" })).toMatchObject({ status: "READY", cancelAskedAt: null, version: 3 });
    expect(await cancelOf(secret)).toBe("CAN_ASK");
    await expect(keepOrder(database, { orderId: "one", expectedVersion: 3, contactChannel: "PHONE", actor: "boss" })).rejects.toMatchObject({ code: "CANCEL_REQUEST_CLOSED", status: 409 });
    expect((await ask(secret)).status).toBe(200);
    expect(await alerts()).toHaveLength(2);
    expect((await audits()).map(({ action, actor, details }) => [action, actor, details.contactChannel])).toEqual([["order.cancel_asked", "public", undefined], ["order.cancel_request_kept", "boss", "PHONE"], ["order.cancel_asked", "public", undefined]]);
    expect(await reserved()).toBe(10000);
  });

  it.each([["NEW", "CUSTOMER_DECLINED"], ["CONFIRMED", "CANCELLED_BY_CUSTOMER"]] as const)("[LNK-03] A customer asks to cancel: the litres stay reserved until staff cancel: %s", async (status, to) => {
    const secret = await start({ status });
    await ask(secret);
    expect(await row()).toMatchObject({ status });
    expect(await reserved()).toBe(10000);
    await transitionOrder(database, { orderId: "one", status: to, expectedVersion: 2, reason: "Can’t come.", actor: "boss" });
    expect(await reserved()).toBe(0);
    expect(await page(secret)).toMatchObject({ stage: "CANCELLED", coming: null });
    expect((await audits()).find(({ action }) => action === "order.status_changed")).toMatchObject({ actor: "boss", details: { to } });
    expect(await ask(secret)).toMatchObject({ status: 409, code: "CANCEL_REQUEST_CLOSED" });
  });

  it("never passes a change of staff unseen, whoever is first", async () => {
    const secret = await start({ fulfillmentMethod: "DELIVERY" });
    const sendOut = (expectedVersion: number) => transitionOrder(database, { orderId: "one", status: "OUT_FOR_DELIVERY", expectedVersion, actor: "boss" });
    // The request first: staff with the old page must look again.
    await ask(secret);
    await expect(sendOut(1)).rejects.toMatchObject({ code: "STALE_VERSION" });
    expect(await row()).toMatchObject({ status: "READY", version: 2 });
    // Staff first: the customer sees that the berries are on their way.
    await database.update(orders).set({ cancelAskedAt: null, version: 1 });
    await sendOut(1);
    expect(await ask(secret)).toMatchObject({ status: 409, code: "CANCEL_REQUEST_CLOSED" });
    expect(await page(secret)).toMatchObject({ stage: "ON_THE_WAY", coming: { cancel: null } });
    // Together: exactly one of them wins.
    for (let round = 0; round < 5; round += 1) {
      await database.update(orders).set({ status: "READY", cancelAskedAt: null, version: 1 });
      await database.delete(notifications);
      const [asked, sent] = await Promise.allSettled([ask(secret), sendOut(1)]);
      const now = await row();
      expect(now.version).toBe(2);
      if (sent.status === "fulfilled") expect([asked, now.status, now.cancelAskedAt]).toEqual([{ status: "fulfilled", value: expect.objectContaining({ status: 409 }) }, "OUT_FOR_DELIVERY", null]);
      else expect([asked, now.status]).toEqual([{ status: "fulfilled", value: expect.objectContaining({ status: 200 }) }, "READY"]);
    }
  });

  it("refuses a wrong link, one that was turned off or ended, and every link while the page is off", async () => {
    const secret = await start();
    for (const wrong of ["f".repeat(32), "short", ""]) expect(await ask(wrong)).toMatchObject({ status: 404, code: "ORDER_LINK_NOT_FOUND" });
    expect(await ask(7)).toMatchObject({ status: 422, code: "VALIDATION_ERROR" });
    expect(await ask(secret, { origin: null })).toMatchObject({ status: 403 });
    expect(await ask(secret, { origin: "https://other.example" })).toMatchObject({ status: 403 });
    await database.update(shops).set({ orderPageVisible: false });
    expect(await ask(secret)).toMatchObject({ status: 404, code: "ORDER_LINK_NOT_FOUND" });
    await database.update(shops).set({ orderPageVisible: true });
    await database.update(orders).set({ status: "CANCELLED" });
    at("2027-03-01T09:00:00.000Z");
    expect(await ask(secret)).toMatchObject({ status: 410, code: "ORDER_LINK_ENDED" });
    await turnOffOrderLink(database, { orderId: "one", actor: "boss", access });
    expect(await ask(secret)).toMatchObject({ status: 404, code: "ORDER_LINK_NOT_FOUND" });
    expect(await alerts()).toEqual([]);
  });

  it("takes 10 requests an hour from one connection", async () => {
    const secret = await start();
    for (let count = 0; count < 10; count += 1) expect((await ask(secret, { address: "192.0.2.1" })).status).toBe(200);
    expect(await ask(secret, { address: "192.0.2.1" })).toMatchObject({ status: 429, code: "TOO_MANY_REQUESTS" });
    expect((await ask(secret, { address: "192.0.2.2" })).status).toBe(200);
  });
});

describe("the calls for staff", () => {
  type Handler = (request: Request, context: { params: Promise<{ id: string }> }) => Promise<Response>;
  let person = 0;
  async function signIn(role: Role, overrides: Record<string, boolean> = {}) {
    const id = `person-${person += 1}`;
    const { headers } = await provisionAuthenticatedTestUser(database, { shopId: SHOP, email: `${id}@example.com`, password: "Valid!pass123", role, id });
    for (const [permission, granted] of Object.entries(overrides)) await database.insert(userPermissions).values({ id: `${id}-${permission}`, shopId: SHOP, userId: id, permission, granted, updatedAt: NOW.toISOString() });
    return { id, cookie: headers.get("cookie")! };
  }
  const call = async (handler: Handler, method: string, cookie: string | null, id = "one", body?: unknown) => {
    const response = await handler(new Request(`http://localhost/api/admin/x/${id}`, { method, headers: { ...(cookie && { cookie }), "content-type": "application/json" }, body: body === undefined ? undefined : typeof body === "string" ? body : JSON.stringify(body) }), { params: Promise.resolve({ id }) });
    const { data, code } = await response.json();
    return { status: response.status, code, data, caching: response.headers.get("cache-control") };
  };
  const ask = (cookie: string | null, body: unknown = {}, id?: string) => call(linkRoute, "POST", cookie, id, body);
  const turnOff = (cookie: string | null, id?: string) => call(turnOffRoute, "DELETE", cookie, id);
  // The sign-in checks the time of its session, so these run on the real clock.
  beforeEach(async () => { vi.useRealTimers(); await order("one", { completedAt: new Date().toISOString() }); });

  it("give, ask with and turn off the one link of an order", async () => {
    const { id, cookie } = await signIn("STAFF");
    const made = await ask(cookie);
    expect(made).toMatchObject({ status: 200, caching: expect.stringContaining("no-store"), data: { link: { state: "OPEN", path: `/fi/order/${await secretOf("one")}`, reviewAskedAt: null }, review: null, cannotAsk: null } });
    const asked = await ask(cookie, { askForReview: true });
    expect(asked.data.link).toMatchObject({ path: made.data.link.path, reviewAskedAt: expect.any(String) });
    expect(await turnOff(cookie)).toMatchObject({ status: 200, data: { link: { state: "NONE" } } });
    expect(await turnOff(cookie)).toMatchObject({ status: 200, data: { link: { state: "NONE" } } });
    expect(new Set((await audits()).map(({ actor }) => actor))).toEqual(new Set([id]));
    await database.update(orders).set({ locale: "en" });
    expect((await ask(cookie)).data.link.path).toMatch(/^\/en\/order\/[0-9a-f]{32}$/);
  });

  it("give everybody the one link when staff press at the same moment", async () => {
    const { cookie } = await signIn("STAFF");
    const answers = await Promise.all([ask(cookie), ask(cookie), ask(cookie)]);
    const path = `/fi/order/${await secretOf("one")}`;
    expect(answers.map(({ status, data }) => [status, data?.link.path])).toEqual([[200, path], [200, path], [200, path]]);
    expect((await Promise.all([turnOff(cookie), turnOff(cookie)])).map(({ status }) => status)).toEqual([200, 200]);
    expect((await audits()).map(({ action }) => action)).toEqual(["order.link_created", "order.link_turned_off"]);
  });

  it("refuse somebody who is signed out or lacks a permission, also for an order that does not exist", async () => {
    const reader = await signIn("STAFF", { "orders.update": false });
    const noReviews = await signIn("STAFF", { "reviews.create": false });
    const content = await signIn("CONTENT_CREATOR");
    for (const id of ["one", "nothing"]) {
      for (const answer of [await ask(null, {}, id), await turnOff(null, id)]) expect(answer).toMatchObject({ status: 401, code: "UNAUTHORIZED" });
      for (const { cookie } of [reader, content]) for (const answer of [await ask(cookie, {}, id), await turnOff(cookie, id)]) expect(answer).toMatchObject({ status: 403, code: "FORBIDDEN" });
      expect(await ask(noReviews.cookie, { askForReview: true }, id)).toMatchObject({ status: 403, code: "FORBIDDEN" });
    }
    expect(await database.select().from(orderLinks)).toEqual([]);
    expect((await ask(noReviews.cookie)).status).toBe(200);
  });

  it("refuse an unknown order, one of another shop, and a wrong request", async () => {
    const { cookie } = await signIn("ADMIN");
    await order("foreign", { shopId: "shop-other", customerId: null });
    for (const id of ["nothing", "foreign"]) for (const answer of [await ask(cookie, {}, id), await turnOff(cookie, id)]) expect(answer).toMatchObject({ status: 404, code: "NOT_FOUND" });
    for (const body of ["{", { askForReview: "yes" }, { other: 1 }, null]) expect(await ask(cookie, body)).toMatchObject({ status: 422, code: "VALIDATION_ERROR" });
  });

  it.each([
    ["NEW", "ORDER_NOT_HANDED_OVER"], ["CANCELLED", "ORDER_NOT_HANDED_OVER"], ["NO_SHOW", "ORDER_NOT_HANDED_OVER"], ["REFUNDED", "ORDER_REFUNDED"],
  ] as const)("do not ask for a review of an order that is %s, but still give its link", async (status, code) => {
    const { cookie } = await signIn("STAFF");
    await database.update(orders).set({ status });
    expect(await ask(cookie, { askForReview: true })).toMatchObject({ status: 409, code });
    expect(await database.select().from(orderLinks)).toEqual([]);
    expect(await ask(cookie)).toMatchObject({ status: 200, data: { link: { state: "OPEN" } } });
  });

  it("keep an order that the customer asked to cancel, only with orders.transition and a way of contact (#1221)", async () => {
    const keep = (cookie: string | null, body: unknown, id?: string) => call(keepRoute, "POST", cookie, id, body);
    const command = { expectedVersion: 1, contactChannel: "WHATSAPP" };
    await database.update(orders).set({ status: "CONFIRMED", completedAt: null, cancelAskedAt: NOW.toISOString() });
    const { id, cookie } = await signIn("STAFF");
    const reader = await signIn("STAFF", { "orders.transition": false });
    for (const order of ["one", "nothing"]) {
      expect(await keep(null, command, order)).toMatchObject({ status: 401 });
      expect(await keep(reader.cookie, command, order)).toMatchObject({ status: 403, code: "FORBIDDEN" });
    }
    expect(await keep(cookie, command, "nothing")).toMatchObject({ status: 404 });
    for (const body of ["{", {}, { ...command, contactChannel: "EMAIL" }, { ...command, other: 1 }]) expect(await keep(cookie, body)).toMatchObject({ status: 422, code: "VALIDATION_ERROR" });
    expect(await keep(cookie, { expectedVersion: 1 })).toMatchObject({ status: 422, code: "CONTACT_REQUIRED" });
    expect(await keep(cookie, { ...command, expectedVersion: 2 })).toMatchObject({ status: 409, code: "STALE_VERSION" });
    expect(await keep(cookie, command)).toMatchObject({ status: 200, data: { status: "CONFIRMED", cancelAskedAt: null, version: 2 } });
    expect(await audits()).toEqual([{ action: "order.cancel_request_kept", actor: id, entityId: "one", details: { contactChannel: "WHATSAPP" } }]);
  });

  it("make no link while the page is off, but turn one off", async () => {
    const { cookie } = await signIn("STAFF");
    await ask(cookie);
    await database.update(shops).set({ orderPageVisible: false });
    for (const body of [{}, { askForReview: true }]) expect(await ask(cookie, body)).toMatchObject({ status: 409, code: "ORDER_PAGE_OFF" });
    expect(await turnOff(cookie)).toMatchObject({ status: 200, data: { link: { state: "NONE" }, cannotAsk: "PAGE_OFF" } });
  });

  it("show the link in the order and in the customer's orders, as far as somebody may see it", async () => {
    await order("two");
    const boss = await signIn("ADMIN");
    const { data: { link: { path } } } = await ask(boss.cookie);
    await send(path.split("/").at(-1));
    const read = async (cookie: string) => ({
      order: (await call(orderRoute, "GET", cookie)).data.customerLink,
      customer: Object.fromEntries((await call(customerRoute, "GET", cookie, "aino")).data.orders.map((row: { id: string; customerLink?: unknown }) => [row.id, row.customerLink])),
    });
    const seen = await read(boss.cookie);
    expect(seen.order).toMatchObject({ link: { state: "OPEN", path }, review: { rating: 5, status: "PENDING" }, cannotAsk: "HAS_REVIEW" });
    expect(seen.customer).toEqual({ one: seen.order, two: { link: { state: "NONE" }, review: null, reviewRejected: false, cannotAsk: null } });

    const noReviews = await signIn("STAFF", { "reviews.read": false });
    for (const answer of [(await read(noReviews.cookie)).order, (await ask(noReviews.cookie)).data]) expect(answer).toMatchObject({ link: { path }, review: null });
    const noUpdate = await signIn("STAFF", { "orders.update": false });
    expect((await read(noUpdate.cookie)).order).toMatchObject({ link: { state: "OPEN", path: null }, review: { rating: 5 } });

    const reader = await signIn("STAFF", { "orders.update": false, "reviews.read": false });
    const redacted = await read(reader.cookie);
    expect(redacted.order).toMatchObject({ link: { state: "OPEN", path: null }, review: null });
    expect(redacted.customer.one).toEqual(redacted.order);
    const noOrders = await signIn("STAFF", { "orders.read": false });
    await database.update(reviews).set({ status: "REJECTED" });
    expect((await read(boss.cookie)).order).toMatchObject({ link: { formClosed: true }, review: null, reviewRejected: true, cannotAsk: null });
    // Only the order of that review.
    expect((await read(boss.cookie)).customer).toMatchObject({ one: { reviewRejected: true }, two: { reviewRejected: false } });
    expect((await read(noReviews.cookie)).order).toMatchObject({ link: { formClosed: true }, reviewRejected: false });
    expect((await ask(boss.cookie, { askForReview: true })).data).toMatchObject({ link: { formClosed: false }, reviewRejected: true });
    const { data } = await call(customerRoute, "GET", noOrders.cookie, "aino");
    expect(data.orders.every((row: object) => !("customerLink" in row))).toBe(true);
    expect(JSON.stringify([redacted, data])).not.toContain(path.split("/").at(-1));
    // Who may erase is told how many links go, also without the orders (#1479). Staff may not.
    expect((await call(customerRoute, "GET", boss.cookie, "aino")).data.erasableOrderLinkCount).toBe(1);
    const eraser = await signIn("STAFF", { "orders.read": false, "customers.anonymize": true });
    expect((await call(customerRoute, "GET", eraser.cookie, "aino")).data.erasableOrderLinkCount).toBe(1);
    expect(data).not.toHaveProperty("erasableOrderLinkCount");
  });

  it("add the answer of a customer as the review of the order, and the page then says thank you", async () => {
    const boss = await signIn("ADMIN");
    const { path } = (await ask(boss.cookie)).data.link;
    const answer = { orderId: "one", displayName: "Aino E.", rating: 4, originalText: "Hyvät marjat, kiitos!", locale: "fi", acknowledgementSource: "WHATSAPP", publicationConsentNote: "Agreed in WhatsApp" };
    expect(await call(staffReviewRoute, "POST", boss.cookie, "one", answer)).toMatchObject({ status: 201 });
    expect((await linkOf("one"))).toMatchObject({ review: { rating: 4 }, cannotAsk: "HAS_REVIEW" });
    expect(await page(path.split("/").at(-1))).toMatchObject({ review: "SENT" });
    expect(await saved()).toEqual([expect.objectContaining({ orderId: "one", customerId: "aino", verifiedBuyer: true })]);
  });
});

it("reads the links of 80 orders with as many queries as of one (#1219)", async () => {
  const ids = Array.from({ length: 80 }, (_, index) => `many-${index}`);
  for (const id of ids) await order(id);
  await make(ids[0]);
  const queries = vi.spyOn((database as unknown as { $client: { execute: () => unknown } }).$client, "execute");
  await customerLinks(database, ids.slice(0, 1), access);
  const forOne = queries.mock.calls.length;
  expect(forOne).toBeGreaterThan(0);
  expect((await customerLinks(database, ids, access)).size).toBe(80);
  expect(queries.mock.calls.length).toBe(forOne * 2);
});
