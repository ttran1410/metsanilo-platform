import { createHash } from "node:crypto";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { and, eq } from "drizzle-orm";
import { migrate } from "drizzle-orm/libsql/migrator";
import { beforeEach, describe, expect, it } from "vitest";
import { createDatabaseConnection, type Database } from "@/db/client";
import { auditEntries, availability, customerIdentityKeys, customers, orderCustomerIdentityReviews, orders, packages, products, shops } from "@/db/schema";
import { createCustomer, mergeCustomers, updateCustomer } from "@/domain/customers";
import { secondNamesOf } from "@/domain/customer-second-names";
import { createExternalOrder, createHistoricalOrder } from "@/domain/operations";
import { settleOrderCustomer, type CustomerAnswer, type CustomerQuestion } from "@/domain/order-customer";
import { resetEnvForTests } from "@/lib/env";

/** Who is ordering (#1176): every row of the tables in the issue, for a new and a past order. All people are made up. */

const SHOP = "shop-main";
const NOW = "2026-01-01T00:00:00.000Z";
const MATTI_NUMBER = "+358401234567";
const OTHER_NUMBER = "+358407654321";
const directory = mkdtempSync(join(tmpdir(), "metsanilo-order-customer-"));
let database: Database;
let testNumber = 0;
let key = 0;

beforeEach(async () => {
  testNumber += 1;
  const url = `file:${join(directory, `test-${testNumber}.db`)}`;
  process.env.TURSO_DATABASE_URL = url;
  process.env.SHOP_ID = SHOP;
  resetEnvForTests();
  database = createDatabaseConnection(url).database;
  await migrate(database, { migrationsFolder: join(process.cwd(), "drizzle") });
  await database.insert(shops).values({ id: SHOP, slug: "main", nameFi: "Testi", nameEn: "Test", timezone: "Europe/Helsinki", active: true, pickupNameFi: "Nouto", pickupNameEn: "Pickup", pickupAddress: "Address", pickupInstructionsFi: "Ohje", pickupInstructionsEn: "Instruction", pickupTime: "20:00" });
  await database.insert(products).values({ id: "berries", shopId: SHOP, code: "mansikka", slug: "mansikka", nameFi: "Mansikka", nameEn: "Strawberry", descriptionFi: "Tuore", descriptionEn: "Fresh", availableFrom: "2099-08-01", availableThrough: "2099-08-31", active: true, showOnHomepage: true, showOnReserve: true, sortOrder: 1 });
  await database.insert(packages).values({ id: "package", shopId: SHOP, productId: "berries", labelFi: "5 litraa", labelEn: "5 litres", volumeMl: 5000, priceCents: 2500, active: true, sortOrder: 1, isDefault: true });
  await database.insert(availability).values({ id: "day", shopId: SHOP, productId: "berries", seasonId: null, businessDate: "2099-08-13", capacityMl: 100000, cutoffOverride: "OPEN", updatedAt: NOW });
});

type Who = { customerName: string; mobile?: string; email?: string; facebookProfile?: string; customerId?: string; customerAnswers?: CustomerAnswer[]; expectedCustomerVersion?: number; profileSaveIntent?: "SAVE" | "ORDER_ONLY"; idempotencyKey?: string; status?: "NEW" | "CONFIRMED"; mayWrite?: boolean };
const sale = { productId: "berries", packageId: "package", quantity: 1, fulfillmentMethod: "PICKUP" as const, source: "PHONE" as const };
const actor = { id: "staff-1", role: "STAFF" as const, shopId: SHOP };
const newOrder = ({ mayWrite = true, ...who }: Who) => createExternalOrder(database, { ...sale, fulfillmentDate: "2099-08-13", shopId: SHOP, actor, status: "NEW", idempotencyKey: `new-order-key-${key += 1}`, allowCustomerProfileWrite: mayWrite, canReadCustomers: true, ...who });
const pastOrder = ({ mayWrite = true, ...who }: Who) => createHistoricalOrder(database, { ...sale, fulfillmentDate: "2026-07-10", completedStatus: "PICKED_UP", completedAt: "2026-07-10T15:00:00.000Z", reason: "Paper list", idempotencyKey: `past-order-key-${key += 1}`, canWriteCustomers: mayWrite, canReadCustomers: true, ...who }, actor.id);
const BOTH = [["a new order", newOrder, false], ["a past order", pastOrder, true]] as const;

