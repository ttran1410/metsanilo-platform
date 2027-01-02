import { anonymizeCustomer, createCustomer, listCustomers, updateCustomer } from "@/domain/customers";
import { resolveOrderCustomerIdentity } from "@/domain/order-customer-identity-review";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { migrate } from "drizzle-orm/libsql/migrator";
import { and, eq, inArray, sql } from "drizzle-orm";
import { POST } from "@/app/api/public/orders/route";
import { createDatabaseConnection, resetDatabaseForTests, type Database } from "@/db/client";
import { auditEntries, availability, customerIdentityKeys, customers, harvestSeasons, notifications, orderCustomerIdentityReviews, orderLinks, orderPayments, orders, outboxJobs, packages, products, reviews, seasons, shops } from "@/db/schema";
import { createExternalOrder, createHistoricalOrder } from "@/domain/operations";
import { getAdminOrders } from "@/domain/admin-order-actions";
import { searchManagerOrders, searchManagerReviews } from "@/domain/admin-search";
import { listNotifications } from "@/domain/notifications";
import { createPublicReview } from "@/domain/reviews";
import { getOrderMoveScope, submitOrder, transitionOrder, updateManagerOrder } from "@/domain/orders";
import { getPublicCatalog } from "@/domain/availability";
import { listPausedHarvests } from "@/domain/availability-resolver";
import { intakeOrderCore } from "@/domain/order-intake";
import { getOrMakeOrderLink } from "@/domain/order-links";
import { archiveHarvestSeason } from "@/domain/seasons";
import { resetEnvForTests } from "@/lib/env";
import type { AdminActionActor } from "@/domain/admin-action-context";

const directory = mkdtempSync(join(tmpdir(), "metsanilo-intake-test-"));
let databaseUrl = "";
let database: Database;
let testNumber = 0;

const defaultActor: AdminActionActor = {
  id: "admin-1",
  role: "ADMIN",
  shopId: "shop-main",
};

const defaultPickupInput = (key: string, date = "2099-08-13") => ({
  shopId: "shop-main",
  locale: "fi" as const,
  productId: "product-berries",
  packageId: "package-5l",
  quantity: 1,
  fulfillmentDate: date,
  fulfillmentMethod: "PICKUP" as const,
  customerName: "Test Customer",
  mobile: "+358401234567",
  email: "test@example.com",
  idempotencyKey: key,
});

beforeEach(async () => {
  testNumber += 1;
  databaseUrl = `file:${join(directory, `test-${testNumber}.db`)}`;
  process.env.TURSO_DATABASE_URL = databaseUrl;
  process.env.SHOP_ID = "shop-main";
  resetEnvForTests();
  const connection = createDatabaseConnection(databaseUrl);
  database = connection.database;
  await migrate(database, { migrationsFolder: join(process.cwd(), "drizzle") });

  await database.insert(shops).values([
    {
      id: "shop-main",
      slug: "main",
      nameFi: "Testikauppa",
      nameEn: "Test shop",
      timezone: "Europe/Helsinki",
      active: true,
      pickupNameFi: "Nouto",
      pickupNameEn: "Pickup",
      pickupAddress: "Main address",
      pickupInstructionsFi: "Ohje",
      pickupInstructionsEn: "Instruction",
      pickupTime: "20:00",
    },
    {
      id: "shop-other",
      slug: "other",
      nameFi: "Toinen",
      nameEn: "Other",
      timezone: "Europe/Helsinki",
      active: true,
      pickupNameFi: "Toinen nouto",
      pickupNameEn: "Other pickup",
      pickupAddress: "Other address",
      pickupInstructionsFi: "Muu",
      pickupInstructionsEn: "Other",
      pickupTime: "20:00",
    },
  ]);

  await database.insert(products).values([
    {
      id: "product-berries",
      shopId: "shop-main",
      code: "mansikka",
      slug: "mansikka",
      nameFi: "Mansikka",
      nameEn: "Strawberry",
      descriptionFi: "Tuore",
      descriptionEn: "Fresh",
      availableFrom: "2099-08-01",
      availableThrough: "2099-08-31",
      active: true,
      showOnHomepage: true,
      showOnReserve: true,
      sortOrder: 1,
    },
  ]);

  await database.insert(packages).values([
    {
      id: "package-5l",
      shopId: "shop-main",
      productId: "product-berries",
      labelFi: "5 litraa",
      labelEn: "5 litres",
      volumeMl: 5000,
      priceCents: 2500,
      active: true,
      sortOrder: 1,
      isDefault: true,
    },
  ]);

  await database.insert(availability).values([
    {
      id: "avail-1",
      shopId: "shop-main",
      productId: "product-berries",
      seasonId: null,
      businessDate: "2099-08-13",
      capacityMl: 10000,
      reservedMl: 0,
      acceptsOrders: true,
      manualSoldOut: false,
      updatedAt: "2026-01-01T00:00:00.000Z",
    },
  ]);
});

describe("the customer's private link (#1220)", () => {
  const send = async (key: string, more: object = {}) => {
    const response = await POST(new Request("http://localhost/api/public/orders", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ ...defaultPickupInput(key), ...more }) }));
    return { status: response.status, data: (await response.json()).data as Record<string, unknown> };
  };
  const KEY = "11111111-1111-4111-8111-111111111111";
  const pageOn = (orderPageVisible = true) => database.update(shops).set({ orderPageVisible });
  beforeEach(() => resetDatabaseForTests());
  afterEach(() => { vi.restoreAllMocks(); resetDatabaseForTests(); });

  describe("[LNK-02] Every new order gets its private link at once, from the web shop and from staff", () => {
    it("comes with the reservation, once, also when it is sent again or twice at the same moment", async () => {
      await pageOn();
      const written = (["log", "info", "warn", "error", "debug"] as const).map((level) => vi.spyOn(console, level).mockImplementation(() => undefined));
      const answers = [...await Promise.all([send(KEY), send(KEY)]), await send(KEY)];
      expect(answers.map(({ status }) => status)).toEqual([201, 201, 201]);
      const [link, ...others] = await database.select().from(orderLinks);
      expect(others).toEqual([]);
      expect(await database.select().from(orders)).toHaveLength(1);
      expect(link).toMatchObject({ shopId: "shop-main", createdBy: "public" });
      expect(new Set(answers.map(({ data }) => data.linkPath))).toEqual(new Set([`/fi/order/${link.token}`]));
      // The secret stands in no log, and in the database only where the link is.
      expect(JSON.stringify(written.flatMap(({ mock }) => mock.calls))).not.toContain(link.token);
      expect(JSON.stringify([await database.select().from(auditEntries), await database.select().from(notifications), await database.select().from(orders)])).not.toContain(link.token);
      expect((await database.select().from(auditEntries)).filter(({ action }) => action === "order.link_created")).toMatchObject([{ actor: "public", entityId: link.orderId }]);
    });

    it("comes with an order that staff make, once, also when it is sent again (#1415)", async () => {
      await pageOn();
      const make = () => createExternalOrder(database, { ...defaultPickupInput("staff-order-1"), source: "PHONE", status: "CONFIRMED", actor: defaultActor });
      const order = await make();
      expect((await make()).id).toBe(order.id);
      const [link, ...others] = await database.select().from(orderLinks);
      expect(others).toEqual([]);
      expect(link).toMatchObject({ shopId: "shop-main", orderId: order.id, createdBy: defaultActor.id });
      expect((await database.select().from(auditEntries)).filter(({ action }) => action === "order.link_created")).toMatchObject([{ actor: defaultActor.id, entityId: order.id }]);
      // Staff get the one that is there.
      const given = await getOrMakeOrderLink(database, { orderId: order.id, askForReview: false, actor: "boss", access: { canUpdate: true, canReadReviews: true } });
      expect(given.link).toMatchObject({ state: "OPEN", path: `/fi/order/${link.token}` });
      expect(await database.select().from(orderLinks)).toEqual([link]);
    });
  });

  it("is not made while the page is off, and not given after staff turned it off", async () => {
    const { data } = await send(KEY);
    expect(data.publicReference).toMatch(/^R-/);
    expect("linkPath" in data).toBe(false);
    expect(await database.select().from(orderLinks)).toEqual([]);

    await pageOn();
    await database.update(availability).set({ capacityMl: 50000 });
    const other = "22222222-2222-4222-8222-222222222222";
    expect((await send(other)).data.linkPath).toMatch(/^\/fi\/order\/[0-9a-f]{32}$/);
    expect((await send("33333333-3333-4333-8333-333333333333", { locale: "en" })).data.linkPath).toMatch(/^\/en\/order\/[0-9a-f]{32}$/);
    await pageOn(false);
    expect("linkPath" in (await send(other)).data).toBe(false);
    await pageOn();
    await database.delete(orderLinks);
    expect("linkPath" in (await send(other)).data).toBe(false);
  });

  it("goes with the reservation when saving fails", async () => {
    await pageOn();
    await database.run(sql`CREATE TRIGGER no_link BEFORE INSERT ON order_links BEGIN SELECT RAISE(ABORT, 'no'); END`);
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    expect((await send(KEY)).status).toBe(500);
    expect(await database.select().from(orders)).toEqual([]);
    expect((await database.query.availability.findFirst())!.reservedMl).toBe(0);
  });

  it("is not made for an order of staff while the page is off, but when they first write to the customer later", async () => {
    const order = await createExternalOrder(database, { ...defaultPickupInput("staff-order-1"), source: "PHONE", status: "NEW", actor: defaultActor });
    expect(await database.select().from(orderLinks)).toEqual([]);
    await pageOn();
    const given = await getOrMakeOrderLink(database, { orderId: order.id, askForReview: false, actor: "boss", access: { canUpdate: true, canReadReviews: true } });
    expect(given.link).toMatchObject({ state: "OPEN", path: expect.stringMatching(/^\/fi\/order\/[0-9a-f]{32}$/) });
  });
});

describe("a size that changed since the page showed it (#1365, #1366)", () => {
  const KEY = "changed-size-key-1";
  const shown = { shownSubtotalCents: 2500, shownVolumeMl: 5000 };
  const change = (values: Partial<typeof packages.$inferInsert>) => database.update(packages).set(values).where(eq(packages.id, "package-5l"));
  const reserve = (more: object = {}) => submitOrder(database, { ...defaultPickupInput(KEY), ...shown, ...more });
  const held = async () => (await database.query.availability.findFirst({ where: eq(availability.id, "avail-1") }))!.reservedMl;

  it.each([
    ["a higher price", { priceCents: 3000 }], ["a lower price", { priceCents: 2000 }], ["fewer litres", { volumeMl: 4000 }], ["more litres", { volumeMl: 6000 }], ["both", { priceCents: 2000, volumeMl: 4000 }],
  ])("makes no order and holds nothing after %s, and one order when it is sent again with the same key", async (_name, values) => {
    await change(values);
    await expect(reserve()).rejects.toMatchObject({ code: "PACKAGE_CHANGED", status: 409 });
    for (const table of [orders, customers, auditEntries, notifications]) expect(await database.select().from(table)).toEqual([]);
    expect(await held()).toBe(0);
    const now = { priceCents: 2500, volumeMl: 5000, ...values };
    expect(await reserve({ shownSubtotalCents: now.priceCents, shownVolumeMl: now.volumeMl })).toMatchObject({ itemSubtotalCents: now.priceCents, volumeMl: now.volumeMl });
    expect([(await database.select().from(orders)).length, await held()]).toEqual([1, now.volumeMl]);
  });

  it("compares the whole order, and only what was sent", async () => {
    await change({ volumeMl: 10_000, priceCents: 4500 });
    await database.update(availability).set({ capacityMl: 100_000 });
    await expect(reserve({ quantity: 2, shownSubtotalCents: 4500, shownVolumeMl: 20_000 })).rejects.toMatchObject({ code: "PACKAGE_CHANGED" });
    await expect(reserve({ quantity: 2, shownSubtotalCents: 9000, shownVolumeMl: 10_000 })).rejects.toMatchObject({ code: "PACKAGE_CHANGED" });
    expect(await reserve({ quantity: 2, shownSubtotalCents: 9000, shownVolumeMl: 20_000 })).toMatchObject({ itemSubtotalCents: 9000 });
    // A page from before the check sends neither.
    expect(await submitOrder(database, defaultPickupInput("older-page-key-1"))).toMatchObject({ itemSubtotalCents: 4500, volumeMl: 10_000 });
  });

  it("gives the saved order to a repeated key, whatever the page shows by then", async () => {
    const first = await reserve();
    await change({ priceCents: 3000, volumeMl: 4000 });
    expect(await reserve()).toEqual(first);
    expect(await reserve({ shownSubtotalCents: 3000, shownVolumeMl: 4000 })).toEqual(first);
    expect([(await database.select().from(orders)).length, await held()]).toEqual([1, 5000]);
  });

  it("names the change first when some litres are left but too few, and then the day", async () => {
    await change({ priceCents: 3000 });
    await database.update(availability).set({ reservedMl: 6000 });
    await expect(reserve()).rejects.toMatchObject({ code: "PACKAGE_CHANGED" });
    await expect(reserve({ shownSubtotalCents: 3000 })).rejects.toMatchObject({ code: "CAPACITY_CHANGED" });
  });

  it("refuses a malformed amount", async () => {
    for (const wrong of [{ shownSubtotalCents: -1 }, { shownSubtotalCents: "2500" }, { shownVolumeMl: 0 }, { shownVolumeMl: 1.5 }]) {
      await expect(reserve(wrong)).rejects.toMatchObject({ code: "VALIDATION_ERROR", fieldErrors: { [Object.keys(wrong)[0]]: expect.any(String) } });
    }
  });

  it("does not stop staff, with the normal or an agreed price", async () => {
    await change({ priceCents: 3000 });
    const staff = { ...defaultPickupInput("staff-key"), actor: defaultActor, source: "PHONE" as const, status: "NEW" as const };
    expect(await createExternalOrder(database, staff)).toMatchObject({ itemSubtotalCents: 3000 });
    expect(await createExternalOrder(database, { ...staff, idempotencyKey: "staff-key-2", agreedItemSubtotalCents: 2500, adjustmentReason: "Promised", canChangeItemPrice: true })).toMatchObject({ itemSubtotalCents: 2500 });
  });
});

