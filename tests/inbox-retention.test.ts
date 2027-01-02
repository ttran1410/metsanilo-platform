import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { eq } from "drizzle-orm";
import { migrate } from "drizzle-orm/libsql/migrator";
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createDatabaseConnection, resetDatabaseForTests, type Database } from "@/db/client";
import {
  auditEntries, channelContacts, conversationOrders, conversationReads, conversations, customerIdentityKeys, customers, messages, orders, packages, products, shops, users, waitingListEntries,
} from "@/db/schema";
import { mobileClaimHash } from "@/domain/customer-identity";
import { anonymizeCustomer, findRetentionEligibleCustomers, getCustomerProfile, mergeCustomers } from "@/domain/customers";
import { cleanUpOldData } from "@/domain/data-cleanup";
import { lastMessageTimes, markSeen, receiveCustomerMessage } from "@/domain/inbox/conversations";
import { deleteConversation } from "@/domain/inbox/retention";
import { normalizeMobile } from "@/domain/order-input";
import { resetEnvForTests } from "@/lib/env";

// Made-up people and numbers.
const directory = mkdtempSync(join(tmpdir(), "metsanilo-inbox-retention-"));
let database: Database;
let closeDatabase: () => void;
let testNumber = 0;
let keyNumber = 0;

const NOW = new Date("2027-07-01T09:00:00.000Z");
const mobile = (typed: string) => normalizeMobile(typed, "FI")!;
const KAISA = mobile("040 555 0101");
const AINO = mobile("040 555 0102");
const TIMO = mobile("040 555 0103");
const SHARED = mobile("040 555 0109");
const OWN_CLAIM = mobile("040 555 0105");
const OLD = "2020-01-01T09:00:00.000Z";

function inShop(shopId: string) {
  process.env.SHOP_ID = shopId;
  resetEnvForTests();
}

const customer = (id: string, name: string, phone: string, values: Partial<typeof customers.$inferInsert> = {}) => ({ id, shopId: "shop-main", name, mobile: phone, createdAt: OLD, updatedAt: OLD, ...values });
const write = (who: string, body: string, at: string, extra: { name?: string; phone?: string } = {}) =>
  receiveCustomerMessage(database, { provider: "FAKE", visitorKey: `visitor-key-of-${who}-0123456789`, body, idempotencyKey: `key-${++keyNumber}`, now: new Date(at), ...extra });
const contactOf = async (conversationId: string) => (await database.select({ id: conversations.contactId }).from(conversations).where(eq(conversations.id, conversationId)))[0].id;
const place = (id: string, phone: string, fulfillmentDate: string, values: Partial<typeof waitingListEntries.$inferInsert> = {}) => database.insert(waitingListEntries).values({
  id, shopId: "shop-main", productId: "blue", packageId: "five", quantity: 1, fulfillmentDate, name: "Joku Esimerkki", phone, language: "fi", source: "PHONE", idempotencyKey: `${id}-key`, createdAt: OLD, updatedAt: OLD, ...values,
});

beforeEach(async () => {
  const databaseUrl = `file:${join(directory, `test-${++testNumber}.db`)}`;
  process.env.TURSO_DATABASE_URL = databaseUrl;
  process.env.SHOP_ID = "shop-main";
  resetEnvForTests();
  resetDatabaseForTests();
  const connection = createDatabaseConnection(databaseUrl);
  database = connection.database;
  closeDatabase = connection.close;
  await migrate(database, { migrationsFolder: join(process.cwd(), "drizzle") });
  await database.insert(shops).values(["shop-main", "shop-other"].map((id) => ({ id, slug: id, nameFi: id, nameEn: id, timezone: "Europe/Helsinki", active: true, pickupNameFi: "T", pickupNameEn: "T", pickupAddress: "T", pickupInstructionsFi: "T", pickupInstructionsEn: "T", pickupTime: "20:00" })));
  await database.insert(products).values({ id: "blue", shopId: "shop-main", code: "blue", slug: "blue", nameFi: "Mustikka", nameEn: "Bilberry", descriptionFi: "", descriptionEn: "", availableFrom: "2000-01-01", availableThrough: "2099-12-31", active: true, showOnHomepage: true, sortOrder: 1 });
  await database.insert(packages).values({ id: "five", shopId: "shop-main", productId: "blue", labelFi: "5 l", labelEn: "5 L", volumeMl: 5000, priceCents: 2000, isDefault: true });
  await database.insert(users).values({ id: "anna", shopId: "shop-main", displayName: "anna", role: "STAFF", createdAt: OLD });
  vi.useFakeTimers({ toFake: ["Date"], now: NOW });
});
afterEach(() => { vi.useRealTimers(); closeDatabase(); resetDatabaseForTests(); });
afterAll(() => rmSync(directory, { recursive: true, force: true }));