const profile = async (id: string) => (await database.query.customers.findFirst({ where: eq(customers.id, id) }))!;
const second = (id: string) => secondNamesOf(database, SHOP, id);
const matti = () => createCustomer(database, { name: "Matti Virtanen", mobile: MATTI_NUMBER, email: "matti@example.com" });
const anna = () => createCustomer(database, { name: "Anna Laine", mobile: OTHER_NUMBER });
/** Two profiles with one number, as from before numbers were compared. */
async function twoWithOneNumber() {
  await database.insert(customers).values(["one", "two"].map((id) => ({ id, shopId: SHOP, name: `Person ${id}`, mobile: MATTI_NUMBER, createdAt: NOW, updatedAt: NOW })));
}

/** The question that stops the order, after a check that nothing at all was saved. */
async function asks(save: Promise<unknown>): Promise<CustomerQuestion> {
  const everything = () => Promise.all([database.select().from(orders), database.select().from(customers), database.select().from(customerIdentityKeys), database.select().from(auditEntries), database.select().from(availability), database.select().from(orderCustomerIdentityReviews)]);
  const before = await everything();
  const error = await save.then(() => { throw new Error("The order was saved without a question."); }, (reason: unknown) => reason) as { code?: string; status?: number; detail: { question: CustomerQuestion } };
  expect(error).toMatchObject({ code: "CUSTOMER_QUESTION_OPEN", status: 409 });
  expect(await everything()).toEqual(before);
  return error.detail.question;
}

it("says when each of two customers with one name last ordered, or was saved, to tell them apart (#921)", async () => {
  await database.insert(customers).values(["one", "two"].map((id) => ({ id, shopId: SHOP, name: "Matti Virtanen", mobile: MATTI_NUMBER, createdAt: NOW, updatedAt: NOW })));
  await pastOrder({ customerName: "Matti Virtanen", mobile: MATTI_NUMBER, customerId: "one" });
  const cancelled = await newOrder({ customerName: "Matti Virtanen", mobile: MATTI_NUMBER, customerId: "one" });
  // A later order that was cancelled is no last order.
  await database.update(orders).set({ status: "CANCELLED" }).where(eq(orders.id, cancelled.id));

  const question = await asks(newOrder({ customerName: "Matti Virtanen", mobile: MATTI_NUMBER }));

  expect(question).toMatchObject({ kind: "CHOOSE", customers: [{ id: "one", orders: 2, lastDay: "2026-07-10", savedAt: NOW }, { id: "two", orders: 0, lastDay: null, savedAt: NOW }] });
});