describe("one customer, however the number is typed (#1157)", () => {
  it("matches the saved profile and saves the same number on every order", async () => {
    const typed = ["040 123 4567", "40 123 4567", "+358 40 123 4567", "+358 (0)40 123 4567", "00358401234567", "358401234567"];
    await database.update(availability).set({ capacityMl: 100_000 });
    for (const [index, mobile] of typed.entries()) await submitOrder(database, { ...defaultPickupInput(`typed-phone-number-${index}`), email: undefined, mobile });
    expect((await database.select({ mobile: orders.mobile }).from(orders)).map(({ mobile }) => mobile)).toEqual(typed.map(() => "+358401234567"));
    expect((await database.select({ mobile: customers.mobile }).from(customers))).toEqual([{ mobile: "+358401234567" }]);
  });

  it("refuses a number that is too short from every way in, and saves nothing", async () => {
    const refusal = expect.objectContaining({ code: "VALIDATION_ERROR", status: 422, fieldErrors: { mobile: "PHONE_TOO_SHORT" } });
    await submitOrder(database, defaultPickupInput("whole-phone-number-1"));
    const [order] = await database.select().from(orders);
    const [customer] = await database.select().from(customers);
    await expect(submitOrder(database, { ...defaultPickupInput("short-phone-number-1"), mobile: "040 555" })).rejects.toEqual(refusal);
    await expect(updateManagerOrder(database, { orderId: order.id, expectedVersion: order.version, actor: "admin-1", mobile: "040 555" })).rejects.toEqual(refusal);
    await expect(updateCustomer(database, customer.id, { expectedVersion: customer.version, mobile: "040 555" })).rejects.toEqual(refusal);
    expect(await database.select().from(orders)).toEqual([order]);
    expect(await database.select().from(customers)).toEqual([customer]);
  });
});

describe("a shop in Sweden (#1157)", () => {
  beforeEach(async () => {
    await database.update(shops).set({ country: "SE" }).where(eq(shops.id, "shop-main"));
    await database.update(availability).set({ capacityMl: 100_000 });
  });

  it("reads a number without a code as Swedish from every way in, for one customer", async () => {
    await submitOrder(database, { ...defaultPickupInput("swedish-web-order-1"), email: undefined, mobile: "070 123 45 67" });
    await createExternalOrder(database, { ...defaultPickupInput("swedish-staff-order"), email: undefined, mobile: "70 123 45 67", source: "PHONE", status: "NEW", actor: defaultActor });
    await createHistoricalOrder(database, { ...defaultPickupInput("swedish-past-order", "2026-07-01"), email: undefined, mobile: "+46 (0)70 123 45 67", source: "PHONE", completedStatus: "PICKED_UP", completedAt: "2026-07-01T10:00:00.000Z", reason: "Paper record" });
    expect((await database.select({ mobile: orders.mobile }).from(orders)).map(({ mobile }) => mobile)).toEqual(["+46701234567", "+46701234567", "+46701234567"]);
    const [customer, ...others] = await database.select().from(customers);
    expect([customer.mobile, others]).toEqual(["+46701234567", []]);

    const [order] = await database.select().from(orders);
    expect(await updateManagerOrder(database, { orderId: order.id, expectedVersion: order.version, actor: "admin-1", mobile: "070 765 43 21", customerAnswers: [{ answer: "ONCE", field: "mobile", customerId: customer.id, version: customer.version }] })).toMatchObject({ mobile: "+46707654321" });
    expect(await updateCustomer(database, customer.id, { expectedVersion: customer.version, mobile: "070 765 43 21" })).toMatchObject({ mobile: "+46707654321" });
    expect(await createCustomer(database, { name: "Another", mobile: "070 999 88 77" }, "admin-1")).toMatchObject({ mobile: "+46709998877" });
  });

  it("keeps the numbers of Finnish customers, who are still found with their code", async () => {
    await submitOrder(database, { ...defaultPickupInput("finnish-web-order-1"), email: undefined });
    await submitOrder(database, { ...defaultPickupInput("finnish-web-order-2"), email: undefined, mobile: "+358 40 123 4567" });
    expect(await database.select({ mobile: customers.mobile }).from(customers)).toEqual([{ mobile: "+358401234567" }]);
  });

  it("searches with the same rule in every list", async () => {
    await submitOrder(database, { ...defaultPickupInput("swedish-web-order-2"), email: undefined, mobile: "070 123 45 67" });
    const list = { q: "070 123", page: 1, pageSize: 20 } as Parameters<typeof searchManagerOrders>[1];
    const finds = async (q: string) => [
      (await searchManagerOrders(database, { ...list, q })).total,
      ((await getAdminOrders(database, { actor: defaultActor, shop: { id: "shop-main" } }, { list: { ...list, q }, filters: { unpaid: true } })) as { total: number }).total,
      (await listCustomers(database, { search: q })).total,
      (await listNotifications(database, { state: "ALL", query: q }, { actorId: "admin-1", canReadOrders: true })).total,
      (await searchManagerReviews(database, { ...list, q })).total,
    ];
    await createPublicReview(database, { rating: 5, displayName: "Test Customer", originalText: "Very good berries.", publicationAcknowledgement: true, locale: "en", contact: "+46701234567" });
    expect(await finds("070 123")).toEqual([1, 1, 1, 1, 1]);
    expect(await finds("+358 70 123")).toEqual([0, 0, 0, 0, 0]);
  });

  it("knows the customer of a review by a number without a code (#1172)", async () => {
    await submitOrder(database, { ...defaultPickupInput("swedish-web-order-3"), email: undefined, mobile: "070 123 45 67" });
    const [customer] = await database.select().from(customers);
    await createPublicReview(database, { rating: 5, displayName: "Test Customer", originalText: "Very good berries.", publicationAcknowledgement: true, locale: "en", contact: "070 123 45 67" });
    expect(await database.select({ customerId: reviews.customerId }).from(reviews)).toEqual([{ customerId: customer.id }]);
  });
});

describe("the postcode of a delivery (#1172)", () => {
  const delivery = (key: string, postalCode?: string, date?: string) => ({ ...defaultPickupInput(key, date), fulfillmentMethod: "DELIVERY" as const, streetAddress: "Street 1", postalCode });
  const staff = { source: "PHONE", status: "NEW", actor: defaultActor } as const;
  const past = { source: "PHONE", completedStatus: "DELIVERED", completedAt: "2026-07-01T10:00:00.000Z", reason: "Paper record", deliveryFeeCents: 0 } as const;
  const everyWay = (name: string, postalCode?: string) => [
    () => submitOrder(database, delivery(`${name}-web-order-1`, postalCode)),
    () => createExternalOrder(database, { ...delivery(`${name}-staff-order`, postalCode), ...staff }),
    () => createHistoricalOrder(database, { ...delivery(`${name}-past-order-1`, postalCode, "2026-07-01"), ...past }),
  ];
  const refusal = expect.objectContaining({ code: "VALIDATION_ERROR", status: 422, fieldErrors: { postalCode: "INVALID_POSTAL_CODE" } });
  const edit = async (postalCode?: string | null, change = {}) => {
    const [order] = await database.select().from(orders);
    return updateManagerOrder(database, { orderId: order.id, expectedVersion: order.version, actor: "admin-1", postalCode, ...change });
  };
  beforeEach(async () => { await database.update(availability).set({ capacityMl: 100_000 }); });

  it.each([["FI", ["28100", " 28100 "], ["2810", "0155", "SW1A 1AA"]], ["GB", ["0155", "SW1A 1AA", " SW1A 1AA "], ["01", "0155!", "12345678901"]]] as const)("follows the rule of a shop in %s from every way in", async (country, good, bad) => {
    await database.update(shops).set({ country }).where(eq(shops.id, "shop-main"));
    for (const postalCode of bad) for (const create of everyWay("refused", postalCode)) await expect(create(), postalCode).rejects.toEqual(refusal);
    expect(await database.select().from(orders)).toEqual([]);
    for (const [index, postalCode] of good.entries()) for (const create of everyWay(`accepted-${index}`, postalCode)) await create();
    expect((await database.select({ postalCode: orders.postalCode }).from(orders)).map(({ postalCode }) => postalCode)).toEqual(good.flatMap((postalCode) => Array(3).fill(postalCode.trim())));
    for (const postalCode of bad) await expect(edit(postalCode), postalCode).rejects.toEqual(refusal);
    expect(await edit(good[0])).toMatchObject({ postalCode: good[0] });
  });

  it("may be left out", async () => {
    for (const create of everyWay("without")) await create();
    expect((await database.select({ postalCode: orders.postalCode }).from(orders)).map(({ postalCode }) => postalCode)).toEqual([null, null, null]);
  });

  it("does not stop a change of an older order when it stays as it is", async () => {
    await submitOrder(database, delivery("order-before-the-move", "28100"));
    await database.update(orders).set({ postalCode: "SW1A 1AA" });
    expect(await edit("SW1A 1AA", { customerName: "Test C." })).toMatchObject({ customerName: "Test C.", postalCode: "SW1A 1AA" });
    expect(await edit(undefined, { city: "Pori" })).toMatchObject({ city: "Pori", postalCode: "SW1A 1AA" });
    await expect(edit("SW1A 1AB")).rejects.toEqual(refusal);
    expect(await edit(null)).toMatchObject({ postalCode: null });
  });

  it("gives the same answer to a repeated request after the shop has moved", async () => {
    await database.update(shops).set({ country: "GB" }).where(eq(shops.id, "shop-main"));
    const answers = async () => { const all = []; for (const create of everyWay("repeated", "SW1A 1AA")) all.push(await create()); return all; };
    const first = await answers();
    await database.update(shops).set({ country: "FI" }).where(eq(shops.id, "shop-main"));
    expect(await answers()).toEqual(first);
    expect(await database.select().from(orders)).toHaveLength(3);
  });
});

describe("the address of a pickup and of a delivery (#741)", () => {
  const address = { streetAddress: "Street 1", postalCode: "28100", city: "Ulvila" };
  const past = (key: string, method: "PICKUP" | "DELIVERY", where = {}) => createHistoricalOrder(database, {
    ...defaultPickupInput(key, "2026-07-01"), fulfillmentMethod: method, source: "PHONE", completedStatus: method === "PICKUP" ? "PICKED_UP" : "DELIVERED",
    completedAt: "2026-07-01T10:00:00.000Z", reason: "Paper record", deliveryFeeCents: 0, ...where,
  });
  const none = { streetAddress: null, postalCode: null, city: null };

  it("saves none on a past pickup, also when a request sends one", async () => {
    expect(await past("past-pickup-with-address", "PICKUP", address)).toMatchObject(none);
    expect(await past("past-pickup-without-one", "PICKUP")).toMatchObject(none);
  });

  it("keeps what staff wrote on a past delivery, and adds nothing", async () => {
    expect(await past("past-delivery-with-address", "DELIVERY", address)).toMatchObject(address);
    expect(await past("past-delivery-without-one", "DELIVERY")).toMatchObject(none);
  });

  it("adds none when a pickup is edited", async () => {
    await submitOrder(database, defaultPickupInput("edited-pickup-order"));
    const [order] = await database.select().from(orders);
    expect(await updateManagerOrder(database, { orderId: order.id, expectedVersion: order.version, actor: "admin-1", mobile: "040 555 1234", customerAnswers: [{ answer: "ONCE", field: "mobile", customerId: order.customerId!, version: 1 }] })).toMatchObject({ ...none, mobile: "+358405551234" });
  });
});