describe("erasing a customer", () => {
  it("leaves no message, name or number of theirs, keeps another person's conversations, and keeps the places in line of others", async () => {
    await database.insert(customers).values([customer("kaisa", "Kaisa Virta", KAISA), customer("timo", "Timo Ranta", SHARED)]);
    await database.insert(customerIdentityKeys).values([SHARED, OWN_CLAIM].map((number, index) => ({ id: `claim-${index}`, shopId: "shop-main", customerId: "kaisa", identifierType: "MOBILE" as const, identifierHash: mobileClaimHash(number), createdAt: OLD })));
    const linked = await write("kaisa", "Salainen viesti Kaisalta", "2027-06-01T09:00:00.000Z", { name: "Kaisa Virta", phone: KAISA });
    await markSeen(database, { actor: { id: "anna", role: "STAFF", shopId: "shop-main" }, shop: { id: "shop-main" } }, linked.conversationId, linked.messageId);
    // Only the system suggested these; staff decided about the last one.
    const alone = await write("alone", "Toinen viesti", "2027-06-02T09:00:00.000Z");
    const shared = await write("shared", "Jaettu numero", "2027-06-03T09:00:00.000Z");
    const unlinked = await write("pekka", "Pekan viesti", "2027-06-04T09:00:00.000Z");
    const claimed = await write("claimed", "Kolmas viesti", "2027-06-05T09:00:00.000Z");
    inShop("shop-other");
    const elsewhere = await write("kaisa", "Toisen kaupan viesti", "2027-06-05T09:00:00.000Z");
    inShop("shop-main");
    const as = async (conversationId: string, values: Partial<typeof channelContacts.$inferInsert>) => database.update(channelContacts).set(values).where(eq(channelContacts.id, await contactOf(conversationId)));
    await as(alone.conversationId, { phone: KAISA, displayName: "K. Virta", linkStatus: "SUGGESTED", linkedBy: "system" });
    await as(shared.conversationId, { phone: SHARED, linkStatus: "SUGGESTED", linkedBy: "system" });
    await as(unlinked.conversationId, { phone: KAISA, displayName: "Pekka", linkStatus: "UNLINKED", linkedBy: "anna" });
    await as(claimed.conversationId, { phone: OWN_CLAIM, linkStatus: "SUGGESTED", linkedBy: "system" });
    await as(elsewhere.conversationId, { phone: KAISA, linkStatus: "SUGGESTED", linkedBy: "system" });
    // A place linked to Kaisa's conversation goes with her, also with another number (#1207). One that was only asked there by mistake stays, without the message.
    await place("hers", TIMO, "2027-07-04", { conversationId: linked.conversationId });
    await place("timos", TIMO, "2027-07-05", { askedMessageId: linked.messageId });

    await anonymizeCustomer(database, "kaisa", "anna");

    expect((await database.select({ id: conversations.id }).from(conversations)).map(({ id }) => id).toSorted()).toEqual([shared.conversationId, unlinked.conversationId, elsewhere.conversationId].toSorted());
    const left = JSON.stringify(await Promise.all([channelContacts, conversations, messages, conversationReads].map((table) => database.select().from(table))));
    for (const gone of ["Kaisa", "K. Virta", "Salainen", "Toinen viesti", "Kolmas viesti", linked.conversationId]) expect(left).not.toContain(gone);
    expect(await database.select({ id: waitingListEntries.id, conversationId: waitingListEntries.conversationId, askedMessageId: waitingListEntries.askedMessageId }).from(waitingListEntries))
      .toEqual([{ id: "timos", conversationId: null, askedMessageId: null }]);
  });
});

