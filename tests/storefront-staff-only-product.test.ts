import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { renderToStaticMarkup } from "react-dom/server";
import { eq, inArray } from "drizzle-orm";
import { migrate } from "drizzle-orm/libsql/migrator";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { createDatabaseConnection, resetDatabaseForTests, type Database } from "@/db/client";
import { availability, orders, packages, products, shops } from "@/db/schema";
import { intakeOrderCore } from "@/domain/order-intake";
import { resetEnvForTests } from "@/lib/env";
import { POST } from "@/app/api/public/orders/route";
import ShopPage from "@/app/[locale]/page";

vi.mock("next/headers", () => ({ headers: async () => new Headers() }));

const directory = mkdtempSync(join(tmpdir(), "metsanilo-staff-only-"));
const DAY = "2099-08-14";
let database: Database;
let closeDatabase: () => void;

beforeAll(async () => {
  const databaseUrl = `file:${join(directory, "test.db")}`;
  process.env.TURSO_DATABASE_URL = databaseUrl;
  process.env.SHOP_ID = "shop-main";
  resetEnvForTests();
  resetDatabaseForTests();
  const connection = createDatabaseConnection(databaseUrl);
  database = connection.database;
  closeDatabase = connection.close;
  await migrate(database, { migrationsFolder: join(process.cwd(), "drizzle") });
  await database.insert(shops).values({
    id: "shop-main", slug: "main", nameFi: "Testikauppa", nameEn: "Test shop", timezone: "Europe/Helsinki", active: true,
    pickupNameFi: "Nouto", pickupNameEn: "Pickup", pickupAddress: "Address", pickupInstructionsFi: "Ohje", pickupInstructionsEn: "Instruction",
    pickupTime: "20:00", contactPhone: "+358400000000",
  });
  await database.insert(products).values({
    id: "berries", shopId: "shop-main", code: "BERRIES", slug: "berries", nameFi: "Marjat", nameEn: "Berries",
    availableFrom: "2020-01-01", availableThrough: "2099-12-31", active: true,
  });
  // Four packages, so the front page also shows its link to the rest.
  await database.insert(packages).values([1, 2, 3, 5].map((litres) => ({
    id: `berries-${litres}l`, shopId: "shop-main", productId: "berries", labelFi: `${litres} litraa`, labelEn: `${litres} litres`, volumeMl: litres * 1000, priceCents: litres * 500, active: true, sortOrder: litres,
  })));
});

beforeEach(async () => {
  await database.delete(orders);
  await database.delete(availability);
  await database.insert(availability).values({
    id: "day", shopId: "shop-main", productId: "berries", businessDate: DAY, capacityMl: 40_000, reservedMl: 0, acceptsOrders: true, manualSoldOut: false, version: 1, updatedAt: "2026-01-01T00:00:00.000Z",
  });
  await database.update(shops).set({ active: true, contactPhone: "+358400000000", contactEmail: "" });
});

afterAll(() => {
  closeDatabase();
  rmSync(directory, { recursive: true, force: true });
});

const show = (showOnHomepage: boolean, showOnReserve: boolean) => database.update(products).set({ showOnHomepage, showOnReserve }).where(eq(products.id, "berries"));
const frontPage = async (locale: "fi" | "en") => renderToStaticMarkup(await ShopPage({ params: Promise.resolve({ locale }), searchParams: Promise.resolve({}) }));
const order = {
  productId: "berries", packageId: "berries-5l", quantity: 1, fulfillmentDate: DAY, fulfillmentMethod: "PICKUP" as const,
  customerName: "Test Person", mobile: "0401234567", locale: "en" as const, idempotencyKey: "staff-only-0123456789",
};
const customerOrders = async (idempotencyKey = order.idempotencyKey) => {
  const response = await POST(new Request("http://localhost/api/public/orders", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ ...order, idempotencyKey }) }));
  return { status: response.status, code: (await response.json()).code };
};
const reservedMl = async () => (await database.query.availability.findFirst({ where: eq(availability.id, "day") }))?.reservedMl;