describe("a wrong number that was saved before the rule (#1157)", () => {
  it("does not stop a staff order for that customer with the right one, or a change of another detail", async () => {
    await submitOrder(database, defaultPickupInput("customer-of-old-number"));
    await database.update(customers).set({ mobile: "+35840555" });
    const [customer] = await database.select().from(customers);
    const order = await createExternalOrder(database, { ...defaultPickupInput("order-with-right-number"), email: undefined, mobile: "040 555 1234", customerId: customer.id, source: "PHONE", status: "NEW", actor: defaultActor, allowCustomerProfileWrite: true, customerAnswers: [{ answer: "ONCE", field: "mobile", customerId: customer.id, version: customer.version }] });
    expect(order.mobile).toBe("+358405551234");
    const changed = await updateCustomer(database, customer.id, { expectedVersion: customer.version, city: "Pori" });
    expect(changed).toMatchObject({ city: "Pori", mobile: "+35840555" });
  });
});

describe("order intake transaction core & policies", () => {
  it("rejects mismatched shopId or actor/shop mismatch with FORBIDDEN without performing writes", async () => {
    await expect(
      intakeOrderCore(database, {
        ...defaultPickupInput("shop-mismatch"),
        channel: "PUBLIC",
        shopId: "shop-other",
      }),
    ).rejects.toMatchObject({ code: "FORBIDDEN", status: 403 });

    await expect(
      createExternalOrder(database, {
        ...defaultPickupInput("actor-mismatch"),
        shopId: "shop-main",
        actor: { id: "admin-2", role: "ADMIN", shopId: "shop-other" },
        source: "PHONE",
        status: "NEW",
      }),
    ).rejects.toMatchObject({ code: "FORBIDDEN", status: 403 });

    expect(await database.select().from(orders)).toHaveLength(0);
    expect(await database.select().from(customers)).toHaveLength(0);
    expect(await database.select().from(auditEntries)).toHaveLength(0);
  });

  it("enforces the idempotency key length per channel: public 16-64, staff external 1-64", async () => {
    const lengthError = (min: number) => ({
      code: "VALIDATION_ERROR", status: 422,
      message: `Idempotency key must be between ${min} and 64 characters`,
      fieldErrors: { idempotencyKey: "INVALID_IDEMPOTENCY_KEY" },
    });
    const external = (key: string) => createExternalOrder(database, {
      ...defaultPickupInput(key), actor: defaultActor, source: "PHONE", status: "NEW",
    });

    for (const length of [15, 65]) {
      await expect(intakeOrderCore(database, { ...defaultPickupInput("p".repeat(length)), channel: "PUBLIC" }))
        .rejects.toMatchObject(lengthError(16));
    }
    await expect(external("e".repeat(65))).rejects.toMatchObject(lengthError(1));
    expect(await database.select().from(orders)).toHaveLength(0);

    await database.update(availability).set({ capacityMl: 20000 }).where(eq(availability.id, "avail-1"));
    await intakeOrderCore(database, { ...defaultPickupInput("p".repeat(16)), channel: "PUBLIC" });
    await intakeOrderCore(database, { ...defaultPickupInput("q".repeat(64)), channel: "PUBLIC" });
    await external("e");
    await external("f".repeat(64));
    expect((await database.select({ key: orders.idempotencyKey }).from(orders)).map((row) => row.key.length).sort((a, b) => a - b))
      .toEqual([1, 16, 64, 64]);
  });

  it("replays existing external order with same idempotency key and normalized payload with 0 side effects", async () => {
    const input = {
      ...defaultPickupInput("idem-replay-1"),
      shopId: "shop-main",
      actor: defaultActor,
      source: "PHONE" as const,
      status: "NEW" as const,
    };

    const first = await createExternalOrder(database, input);
    const auditsBefore = await database.select().from(auditEntries);
    const notifsBefore = await database.select().from(notifications);
    const outboxBefore = await database.select().from(outboxJobs);
    const availBefore = (await database.query.availability.findFirst({ where: eq(availability.id, "avail-1") }))!;

    const second = await createExternalOrder(database, input);
    expect(second.id).toBe(first.id);
    expect(second.publicReference).toBe(first.publicReference);

    const auditsAfter = await database.select().from(auditEntries);
    const notifsAfter = await database.select().from(notifications);
    const outboxAfter = await database.select().from(outboxJobs);
    const availAfter = (await database.query.availability.findFirst({ where: eq(availability.id, "avail-1") }))!;

    expect(auditsAfter).toHaveLength(auditsBefore.length);
    expect(notifsAfter).toHaveLength(notifsBefore.length);
    expect(outboxAfter).toHaveLength(outboxBefore.length);
    expect(availAfter.reservedMl).toBe(availBefore.reservedMl);
  });

  it("rejects same idempotency key with materially different payload with IDEMPOTENCY_CONFLICT", async () => {
    await createExternalOrder(database, {
      ...defaultPickupInput("idem-conflict-1"),
      shopId: "shop-main",
      actor: defaultActor,
      source: "PHONE",
      status: "NEW",
    });

    await expect(
      createExternalOrder(database, {
        ...defaultPickupInput("idem-conflict-1"),
        customerName: "Different Name",
        shopId: "shop-main",
        actor: defaultActor,
        source: "PHONE",
        status: "NEW",
      }),
    ).rejects.toMatchObject({ code: "IDEMPOTENCY_CONFLICT", status: 409 });
  });

  it("resolves concurrent requests with the same idempotency key as one order and one replay", async () => {
    const input = {
      ...defaultPickupInput("idem-concurrent-1"),
      shopId: "shop-main",
      actor: defaultActor,
      source: "PHONE" as const,
      status: "NEW" as const,
    };
    const results = await Promise.allSettled([
      createExternalOrder(database, input),
      createExternalOrder(database, input),
    ]);
    const successes = results.filter(
      (result): result is PromiseFulfilledResult<Awaited<ReturnType<typeof createExternalOrder>>> => result.status === "fulfilled",
    );
    const failures = results.filter((result) => result.status === "rejected");
    expect(successes).toHaveLength(2);
    expect(failures).toHaveLength(0);
    expect(successes[0].value.id).toBe(successes[1].value.id);
    expect(await database.select().from(orders)).toHaveLength(1);
    expect((await database.query.availability.findFirst({ where: eq(availability.id, "avail-1") }))!.reservedMl).toBe(5000);
  });

  it("auto-provisions one availability row when concurrent override orders target a missing date", async () => {
    await database.delete(availability).where(eq(availability.id, "avail-1"));
    const input = (key: string) => ({
      ...defaultPickupInput(key, "2099-08-20"),
      shopId: "shop-main",
      actor: defaultActor,
      source: "PHONE" as const,
      status: "NEW" as const,
      allowDateOverride: true,
    });
    const results = await Promise.allSettled([
      createExternalOrder(database, input("auto-provision-1")),
      createExternalOrder(database, input("auto-provision-2")),
    ]);
    const successfulOrders = results.filter((result) => result.status === "fulfilled");
    expect(successfulOrders.length).toBeGreaterThanOrEqual(1);
    expect(successfulOrders.length).toBeLessThanOrEqual(2);
    const rows = await database.select().from(availability).where(eq(availability.businessDate, "2099-08-20"));
    expect(rows).toHaveLength(1);
    expect(rows[0].reservedMl).toBe(successfulOrders.length * 5000);
  });

  it("allows two otherwise identical legitimate orders with different idempotency keys", async () => {
    const first = await createExternalOrder(database, {
      ...defaultPickupInput("order-key-1"),
      shopId: "shop-main",
      actor: defaultActor,
      source: "PHONE",
      status: "CONFIRMED",
    });

    const second = await createExternalOrder(database, {
      ...defaultPickupInput("order-key-2"),
      shopId: "shop-main",
      actor: defaultActor,
      source: "PHONE",
      status: "CONFIRMED",
    });

    expect(first.id).not.toBe(second.id);
    expect(first.publicReference).not.toBe(second.publicReference);
    const avail = (await database.query.availability.findFirst({ where: eq(availability.id, "avail-1") }))!;
    expect(avail.reservedMl).toBe(10000);
  });

  it("rolls back all state changes deterministically when a failure occurs after capacity reservation", async () => {
    const ordersBefore = await database.select().from(orders);
    const customersBefore = await database.select().from(customers);
    const auditsBefore = await database.select().from(auditEntries);
    const outboxBefore = await database.select().from(outboxJobs);
    const notifsBefore = await database.select().from(notifications);
    const availBefore = (await database.query.availability.findFirst({ where: eq(availability.id, "avail-1") }))!;

    await expect(
      intakeOrderCore(
        database,
        {
          ...defaultPickupInput("rollback-seam"),
          channel: "EXTERNAL",
          shopId: "shop-main",
          actor: defaultActor,
          source: "PHONE",
          status: "NEW",
        },
        {
          afterReservation: async () => {
            throw new Error("Controlled test fault after reservation");
          },
        },
      ),
    ).rejects.toThrow("Controlled test fault after reservation");

    const ordersAfter = await database.select().from(orders);
    const customersAfter = await database.select().from(customers);
    const auditsAfter = await database.select().from(auditEntries);
    const outboxAfter = await database.select().from(outboxJobs);
    const notifsAfter = await database.select().from(notifications);
    const availAfter = (await database.query.availability.findFirst({ where: eq(availability.id, "avail-1") }))!;

    expect(ordersAfter).toHaveLength(ordersBefore.length);
    expect(customersAfter).toHaveLength(customersBefore.length);
    expect(auditsAfter).toHaveLength(auditsBefore.length);
    expect(outboxAfter).toHaveLength(outboxBefore.length);
    expect(notifsAfter).toHaveLength(notifsBefore.length);
    expect(availAfter.reservedMl).toBe(availBefore.reservedMl);
  });

  it("enforces capacity limit even when date override is enabled", async () => {
    await database
      .update(availability)
      .set({ capacityMl: 5000, reservedMl: 5000 })
      .where(eq(availability.id, "avail-1"));

    await expect(
      createExternalOrder(database, {
        ...defaultPickupInput("override-full-date"),
        shopId: "shop-main",
        actor: defaultActor,
        source: "PHONE",
        status: "NEW",
        allowDateOverride: true,
      }),
    ).rejects.toMatchObject({ code: "CAPACITY_CHANGED", status: 409 });
  });

  it("allows only one success under concurrent race for the last capacity slot", async () => {
    // Availability has 10000 capacity; reserve 5000 so only 5000 is left (1 slot)
    await database
      .update(availability)
      .set({ capacityMl: 10000, reservedMl: 5000 })
      .where(eq(availability.id, "avail-1"));

    const input1 = {
      ...defaultPickupInput("race-order-1"),
      shopId: "shop-main",
      actor: defaultActor,
      source: "PHONE" as const,
      status: "NEW" as const,
    };
    const input2 = {
      ...defaultPickupInput("race-order-2"),
      shopId: "shop-main",
      actor: defaultActor,
      source: "PHONE" as const,
      status: "NEW" as const,
    };

    const results = await Promise.allSettled([
      createExternalOrder(database, input1),
      createExternalOrder(database, input2),
    ]);

    const successes = results.filter((r) => r.status === "fulfilled");
    const rejections = results.filter((r) => r.status === "rejected");

    expect(successes).toHaveLength(1);
    expect(rejections).toHaveLength(1);
    const avail = (await database.query.availability.findFirst({ where: eq(availability.id, "avail-1") }))!;
    expect(avail.reservedMl).toBe(10000);
  });

  it("names the person who entered the order by ID in every audit entry", async () => {
    const order = await createExternalOrder(database, {
      ...defaultPickupInput("actor-id-test"),
      shopId: "shop-main",
      actor: { id: "user-99", role: "MANAGER", shopId: "shop-main" },
      source: "PHONE",
      status: "CONFIRMED",
      allowDateOverride: true,
    });

    const entries = await database.select().from(auditEntries).where(eq(auditEntries.entityId, order.id));
    expect(entries.map((entry) => entry.actor)).toEqual(["user-99", "user-99"]);
  });

  it("creates a NEW_ORDER notification without an outbox job for external NEW orders, but NOT for external CONFIRMED orders", async () => {
    const newOrder = await createExternalOrder(database, {
      ...defaultPickupInput("external-new-notif"),
      shopId: "shop-main",
      actor: defaultActor,
      source: "PHONE",
      status: "NEW",
      allowDateOverride: true,
    });

    const newNotifs = await database.select().from(notifications).where(eq(notifications.orderId, newOrder.id));
    const newOutbox = await database.select().from(outboxJobs).where(eq(outboxJobs.eventKey, `order:${newOrder.id}:new:v1`));
    expect(newNotifs).toHaveLength(1);
    // In-app notifications are written directly; nothing consumes outbox jobs (#445).
    expect(newOutbox).toHaveLength(0);

    const confirmedOrder = await createExternalOrder(database, {
      ...defaultPickupInput("external-confirmed-notif"),
      shopId: "shop-main",
      actor: defaultActor,
      source: "PHONE",
      status: "CONFIRMED",
      allowDateOverride: true,
    });

    const confirmedNotifs = await database.select().from(notifications).where(eq(notifications.orderId, confirmedOrder.id));
    const confirmedOutbox = await database.select().from(outboxJobs).where(eq(outboxJobs.eventKey, `order:${confirmedOrder.id}:new:v1`));
    expect(confirmedNotifs).toHaveLength(0);
    expect(confirmedOutbox).toHaveLength(0);
  });

  it("enforces pickup and delivery pricing rules matching frozen matrix", async () => {
    const pickupOrder = await createExternalOrder(database, {
      ...defaultPickupInput("pricing-pickup", "2099-08-13"),
      shopId: "shop-main",
      actor: defaultActor,
      source: "PHONE",
      status: "CONFIRMED",
      allowDateOverride: true,
    });
    expect(pickupOrder.deliveryFeeCents).toBe(0);
    expect(pickupOrder.finalTotalCents).toBe(2500);

    const deliveryWithFee = await createExternalOrder(database, {
      ...defaultPickupInput("pricing-delivery-fee", "2099-08-14"),
      fulfillmentMethod: "DELIVERY",
      streetAddress: "Katu 1",
      postalCode: "00100",
      city: "Helsinki",
      deliveryFeeCents: 600,
      shopId: "shop-main",
      actor: defaultActor,
      source: "PHONE",
      status: "CONFIRMED",
      allowDateOverride: true,
    });
    expect(deliveryWithFee.deliveryFeeCents).toBe(600);
    expect(deliveryWithFee.finalTotalCents).toBe(3100);

    const deliveryPendingFee = await createExternalOrder(database, {
      ...defaultPickupInput("pricing-delivery-pending", "2099-08-15"),
      fulfillmentMethod: "DELIVERY",
      streetAddress: "Katu 1",
      postalCode: "00100",
      city: "Helsinki",
      deliveryFeeCents: null,
      shopId: "shop-main",
      actor: defaultActor,
      source: "PHONE",
      status: "CONFIRMED",
      allowDateOverride: true,
    });
    expect(deliveryPendingFee.deliveryFeeCents).toBeNull();
    expect(deliveryPendingFee.finalTotalCents).toBeNull();
    expect(deliveryPendingFee.contactedBy).toBe(defaultActor.id);
    expect(deliveryPendingFee.contactChannel).toBe("PHONE");
  });

  it("rejects checkout for a date with overlapping harvest seasons like the public catalog", async () => {
    const now = new Date().toISOString();
    await database.insert(harvestSeasons).values([
      {
        id: "overlap-checkout-one",
        shopId: "shop-main",
        productId: "product-berries",
        nameFi: "Kesä 1",
        nameEn: "Summer 1",
        startDate: "2099-08-01",
        endDate: "2099-08-31",
        status: "UPCOMING",
        targetVolumeMl: 10000,
        notes: null,
        createdAt: now,
        updatedAt: now,
      },
      {
        id: "overlap-checkout-two",
        shopId: "shop-main",
        productId: "product-berries",
        nameFi: "Kesä 2",
        nameEn: "Summer 2",
        startDate: "2099-08-01",
        endDate: "2099-08-31",
        status: "ACTIVE",
        targetVolumeMl: 10000,
        notes: null,
        createdAt: now,
        updatedAt: now,
      },
    ]);
    await database.insert(availability).values({
      id: "overlap-checkout-row",
      shopId: "shop-main",
      productId: "product-berries",
      seasonId: "overlap-checkout-two",
      businessDate: "2099-08-13",
      capacityMl: 10000,
      reservedMl: 0,
      acceptsOrders: true,
      manualSoldOut: false,
      version: 1,
      updatedAt: now,
    });

    await expect(
      submitOrder(database, {
        locale: "fi",
        productId: "product-berries",
        packageId: "package-5l",
        quantity: 1,
        fulfillmentDate: "2099-08-13",
        fulfillmentMethod: "PICKUP",
        customerName: "Ambiguous Date",
        mobile: "+358401234567",
        email: "ambiguous@example.com",
        idempotencyKey: "overlapping-season-order",
      }),
    ).rejects.toMatchObject({ code: "SEASON_MISMATCH", status: 409 });
    expect(await database.select().from(orders)).toHaveLength(0);
    const seasonalRow = await database.query.availability.findFirst({ where: eq(availability.id, "overlap-checkout-row") });
    expect(seasonalRow?.reservedMl).toBe(0);
  });

  it("submits public order with exact backward-compatible receipt shape", async () => {
    const receipt = await submitOrder(database, {
      locale: "fi",
      productId: "product-berries",
      packageId: "package-5l",
      quantity: 1,
      fulfillmentDate: "2099-08-13",
      fulfillmentMethod: "PICKUP",
      customerName: "Public User",
      mobile: "+358401234567",
      email: "public@example.com",
      idempotencyKey: "public-order-receipt",
    });

    expect(receipt).toMatchObject({
      locale: "fi",
      productName: "Mansikka",
      packageLabel: "5 litraa",
      volumeMl: 5000,
      itemSubtotalCents: 2500,
      deliveryFeeCents: 0,
      finalTotalCents: 2500,
      fulfillmentDate: "2099-08-13",
      fulfillmentMethod: "PICKUP",
      status: "NEW",
    });
    expect(receipt.pickup).toBeDefined();
    expect(receipt.pickup?.name).toBe("Nouto");
  });

  it("preserves createHistoricalOrder behavior with 0 capacity deductions", async () => {
    const availBefore = (await database.query.availability.findFirst({ where: eq(availability.id, "avail-1") }))!;
    const historical = await createHistoricalOrder(database, {
      idempotencyKey: crypto.randomUUID(),
      productId: "product-berries",
      packageId: "package-5l",
      quantity: 1,
      fulfillmentDate: "2026-08-13",
      fulfillmentMethod: "PICKUP",
      customerName: "Historical Customer",
      mobile: "+358401234567",
      completedStatus: "PICKED_UP",
      completedAt: "2026-08-13T12:00:00.000Z",
      source: "OTHER",
      reason: "Paper record intake",
      paymentAmountCents: 2500,
    });

    expect(historical.historicalEntry).toBe(true);
    const availAfter = (await database.query.availability.findFirst({ where: eq(availability.id, "avail-1") }))!;
    expect(availAfter.reservedMl).toBe(availBefore.reservedMl);
  });
});