describe.each(BOTH)("who is ordering, in %s", (_title, save, past) => {
  it("[LNK-11] Somebody else calls from a saved number: staff must say who is ordering before the order is saved", async () => {
    const owner = await matti();
    await save({ customerName: "Matti Virtanen", mobile: MATTI_NUMBER });
    expect(await asks(save({ customerName: "Sari", mobile: MATTI_NUMBER }))).toEqual({ kind: "OWNER", field: "mobile", customer: { id: owner.id, name: "Matti Virtanen", version: past ? 1 : 2, orders: 1 }, isSaved: true });
    const { version } = await profile(owner.id);
    expect(await save({ customerName: "Sari", mobile: MATTI_NUMBER, customerAnswers: [{ answer: "SHARED", customerId: owner.id, version }] })).toMatchObject({ customerId: owner.id, customerName: "Sari" });
  });

  it("links Matti with his own name", async () => {
    const owner = await matti();
    const order = await save({ customerName: "Matti Virtanen", mobile: MATTI_NUMBER, customerId: owner.id });
    expect(order).toMatchObject({ customerId: owner.id, customerName: "Matti Virtanen" });
    expect(await second(owner.id)).toEqual([]);
  });

  it("keeps Sari as a second name when they share the number", async () => {
    const owner = await matti();
    const order = await save({ customerName: "Sari", mobile: MATTI_NUMBER, customerAnswers: [{ answer: "SHARED", customerId: owner.id, version: 1 }] });
    expect(order).toMatchObject({ customerId: owner.id, customerName: "Sari" });
    expect(await second(owner.id)).toEqual(["Sari"]);
    expect(await profile(owner.id)).toMatchObject({ name: "Matti Virtanen", mobile: MATTI_NUMBER });
    const { version } = await profile(owner.id);
    expect(version).toBeGreaterThan(1);
    // The next time her name fits.
    expect(await save({ customerName: "sari", mobile: MATTI_NUMBER })).toMatchObject({ customerId: owner.id });
    expect((await profile(owner.id)).version).toBe(version);
  });

  it("asks which one when two customers have the number, and links the chosen one", async () => {
    await twoWithOneNumber();
    expect(await asks(save({ customerName: "Somebody", mobile: MATTI_NUMBER }))).toMatchObject({ kind: "CHOOSE", field: "mobile", customers: [{ name: "Person one" }, { name: "Person two" }] });
    expect(await save({ customerName: "Person two", mobile: MATTI_NUMBER, customerId: "two", mayWrite: false })).toMatchObject({ customerId: "two" });
  });

  it("asks when the chosen customer has another name", async () => {
    const owner = await matti();
    expect(await asks(save({ customerName: "Sari", mobile: MATTI_NUMBER, customerId: owner.id }))).toMatchObject({ kind: "NAME", customer: { id: owner.id }, sharesNumber: true });
  });

  it("asks when the number of a chosen customer belongs to another one", async () => {
    const [chosen, owner] = [await matti(), await anna()];
    expect(await asks(save({ customerName: "Matti Virtanen", mobile: OTHER_NUMBER, customerId: chosen.id }))).toMatchObject({ kind: "OTHER_OWNER", field: "mobile", customer: { id: chosen.id }, owner: { id: owner.id }, saved: MATTI_NUMBER });
  });

  it("asks whether the same full name is the same person", async () => {
    const owner = await matti();
    const question = await asks(save({ customerName: "virtanen matti", mobile: OTHER_NUMBER }));
    expect(question).toEqual({ kind: "SAME_NAME", customers: [{ id: owner.id, name: "Matti Virtanen", version: 1, orders: 0, saved: MATTI_NUMBER }] });
    const order = await save({ customerName: "Matti Virtanen", mobile: OTHER_NUMBER, customerAnswers: [{ answer: "NEW_CUSTOMER", customerIds: [owner.id] }] });
    expect(order.customerId).not.toBe(owner.id);
    expect(await profile(order.customerId!)).toMatchObject({ name: "Matti Virtanen", mobile: OTHER_NUMBER });
  });

  it.each(["Matti V.", "virtanen matti", "Matti"])("does not ask when %s fits the profile", async (customerName) => {
    const owner = await matti();
    expect(await save({ customerName, mobile: MATTI_NUMBER })).toMatchObject({ customerId: owner.id, customerName });
    expect(await second(owner.id)).toEqual([]);
  });

  it("does not ask for a first name alone, and not about a new customer", async () => {
    await matti();
    expect((await save({ customerName: "Matti", mobile: OTHER_NUMBER })).customerId).toBeTruthy();
    expect(await database.select().from(customers)).toHaveLength(2);
  });

  it("asks about an email in the same way", async () => {
    const owner = await matti();
    expect(await asks(save({ customerName: "Sari", email: "MATTI@example.com" }))).toMatchObject({ kind: "OWNER", field: "email", customer: { id: owner.id } });
  });

  it("asks again when the customer changed after the question", async () => {
    const owner = await matti();
    await updateCustomer(database, owner.id, { notes: "Rings the bell", expectedVersion: 1 });
    expect(await asks(save({ customerName: "Sari", mobile: MATTI_NUMBER, customerAnswers: [{ answer: "SHARED", customerId: owner.id, version: 1 }] }))).toMatchObject({ kind: "OWNER", customer: { version: 2 } });
  });

  it("shows no saved number to somebody who may not read customers", async () => {
    await matti();
    const settled = await settleOrderCustomer(database, { shopId: SHOP, name: "Matti Virtanen", mobile: OTHER_NUMBER, email: null, facebookProfile: null, past });
    expect(settled).toMatchObject({ question: { kind: "SAME_NAME", customers: [{ saved: null }] } });
  });

  it("changes no customer without the right to", async () => {
    const owner = await matti();
    await expect(save({ customerName: "Sari", mobile: MATTI_NUMBER, mayWrite: false, customerAnswers: [{ answer: "SHARED", customerId: owner.id, version: 1 }] })).rejects.toMatchObject({ code: "FORBIDDEN" });
    expect(await second(owner.id)).toEqual([]);
    expect(await database.select().from(orders)).toHaveLength(0);
  });

  it("records the answer with the real person and no name or number", async () => {
    const owner = await matti();
    const order = await save({ customerName: "Sari", mobile: MATTI_NUMBER, customerAnswers: [{ answer: "SHARED", customerId: owner.id, version: 1 }] });
    const entries = await database.select().from(auditEntries).where(eq(auditEntries.actor, actor.id));
    expect(entries.find(({ entityId }) => entityId === order.id)?.detailsJson).toContain(`"customerAnswers":[{"answer":"SHARED","customerId":"${owner.id}","version":1}]`);
    expect(entries.find(({ entityId, action }) => entityId === owner.id && action === "customer.updated")?.detailsJson).toBe(`{"changedFields":["secondNames"]}`);
    expect(JSON.stringify(entries)).not.toMatch(/Sari|Virtanen|401234567/);
  });

  it("changes nothing when it is sent again, although the customer has a new version", async () => {
    const owner = await matti();
    const who = { customerName: "Sari", mobile: MATTI_NUMBER, idempotencyKey: "the-same-order-key" };
    const first = await save({ ...who, customerAnswers: [{ answer: "SHARED", customerId: owner.id, version: 1 }] });
    const { version } = await profile(owner.id);
    const again = await save({ ...who, customerAnswers: [{ answer: "SHARED", customerId: owner.id, version }] });
    expect(again.id).toBe(first.id);
    expect((await profile(owner.id)).version).toBe(version);
    await expect(save({ ...who, customerAnswers: [] })).rejects.toMatchObject({ code: "IDEMPOTENCY_CONFLICT" });
  });
});

