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
import WriteReviewPage from "@/app/[locale]/reviews/write/page";
import { DELETE, GET, PATCH, POST, PUT } from "@/app/api/admin/reviews/route";
import { PUT as SWITCH } from "@/app/api/admin/reviews/visibility/route";
import { GET as SHOP_REVIEWS, POST as WRITE } from "@/app/api/public/reviews/route";
import { createDatabaseConnection, resetDatabaseForTests, type Database } from "@/db/client";
import { auditEntries, availability, customers, orders, packages, products, reviews, shops } from "@/db/schema";
import { getOrMakeOrderLink } from "@/domain/order-links";
import { recalculateReviewRollup } from "@/domain/reviews";
import { resetEnvForTests } from "@/lib/env";
import { dateKeyInTimezone } from "@/lib/format";
import type { Role } from "@/lib/permissions";
import { provisionAuthenticatedTestUser } from "../auth-fixture";

vi.mock("next/headers", () => ({ headers: async () => new Headers(), cookies: async () => ({ get: () => undefined }) }));
vi.mock("next/navigation", async (importOriginal) => ({ ...await importOriginal<object>(), usePathname: () => "/en", useSearchParams: () => new URLSearchParams(), useRouter: () => ({ push() {}, replace() {}, refresh() {} }) }));

// The rules about reviews that the owner approved on 2 January 2027 (#1506, #1512). All people are made up.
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
async function send(route: typeof PUT, id: string, change: object, cookie = admin) {
  const body = JSON.stringify({ id, expectedUpdatedAt: (await stored(id)).updatedAt, ...change });
  const response = await route(new Request("http://localhost/api/admin/reviews", { method: route === PUT ? "PUT" : "PATCH", headers: { cookie, "content-type": "application/json" }, body }));
  return { status: response.status, body: await response.json() };
}

const publish = (id: string, cookie = admin) => send(PATCH, id, { status: "APPROVED" }, cookie);
const signIn = async (role: Role) => (await provisionAuthenticatedTestUser(database, { id: role, shopId: SHOP, role, email: `own-${role.toLowerCase()}@example.test`, password: "Disposable-test-password-506!" })).headers.get("cookie")!;
/** Staff write down what a customer said. */
async function add(name: string, more: object = {}, cookie = admin) {
  const response = await POST(new Request("http://localhost/api/admin/reviews", { method: "POST", headers: { cookie, "content-type": "application/json" }, body: JSON.stringify({ displayName: name, rating: 5, originalText: `Own words of ${name}`, acknowledgementSource: "PHONE", ...more }) }));
  return { status: response.status, id: (await response.json()).data?.id as string };
}
const remove = async (id: string) => (await DELETE(new Request(`http://localhost/api/admin/reviews?${new URLSearchParams({ id, expectedUpdatedAt: (await stored(id)).updatedAt })}`, { method: "DELETE", headers: { cookie: admin } }))).status;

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

/** Whose words the page shows. */
const seen = (html: string) => [...new Set([...html.matchAll(/Own words of ([a-z-]+)/g)].map(([, id]) => id))].sort();

it('[REV-05] For berries bought before the website, staff can choose the customer. The review then says "Verified buyer"', async () => {
  // A saved customer without an order.
  await database.insert(customers).values({ id: "riitta", shopId: SHOP, name: "Riitta Esimerkki", mobile: "+358405550101", createdAt: WRITTEN, updatedAt: WRITTEN });
  // Sato also explains the words above the list: that is not a badge.
  const badges = (html: string) => html.match(/(Verified buyer|Vahvistettu ostaja)(?! (means|tarkoittaa))/g)?.length ?? 0;
  const worker = await signIn("STAFF");
  const added = await add("riitta", { customerId: "riitta" }, worker);
  expect(added.status).toBe(201);
  const other = await add("somebody");
  await write("written-in-the-shop", { status: "PENDING" });
  for (const id of [added.id, other.id, "written-in-the-shop"]) expect((await publish(id)).status).toBe(200);
  await everywhere("reviews", (html, where) => {
    expect(seen(html), where).toEqual(["riitta", "somebody", "written-in-the-shop"]);
    expect(badges(html), where).toBe(1);
  });
  // The same for a review that the customer wrote.
  expect((await send(PATCH, "written-in-the-shop", { action: "link_identity", customerId: "riitta" })).status).toBe(200);
  await everywhere("reviews", (html, where) => expect(badges(html), where).toBe(2));
  for (const id of [added.id, "written-in-the-shop"]) expect(await stored(id)).toMatchObject({ customerId: "riitta", orderId: null, verifiedBuyer: true });
});

