import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { eq } from "drizzle-orm";
import { migrate } from "drizzle-orm/libsql/migrator";
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import ShopPage from "@/app/[locale]/page";
import ReservePage from "@/app/[locale]/reserve/page";
import ReviewsPage from "@/app/[locale]/reviews/page";
import { PATCH, PUT } from "@/app/api/admin/reviews/route";
import { createDatabaseConnection, resetDatabaseForTests, type Database } from "@/db/client";
import { auditEntries, availability, packages, products, reviews, shops } from "@/db/schema";
import { recalculateReviewRollup } from "@/domain/reviews";
import { resetEnvForTests } from "@/lib/env";
import { dateKeyInTimezone } from "@/lib/format";
import { provisionAuthenticatedTestUser } from "../auth-fixture";

vi.mock("next/headers", () => ({ headers: async () => new Headers(), cookies: async () => ({ get: () => undefined }) }));
vi.mock("next/navigation", async (importOriginal) => ({ ...await importOriginal<object>(), usePathname: () => "/en", useSearchParams: () => new URLSearchParams(), useRouter: () => ({ push() {}, replace() {}, refresh() {} }) }));

// The rules about reviews that the owner approved on 2 January 2027 (#1506). All people are made up.
const SHOP = "shop-main";
const ZONE = "Europe/Helsinki";
const TODAY = dateKeyInTimezone(ZONE, new Date());
const WRITTEN = "2026-08-01T10:00:00.000Z";
const LOOKS = ["classic", "sato"] as const;
const LOCALES = ["fi", "en"] as const;
const directory = mkdtempSync(join(tmpdir(), "metsanilo-review-rules-"));
let database: Database;
let closeDatabase = () => {};
let count = 0;
let admin = "";

beforeEach(async () => {
  const url = `file:${join(directory, `test-${++count}.db`)}`;
  Object.assign(process.env, { TURSO_DATABASE_URL: url, SHOP_ID: SHOP });
  resetEnvForTests();
  resetDatabaseForTests();
  const connection = createDatabaseConnection(url);
  database = connection.database;
  closeDatabase = connection.close;
  await migrate(database, { migrationsFolder: "./drizzle" });
  await database.insert(shops).values({ id: SHOP, slug: SHOP, nameFi: "Kauppa", nameEn: "Shop", timezone: ZONE, active: true, pickupNameFi: "Nouto", pickupNameEn: "Pickup", pickupAddress: "Tie 1", pickupInstructionsFi: "Ohje", pickupInstructionsEn: "Info", pickupTime: "20:00" });
  await database.insert(products).values({ id: "bilberry", shopId: SHOP, code: "bilberry", slug: "bilberry", nameFi: "Mustikka", nameEn: "Bilberry", availableFrom: "2026-07-01", availableThrough: "2099-08-31" });
  await database.insert(packages).values({ id: "bilberry-5", shopId: SHOP, productId: "bilberry", labelFi: "5 l", labelEn: "5 l", volumeMl: 5000, priceCents: 3500 });
  await database.insert(availability).values({ id: "today", shopId: SHOP, productId: "bilberry", businessDate: TODAY, capacityMl: 90_000, cutoffOverride: "OPEN", updatedAt: WRITTEN });
  admin = (await provisionAuthenticatedTestUser(database, { id: "admin", shopId: SHOP, role: "ADMIN", email: "admin@example.test", password: "Disposable-test-password-506!" })).headers.get("cookie")!;
});
afterEach(() => { closeDatabase(); resetDatabaseForTests(); });
afterAll(() => rmSync(directory, { recursive: true, force: true }));

const write = async (id: string, values: Partial<typeof reviews.$inferInsert> = {}) => {
  await database.insert(reviews).values({ id, shopId: SHOP, displayName: `Name of ${id}`, rating: 5, originalText: `Own words of ${id}`, status: "APPROVED", publicationAcknowledgement: true, createdAt: WRITTEN, updatedAt: WRITTEN, ...values });
  await recalculateReviewRollup(database);
};
const stored = async (id: string) => (await database.query.reviews.findFirst({ where: eq(reviews.id, id) }))!;
async function send(route: typeof PUT, id: string, change: object) {
  const body = JSON.stringify({ id, expectedUpdatedAt: (await stored(id)).updatedAt, ...change });
  const response = await route(new Request("http://localhost/api/admin/reviews", { method: route === PUT ? "PUT" : "PATCH", headers: { cookie: admin, "content-type": "application/json" }, body }));
  return { status: response.status, body: await response.json() };
}

const pages = { home: ShopPage, reserve: ReservePage, reviews: ReviewsPage };
// The reservation opens with a bucket chosen: that is where Sato shows the average.
const draw = async (page: keyof typeof pages, locale: string) => renderToStaticMarkup(await (pages[page] as (props: object) => Promise<ReactNode>)({ params: Promise.resolve({ locale }), searchParams: Promise.resolve(page === "reserve" ? { product: "bilberry", package: "bilberry-5" } : {}) }));
/** Draws the page in every look and both languages. */
async function everywhere(page: keyof typeof pages, check: (html: string, where: string, look: typeof LOOKS[number], locale: typeof LOCALES[number]) => void) {
  for (const look of LOOKS) {
    await database.update(shops).set({ storefrontLook: look });
    for (const locale of LOCALES) check(await draw(page, locale), `${page}, ${look}, ${locale}`, look, locale);
  }
}