it("queues conflicting public identifiers without creating or changing a customer", async () => {
  const submitted = defaultPickupInput("identity-conflict");
  const now = new Date().toISOString();
  await database.insert(customers).values([
    { id: "phone-owner", shopId: submitted.shopId, name: "Phone owner", mobile: submitted.mobile, createdAt: now, updatedAt: now },
    { id: "email-owner", shopId: submitted.shopId, name: "Email owner", email: submitted.email, createdAt: now, updatedAt: now },
  ]);
  const input = { ...submitted, channel: "PUBLIC" as const, marketingConsent: true };
  const result = await intakeOrderCore(database, input);
  expect(result.order).toMatchObject({ customerId: null, mobile: submitted.mobile, email: submitted.email });
  expect(result.receipt).not.toHaveProperty("customerId");
  expect(await intakeOrderCore(database, input)).toEqual(result);
  expect(await database.select().from(customers)).toHaveLength(2);
  const [review] = await database.select().from(orderCustomerIdentityReviews);
  expect(review).toMatchObject({ status: "PENDING", orderId: result.order.id });
  expect(JSON.parse(review.candidateIdsJson)).toEqual(["email-owner", "phone-owner"]);

  await resolveOrderCustomerIdentity(database, { actor: defaultActor, shop: { id: submitted.shopId } }, {
    orderId: result.order.id, expectedVersion: result.order.version, answer: { answer: "CUSTOMER", customerId: "phone-owner", version: 1 },
  });
  const [linked] = await database.select().from(orders);
  expect(linked).toMatchObject({ customerId: "phone-owner", customerName: submitted.customerName, email: submitted.email });
  expect((await database.select().from(orderCustomerIdentityReviews))[0].status).toBe("RESOLVED");
});

it("returns committed defaults and consent, and rejects stale consent changes", async () => {
  const { order } = await intakeOrderCore(database, { ...defaultPickupInput("profile-round-trip"), channel: "PUBLIC" });
  const customerId = order.customerId!;
  const initial = await database.query.customers.findFirst({ where: eq(customers.id, customerId) });
  const edited = await updateCustomer(database, customerId, {
    streetAddress: "Example 1", postalCode: "28100", city: "Pori", preferredFulfillmentMethod: "DELIVERY",
    preferredLanguage: "en", marketingConsent: true, expectedVersion: initial!.version, expectedConsentVersion: initial!.consentVersion,
  });
  expect(edited).toMatchObject({ streetAddress: "Example 1", postalCode: "28100", city: "Pori", preferredFulfillmentMethod: "DELIVERY", preferredLanguage: "en", marketingConsent: true });
  const unchanged = await updateCustomer(database, customerId, { expectedVersion: edited.version, marketingConsent: true, expectedConsentVersion: edited.consentVersion });
  expect(unchanged.consentVersion).toBe(edited.consentVersion);
  expect(unchanged.marketingConsentAt).toBe(edited.marketingConsentAt);
  await expect(updateCustomer(database, customerId, {
    expectedVersion: unchanged.version, marketingConsent: false, expectedConsentVersion: initial!.consentVersion,
  })).rejects.toMatchObject({ code: "STALE_CONSENT" });
  const cleared = await updateCustomer(database, customerId, { streetAddress: null, expectedVersion: unchanged.version });
  expect(cleared.streetAddress).toBeNull();
  expect(cleared.city).toBe("Pori");
  expect(await database.query.orders.findFirst({ where: eq(orders.id, order.id) })).toEqual(order);
});

it("keeps an unclear website order pending, and asks staff before their new or past order is saved (#1176)", async () => {
  const submitted = defaultPickupInput("website-conflict");
  const now = new Date().toISOString();
  await database.insert(customers).values([
    { id: "phone-owner", shopId: submitted.shopId, name: "Phone owner", mobile: submitted.mobile, createdAt: now, updatedAt: now },
    { id: "email-owner", shopId: submitted.shopId, name: "Email owner", email: submitted.email, createdAt: now, updatedAt: now },
  ]);
  const { order: pending } = await intakeOrderCore(database, { ...submitted, channel: "PUBLIC" });
  expect(pending.customerId).toBeNull();
  expect(await database.select().from(orderCustomerIdentityReviews)).toHaveLength(1);
  for (const status of ["NEW", "CONFIRMED"] as const) {
    await expect(createExternalOrder(database, { ...submitted, idempotencyKey: `staff-conflict-${status}`, actor: defaultActor, source: "PHONE", status })).rejects.toMatchObject({ code: "CUSTOMER_QUESTION_OPEN" });
  }
  await expect(createHistoricalOrder(database, {
    ...submitted, idempotencyKey: crypto.randomUUID(), fulfillmentDate: "2026-08-13", source: "PHONE", completedStatus: "PICKED_UP", completedAt: now, reason: "Historical record",
  })).rejects.toMatchObject({ code: "CUSTOMER_QUESTION_OPEN" });
  expect(await database.select().from(orders)).toHaveLength(1);
  expect(await database.select().from(customers)).toHaveLength(2);
  const { getAdminOrderQuickViewCounts, getAdminOrders } = await import("@/domain/admin-order-actions");
  const { transitionOrder } = await import("@/domain/orders");
  const context = { actor: defaultActor, shop: { id: submitted.shopId } };
  expect(await getAdminOrderQuickViewCounts(database, context)).toMatchObject({ IDENTITY_REVIEW: 1, TRIAGE: 1 });
  expect(await getAdminOrders(database, context, {
    list: { pageSize: 10, page: 1, offset: 0, q: "" }, filters: { identityReview: true, archived: false },
  })).toMatchObject({ items: [{ id: pending.id, pendingIdentityReview: true }] });
  await expect(resolveOrderCustomerIdentity(database, context, {
    orderId: pending.id, expectedVersion: pending.version + 1, answer: { answer: "CUSTOMER", customerId: "phone-owner", version: 1 },
  })).rejects.toMatchObject({ code: "STALE_VERSION" });
  await transitionOrder(database, { actor: "test-actor", orderId: pending.id, expectedVersion: pending.version, status: "CANCELLED", reason: "Unresolved customer identity" });
  expect((await database.query.availability.findFirst({ where: eq(availability.id, "avail-1") }))?.reservedMl).toBe(0);
  expect(await getAdminOrderQuickViewCounts(database, context)).toMatchObject({ IDENTITY_REVIEW: 0 });

});