it("[REV-07] If staff change the name on a review, it must be published again", async () => {
  await write("aino", { reviewerName: "Aino E.", displayName: "Aino E.", featured: true });
  for (const [route, name] of [[PATCH, "Aino K."], [PUT, "Aino L."]] as const) {
    expect((await send(route, "aino", { action: "publication_identity", isAnonymous: false, reviewerName: name, displayName: route === PUT ? name : undefined, consentSource: "PHONE", consentNote: "Asked by phone" })).status).toBe(200);
    for (const page of ["home", "reviews"] as const) await everywhere(page, (html, where) => expect(html, where).not.toMatch(/Own words|Aino/));
    expect(await database.query.shops.findFirst()).toMatchObject({ reviewCount: 0 });
    expect((await publish("aino")).status).toBe(200);
    await everywhere("reviews", (html, where) => expect(html, where).toContain(name));
  }
  // The edit form sends the name also by itself. That never changes what visitors see.
  expect((await send(PUT, "aino", { displayName: "Somebody else" })).status).toBe(200);
  await everywhere("reviews", (html, where) => {
    expect(html, where).toContain("Aino L.");
    expect(html, where).not.toContain("Somebody else");
  });
});

it.each<[Role, boolean]>([["STAFF", false], ["MANAGER", true], ["ADMIN", true], ["CONTENT_CREATOR", true]])("[REV-08] Workers can add a review but not publish it. Managers, admins and content creators can publish: %s", async (role, mayPublish) => {
  const cookie = await signIn(role);
  const [one, several] = [await add("one", {}, cookie), await add("several", {}, cookie)];
  expect([one.status, several.status]).toEqual([201, 201]);
  expect((await publish(one.id, cookie)).status).toBe(mayPublish ? 200 : 403);
  const { updatedAt } = await stored(several.id);
  const together = await PATCH(new Request("http://localhost/api/admin/reviews", { method: "PATCH", headers: { cookie, "content-type": "application/json" }, body: JSON.stringify({ action: "bulk_moderate", status: "APPROVED", reviews: [{ id: several.id, expectedUpdatedAt: updatedAt }] }) }));
  expect(together.status).toBe(mayPublish ? 200 : 403);
  for (const { id } of [one, several]) expect((await stored(id)).status).toBe(mayPublish ? "APPROVED" : "PENDING");
});

it.each(["rejected with a reason", "deleted"])("[REV-09] A published review leaves the shop when staff reject it with a reason, or delete it: %s", async (how) => {
  await write("leaves", { featured: true });
  await write("stays", { rating: 3, featured: false });
  await everywhere("home", (html, where) => expect(seen(html), where).toEqual(["leaves"]));
  await everywhere("reviews", (html, where) => expect(seen(html), where).toEqual(["leaves", "stays"]));
  if (how === "deleted") {
    expect(await remove("leaves")).toBe(200);
    expect(await stored("leaves")).toBeUndefined();
  } else {
    expect((await send(PATCH, "leaves", { status: "REJECTED", rejectionReason: "UNRELATED" })).status).toBe(200);
    expect(await stored("leaves")).toMatchObject({ status: "REJECTED", rejectionReason: "UNRELATED" });
  }
  await everywhere("home", (html, where) => expect(seen(html), where).toEqual([]));
  await everywhere("reviews", (html, where) => expect(seen(html), where).toEqual(["stays"]));
  // Its stars leave too.
  expect(await database.query.shops.findFirst()).toMatchObject({ reviewCount: 1, ratingAvg: 3 });
});