it("takes a new customer who has the name of six others", async () => {
  const ids = ["1", "2", "3", "4", "5", "6"];
  await database.insert(customers).values(ids.map((id) => ({ id, shopId: SHOP, name: "Matti Virtanen", mobile: `+35840000000${id}`, createdAt: NOW, updatedAt: NOW })));
  const who = { customerName: "Matti Virtanen", mobile: MATTI_NUMBER };
  const question = await asks(newOrder(who));
  if (question.kind !== "SAME_NAME") throw new Error(question.kind);
  expect(question.customers.map(({ id }) => id).sort()).toEqual(ids);
  const order = await newOrder({ ...who, customerAnswers: [{ answer: "NEW_CUSTOMER", customerIds: ids }] });
  expect(ids).not.toContain(order.customerId);
});

describe("a Facebook name as the only contact", () => {
  it("asks whether somebody whose name fits is the same person", async () => {
    const owner = await createCustomer(database, { name: "Matti Virtanen", mobile: MATTI_NUMBER, facebookProfile: "Virtaset" });
    const who = { customerName: "Matti", facebookProfile: "virtaset" };
    expect(await asks(newOrder(who))).toMatchObject({ kind: "SAME_NAME", customers: [{ id: owner.id }] });
    expect(await newOrder({ ...who, customerId: owner.id })).toMatchObject({ customerId: owner.id });
    const before = await profile(owner.id);
    expect((await newOrder({ ...who, customerAnswers: [{ answer: "NEW_CUSTOMER", customerIds: [owner.id] }] })).customerId).not.toBe(owner.id);
    expect(await profile(owner.id)).toEqual(before);
  });

  it("asks once about everybody it could be", async () => {
    const [one, other] = [await createCustomer(database, { name: "Anna Laine Virtanen", facebookProfile: "anna.laine" }), await anna()];
    const who = { customerName: "Anna Laine", facebookProfile: "anna.laine" };
    const question = await asks(newOrder(who));
    expect(question).toMatchObject({ kind: "SAME_NAME", customers: expect.arrayContaining([expect.objectContaining({ id: one.id }), expect.objectContaining({ id: other.id })]) });
    expect((await newOrder({ ...who, customerAnswers: [{ answer: "NEW_CUSTOMER", customerIds: [one.id, other.id] }] })).customerId).toBeTruthy();
    expect(await database.select().from(customers)).toHaveLength(3);
  });
});