it("[REV-06] The shop shows only the customer's own words, and nobody can change them or the stars", async () => {
  // Staff wrote another text before this rule.
  await write("aino", { featured: true, displayText: "Better words by staff" });
  await write("pekka", { rating: 2, status: "PENDING", publicationAcknowledgement: true });
  const before = [await database.select().from(reviews), await database.select().from(shops)];

  for (const id of ["aino", "pekka"]) {
    for (const [field, value] of [["rating", 4], ["originalText", "Words that staff wrote"], ["displayText", "Words that staff wrote"]] as const) {
      // Together with a change that is allowed, so nothing of it may be saved.
      for (const [route, allowed] of [[PUT, { displayName: "Somebody else" }], [PATCH, { status: "HIDDEN" }]] as const) {
        expect(await send(route, id, { ...allowed, [field]: value }), `${id}, ${field}`).toMatchObject({ status: 422, body: { code: "VALIDATION_ERROR", fieldErrors: { [field]: expect.any(String) } } });
      }
    }
  }
  expect([await database.select().from(reviews), await database.select().from(shops)]).toEqual(before);
  expect(await database.select().from(auditEntries)).toEqual([]);

  for (const page of ["home", "reserve", "reviews"] as const) {
    await everywhere(page, (html, where, look) => {
      expect(html, where).not.toContain("Better words by staff");
      // Sato's reservation shows only the average.
      if (!(page === "reserve" && look === "sato")) expect(html, where).toContain("Own words of aino");
    });
  }
});

it("lets staff still change the name, the source and the shop's answer", async () => {
  await write("aino");
  expect((await send(PUT, "aino", { displayName: "Aino K.", acknowledgementSource: "PHONE" })).status).toBe(200);
  expect((await send(PATCH, "aino", { sellerReplyText: "Thank you!" })).status).toBe(200);
  expect(await stored("aino")).toMatchObject({ displayName: "Aino K.", acknowledgementSource: "PHONE", sellerReplyText: "Thank you!", rating: 5, originalText: "Own words of aino" });
});

describe("reviews on the home page", () => {
  it.each([1, 2, 3, 4])("refuses to feature a review with %s stars, and changes nothing", async (rating) => {
    await write("aino", { rating });
    const before = await stored("aino");
    expect(await send(PATCH, "aino", { featured: true })).toMatchObject({ status: 422, body: { code: "VALIDATION_ERROR", fieldErrors: { featured: "FIVE_STARS_ONLY" } } });
    expect(await stored("aino")).toEqual(before);
  });

  it("features a published review with 5 stars, and no other", async () => {
    await write("aino");
    await write("waiting", { status: "PENDING" });
    expect((await send(PATCH, "waiting", { featured: true })).status).toBe(422);
    expect((await send(PATCH, "aino", { featured: true })).status).toBe(200);
    expect([(await stored("aino")).featured, (await stored("waiting")).featured]).toEqual([true, false]);
  });

  it("lets staff stop featuring a review that was featured with fewer stars", async () => {
    await write("old", { rating: 4, featured: true });
    expect((await send(PATCH, "old", { featured: false })).status).toBe(200);
    expect((await stored("old")).featured).toBe(false);
  });

  it("shows only the chosen ones with 5 stars, and the Reviews page shows every published one", async () => {
    await write("chosen", { featured: true });
    await write("nobody-chose");
    await write("old", { rating: 4, featured: true });
    await write("bad", { rating: 1 });
    await write("rejected", { rating: 1, status: "REJECTED" });
    const seen = (html: string) => [...new Set([...html.matchAll(/Own words of ([a-z-]+)/g)].map(([, id]) => id))].sort();
    await everywhere("home", (html, where) => expect(seen(html), where).toEqual(["chosen"]));
    await everywhere("reviews", (html, where) => expect(seen(html), where).toEqual(["bad", "chosen", "nobody-chose", "old"]));
  });

  it("says that the shop picked them, with one link to all reviews", async () => {
    await write("chosen", { featured: true });
    const words = { fi: ["Asiakkaiden arvosteluja", "Valitsimme nämä itse", "Katso kaikki arvostelut"], en: ["Customer reviews", "Picked by us", "See all reviews"] };
    await everywhere("home", (html, where, _look, locale) => {
      const [title, picked, all] = words[locale];
      expect(html, where).toMatch(new RegExp(`<h2[^>]*>${title}</h2>`));
      const part = html.slice(html.indexOf(`>${title}</h2>`)).split("</section>")[0];
      expect(part, where).toContain(`>${picked}</p>`);
      const links = [...part.matchAll(/<a[^>]*href="([^"]+)"[^>]*>(.*?)<\/a>/g)].map(([, href, words]) => [href, words.replace(/<[^>]+>/g, "")]);
      expect(links, where).toEqual([[`/${locale}/reviews`, all]]);
    });
  });

  it("shows no review and no average while the shop hides its reviews", async () => {
    await write("chosen", { featured: true });
    await database.update(shops).set({ reviewsVisible: false });
    for (const page of ["home", "reserve"] as const) await everywhere(page, (html, where) => expect(html, where).not.toMatch(/Own words|published review|julkaistu/));
  });

  it("has no part for reviews when none is chosen, and Sato's reservation keeps the average of all", async () => {
    await write("nobody-chose", { rating: 4 });
    await write("old", { rating: 4, featured: true });
    await everywhere("home", (html, where) => expect(html, where).not.toMatch(/Own words|Customer reviews|Asiakkaiden arvosteluja|published review|julkaistua arvostelua/));
    await everywhere("reserve", (html, where, look) => {
      expect(html, where).not.toContain("Own words");
      if (look === "sato") expect(html, where).toMatch(/2 published reviews|2 julkaistua arvostelua/);
    });
  });
});