it("[REV-10] Reviews are switched off: customers see none and cannot write one. Staff can still work with them", async () => {
  await write("aino", { featured: true });
  await database.update(shops).set({ orderPageVisible: true });
  await database.insert(orders).values({
    id: "one", shopId: SHOP, publicReference: "R-ONE", idempotencyKey: "one", productId: "bilberry", packageId: "bilberry-5", productNameFi: "Mustikka", productNameEn: "Bilberry", packageLabelFi: "5 l", packageLabelEn: "5 l", quantity: 1, volumeMl: 5000, itemSubtotalCents: 3500,
    fulfillmentDate: TODAY, completedAt: new Date().toISOString(), fulfillmentMethod: "PICKUP", customerName: "Aino Esimerkki", mobile: "+358405550101", locale: "fi", status: "PICKED_UP", createdAt: WRITTEN, updatedAt: WRITTEN,
  });
  await getOrMakeOrderLink(database, { orderId: "one", askForReview: false, actor: "admin", access: { canUpdate: true, canReadReviews: true } });
  const linkToken = (await database.query.orderLinks.findFirst())!.token;
  const writeOne = async (more: object = {}) => (await WRITE(new Request("http://localhost/api/public/reviews", { method: "POST", body: JSON.stringify({ displayName: "Aino E.", rating: 5, reviewText: "Very good berries", publicationAcknowledgement: true, locale: "en", ...more }) }))).status;
  const turn = async (visible: boolean) => expect((await SWITCH(new Request("http://localhost/api/admin/reviews/visibility", { method: "PUT", headers: { cookie: admin, "content-type": "application/json" }, body: JSON.stringify({ visible }) }))).status).toBe(200);
  const forCustomers = async () => (await (await SHOP_REVIEWS(new Request("http://localhost/api/public/reviews?locale=en"))).json()).data;

  await turn(false);
  for (const page of ["home", "reserve"] as const) await everywhere(page, (html, where) => expect(html, where).not.toMatch(/Own words|published review|julkaistu/));
  for (const look of LOOKS) {
    await database.update(shops).set({ storefrontLook: look });
    for (const locale of LOCALES) for (const page of [ReviewsPage, WriteReviewPage]) {
      await expect(page({ params: Promise.resolve({ locale }), searchParams: Promise.resolve({}) }), `${look}, ${locale}`).rejects.toHaveProperty("digest", "NEXT_HTTP_ERROR_FALLBACK;404");
    }
  }
  expect(await forCustomers()).toMatchObject({ reviews: [], rollup: { ratingAvg: 0, reviewCount: 0 } });
  expect([await writeOne(), await writeOne({ linkToken })]).toEqual([404, 409]);
  expect(await database.select().from(reviews)).toHaveLength(1);

  const added = await add("pekka");
  expect(added.status).toBe(201);
  const list = await GET(new Request("http://localhost/api/admin/reviews?page=1", { headers: { cookie: admin } }));
  expect((await list.json()).data.items).toHaveLength(2);
  expect((await publish(added.id)).status).toBe(200);
  expect((await send(PATCH, added.id, { sellerReplyText: "Thank you!" })).status).toBe(200);
  expect((await send(PATCH, "aino", { status: "REJECTED", rejectionReason: "SPAM" })).status).toBe(200);
  expect(await remove("aino")).toBe(200);
  expect(await forCustomers()).toMatchObject({ reviews: [] });

  // On again, the same requests work, so only the switch refused them.
  await turn(true);
  await everywhere("reviews", (html, where) => expect(seen(html), where).toEqual(["pekka"]));
  expect([await writeOne(), await writeOne({ linkToken })]).toEqual([201, 201]);
});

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

describe("[REV-11] The home page shows only 5-star reviews that staff chose. With none, that part is hidden. The Reviews page shows all published ones", () => {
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
    await write("waiting", { status: "PENDING" });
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