describe("a new order for the new owner of a number", () => {
  const takeOver = (owner: { id: string; version: number }, more: Partial<Who> = {}) => newOrder({ customerName: "Sari Mäkelä", mobile: MATTI_NUMBER, customerAnswers: [{ answer: "NEW_OWNER", field: "mobile", customerId: owner.id, version: owner.version }], ...more });

  it("makes the new customer, moves the number and leaves the old orders", async () => {
    const owner = await createCustomer(database, { name: "Matti Virtanen", mobile: MATTI_NUMBER });
    const old = await newOrder({ customerName: "Matti Virtanen", mobile: MATTI_NUMBER });
    const order = await takeOver(await profile(owner.id));
    expect(order.customerId).not.toBe(owner.id);
    expect(await profile(order.customerId!)).toMatchObject({ name: "Sari Mäkelä", mobile: MATTI_NUMBER });
    expect(await profile(owner.id)).toMatchObject({ name: "Matti Virtanen", mobile: null, email: null });
    expect(await database.query.orders.findFirst({ where: eq(orders.id, old.id) })).toMatchObject({ customerId: owner.id, mobile: MATTI_NUMBER });
    expect(await database.select().from(customerIdentityKeys)).toMatchObject([{ customerId: order.customerId, identifierType: "MOBILE" }]);
    // From now on the number is Sari's.
    expect(await newOrder({ customerName: "Sari", mobile: MATTI_NUMBER })).toMatchObject({ customerId: order.customerId });
  });

  it("can still be edited by hand, and gets no empty contact in any other way", async () => {
    const owner = await createCustomer(database, { name: "Matti Virtanen", mobile: MATTI_NUMBER });
    await takeOver(owner);
    const left = await profile(owner.id);
    await expect(updateCustomer(database, owner.id, { notes: "Moved away", expectedVersion: left.version })).resolves.toMatchObject({ notes: "Moved away", mobile: null });
    const other = await anna();
    await expect(updateCustomer(database, other.id, { mobile: null, expectedVersion: 1 })).rejects.toMatchObject({ code: "VALIDATION_ERROR" });
  });

  it("frees a number that came with a joined profile", async () => {
    const [kept, joined] = [await anna(), await createCustomer(database, { name: "Matti Virtanen", mobile: MATTI_NUMBER })];
    await mergeCustomers(database, kept.id, joined.id, actor.id, "Same person", { keepOtherName: false, confirmProfilePrecedence: true, primaryVersion: kept.version, duplicateVersion: joined.version });
    expect((await profile(kept.id)).mobile).toBe(OTHER_NUMBER);
    expect(await asks(newOrder({ customerName: "Sari Mäkelä", mobile: MATTI_NUMBER }))).toMatchObject({ kind: "OWNER", customer: { id: kept.id }, isSaved: false });
    const order = await takeOver(await profile(kept.id));
    expect(await profile(kept.id)).toMatchObject({ mobile: OTHER_NUMBER });
    expect(await database.select().from(customerIdentityKeys).where(eq(customerIdentityKeys.customerId, order.customerId!))).toHaveLength(1);
  });

  it("makes one owner when two orders ask at once", async () => {
    const owner = await matti();
    const results = await Promise.allSettled([takeOver(owner), takeOver(owner, { customerName: "Liisa Korpi" })]);
    expect(results.map(({ status }) => status).sort()).toEqual(["fulfilled", "rejected"]);
    expect(results.find(({ status }) => status === "rejected")).toMatchObject({ reason: { code: "CUSTOMER_QUESTION_OPEN", detail: { question: { kind: "OWNER" } } } });
    expect(await database.select().from(customers).where(eq(customers.mobile, MATTI_NUMBER))).toHaveLength(1);
    expect(await database.select().from(orders)).toHaveLength(1);
  });

  it("changes nothing when it is sent again", async () => {
    const owner = await matti();
    const [first, again] = [await takeOver(owner, { idempotencyKey: "new-owner-order" }), await takeOver(owner, { idempotencyKey: "new-owner-order" })];
    expect(again.id).toBe(first.id);
    expect(await database.select().from(customers)).toHaveLength(2);
  });

  it("changes nothing without the right to change customers", async () => {
    const owner = await matti();
    await expect(takeOver(owner, { mayWrite: false })).rejects.toMatchObject({ code: "FORBIDDEN" });
    await expect(newOrder({ customerName: "Matti Virtanen", mobile: OTHER_NUMBER, customerId: owner.id, mayWrite: false, customerAnswers: [{ answer: "SAVE", field: "mobile", customerId: owner.id, version: 1 }] })).rejects.toMatchObject({ code: "FORBIDDEN" });
    expect(await profile(owner.id)).toEqual(owner);
    expect(await database.select().from(orders)).toHaveLength(0);
  });

  it("moves only the detail that was asked about", async () => {
    const owner = await matti();
    expect(await asks(takeOver(owner, { email: "matti@example.com" }))).toMatchObject({ kind: "OWNER", field: "email" });
    await takeOver(owner);
    expect(await profile(owner.id)).toMatchObject({ mobile: null, email: "matti@example.com" });
  });

  it("is not possible in a past order", async () => {
    const owner = await matti();
    expect(await asks(pastOrder({ customerName: "Sari", mobile: MATTI_NUMBER, customerAnswers: [{ answer: "NEW_OWNER", field: "mobile", customerId: owner.id, version: 1 }] }))).toMatchObject({ kind: "OWNER" });
  });
});

