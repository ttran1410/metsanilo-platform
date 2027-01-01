import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { renderToStaticMarkup } from "react-dom/server";
import { migrate } from "drizzle-orm/libsql/migrator";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { createDatabaseConnection, resetDatabaseForTests } from "@/db/client";
import { availability, packages, products, shops } from "@/db/schema";
import { resetEnvForTests } from "@/lib/env";
import ShopPage from "@/app/[locale]/page";
import { addCalendarDays, suggestedFulfillmentDate } from "@/lib/calendar-date";
import { todayInTimezone } from "@/lib/format";

vi.mock("next/headers", () => ({ headers: async () => new Headers() }));

describe("storefront business dates", () => {
  it.each([
    ["2026-01-31", 1, "2026-02-01"],
    ["2028-02-28", 1, "2028-02-29"],
    ["2026-12-31", 1, "2027-01-01"],
    // DST starts in Helsinki on 2026-03-29; calendar arithmetic must not skip or repeat a day.
    ["2026-03-28", 1, "2026-03-29"],
    ["2026-10-24", 1, "2026-10-25"],
  ])("adds calendar days across boundaries (%s + %i)", (date, days, expected) => {
    expect(addCalendarDays(date, days)).toBe(expected);
  });

  it("suggests the first date from tomorrow, else today, else the earliest", () => {
    expect(suggestedFulfillmentDate(["2026-12-31", "2027-01-01", "2027-01-02"], "2026-12-31")).toBe("2027-01-01");
    expect(suggestedFulfillmentDate(["2026-12-30", "2026-12-31"], "2026-12-31")).toBe("2026-12-31");
    expect(suggestedFulfillmentDate(["2026-12-29", "2026-12-30"], "2026-12-31")).toBe("2026-12-29");
    expect(suggestedFulfillmentDate([], "2026-12-31")).toBeUndefined();
  });

  it("derives the shop's today near midnight independently of UTC", () => {
    // 22:30 UTC on New Year's Eve is already 00:30 on 1 January in Helsinki.
    const instant = new Date("2026-12-31T22:30:00Z");
    expect(instant.toISOString().slice(0, 10)).toBe("2026-12-31");
    const today = todayInTimezone("Europe/Helsinki", instant);
    expect(today).toBe("2027-01-01");
    expect(suggestedFulfillmentDate(["2027-01-01", "2027-01-02"], today)).toBe("2027-01-02");
  });
});

describe("homepage season status", () => {
  const directory = mkdtempSync(join(tmpdir(), "metsanilo-business-date-"));
  let closeDatabase: () => void;

  beforeAll(async () => {
    const databaseUrl = `file:${join(directory, "test.db")}`;
    process.env.TURSO_DATABASE_URL = databaseUrl;
    process.env.SHOP_ID = "shop-main";
    resetEnvForTests();
    resetDatabaseForTests();
    const connection = createDatabaseConnection(databaseUrl);
    closeDatabase = connection.close;
    const database = connection.database;
    await migrate(database, { migrationsFolder: join(process.cwd(), "drizzle") });
    await database.insert(shops).values({
      id: "shop-main", slug: "main", nameFi: "Testikauppa", nameEn: "Test shop", timezone: "Europe/Helsinki", active: true,
      pickupNameFi: "Nouto", pickupNameEn: "Pickup", pickupAddress: "Address", pickupInstructionsFi: "Ohje", pickupInstructionsEn: "Instruction",
      pickupTime: "20:00",
    });
    // The season opens on 2099-08-13 in the shop's timezone.
    await database.insert(products).values({
      id: "product-berries", shopId: "shop-main", code: "BERRIES", slug: "berries", nameFi: "Marjat", nameEn: "Berries",
      availableFrom: "2099-08-13", availableThrough: "2099-12-31", active: true,
    });
    await database.insert(packages).values({
      id: "package-5l", shopId: "shop-main", productId: "product-berries", labelFi: "5 litraa", labelEn: "5 litres", volumeMl: 5000, priceCents: 2500, active: true,
    });
    await database.insert(availability).values({
      id: "availability-main", shopId: "shop-main", productId: "product-berries", businessDate: "2099-08-14",
      capacityMl: 5000, reservedMl: 0, acceptsOrders: true, manualSoldOut: false, version: 1, updatedAt: new Date().toISOString(),
    });
  });

  afterEach(() => vi.useRealTimers());
  afterAll(() => {
    closeDatabase();
    rmSync(directory, { recursive: true, force: true });
  });

  it("treats the season as open once the shop's date reaches it, while UTC is still the day before", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    // 2099-08-12 22:30 UTC is 2099-08-13 01:30 in Helsinki.
    vi.setSystemTime(new Date("2099-08-12T22:30:00Z"));

    const html = renderToStaticMarkup(await ShopPage({ params: Promise.resolve({ locale: "en" }), searchParams: Promise.resolve({}) }));

    expect(html).not.toContain("Season starts");
    expect(html).toContain("Available");
    // The next pickup on the 14th is tomorrow in Helsinki.
    expect(html).toContain("Tomorrow");
  });

  it("offers a harvest sold in advance, and says when it starts (#1449)", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2099-08-01T09:00:00Z"));

    const html = renderToStaticMarkup(await ShopPage({ params: Promise.resolve({ locale: "en" }), searchParams: Promise.resolve({}) }));

    expect(html).toContain("/en/reserve?product=product-berries&amp;package=package-5l");
    expect(html).toContain("Season starts 13/08");
    expect(html).toContain(">Available<");
  });

  it("says full when every day sold in advance is taken, and keeps the start day (#1475)", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2099-08-01T09:00:00Z"));
    const connection = createDatabaseConnection(process.env.TURSO_DATABASE_URL!);
    await connection.database.update(availability).set({ reservedMl: 5000 });

    const html = renderToStaticMarkup(await ShopPage({ params: Promise.resolve({ locale: "en" }), searchParams: Promise.resolve({}) }));
    connection.close();

    expect(html).toContain(">Full</span></div>");
    expect(html).toContain('<span class="package-status">Full</span>');
    expect(html).toContain("Season starts 13/08");
    expect(html).not.toContain("New harvest batches updating");
  });

  it("says full in season too, for the berry and for a size without room, and not for closed days (#1484)", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2099-08-13T09:00:00Z"));
    const connection = createDatabaseConnection(process.env.TURSO_DATABASE_URL!);
    const draw = async (day: Partial<typeof availability.$inferInsert>) => {
      await connection.database.update(availability).set(day);
      return renderToStaticMarkup(await ShopPage({ params: Promise.resolve({ locale: "en" }), searchParams: Promise.resolve({}) }));
    };
    await connection.database.insert(packages).values({
      id: "package-10l", shopId: "shop-main", productId: "product-berries", labelFi: "10 litraa", labelEn: "10 litres", volumeMl: 10000, priceCents: 4700, active: true,
    });

    const oneSizeFull = await draw({ reservedMl: 0 });
    expect(oneSizeFull).toContain(">Available<");
    expect(oneSizeFull.match(/<span class="package-status">Full<\/span>/g)).toHaveLength(1);

    const full = await draw({ reservedMl: 5000 });
    expect(full).toContain(">Full</span></div>");
    expect(full.match(/<span class="package-status">Full<\/span>/g)).toHaveLength(2);
    expect(full).not.toContain("New harvest batches updating");

    const closed = await draw({ reservedMl: 0, acceptsOrders: false });
    connection.close();
    expect(closed).toContain("New harvest batches updating");
    expect(closed).not.toContain(">Full<");
  });
});