it("rolls back a consent and address edit when its audit cannot be saved", async () => {
  const { order } = await intakeOrderCore(database, { ...defaultPickupInput("audit-failure-rollback"), channel: "PUBLIC" });
  const customerId = order.customerId!;
  const before = await database.query.customers.findFirst({ where: eq(customers.id, customerId) });
  await database.run(sql`CREATE TRIGGER reject_consent_audit BEFORE INSERT ON audit_entries
    WHEN NEW.action = 'customer.marketing_consent_updated' BEGIN SELECT RAISE(ABORT, 'audit unavailable'); END`);
  await expect(updateCustomer(database, customerId, {
    streetAddress: "Example 1", expectedVersion: before!.version, marketingConsent: true, expectedConsentVersion: before!.consentVersion,
  })).rejects.toThrow();
  expect(await database.query.customers.findFirst({ where: eq(customers.id, customerId) })).toEqual(before);
});

it("links simultaneous public submissions with different idempotency keys to one profile", async () => {
  const { shopId, ...input } = defaultPickupInput("simultaneous-order-a");
  expect(shopId).toBe("shop-main");
  const submissions = [input, { ...input, idempotencyKey: "simultaneous-order-b" }];
  const results = await Promise.allSettled(submissions.map((submission) => submitOrder(database, submission)));
  expect(results.some((result) => result.status === "fulfilled")).toBe(true);
  for (const [index, result] of results.entries()) {
    if (result.status === "rejected") {
      expect(result.reason).toMatchObject({ code: "CAPACITY_CHANGED" });
      await submitOrder(database, submissions[index]);
    }
  }
  const customerRows = await database.select().from(customers);
  const orderRows = await database.select().from(orders);
  expect(customerRows).toHaveLength(1);
  expect(orderRows).toHaveLength(2);
  expect(orderRows.every((order) => order.customerId === customerRows[0].id)).toBe(true);
});

it("does not grant consent or fill defaults for a matched anonymous checkout", async () => {
  const submitted = { ...defaultPickupInput("matched-public-checkout"), customerName: "Saved customer" };
  const now = new Date().toISOString();
  await database.insert(customers).values({
    id: "public-match", shopId: submitted.shopId, name: "Saved customer", mobile: submitted.mobile,
    createdAt: now, updatedAt: now,
  });
  const order = await intakeOrderCore(database, { ...submitted, channel: "PUBLIC", marketingConsent: true });
  expect(order.order.customerId).toBe("public-match");
  expect(await database.query.customers.findFirst({ where: eq(customers.id, "public-match") })).toMatchObject({
    email: null, preferredLanguage: null, preferredFulfillmentMethod: null,
    marketingConsent: false, consentVersion: 1,
  });
});

it("does not combine a partial saved address with an order-specific address", async () => {
  const { resolveCustomerIdentity } = await import("@/domain/customer-identity");
  const now = new Date().toISOString();
  await database.insert(customers).values({
    id: "partial-address", shopId: "shop-main", name: "Saved customer", mobile: "+358401234567",
    city: "Pori", createdAt: now, updatedAt: now,
  });
  const input = {
    shopId: "shop-main", name: "Saved customer", mobile: "+358401234567",
    profile: { streetAddress: "Order Street 1", postalCode: "28400", city: "Ulvila" },
  };
  await database.transaction((tx) => resolveCustomerIdentity(tx, input));
  expect(await database.query.customers.findFirst({ where: eq(customers.id, "partial-address") })).toMatchObject({
    streetAddress: null, postalCode: null, city: "Pori",
  });
  await database.transaction((tx) => resolveCustomerIdentity(tx, { ...input, profileSaveIntent: "SAVE", expectedVersion: 1 }));
  expect(await database.query.customers.findFirst({ where: eq(customers.id, "partial-address") })).toMatchObject(input.profile);
});

it("links staff and historical orders without changing the existing profile unless staff can write it", async () => {
  const submitted = { ...defaultPickupInput("staff-profile-read-only"), customerName: "Saved customer" };
  const now = new Date().toISOString();
  await database.insert(customers).values({
    id: "profile-read-only", shopId: submitted.shopId, name: "Saved customer", mobile: submitted.mobile,
    createdAt: now, updatedAt: now,
  });
  const original = await database.query.customers.findFirst({ where: eq(customers.id, "profile-read-only") });
  const staffOrder = await createExternalOrder(database, { ...submitted, actor: defaultActor, source: "PHONE", status: "NEW" });
  expect(staffOrder).toMatchObject({ customerId: original!.id, email: submitted.email });
  const historical = await createHistoricalOrder(database, {
    ...submitted, idempotencyKey: crypto.randomUUID(), fulfillmentDate: "2026-08-13", source: "PHONE", completedStatus: "PICKED_UP", completedAt: now, reason: "Historical record",
  });
  expect(historical).toMatchObject({ customerId: original!.id, email: submitted.email });
  expect(await database.query.customers.findFirst({ where: eq(customers.id, original!.id) })).toEqual(original);

  await createExternalOrder(database, {
    ...submitted, idempotencyKey: "staff-profile-enrichment", actor: defaultActor, source: "PHONE",
    status: "NEW", allowCustomerProfileWrite: true,
  });
  expect(await database.query.customers.findFirst({ where: eq(customers.id, original!.id) })).toMatchObject({ email: submitted.email });
});

it("rejects a partial explicit replacement of the saved address", async () => {
  const { resolveCustomerIdentity } = await import("@/domain/customer-identity");
  const now = new Date().toISOString();
  await database.insert(customers).values({
    id: "complete-address", shopId: "shop-main", name: "Saved customer", mobile: "+358401234567",
    streetAddress: "Old Street 1", postalCode: "28100", city: "Pori", createdAt: now, updatedAt: now,
  });
  await expect(database.transaction((tx) => resolveCustomerIdentity(tx, {
    shopId: "shop-main", name: "Saved customer", mobile: "+358401234567",
    profile: { streetAddress: "New Street 2", city: "Ulvila" }, profileSaveIntent: "SAVE", expectedVersion: 1,
  }))).rejects.toMatchObject({ code: "VALIDATION_ERROR" });
  expect(await database.query.customers.findFirst({ where: eq(customers.id, "complete-address") })).toMatchObject({
    streetAddress: "Old Street 1", postalCode: "28100", city: "Pori", version: 1,
  });
});

it("keeps a shared weak Facebook name out of unique claims and strong identity matching", async () => {
  const { createCustomer } = await import("@/domain/customers");
  const sharedName = "Shared Facebook Name";
  const first = await createCustomer(database, { name: "First customer", mobile: "+358401234567", facebookProfile: sharedName });
  const second = await createCustomer(database, { name: "Second customer", mobile: "+358401234568", facebookProfile: sharedName });
  const result = await intakeOrderCore(database, {
    ...defaultPickupInput("shared-facebook-name"), channel: "PUBLIC", customerName: "Second customer", mobile: second.mobile!, facebookProfile: sharedName,
  });
  expect(result.order.customerId).toBe(second.id);
  expect(first.id).not.toBe(second.id);
  expect(await database.select().from(customerIdentityKeys).where(eq(customerIdentityKeys.identifierType, "FACEBOOK"))).toEqual([]);
});

// Nobody can choose the erased profile for an order either.
it("[PRIV-06] An erased customer who orders again is a new customer", async () => {
  const submitted = defaultPickupInput("anonymized-customer-selection");
  const original = await intakeOrderCore(database, { ...submitted, channel: "PUBLIC" });
  const customerId = original.order.customerId!;
  await database.update(orders).set({ status: "CANCELLED" }).where(eq(orders.id, original.order.id));
  await database.update(customers).set({ notes: "Comes by bike" }).where(eq(customers.id, customerId));
  await anonymizeCustomer(database, customerId, "privacy-operator");
  await expect(createExternalOrder(database, {
    ...submitted, idempotencyKey: "manual-anonymous-selection", customerId, actor: defaultActor, source: "PHONE",
    status: "NEW", allowCustomerProfileWrite: true,
  })).rejects.toMatchObject({ code: "NOT_FOUND" });
  await expect(createHistoricalOrder(database, {
    ...submitted, idempotencyKey: crypto.randomUUID(), fulfillmentDate: "2026-08-13", customerId, source: "PHONE", completedStatus: "PICKED_UP", completedAt: new Date().toISOString(),
    reason: "Historical record",
  })).rejects.toMatchObject({ code: "NOT_FOUND" });
  const repeat = await intakeOrderCore(database, { ...submitted, idempotencyKey: "new-profile-after-anonymization", channel: "PUBLIC" });
  expect(repeat.order.customerId).toBeTruthy();
  expect(repeat.order.customerId).not.toBe(customerId);
  expect(await database.query.customers.findFirst({ where: eq(customers.id, repeat.order.customerId!) })).toMatchObject({ name: submitted.customerName, notes: null });
  expect(await database.query.customers.findFirst({ where: eq(customers.id, customerId) })).toMatchObject({
    email: null, name: "Anonymized customer",
  });
});

it("attributes historical customer, order and payment activity to the authenticated operator", async () => {
  const { createAdminHistoricalOrder } = await import("@/domain/admin-order-operations-actions");
  const submitted = defaultPickupInput("historical-attribution");
  const created = await createAdminHistoricalOrder(database, { actor: defaultActor, shop: { id: submitted.shopId } }, {
    ...submitted, idempotencyKey: crypto.randomUUID(), fulfillmentDate: "2026-08-13", source: "PHONE", completedStatus: "PICKED_UP", completedAt: new Date().toISOString(),
    reason: "Verified historical record", paymentAmountCents: 500,
  });
  expect(created.pickupConfirmedBy).toBe(defaultActor.id);
  const audit = await database.select().from(auditEntries);
  expect(audit).toEqual(expect.arrayContaining([
    expect.objectContaining({ action: "customer.created", actor: defaultActor.id, entityId: created.customerId }),
    expect.objectContaining({ action: "order.historical_created", actor: defaultActor.id, entityId: created.id }),
  ]));
  expect(await database.select().from(orderPayments)).toMatchObject([{ actor: defaultActor.id, orderId: created.id }]);
});

it("allows only one operator to resolve a pending identity review at the same order version", async () => {
  const submitted = defaultPickupInput("concurrent-identity-resolution");
  const now = new Date().toISOString();
  await database.insert(customers).values([
    { id: "phone-owner", shopId: submitted.shopId, name: "Phone owner", mobile: submitted.mobile, createdAt: now, updatedAt: now },
    { id: "email-owner", shopId: submitted.shopId, name: "Email owner", email: submitted.email, createdAt: now, updatedAt: now },
  ]);
  const { order } = await intakeOrderCore(database, { ...submitted, channel: "PUBLIC" });
  const results = await Promise.allSettled(["phone-owner", "email-owner"].map((customerId, index) =>
    resolveOrderCustomerIdentity(database, {
      actor: { ...defaultActor, id: `operator-${index}` }, shop: { id: submitted.shopId },
    }, { orderId: order.id, expectedVersion: order.version, answer: { answer: "CUSTOMER", customerId, version: 1 } }),
  ));
  expect(results.filter((result) => result.status === "fulfilled")).toHaveLength(1);
  const rejected = results.find((result) => result.status === "rejected");
  expect(rejected).toMatchObject({ reason: { status: 409 } });
  expect(await database.query.orders.findFirst({ where: eq(orders.id, order.id) })).toMatchObject({
    customerId: expect.any(String), version: order.version + 1, email: submitted.email,
  });
  expect(await database.select().from(auditEntries).where(eq(auditEntries.action, "order.customer_identity_resolved"))).toHaveLength(1);
});