it("deletes a conversation and keeps its customer, order and place in line (#1204)", async () => {
  const { conversationId, messageId } = await write("kaisa", "Hei", "2027-06-01T09:00:00.000Z", { name: "Kaisa Virta", phone: KAISA });
  const [saved] = await database.select().from(customers);
  const [{ version }] = await database.select().from(conversations);
  await database.insert(orders).values({ id: "order", shopId: "shop-main", publicReference: "R-1", idempotencyKey: "order-key", customerId: saved.id, productId: "blue", packageId: "five", productNameFi: "Mustikka", productNameEn: "Bilberry", packageLabelFi: "5 l", packageLabelEn: "5 L", quantity: 1, volumeMl: 5000, itemSubtotalCents: 2000, finalTotalCents: 2000, fulfillmentDate: "2027-07-05", fulfillmentMethod: "PICKUP", customerName: "Kaisa Virta", mobile: KAISA, locale: "fi", status: "CONFIRMED", createdAt: OLD, updatedAt: OLD });
  await database.insert(conversationOrders).values({ id: "link", shopId: "shop-main", conversationId, orderId: "order", linkedBy: "anna", createdAt: OLD });
  await place("place", KAISA, "2027-07-05", { conversationId, askedMessageId: messageId });
  const before = await Promise.all([customers, orders, waitingListEntries].map((table) => database.select().from(table)));

  await deleteConversation(database, { actor: { id: "anna", role: "STAFF", shopId: "shop-main" }, shop: { id: "shop-main" } }, conversationId, { expectedVersion: version, reason: "Spam or a test" });

  expect(await Promise.all([conversations, messages, channelContacts, conversationOrders].map((table) => database.$count(table)))).toEqual([0, 0, 0, 0]);
  const [people, reserved, [waiting]] = await Promise.all([customers, orders, waitingListEntries].map((table) => database.select().from(table)));
  expect([people, reserved]).toEqual(before.slice(0, 2));
  expect(waiting).toEqual({ ...before[2][0], conversationId: null, askedMessageId: null });
});

it("keeps a suggested conversation when another customer claims its number", async () => {
  await database.insert(customers).values([customer("eeva", "Eeva Esimerkki", AINO), customer("olli", "Olli Esimerkki", TIMO)]);
  await database.insert(customerIdentityKeys).values({ id: "claim", shopId: "shop-main", customerId: "olli", identifierType: "MOBILE", identifierHash: mobileClaimHash(AINO), createdAt: OLD });
  const kept = await write("someone", "Hei", "2027-06-01T09:00:00.000Z");
  await database.update(channelContacts).set({ phone: AINO, linkStatus: "SUGGESTED", linkedBy: "system" }).where(eq(channelContacts.id, await contactOf(kept.conversationId)));
  await anonymizeCustomer(database, "eeva", "anna");
  expect(await database.$count(conversations)).toBe(1);
});

it("moves the conversations of a joined customer to the one who stays", async () => {
  await database.insert(customers).values([customer("aino", "Aino Laine", AINO), customer("aino-2", "Aino Laine", TIMO)]);
  await write("aino", "Hei", "2027-06-01T09:00:00.000Z", { name: "Aino Laine", phone: AINO });
  await write("aino-phone", "Moi", "2027-06-05T09:00:00.000Z", { name: "Aino Laine", phone: TIMO });
  await mergeCustomers(database, "aino", "aino-2", "anna", "Same person", { keepOtherName: false, confirmProfilePrecedence: true, primaryVersion: 1, duplicateVersion: 1, primaryUpdatedAt: OLD, duplicateUpdatedAt: OLD });
  expect((await database.select({ customerId: channelContacts.customerId }).from(channelContacts)).map(({ customerId }) => customerId)).toEqual(["aino", "aino"]);
  expect(await lastMessageTimes(database, "shop-main")).toEqual(new Map([["aino", "2027-06-05T09:00:00.000Z"]]));
});