describe("another number than the saved one", () => {
  const written = async (answer?: "SAVE" | "ONCE", more: Partial<Who> = {}) => {
    const owner = await matti();
    return { owner, save: () => newOrder({ customerName: "Matti Virtanen", mobile: OTHER_NUMBER, customerId: owner.id, customerAnswers: answer && [{ answer, field: "mobile", customerId: owner.id, version: 1 }], ...more }) };
  };

  it("asks, and shows the saved one", async () => {
    const { owner, save } = await written();
    expect(await asks(save())).toEqual({ kind: "DETAIL", field: "mobile", customer: { id: owner.id, name: "Matti Virtanen", version: 1, orders: 0 }, saved: MATTI_NUMBER });
  });

  it("saves the new number, and the old one is free", async () => {
    const { owner, save } = await written("SAVE");
    expect(await save()).toMatchObject({ customerId: owner.id, mobile: OTHER_NUMBER });
    expect(await profile(owner.id)).toMatchObject({ mobile: OTHER_NUMBER });
    expect(await database.select().from(customerIdentityKeys).where(and(eq(customerIdentityKeys.customerId, owner.id), eq(customerIdentityKeys.identifierType, "MOBILE")))).toHaveLength(1);
    expect((await newOrder({ customerName: "Sari Mäkelä", mobile: MATTI_NUMBER })).customerId).not.toBe(owner.id);
  });

  it.each(["ORDER_ONLY", "SAVE"] as const)("keeps the profile's number when it is only for this order (%s)", async (profileSaveIntent) => {
    const { owner, save } = await written("ONCE", { profileSaveIntent, expectedCustomerVersion: 1 });
    expect(await save()).toMatchObject({ customerId: owner.id, mobile: OTHER_NUMBER });
    expect((await profile(owner.id)).mobile).toBe(MATTI_NUMBER);
  });

  it("is not asked in a past order, which leaves the profile as it is", async () => {
    const owner = await matti();
    expect(await pastOrder({ customerName: "Matti Virtanen", mobile: OTHER_NUMBER, customerId: owner.id })).toMatchObject({ customerId: owner.id, mobile: OTHER_NUMBER });
    expect(await profile(owner.id)).toEqual(owner);
  });

  it("asks one thing after another", async () => {
    const owner = await matti();
    const who = { customerName: "Sari", mobile: OTHER_NUMBER, email: "sari@example.com", customerId: owner.id };
    const answers: CustomerAnswer[] = [];
    expect(await asks(newOrder(who))).toMatchObject({ kind: "NAME", sharesNumber: false });
    answers.push({ answer: "SHARED", customerId: owner.id, version: 1 });
    expect(await asks(newOrder({ ...who, customerAnswers: answers }))).toMatchObject({ kind: "DETAIL", field: "mobile" });
    answers.push({ answer: "SAVE", field: "mobile", customerId: owner.id, version: 1 });
    expect(await asks(newOrder({ ...who, customerAnswers: answers }))).toMatchObject({ kind: "DETAIL", field: "email" });
    answers.push({ answer: "ONCE", field: "email", customerId: owner.id, version: 1 });
    expect(await newOrder({ ...who, customerAnswers: answers })).toMatchObject({ customerId: owner.id, customerName: "Sari", email: "sari@example.com" });
    expect(await profile(owner.id)).toMatchObject({ mobile: OTHER_NUMBER, email: "matti@example.com" });
    expect(await second(owner.id)).toEqual(["Sari"]);
  });

  it("does not trip over an email that two profiles have", async () => {
    await database.insert(customers).values(["one", "two"].map((id, index) => ({ id, shopId: SHOP, name: `Person ${id}`, mobile: `+35840000000${index}`, email: "both@example.com", createdAt: NOW, updatedAt: NOW })));
    await database.insert(customerIdentityKeys).values({ id: "claim", shopId: SHOP, customerId: "one", identifierType: "EMAIL", identifierHash: createHash("sha256").update("EMAIL\0both@example.com").digest("hex"), createdAt: NOW });
    expect(await newOrder({ customerName: "Person two", mobile: OTHER_NUMBER, email: "both@example.com", customerId: "two", customerAnswers: [{ answer: "SAVE", field: "mobile", customerId: "two", version: 1 }] })).toMatchObject({ customerId: "two" });
    expect(await profile("two")).toMatchObject({ mobile: OTHER_NUMBER });
    expect(await database.select().from(customerIdentityKeys).where(eq(customerIdentityKeys.identifierType, "EMAIL"))).toMatchObject([{ customerId: "one" }]);
  });
});