it("requires fresh confirmation when a selected customer changes before an explicit profile save", async () => {
  const submitted = defaultPickupInput("stale-selected-profile");
  const now = new Date().toISOString();
  await database.insert(customers).values({
    id: "selected-profile", shopId: submitted.shopId, name: "Saved customer", mobile: submitted.mobile,
    createdAt: now, updatedAt: now,
  });
  await updateCustomer(database, "selected-profile", { name: "Edited by another operator", expectedVersion: 1 });
  await expect(createExternalOrder(database, {
    ...submitted, customerName: "Edited by another operator", customerId: "selected-profile", expectedCustomerVersion: 1, profileSaveIntent: "SAVE",
    allowCustomerProfileWrite: true, locale: "en", source: "PHONE", actor: defaultActor, status: "NEW",
  })).rejects.toMatchObject({ code: "STALE_VERSION" });
  expect(await database.select().from(orders)).toHaveLength(0);
  expect(await database.query.customers.findFirst({ where: eq(customers.id, "selected-profile") })).toMatchObject({
    name: "Edited by another operator", preferredLanguage: null,
  });
});

describe.each([false, true])("a pause stops every new order (#757, enforced: %s)", (enforced) => {
  const now = "2026-01-01T00:00:00.000Z";
  const online = (key: string, date = "2099-08-13") => { const input: Record<string, unknown> = defaultPickupInput(`${key}-idempotency-key`, date); delete input.shopId; return submitOrder(database, input); };
  const phone = (key: string, allowDateOverride: boolean, date = "2099-08-13") => createExternalOrder(database, { ...defaultPickupInput(`${key}-phone`, date), actor: defaultActor, source: "PHONE", status: "NEW", allowDateOverride });
  const pause = (level: "harvest" | "season", status: "PAUSED" | "ACTIVE") => level === "harvest"
    ? database.update(harvestSeasons).set({ status }).where(eq(harvestSeasons.id, "h1"))
    : database.update(seasons).set({ status }).where(eq(seasons.id, "s1"));
  const offered = async () => (await getPublicCatalog(database))!.rows.flatMap((row) => row.availability ? [row.availability.id] : []);

  beforeEach(async () => {
    process.env.SHARED_SEASONS_ENFORCED = String(enforced);
    resetEnvForTests();
    await database.insert(seasons).values({ id: "s1", shopId: "shop-main", nameFi: "Kesä", nameEn: "Summer", startDate: "2099-08-01", endDate: "2099-08-31", status: "ACTIVE", createdAt: now, updatedAt: now });
    await database.insert(harvestSeasons).values({ id: "h1", shopId: "shop-main", productId: "product-berries", sharedSeasonId: "s1", nameFi: "Elo", nameEn: "August", startDate: "2099-08-10", endDate: "2099-08-20", status: "ACTIVE", createdAt: now, updatedAt: now });
    // The day's own row, next to the fixture's season-less avail-1.
    await database.insert(availability).values({ id: "h1-13", shopId: "shop-main", productId: "product-berries", seasonId: "h1", businessDate: "2099-08-13", capacityMl: 20000, cutoffOverride: "OPEN", updatedAt: now });
  });
  afterEach(() => {
    delete process.env.SHARED_SEASONS_ENFORCED;
    resetEnvForTests();
  });

  it.each([["harvest"], ["season"], ["harvest", "season"]] as Array<Array<"harvest" | "season">>)("paused: %s %s", async (...levels) => {
    const accepted = await online("before-pause");
    for (const level of levels) await pause(level, "PAUSED");
    const before = [await database.select().from(orders), await database.select().from(availability), await database.select().from(auditEntries)];
    const refusal = { code: "DATE_CLOSED", status: 409, detail: { reason: levels[0] === "harvest" ? "ASSIGNMENT_NOT_ACTIVE" : "SEASON_NOT_ACTIVE" }, message: expect.stringContaining("paused") };

    expect(await offered()).toEqual([]);
    await expect(online("during-pause")).rejects.toMatchObject(refusal);
    await expect(phone("during-pause", false)).rejects.toMatchObject(refusal);
    await expect(phone("during-pause-override", true)).rejects.toMatchObject(refusal);
    // No row exists for this day, so an override would otherwise create one.
    await expect(phone("during-pause-unplanned", true, "2099-08-14")).rejects.toMatchObject(refusal);
    // A replay of the accepted order returns its receipt and sells nothing more.
    expect(await online("before-pause")).toEqual(accepted);
    expect([await database.select().from(orders), await database.select().from(availability), await database.select().from(auditEntries)]).toEqual(before);

    const existing = (await database.query.orders.findFirst({ where: eq(orders.publicReference, accepted.publicReference) }))!;
    const renamed = await updateManagerOrder(database, { orderId: existing.id, expectedVersion: 1, actor: "admin-1", customerName: "Test C." });
    await transitionOrder(database, { orderId: existing.id, status: "CONFIRMED", contactChannel: "PHONE", expectedVersion: renamed.version, actor: "admin-1" });

    // Resuming the season keeps a separately paused harvest paused.
    await pause("season", "ACTIVE");
    if (levels.includes("harvest")) {
      await expect(online("still-paused")).rejects.toMatchObject(refusal);
      await pause("harvest", "ACTIVE");
    }
    expect(await offered()).toEqual(["h1-13"]);
    await online("after-resume");
    expect((await database.query.availability.findFirst({ where: eq(availability.id, "h1-13") }))?.reservedMl).toBe(10000);
  });

  describe("adds no litres to an existing order (#880)", () => {
    const edit = (order: typeof orders.$inferSelect, values: Partial<Parameters<typeof updateManagerOrder>[1]>) => updateManagerOrder(database, { orderId: order.id, expectedVersion: order.version, actor: "admin-1", ...values });
    const state = async () => [await database.select().from(orders), await database.select().from(availability), await database.select().from(auditEntries)];
    const reserved = async (id: string) => (await database.query.availability.findFirst({ where: eq(availability.id, id) }))!.reservedMl;
    const refusal = (harvestPaused: boolean) => ({ code: "DATE_CLOSED", status: 409, detail: { reason: harvestPaused ? "ASSIGNMENT_NOT_ACTIVE" : "SEASON_NOT_ACTIVE" }, message: expect.stringMatching(harvestPaused ? /harvest is paused.*lower the litres.*resume the harvest/i : /season is paused.*lower the litres.*resume the season/i) });
    const large = { packageId: "package-10l", quantity: 1 };
    let order: typeof orders.$inferSelect;

    beforeEach(async () => {
      await database.insert(packages).values({ id: "package-10l", shopId: "shop-main", productId: "product-berries", labelFi: "10 litraa", labelEn: "10 litres", volumeMl: 10000, priceCents: 4500, active: true, sortOrder: 9 });
      await database.insert(availability).values({ id: "h1-15", shopId: "shop-main", productId: "product-berries", seasonId: "h1", businessDate: "2099-08-15", capacityMl: 50000, updatedAt: now });
      await database.update(availability).set({ capacityMl: 50000 }).where(eq(availability.id, "h1-13"));
      const { publicReference } = await online("existing");
      order = (await database.query.orders.findFirst({ where: eq(orders.publicReference, publicReference) }))!;
    });

    it.each([["harvest"], ["season"], ["harvest", "season"]] as Array<Array<"harvest" | "season">>)("paused: %s %s", async (...levels) => {
      const two = await edit(order, { ...large, quantity: 2 });
      for (const level of levels) await pause(level, "PAUSED");
      const refused = refusal(levels.includes("harvest"));
      const before = await state();
      await expect(edit(two, { quantity: 3 })).rejects.toMatchObject(refused);
      await expect(edit(two, { quantity: 3, fulfillmentDate: "2099-08-15" })).rejects.toMatchObject(refused);
      expect(await state()).toEqual(before);

      // Fewer or equal litres, moves, details, handling and cancelling stay possible.
      const moved = await edit(two, { fulfillmentDate: "2099-08-15" });
      const lowered = await edit(moved, { quantity: 1, fulfillmentDate: "2099-08-13" });
      expect([await reserved("h1-13"), await reserved("h1-15")]).toEqual([10000, 0]);
      const small = await edit(lowered, { packageId: "package-5l" });
      expect(await reserved("h1-13")).toBe(5000);
      const named = await edit(small, { customerName: "Test C." });
      await expect(edit(named, large)).rejects.toMatchObject(refused);

      await pause("season", "ACTIVE");
      if (levels.includes("harvest")) {
        await expect(edit(named, large)).rejects.toMatchObject(refusal(true));
        await pause("harvest", "ACTIVE");
      }
      const raised = await edit(named, large);
      expect(await reserved("h1-13")).toBe(10000);
      for (const level of levels) await pause(level, "PAUSED");
      await transitionOrder(database, { orderId: raised.id, status: "CANCELLED", expectedVersion: raised.version, reason: "Customer asked", actor: "admin-1" });
      expect(await reserved("h1-13")).toBe(0);
    });

    it("counts the pauses for this order, from its own shop only", async () => {
      const harvest = { nameFi: "Muu", nameEn: "Other", startDate: "2099-08-01", endDate: "2099-08-31", status: "PAUSED" as const, createdAt: now, updatedAt: now };
      const [shop] = await database.select().from(shops);
      await database.insert(shops).values({ ...shop, id: "shop-foreign", slug: "shop-foreign" });
      const [product] = await database.select().from(products);
      await database.insert(products).values([{ ...product, id: "product-blue", code: "blue", slug: "blue" }, { ...product, id: "product-foreign", shopId: "shop-foreign" }]);
      await database.insert(harvestSeasons).values([{ ...harvest, id: "blue", shopId: "shop-main", productId: "product-blue" }, { ...harvest, id: "foreign", shopId: "shop-foreign", productId: "product-foreign" }]);
      const list = (seasonId: string | null) => listPausedHarvests(database, { shopId: "shop-main", seasonId });
      const blue = { productId: "product-blue", startDate: "2099-08-01", endDate: "2099-08-31", reason: "ASSIGNMENT_NOT_ACTIVE", archived: false };
      expect([await list("h1"), await list(null), await list("foreign")]).toEqual([[], [blue], []]);
      await pause("season", "PAUSED");
      const own = { productId: "product-berries", startDate: "2099-08-10", endDate: "2099-08-20", reason: "SEASON_NOT_ACTIVE", archived: false };
      expect([await list("h1"), await list(null)]).toEqual([[own], [blue, own]]);
      await pause("harvest", "PAUSED");
      expect(await list("h1")).toEqual([{ ...own, reason: "ASSIGNMENT_NOT_ACTIVE" }]);
    });

    it("leaves prices, fees, and past, cancelled and historical orders as they were", async () => {
      await pause("harvest", "PAUSED");
      const priced = await edit(order, { agreedItemSubtotalCents: 2000, adjustmentReason: "Soft berries", canChangeItemPrice: true });
      expect(await edit(priced, { fulfillmentMethod: "DELIVERY", streetAddress: "Tie 1", postalCode: "28100", city: "Pori", deliveryFeeCents: 500 })).toMatchObject({ itemSubtotalCents: 2000, deliveryFeeCents: 500, volumeMl: 5000 });

      await database.insert(orders).values([
        { ...order, id: "cancelled", publicReference: "R-CANCELLED", idempotencyKey: "cancelled-order-key", status: "CANCELLED" },
        { ...order, id: "manual", publicReference: "R-MANUAL", idempotencyKey: "manual-order-key", seasonId: null, historicalEntry: true, status: "PICKED_UP" },
        { ...order, id: "past", publicReference: "R-PAST", idempotencyKey: "past-order-key", fulfillmentDate: "2020-08-13" },
      ]);
      const stored = async (id: string) => (await database.query.orders.findFirst({ where: eq(orders.id, id) }))!;
      for (const id of ["cancelled", "manual"]) await expect(edit(await stored(id), large)).rejects.toMatchObject({ code: "ORDER_LOCKED" });
      await expect(edit(await stored("past"), large)).rejects.toMatchObject({ code: "DATE_CLOSED", message: expect.not.stringContaining("paused") });
    });

    it("on an order without a harvest, while a harvest archived during its pause covers it", async () => {
      await database.insert(availability).values({ id: "old-15", shopId: "shop-main", productId: "product-berries", seasonId: null, businessDate: "2099-08-15", capacityMl: 50000, reservedMl: 5000, updatedAt: now });
      await database.update(orders).set({ seasonId: null, fulfillmentDate: "2099-08-15" }).where(eq(orders.id, order.id));
      await pause("harvest", "PAUSED");
      await archiveHarvestSeason(database, "h1", "product-berries", {}, "admin-1");
      const before = await state();
      // Nobody can resume an archived harvest, so the message must not suggest it (owner decision, #880).
      await expect(edit(order, large)).rejects.toMatchObject({ code: "DATE_CLOSED", status: 409, detail: { reason: "ASSIGNMENT_NOT_ACTIVE" }, message: "This harvest was archived while paused, so the order cannot get more litres. Keep or lower the litres." });
      expect(await state()).toEqual(before);
      expect(await edit(order, { customerName: "Test C." })).toMatchObject({ volumeMl: 5000 });
    });

    it("takes an equally large package of the same product", async () => {
      await database.insert(packages).values({ id: "package-5l-b", shopId: "shop-main", productId: "product-berries", labelFi: "5 l", labelEn: "5 l", volumeMl: 5000, priceCents: 2600, active: true, sortOrder: 10 });
      await pause("harvest", "PAUSED");
      expect(await edit(order, { packageId: "package-5l-b" })).toMatchObject({ packageId: "package-5l-b", volumeMl: 5000 });
    });

    it.each(["harvest", "season"] as const)("on an order without a harvest, while a paused %s covers its product and date", async (level) => {
      await database.insert(availability).values([
        { id: "old-15", shopId: "shop-main", productId: "product-berries", seasonId: null, businessDate: "2099-08-15", capacityMl: 50000, reservedMl: 5000, updatedAt: now },
        { id: "old-25", shopId: "shop-main", productId: "product-berries", seasonId: null, businessDate: "2099-08-25", capacityMl: 50000, updatedAt: now },
      ]);
      await database.insert(orders).values({ ...order, id: "old", publicReference: "R-OLD", idempotencyKey: "old-order-key", seasonId: null, fulfillmentDate: "2099-08-15" });
      const old = (await database.query.orders.findFirst({ where: eq(orders.id, "old") }))!;
      await pause(level, "PAUSED");
      const before = await state();
      await expect(edit(old, large)).rejects.toMatchObject(refusal(level === "harvest"));
      expect(await state()).toEqual(before);

      // No harvest covers this day, so the order works as before; moving back with more litres does not.
      const outside = await edit(old, { ...large, fulfillmentDate: "2099-08-25" });
      expect([await reserved("old-15"), await reserved("old-25")]).toEqual([0, 10000]);
      await expect(edit(outside, { quantity: 2, fulfillmentDate: "2099-08-15" })).rejects.toMatchObject(refusal(level === "harvest"));
      expect(await edit(outside, { quantity: 2 })).toMatchObject({ volumeMl: 20000 });
    });
  });

  it("takes a phone order on an unplanned day with exactly its litres, closed to the public also after a cancellation (#712)", async () => {
    await expect(phone("unplanned", false, "2099-08-14")).rejects.toMatchObject({ code: "DATE_CLOSED" });
    expect(await database.select().from(availability).where(eq(availability.businessDate, "2099-08-14"))).toEqual([]);

    const order = await phone("unplanned", true, "2099-08-14");
    const day = async () => (await database.select().from(availability).where(eq(availability.businessDate, "2099-08-14")));
    expect(await day()).toMatchObject([{ seasonId: "h1", capacityMl: 5000, reservedMl: 5000, acceptsOrders: false }]);
    expect(JSON.parse((await database.query.auditEntries.findFirst({ where: and(eq(auditEntries.entityId, order.id), eq(auditEntries.action, "order.created")) }))!.detailsJson!)).toMatchObject({ closedDateOverride: true });
    await transitionOrder(database, { orderId: order.id, status: "CUSTOMER_DECLINED", expectedVersion: 1, reason: "Changed mind", actor: "admin-1" });
    expect(await day()).toMatchObject([{ capacityMl: 5000, reservedMl: 0, acceptsOrders: false }]);
    await expect(online("public-on-exception-day", "2099-08-14")).rejects.toMatchObject({ code: "DATE_CLOSED" });
    expect((await getPublicCatalog(database))!.rows.filter((row) => row.availability?.acceptsOrders).map((row) => row.availability!.id)).toEqual(["h1-13"]);
  });
});