describe("the 24 months of a message", () => {
  // Conversations they leave empty go too. A held customer's messages and the places in line stay.
  it("[PRIV-09] Each message is deleted after 24 months", async () => {
    await database.insert(customers).values([customer("held", "Hilla Pito", AINO, { retentionHoldUntil: "2027-12-31" })]);
    // The shop's day 2025-07-01 starts at 21:00 UTC the day before.
    const gone = await write("gone", "Vanha", "2025-06-30T20:59:59.000Z");
    const mixed = await write("mixed", "Vanha mutta", "2025-06-01T09:00:00.000Z");
    const kept = await write("mixed", "Uusi", "2025-06-30T21:00:00.000Z");
    const held = await write("held", "Pidetty", "2020-06-01T09:00:00.000Z", { name: "Hilla Pito", phone: AINO });
    await place("linked", TIMO, "2027-07-05", { conversationId: gone.conversationId, askedMessageId: gone.messageId });
    inShop("shop-other");
    const otherShop = await write("gone", "Toisen kaupan vanha", "2020-06-01T09:00:00.000Z");
    inShop("shop-main");

    expect(await cleanUpOldData(database, "SCRIPT", { dryRun: true })).toMatchObject({ inboxMessages: 2 });
    expect(await database.$count(messages)).toBe(5);
    expect(await cleanUpOldData(database, "SCRIPT")).toMatchObject({ inboxMessages: 2 });

    expect((await database.select({ id: messages.id }).from(messages)).map(({ id }) => id).toSorted()).toEqual([kept.messageId, held.messageId, otherShop.messageId].toSorted());
    expect((await database.select({ id: conversations.id }).from(conversations)).map(({ id }) => id).toSorted()).toEqual([mixed.conversationId, held.conversationId, otherShop.conversationId].toSorted());
    expect(await database.$count(channelContacts)).toBe(3);
    expect(await database.select({ conversationId: waitingListEntries.conversationId, askedMessageId: waitingListEntries.askedMessageId }).from(waitingListEntries)).toEqual([{ conversationId: null, askedMessageId: null }]);
    const [entry] = await database.select().from(auditEntries).where(eq(auditEntries.action, "data.cleaned_up"));
    expect(JSON.parse(entry.detailsJson)).toEqual({ startedBy: "SCRIPT", inboxMessages: 2 });
    // A run after a stopped one finds nothing more.
    expect(await cleanUpOldData(database, "SCRIPT")).toMatchObject({ inboxMessages: 0 });
  });
});

describe("how long a customer is kept (#1201)", () => {
  // The last message counts like an order, and a place whose day passed does not count.
  it("[PRIV-02] The time does not run out while an order is open or the customer is on the waiting list", async () => {
    await database.insert(customers).values([
      customer("old", "Olli Vanha", mobile("040 555 0111")), customer("wrote", "Kaisa Virta", KAISA),
      customer("waits", "Aino Laine", AINO), customer("waited", "Timo Ranta", TIMO), customer("claims", "Eeva Esimerkki", mobile("040 555 0112")), customer("ordered", "Veera Koski", mobile("040 555 0113")),
    ]);
    await database.insert(orders).values({ id: "open", shopId: "shop-main", publicReference: "R-2", idempotencyKey: "open-key", customerId: "ordered", productId: "blue", packageId: "five", productNameFi: "Mustikka", productNameEn: "Bilberry", packageLabelFi: "5 l", packageLabelEn: "5 L", quantity: 1, volumeMl: 5000, itemSubtotalCents: 2000, fulfillmentDate: "2020-07-05", fulfillmentMethod: "PICKUP", customerName: "Veera Koski", locale: "fi", status: "NEW", createdAt: OLD, updatedAt: OLD });
    // Somebody who waits with a number that only their claim holds.
    await database.insert(customerIdentityKeys).values({ id: "claim", shopId: "shop-main", customerId: "claims", identifierType: "MOBILE", identifierHash: mobileClaimHash(OWN_CLAIM), createdAt: OLD });
    await place("claimed", OWN_CLAIM, "2027-07-06");
    await write("kaisa", "Hei", "2026-12-01T09:00:00.000Z", { name: "Kaisa Virta", phone: KAISA });
    await place("active", AINO, "2027-07-05");
    await place("passed", TIMO, "2027-06-20");
    expect((await findRetentionEligibleCustomers(database)).map(({ customerId }) => customerId)).toEqual(["old", "waited"]);
    expect((await getCustomerProfile(database, "wrote"))?.dataEnd).toEqual({ on: "2028-12-01", because: "MESSAGE", from: "2026-12-01" });
    expect((await getCustomerProfile(database, "waits"))?.dataEnd).toBeNull();
    expect((await getCustomerProfile(database, "ordered"))?.dataEnd).toBeNull();
  });
});