it("creates and confirms at once when somebody chose between two profiles", async () => {
  await twoWithOneNumber();
  const order = await newOrder({ customerName: "Person one", mobile: MATTI_NUMBER, customerId: "one", status: "CONFIRMED", mayWrite: false });
  expect(order).toMatchObject({ customerId: "one", status: "CONFIRMED" });
  expect(await database.select().from(orderCustomerIdentityReviews)).toHaveLength(0);
});

it("asks about a Facebook name only when there is nothing better", async () => {
  const owner = await createCustomer(database, { name: "Matti Virtanen", mobile: MATTI_NUMBER, facebookProfile: "Virtaset" });
  expect(await asks(newOrder({ customerName: "Sari", facebookProfile: "virtaset" }))).toMatchObject({ kind: "OWNER", field: "facebookProfile", customer: { id: owner.id } });
  expect((await newOrder({ customerName: "Sari", mobile: OTHER_NUMBER, facebookProfile: "Virtaset" })).customerId).not.toBe(owner.id);
});

it("offers the customer whose name fits, while staff type", async () => {
  const owner = await matti();
  await updateCustomer(database, owner.id, { secondNames: ["Sari"], expectedVersion: 1 });
  const offer = (name: string, customerId?: string, canReadCustomers = true) => settleOrderCustomer(database, { shopId: SHOP, name, mobile: MATTI_NUMBER, email: null, facebookProfile: null, customerId, past: false, canReadCustomers });
  expect(await offer("Matti")).toMatchObject({ offer: { field: "mobile", customer: { id: owner.id }, secondName: null } });
  expect(await offer("")).toMatchObject({ offer: { customer: { id: owner.id }, secondName: null } });
  expect(await offer("Sari")).toMatchObject({ offer: { customer: { id: owner.id }, secondName: "Sari" } });
  expect(await offer("Sari", owner.id)).toMatchObject({ offer: null });
  // An empty name fits everybody, so this would tell whose number it is.
  expect([await offer("", undefined, false), await offer("Matti", undefined, false)]).toMatchObject([{ offer: null }, { offer: null }]);
});