describe("new sales after the shared-seasons cutover (#481)", () => {
  const now = "2026-01-01T00:00:00.000Z";
  const publicOrder = (key: string, date: string) => {
    const input: Record<string, unknown> = defaultPickupInput(`${key}-idempotency-key`, date);
    delete input.shopId;
    return input;
  };

  beforeEach(async () => {
    process.env.SHARED_SEASONS_ENFORCED = "true";
    resetEnvForTests();
    await database.insert(seasons).values({ id: "season-2099", shopId: "shop-main", nameFi: "Kesä", nameEn: "Summer", startDate: "2099-07-01", endDate: "2099-09-30", status: "ACTIVE", createdAt: now, updatedAt: now });
    await database.insert(harvestSeasons).values([
      { id: "window-aug", shopId: "shop-main", productId: "product-berries", sharedSeasonId: "season-2099", nameFi: "Elo", nameEn: "August", startDate: "2099-08-10", endDate: "2099-08-20", status: "ACTIVE", createdAt: now, updatedAt: now },
      // A legacy window with no shared season: never sellable after cutover.
      { id: "window-sep", shopId: "shop-main", productId: "product-berries", sharedSeasonId: null, nameFi: "Syys", nameEn: "September", startDate: "2099-09-10", endDate: "2099-09-20", status: "ACTIVE", createdAt: now, updatedAt: now },
    ]);
  });

  afterEach(() => {
    delete process.env.SHARED_SEASONS_ENFORCED;
    resetEnvForTests();
  });

  async function seasonalRow(id: string, seasonId: string, businessDate: string, values: Partial<typeof availability.$inferInsert> = {}) {
    await database.insert(availability).values({ id, shopId: "shop-main", productId: "product-berries", seasonId, businessDate, capacityMl: 10000, reservedMl: 0, acceptsOrders: true, manualSoldOut: false, updatedAt: now, ...values });
  }
  const reservedOn = async (id: string) => (await database.query.availability.findFirst({ where: eq(availability.id, id) }))?.reservedMl;

  it("sells an advance date from the window's own row and never from the legacy row", async () => {
    await seasonalRow("aug-13", "window-aug", "2099-08-13");
    await seasonalRow("aug-20", "window-aug", "2099-08-20");
    await database.insert(availability).values({ id: "legacy-14", shopId: "shop-main", productId: "product-berries", seasonId: null, businessDate: "2099-08-14", capacityMl: 10000, updatedAt: now });

    await submitOrder(database, publicOrder("advance-sale", "2099-08-13"));
    await submitOrder(database, publicOrder("last-harvest-day", "2099-08-20"));
    await expect(submitOrder(database, publicOrder("legacy-only", "2099-08-14"))).rejects.toMatchObject({ code: "DATE_CLOSED", status: 409 });

    expect(await reservedOn("aug-13")).toBe(5000);
    expect(await reservedOn("aug-20")).toBe(5000);
    expect(await reservedOn("avail-1")).toBe(0);
    expect(await reservedOn("legacy-14")).toBe(0);
    expect(await database.select({ seasonId: orders.seasonId }).from(orders)).toEqual([{ seasonId: "window-aug" }, { seasonId: "window-aug" }]);
  });

  it("refuses dates in a gap, in a window without a season, and outside every window", async () => {
    await seasonalRow("sep-15", "window-sep", "2099-09-15");
    for (const [key, date, reason] of [["gap", "2099-08-25", "NO_ASSIGNMENT"], ["parentless", "2099-09-15", "MISSING_PARENT"], ["outside", "2099-10-01", "NO_ASSIGNMENT"]]) {
      await expect(submitOrder(database, publicOrder(key, date))).rejects.toMatchObject({ code: "DATE_CLOSED", detail: { reason } });
    }
    // An imported overlap is ambiguous, never resolved by picking one window.
    await database.insert(harvestSeasons).values({ id: "window-import", shopId: "shop-main", productId: "product-berries", sharedSeasonId: null, nameFi: "Tuonti", nameEn: "Import", startDate: "2099-08-15", endDate: "2099-08-15", status: "ACTIVE", createdAt: now, updatedAt: now });
    await seasonalRow("aug-15", "window-aug", "2099-08-15");
    await expect(submitOrder(database, publicOrder("ambiguous", "2099-08-15"))).rejects.toMatchObject({ code: "SEASON_MISMATCH", detail: { reason: "AMBIGUOUS_ASSIGNMENT" } });
    expect(await database.select().from(orders)).toHaveLength(0);
  });

  it("lets a same-day OPEN override pass only the cutoff, never a closed date, exhausted capacity or a pause", async () => {
    // 16:30 in Helsinki on 2099-08-14, after the shop's 15:00 same-day cutoff.
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2099-08-14T13:30:00Z"));
    try {
      await database.update(shops).set({ sameDayCutoffEnabled: true, sameDayCutoffTime: "15:00" }).where(eq(shops.id, "shop-main"));
      await seasonalRow("today", "window-aug", "2099-08-14", { cutoffOverride: "OPEN", acceptsOrders: false });
      const attempt = (key: string) => submitOrder(database, publicOrder(key, "2099-08-14"));

      await expect(attempt("closed")).rejects.toMatchObject({ code: "DATE_CLOSED" });
      await database.update(availability).set({ acceptsOrders: true, reservedMl: 10000 }).where(eq(availability.id, "today"));
      await expect(attempt("exhausted")).rejects.toMatchObject({ code: "SOLD_OUT" });
      await database.update(availability).set({ reservedMl: 0 }).where(eq(availability.id, "today"));
      await attempt("open-after-cutoff");
      await database.update(seasons).set({ status: "PAUSED" }).where(eq(seasons.id, "season-2099"));
      await expect(attempt("paused")).rejects.toMatchObject({ code: "DATE_CLOSED", detail: { reason: "SEASON_NOT_ACTIVE" } });
      expect(await reservedOn("today")).toBe(5000);
    } finally {
      vi.useRealTimers();
    }
  });

  it("lets a staff override sell only an UPCOMING window besides an ACTIVE one, on the window's own closed row", async () => {
    const override = (key: string, date: string) => createExternalOrder(database, {
      ...defaultPickupInput(`${key}-override`, date), actor: defaultActor, source: "PHONE" as const, status: "NEW" as const, allowDateOverride: true,
    });
    await database.update(harvestSeasons).set({ status: "UPCOMING" }).where(eq(harvestSeasons.id, "window-aug"));

    await override("upcoming", "2099-08-16");
    await expect(override("parentless", "2099-09-15")).rejects.toMatchObject({ code: "DATE_CLOSED", detail: { reason: "MISSING_PARENT" } });
    await expect(override("no-window", "2099-08-25")).rejects.toMatchObject({ code: "DATE_CLOSED", detail: { reason: "NO_ASSIGNMENT" } });

    expect(await database.select({ seasonId: availability.seasonId, reservedMl: availability.reservedMl }).from(availability).where(eq(availability.businessDate, "2099-08-16")))
      .toEqual([{ seasonId: "window-aug", reservedMl: 5000 }]);
    expect(await database.select().from(availability).where(eq(availability.businessDate, "2099-08-25"))).toEqual([]);

    await database.update(harvestSeasons).set({ archivedAt: now }).where(eq(harvestSeasons.id, "window-aug"));
    await expect(override("archived", "2099-08-17")).rejects.toMatchObject({ code: "DATE_CLOSED", detail: { reason: "ARCHIVED" } });
  });

  it("sells inside the harvest window even where the stale legacy product window ends", async () => {
    await database.update(products).set({ availableFrom: "2099-08-01", availableThrough: "2099-08-11" }).where(eq(products.id, "product-berries"));
    await seasonalRow("aug-15", "window-aug", "2099-08-15");

    await submitOrder(database, publicOrder("past-legacy-window", "2099-08-15"));
    expect(await reservedOn("aug-15")).toBe(5000);
  });

  it("keeps releasing existing reservations through their stored row after a pause, an archive, or for legacy rows", async () => {
    await database.insert(availability).values({ id: "legacy-25", shopId: "shop-main", productId: "product-berries", seasonId: null, businessDate: "2099-08-25", capacityMl: 10000, updatedAt: now });
    process.env.SHARED_SEASONS_ENFORCED = "false";
    resetEnvForTests();
    const legacy = await submitOrder(database, publicOrder("before-cutover", "2099-08-25"));
    process.env.SHARED_SEASONS_ENFORCED = "true";
    resetEnvForTests();
    await seasonalRow("aug-14", "window-aug", "2099-08-14");
    const seasonal = await submitOrder(database, publicOrder("after-cutover", "2099-08-14"));
    await database.update(seasons).set({ status: "PAUSED" }).where(eq(seasons.id, "season-2099"));
    // Archive the window and move its start past the order's date: re-resolving 08-14 would now find no window,
    // so only the order's stored row can release the reservation.
    await database.update(harvestSeasons).set({ archivedAt: now, startDate: "2099-08-15" }).where(eq(harvestSeasons.id, "window-aug"));
    expect(await reservedOn("aug-14")).toBe(5000);

    for (const reference of [legacy.publicReference, seasonal.publicReference]) {
      const order = (await database.query.orders.findFirst({ where: eq(orders.publicReference, reference) }))!;
      await transitionOrder(database, { orderId: order.id, status: "CANCELLED", expectedVersion: order.version, reason: "Customer asked", actor: "admin@metsanilo.fi" });
    }

    expect(await reservedOn("legacy-25")).toBe(0);
    expect(await reservedOn("aug-14")).toBe(0);
  });

  describe("storefront dates and order moves (#483)", () => {
    beforeEach(async () => {
      // A second sellable window in another season, a paused season, and an upcoming window.
      await database.insert(seasons).values([
        { id: "season-autumn", shopId: "shop-main", nameFi: "Syksy", nameEn: "Autumn", startDate: "2099-10-01", endDate: "2099-10-31", status: "ACTIVE", createdAt: now, updatedAt: now },
        { id: "season-paused", shopId: "shop-main", nameFi: "Talvi", nameEn: "Winter", startDate: "2099-11-01", endDate: "2099-11-30", status: "PAUSED", createdAt: now, updatedAt: now },
        { id: "season-later", shopId: "shop-main", nameFi: "Joulu", nameEn: "Christmas", startDate: "2099-12-01", endDate: "2099-12-31", status: "ACTIVE", createdAt: now, updatedAt: now },
      ]);
      await database.insert(harvestSeasons).values([
        { id: "window-oct", shopId: "shop-main", productId: "product-berries", sharedSeasonId: "season-autumn", nameFi: "Loka", nameEn: "October", startDate: "2099-10-10", endDate: "2099-10-20", status: "ACTIVE", createdAt: now, updatedAt: now },
        { id: "window-nov", shopId: "shop-main", productId: "product-berries", sharedSeasonId: "season-paused", nameFi: "Marras", nameEn: "November", startDate: "2099-11-10", endDate: "2099-11-20", status: "ACTIVE", createdAt: now, updatedAt: now },
        { id: "window-dec", shopId: "shop-main", productId: "product-berries", sharedSeasonId: "season-later", nameFi: "Joulu", nameEn: "December", startDate: "2099-12-10", endDate: "2099-12-20", status: "UPCOMING", createdAt: now, updatedAt: now },
      ]);
      // The legacy product window is stale after cutover and must not hide or block anything.
      await database.update(products).set({ availableFrom: "2099-08-01", availableThrough: "2099-08-11" }).where(eq(products.id, "product-berries"));
    });

    const catalogDates = async () => (await getPublicCatalog(database))!.rows.flatMap((row) => row.availability ? [row.availability.id] : []);
    const order = async (reference: string) => (await database.query.orders.findFirst({ where: eq(orders.publicReference, reference) }))!;
    const move = async (reference: string, values: { fulfillmentDate?: string; productId?: string; customerName?: string }) => {
      const current = await order(reference);
      return updateManagerOrder(database, { orderId: current.id, expectedVersion: current.version, actor: "admin@metsanilo.fi", ...values });
    };

    it("shows customers only dates in an ACTIVE window of an ACTIVE season, from that window's own row", async () => {
      await seasonalRow("aug-13", "window-aug", "2099-08-13");
      await seasonalRow("oct-12", "window-oct", "2099-10-12");
      await seasonalRow("sep-15", "window-sep", "2099-09-15");
      await seasonalRow("nov-12", "window-nov", "2099-11-12");
      await seasonalRow("dec-12", "window-dec", "2099-12-12");
      await database.insert(availability).values({ id: "legacy-14", shopId: "shop-main", productId: "product-berries", seasonId: null, businessDate: "2099-08-14", capacityMl: 10000, updatedAt: now });
      // On 08-13 the fixture's season-less row avail-1 sits beside the window's own row; only the window's row shows.
      expect((await catalogDates()).sort()).toEqual(["aug-13", "oct-12"]);
      expect((await getPublicCatalog(database))!.saleWindows).toEqual({ "product-berries": { startDate: "2099-08-10", endDate: "2099-08-20", ended: false } });

      // Both windows book; a pause between display and submit is caught inside the reservation transaction.
      await submitOrder(database, publicOrder("august", "2099-08-13"));
      await submitOrder(database, publicOrder("october", "2099-10-12"));
      await database.update(harvestSeasons).set({ status: "PAUSED" }).where(eq(harvestSeasons.id, "window-oct"));
      expect(await catalogDates()).toEqual(["aug-13"]);
      await expect(submitOrder(database, publicOrder("after-pause", "2099-10-12"))).rejects.toMatchObject({ code: "DATE_CLOSED", detail: { reason: "ASSIGNMENT_NOT_ACTIVE" } });
      expect([await reservedOn("aug-13"), await reservedOn("oct-12")]).toEqual([5000, 5000]);
    });

    it("moves a window order only inside its window, also while paused, and releases the original row", async () => {
      await seasonalRow("aug-13", "window-aug", "2099-08-13");
      await seasonalRow("aug-15", "window-aug", "2099-08-15");
      await seasonalRow("aug-16", "window-aug", "2099-08-16");
      await seasonalRow("oct-12", "window-oct", "2099-10-12");
      const { publicReference } = await submitOrder(database, publicOrder("mover", "2099-08-13"));
      const snapshot = await order(publicReference);

      // Past the stale product window, inside the harvest window.
      await move(publicReference, { fulfillmentDate: "2099-08-15" });
      expect([await reservedOn("aug-13"), await reservedOn("aug-15")]).toEqual([0, 5000]);

      await expect(move(publicReference, { fulfillmentDate: "2099-10-12" })).rejects.toMatchObject({ code: "SEASON_MISMATCH", detail: { reason: "DIFFERENT_ASSIGNMENT" } });
      await expect(move(publicReference, { fulfillmentDate: "2099-08-25" })).rejects.toMatchObject({ code: "DATE_CLOSED", detail: { reason: "NO_ASSIGNMENT" } });
      // Another berry is always another window.
      await database.insert(products).values({ id: "product-blue", shopId: "shop-main", code: "mustikka", slug: "mustikka", nameFi: "Mustikka", nameEn: "Blueberry", descriptionFi: "", descriptionEn: "", availableFrom: "2099-08-01", availableThrough: "2099-08-31", active: true, showOnHomepage: true, showOnReserve: true, sortOrder: 2 });
      await database.insert(packages).values({ id: "package-blue", shopId: "shop-main", productId: "product-blue", labelFi: "5 litraa", labelEn: "5 litres", volumeMl: 5000, priceCents: 2500, active: true, sortOrder: 1, isDefault: true });
      await database.insert(harvestSeasons).values({ id: "window-blue", shopId: "shop-main", productId: "product-blue", sharedSeasonId: "season-2099", nameFi: "Mustikka", nameEn: "Blueberry", startDate: "2099-08-10", endDate: "2099-08-20", status: "ACTIVE", createdAt: now, updatedAt: now });
      await database.insert(availability).values({ id: "blue-15", shopId: "shop-main", productId: "product-blue", seasonId: "window-blue", businessDate: "2099-08-15", capacityMl: 10000, updatedAt: now });
      const current = await order(publicReference);
      await expect(updateManagerOrder(database, { orderId: current.id, expectedVersion: current.version, actor: "admin@metsanilo.fi", productId: "product-blue", packageId: "package-blue" })).rejects.toMatchObject({ code: "SEASON_MISMATCH", detail: { reason: "DIFFERENT_ASSIGNMENT" } });
      expect(await reservedOn("blue-15")).toBe(0);
      expect([await reservedOn("aug-15"), await reservedOn("oct-12")]).toEqual([5000, 0]);

      // A pause keeps the order editable: details change, and staff may still move it inside the window.
      await database.update(seasons).set({ status: "PAUSED" }).where(eq(seasons.id, "season-2099"));
      await move(publicReference, { customerName: "Test C." });
      await move(publicReference, { fulfillmentDate: "2099-08-16" });
      const moved = await order(publicReference);
      expect(moved).toMatchObject({ seasonId: "window-aug", fulfillmentDate: "2099-08-16", customerName: "Test C.", itemSubtotalCents: snapshot.itemSubtotalCents, productNameFi: snapshot.productNameFi, volumeMl: 5000 });
      expect([await reservedOn("aug-15"), await reservedOn("aug-16")]).toEqual([0, 5000]);
      expect(await getOrderMoveScope(database, moved)).toEqual({ kind: "WINDOW", nameFi: "Elo", startDate: "2099-08-10", endDate: "2099-08-20" });

      // Completed or archived windows take no moves, not even for staff.
      for (const [values, reason] of [[{ status: "COMPLETED" as const }, "ASSIGNMENT_NOT_ACTIVE"], [{ status: "PAUSED" as const, archivedAt: now }, "ARCHIVED"]] as const) {
        await database.update(harvestSeasons).set(values).where(eq(harvestSeasons.id, "window-aug"));
        await expect(move(publicReference, { fulfillmentDate: "2099-08-15" })).rejects.toMatchObject({ code: "DATE_CLOSED", detail: { reason } });
      }
      expect([await reservedOn("aug-15"), await reservedOn("aug-16")]).toEqual([0, 5000]);
    });

    it("labels a product whose windows all ended as ended, by its last window", async () => {
      await database.insert(harvestSeasons).values({ id: "window-past", shopId: "shop-main", productId: "product-berries", sharedSeasonId: null, nameFi: "Ennen", nameEn: "Before", startDate: "2020-06-01", endDate: "2020-06-30", status: "COMPLETED", createdAt: now, updatedAt: now });
      await database.update(seasons).set({ status: "COMPLETED" }).where(inArray(seasons.id, ["season-2099", "season-autumn", "season-later"]));
      // A paused season is still ahead, so the past harvest must not say "ended" (#784).
      expect((await getPublicCatalog(database))!.saleWindows).toEqual({ "product-berries": null });
      await database.update(seasons).set({ archivedAt: now }).where(eq(seasons.id, "season-paused"));
      expect((await getPublicCatalog(database))!.saleWindows).toEqual({ "product-berries": { startDate: "2020-06-01", endDate: "2020-06-30", ended: true } });
    });

    it("moves an order from before the cutover only between season-less rows", async () => {
      await database.insert(availability).values([
        { id: "legacy-25", shopId: "shop-main", productId: "product-berries", seasonId: null, businessDate: "2099-08-25", capacityMl: 10000, updatedAt: now },
        { id: "legacy-26", shopId: "shop-main", productId: "product-berries", seasonId: null, businessDate: "2099-08-26", capacityMl: 10000, updatedAt: now },
      ]);
      await seasonalRow("aug-15", "window-aug", "2099-08-15");
      await database.update(products).set({ availableThrough: "2099-08-31" }).where(eq(products.id, "product-berries"));
      process.env.SHARED_SEASONS_ENFORCED = "false";
      resetEnvForTests();
      const { publicReference } = await submitOrder(database, publicOrder("legacy-order", "2099-08-25"));
      process.env.SHARED_SEASONS_ENFORCED = "true";
      resetEnvForTests();

      await expect(move(publicReference, { fulfillmentDate: "2099-08-15" })).rejects.toMatchObject({ code: "DATE_CLOSED", detail: { reason: "NO_LEGACY_AVAILABILITY" } });
      await move(publicReference, { fulfillmentDate: "2099-08-26" });
      expect(await order(publicReference)).toMatchObject({ seasonId: null, fulfillmentDate: "2099-08-26" });
      expect([await reservedOn("legacy-25"), await reservedOn("legacy-26"), await reservedOn("aug-15")]).toEqual([0, 5000, 0]);
      expect(await getOrderMoveScope(database, await order(publicReference))).toEqual({ kind: "LEGACY" });
    });
  });
});