describe("a product that is not on the reservation page (#745)", () => {
  const refusesCustomersButNotStaff = async (onFrontPage: boolean) => {
    await show(onFrontPage, false);
    expect((await frontPage("en")).includes("Berries")).toBe(onFrontPage);
    expect(await customerOrders()).toEqual({ status: 404, code: "NOT_AVAILABLE" });
    expect(await database.select().from(orders)).toHaveLength(0);
    expect(await reservedMl()).toBe(0);

    await intakeOrderCore(database, { ...order, channel: "EXTERNAL", shopId: "shop-main", source: "PHONE", status: "NEW", actor: { id: "staff", role: "STAFF", shopId: "shop-main" } });
    expect(await reservedMl()).toBe(5000);
  };
  it("[CAT-09] A berry can be for staff orders only: customers see it but cannot reserve it", () => refusesCustomersButNotStaff(true));
  it("refuses a customer's order when it is on neither page, and takes the staff's", () => refusesCustomersButNotStaff(false));

  it("takes a customer's order when it is only hidden from the front page", async () => {
    await show(false, true);
    expect((await customerOrders()).status).toBe(201);
  });

  it("returns the receipt of an order that was saved before the product was hidden", async () => {
    await show(true, true);
    expect((await customerOrders()).status).toBe(201);
    await show(true, false);
    expect((await customerOrders()).status).toBe(201);
    expect(await database.select().from(orders)).toHaveLength(1);
  });

  it.each([["en", "Ask us", "Available", "remaining", "Remaining"], ["fi", "Kysy meiltä", "Saatavilla", "jäljellä", "Jäljellä"]] as const)("asks customers to get in touch on the front page instead of linking to the reservation page (%s)", async (locale, ask, available, ...remaining) => {
    await show(true, true);
    const reservable = await frontPage(locale);
    expect(reservable).toContain(`/${locale}/reserve?product=berries`);
    expect(reservable).toContain(`>${available}</span>`);
    expect(reservable).not.toContain(ask);

    await show(true, false);
    const html = await frontPage(locale);
    expect(html).not.toContain("/reserve?product=");
    expect(html).not.toContain(`>${available}</span>`);
    // The badge, three packages and the link to the fourth.
    expect(html.split(ask)).toHaveLength(6);
    expect(html.split('href="#contact"')).toHaveLength(5);
    expect(html).toContain('id="contact"');
    // Its days and litres are not offered at the top of the page.
    for (const word of remaining) expect(html).not.toContain(word);
  });

  it("does not link to contact details the shop has not given", async () => {
    await database.update(shops).set({ contactPhone: "", contactEmail: "" });
    await show(true, false);
    const html = await frontPage("en");
    expect(html).toContain("Ask us");
    expect(html).not.toContain('href="#contact"');
  });
});

it("takes no new order while the web shop is paused, but returns a receipt already given (#917)", async () => {
  await show(true, true);
  expect((await customerOrders()).status).toBe(201);

  await database.update(shops).set({ active: false });
  expect((await customerOrders()).status).toBe(201);
  expect(await customerOrders("sent-during-the-pause")).toEqual({ status: 409, code: "SHOP_PAUSED" });
  // Also when staff hid the berry too: the customer has to know that no other berry can be reserved either.
  await show(true, false);
  expect(await customerOrders("sent-during-the-pause")).toEqual({ status: 409, code: "SHOP_PAUSED" });
  expect(await database.select().from(orders)).toHaveLength(1);
  expect(await reservedMl()).toBe(5000);
});

describe("the front page while the web shop is paused (#917)", () => {
  const texts = {
    fi: { title: "Marjat ja hinnat", lead: "Tästä näet marjat ja hinnat. Verkossa ei voi juuri nyt varata.", badge: "Varaukset tauolla", explore: "Katso valikoima", more: "+ 1 pakkausta", prices: [/>5,00\s€</, />10,00\s€</, />15,00\s€</, />25,00\s€</], unit: /5,00\s€\/l/, offers: /Nouto:|Seuraava nouto|jäljellä|Paras hinta|pakkausta|>Saatavilla|Kysy meiltä|Sato alkaa|päättynyt|href="#contact"|\/reserve\?/i },
    en: { title: "Berries and prices", lead: "Here are our berries and prices. You cannot reserve online right now.", badge: "Reservations paused", explore: "Explore harvest", more: "+ 1 more packages", prices: [/>€5\.00</, />€10\.00</, />€15\.00</, />€25\.00</], unit: /€5\.00\/L/, offers: /Pickup:|Next pickup|remaining|Best value|more packages|>Available|Ask us|Season starts|availability ended|href="#contact"|\/reserve\?/i },
  };

  const outOfSeason = ["upcoming", "ended"];
  beforeAll(async () => {
    await database.insert(products).values(outOfSeason.map((id) => ({
      id, shopId: "shop-main", code: id, slug: id, nameFi: id, nameEn: id, active: true,
      availableFrom: id === "upcoming" ? "2099-01-01" : "2020-01-01", availableThrough: id === "upcoming" ? "2099-12-31" : "2020-12-31",
    })));
    await database.insert(packages).values(outOfSeason.map((id) => ({ id: `${id}-1l`, shopId: "shop-main", productId: id, labelFi: "1 litra", labelEn: "1 litre", volumeMl: 1000, priceCents: 500, active: true })));
  });
  afterAll(async () => {
    await database.delete(packages).where(inArray(packages.productId, outOfSeason));
    await database.delete(products).where(inArray(products.id, outOfSeason));
  });

  it.each([["fi", true], ["en", true], ["fi", false], ["en", false]] as const)("keeps berries, with every size and price, but offers nothing to reserve (%s, on the reservation page: %s)", async (locale, onReservePage) => {
    const t = texts[locale];
    await show(true, onReservePage);
    const open = await frontPage(locale);
    expect(open).toMatch(t.offers);
    expect(open).not.toContain(t.badge);
    // The berry has four sizes. The page shows three and a link to the rest.
    expect(t.prices.map((price) => price.test(open))).toEqual([true, true, true, false]);
    expect(open).toContain(t.more);

    await database.update(shops).set({ active: false });
    const paused = await frontPage(locale);
    for (const text of [t.title, t.lead, t.explore]) expect(paused).toContain(text);
    expect(t.prices.map((price) => price.test(paused))).toEqual([true, true, true, true]);
    expect(paused).toMatch(t.unit);
    // One mark for each berry, also for one whose season has not started or is over.
    expect(paused.split(t.badge)).toHaveLength(4);
    expect(paused).not.toMatch(t.offers);
  });
});
