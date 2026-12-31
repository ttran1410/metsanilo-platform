import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { inspect } from "node:util";
import { renderToStaticMarkup } from "react-dom/server";
import { eq, sql } from "drizzle-orm";
import { migrate } from "drizzle-orm/libsql/migrator";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

const request = vi.hoisted(() => ({ headers: new Headers() }));
vi.mock("next/headers", () => ({ headers: async () => request.headers }));
vi.mock("next/navigation", async (original) => ({ ...await original<object>(), usePathname: () => "/fi/order/x", useSearchParams: () => new URLSearchParams() }));
vi.mock("next/server", async (original) => ({ ...await original<object>(), after: () => { throw new Error("an order's page was counted as a visit"); } }));

import OrderLinkPage, { dynamic, generateMetadata } from "@/app/[locale]/order/[token]/page";
import FinnishPrivacyNoticePage from "@/app/fi/tietosuoja/page";
import { createDatabaseConnection, resetDatabaseForTests, type Database } from "@/db/client";
import { orderCustomerIdentityReviews, orderLinks, orders, packages, products, reviews, shops } from "@/db/schema";
import { STOREFRONT_LOOK_KEYS } from "@/domain/storefront-looks";
import { resetEnvForTests } from "@/lib/env";
import nextConfig from "../next.config";

/** The customer's page behind the private link of an order (#1218). All people are made up. */
const TOKEN = "0123456789abcdef0123456789abcdef";
const directory = mkdtempSync(join(tmpdir(), "metsanilo-order-page-"));
let database: Database;
let close: () => void;

beforeAll(async () => {
  Object.assign(process.env, { TURSO_DATABASE_URL: `file:${join(directory, "test.db")}`, SHOP_ID: "shop-main" });
  resetEnvForTests(); resetDatabaseForTests();
  ({ database, close } = createDatabaseConnection(process.env.TURSO_DATABASE_URL!));
  await migrate(database, { migrationsFolder: join(process.cwd(), "drizzle") });
  await database.insert(shops).values(["shop-main", "shop-other"].map((id) => ({ id, slug: id, nameFi: "Testi", nameEn: "Test", timezone: "Europe/Helsinki", pickupNameFi: "Nouto", pickupNameEn: "Pickup", pickupAddress: "Katu 1", pickupInstructionsFi: "Ohje", pickupInstructionsEn: "Help" })));
  await database.insert(products).values({ id: "blue", shopId: "shop-main", code: "BLUE", slug: "blue", nameFi: "Mustikka", nameEn: "Blueberry", availableFrom: "2027-06-01", availableThrough: "2027-09-30" });
  await database.insert(packages).values({ id: "box", shopId: "shop-main", productId: "blue", labelFi: "10 litraa", labelEn: "10 litres", volumeMl: 10000, priceCents: 4700 });
});
beforeEach(async () => {
  vi.useFakeTimers({ toFake: ["Date"], now: new Date("2027-08-15T09:00:00.000Z") });
  request.headers = new Headers({ "user-agent": "Mozilla/5.0 (iPhone)", host: "shop.example" });
  for (const table of [reviews, orderCustomerIdentityReviews, orderLinks, orders]) await database.delete(table);
  await database.update(shops).set({ orderPageVisible: true, reviewsVisible: true, visitCountingEnabled: true, active: true, storefrontLook: "sato", contactPhone: "+358405550123", contactEmail: "shop@example.fi" });
  await database.insert(orders).values({
    id: "one", shopId: "shop-main", publicReference: "R-EE57FDC16A", idempotencyKey: "one", productId: "blue", packageId: "box", productNameFi: "Mustikka", productNameEn: "Blueberry", packageLabelFi: "10 litraa", packageLabelEn: "10 litres",
    quantity: 2, volumeMl: 20000, itemSubtotalCents: 9400, fulfillmentDate: "2027-08-12", completedAt: "2027-08-13T13:40:00.000Z", fulfillmentMethod: "PICKUP", customerName: "Päivi Maria Mäkisalmi", mobile: "+358405550116", email: "paivi@example.fi",
    streetAddress: "Salakuja 7", postalCode: "28100", city: "Ulvila", notes: "Ring twice", locale: "fi", status: "PICKED_UP", createdAt: "2027-08-01T09:00:00.000Z", updatedAt: "2027-08-13T13:40:00.000Z",
  });
  await database.insert(orderLinks).values({ id: "link", shopId: "shop-main", orderId: "one", token: TOKEN, createdAt: "2027-08-01T09:00:00.000Z", createdBy: "public" });
});
afterAll(() => { vi.useRealTimers(); resetDatabaseForTests(); resetEnvForTests(); close(); rmSync(directory, { recursive: true, force: true }); });

type Values = Partial<typeof orders.$inferInsert>;
const change = (values: Values) => database.update(orders).set(values).where(eq(orders.id, "one"));
const html = async (locale = "fi", token = TOKEN) => renderToStaticMarkup(await OrderLinkPage({ params: Promise.resolve({ locale, token }) }));
/** The part between the menu and the footer, as text. */
const read = async (locale = "fi", token = TOKEN) => {
  const page = await html(locale, token);
  const body = page.slice(page.indexOf("<h1"), page.indexOf("<footer"));
  return { title: body.match(/<h1[^>]*>(.*?)<\/h1>/)![1], text: body.replace(/<[^>]+>/g, " ").replace(/&nbsp;|\u00a0/g, " ").replace(/\s+/g, " "), form: body.includes("<form"), body };
};

it("shows the review form after the handover, with the short name and no field for a contact", async () => {
  const { title, text, form, body } = await read();
  expect([title, form]).toEqual(["Kiitos, Päivi!", true]);
  expect(text).toContain("Mustikka, 2 × 10 l ämpäri (20 l)");
  // The day of the handover, not the planned one.
  expect(text).toContain("Noudettu 13.8.");
  expect(text).toContain("Vahvistettu ostaja");
  expect(body).toContain('value="Päivi M."');
  expect(text).toContain("Voit muuttaa nimeä.");
  expect(body).not.toMatch(/checked|name="contact"/);
});

it.each(STOREFRONT_LOOK_KEYS)("gives the browser no full name, phone, email, address or note of the customer (%s)", async (storefrontLook) => {
  await database.update(shops).set({ storefrontLook });
  // Everything the page and its scripts get, also what is not drawn.
  const page = await OrderLinkPage({ params: Promise.resolve({ locale: "fi", token: TOKEN }) });
  const all = JSON.stringify(page, (key, value) => key === "_owner" || key === "_store" ? undefined : value) + await html();
  for (const secret of ["Mäkisalmi", "Maria", "5550116", "555 0116", "paivi@", "Salakuja", "28100", "Ulvila", "Ring twice", "9400"]) expect(all, secret).not.toContain(secret);
});

describe.each(STOREFRONT_LOOK_KEYS)("in the look %s", (storefrontLook) => {
  beforeEach(() => database.update(shops).set({ storefrontLook }));

  it.each<[Values, string, string, boolean?]>([
    [{ status: "NEW" }, "Hei Päivi, saimme varauksesi", "Hello Päivi, we have your reservation"],
    [{ status: "CONFIRMED" }, "Varauksesi on vahvistettu", "Your reservation is confirmed"],
    [{ status: "PICKING" }, "Varauksesi on vahvistettu", "Your reservation is confirmed"],
    [{ status: "READY" }, "Marjasi ovat valmiina", "Your berries are ready"],
    [{ status: "READY", fulfillmentMethod: "DELIVERY" }, "Marjasi on pakattu", "Your berries are packed"],
    [{ status: "OUT_FOR_DELIVERY", fulfillmentMethod: "DELIVERY" }, "Marjasi ovat matkalla", "Your berries are on the way"],
    [{ status: "DELIVERED", fulfillmentMethod: "DELIVERY" }, "Kiitos, Päivi!", "Thank you, Päivi!", true],
    [{ status: "REFUNDED" }, "Kiitos, Päivi!", "Thank you, Päivi!", true],
    [{ status: "CANCELLED" }, "Varauksesi on peruttu", "Your reservation is cancelled"],
    [{ status: "CANCELLED_BY_CUSTOMER" }, "Varauksesi on peruttu", "Your reservation is cancelled"],
    [{ status: "CUSTOMER_DECLINED" }, "Varauksesi on peruttu", "Your reservation is cancelled"],
    [{ status: "REJECTED" }, "Varauksesi on peruttu", "Your reservation is cancelled"],
    [{ status: "NO_SHOW" }, "Varausta ei noudettu", "The reservation was not collected"],
  ])("says how the order is doing: %o", async (values, fi, en, form = false) => {
    await change(values);
    for (const [locale, title] of [["fi", fi], ["en", en]]) {
      const page = await read(locale);
      expect(page).toMatchObject({ title, form });
      expect(page.text).toContain("+358 40 555 0123");
      if (!form) expect(page.text).toMatch(/R-EE57FDC16A/);
      if (!form) expect(page.text).toContain(locale === "fi" ? "Torstai 12.8." : "Thursday 12 August");
    }
  });

  it("thanks without a form when the review is sent, reviews are hidden, or the customer is unclear", async () => {
    await database.update(orderLinks).set({ reviewSentAt: "2027-08-14T09:00:00.000Z" });
    expect(await read()).toMatchObject({ title: "Kiitos arvostelusta!", form: false, text: expect.stringContaining("Luemme jokaisen arvostelun ennen julkaisua.") });
    await database.update(orderLinks).set({ reviewSentAt: null });
    await database.update(shops).set({ reviewsVisible: false });
    expect(await read()).toMatchObject({ title: "Kiitos, Päivi!", form: false, text: expect.stringContaining("Toivottavasti marjat maistuvat.") });
    await database.update(shops).set({ reviewsVisible: true });
    await database.insert(orderCustomerIdentityReviews).values({ id: "unclear", shopId: "shop-main", orderId: "one", reason: "NAME_MISMATCH", candidateIdsJson: "[]", status: "PENDING", createdAt: "2027-08-01T09:00:00.000Z" });
    expect(await read("en")).toMatchObject({ title: "Thank you, Päivi!", form: false });
  });

  it("gives the same answer for a wrong link, one that was turned off, another shop's, and a page that is off", async () => {
    const wrong = await html("fi", "f".repeat(32));
    expect(await read("fi", "f".repeat(32))).toMatchObject({ title: "Linkki ei toimi", text: expect.stringMatching(/Tarkista viesti tai soita meille\..*\+358 40 555 0123/) });
    // The address itself is the only difference: the link to the other language has it.
    const same = async (token: string) => expect((await html("fi", token)).replaceAll(token, "f".repeat(32))).toBe(wrong);
    await same("not-a-secret");
    await database.update(shops).set({ orderPageVisible: false });
    await same(TOKEN);
    await database.update(shops).set({ orderPageVisible: true });
    expect((await read()).title).toBe("Kiitos, Päivi!");
    await database.update(orderLinks).set({ shopId: "shop-other" });
    await same(TOKEN);
    await database.delete(orderLinks);
    await same(TOKEN);
  });

  it("says that a link has ended, and whom to call", async () => {
    vi.setSystemTime(new Date("2027-11-14T10:00:00.000Z"));
    const { title, text } = await read("en");
    expect(title).toBe("This link has ended");
    expect(text).toContain("Call or send a message and we will help.");
    expect(text).not.toMatch(/Päivi|Blueberry|R-EE/);
  });

  it("leads to the same page in the other language, and works while the shop is paused", async () => {
    await database.update(shops).set({ active: false });
    expect(await read()).toMatchObject({ title: "Kiitos, Päivi!", form: true });
    expect(await html()).toContain(`href="/en/order/${TOKEN}"`);
    expect(await html("en")).toContain(`href="/fi/order/${TOKEN}"`);
  });
});

it("offers email when the shop has no phone number", async () => {
  await database.update(shops).set({ contactPhone: "" });
  const { text, body } = await read("fi", "f".repeat(32));
  expect(text).toContain("Tarkista viesti tai lähetä meille sähköpostia.");
  expect(body).toContain('href="mailto:shop@example.fi"');
  expect(body).not.toMatch(/tel:|sms:|wa\.me/);
});

it("says the year of an old order", async () => {
  await change({ historicalEntry: true, fulfillmentDate: "2025-08-14" });
  await database.update(orderLinks).set({ createdAt: "2027-08-14T09:00:00.000Z" });
  expect((await read()).text).toContain("Noudettu 14.8.2025");
  expect((await read("en")).text).toContain("Collected 14 August 2025");
});

it("keeps the address from search engines, other websites, caches and previews, for every link", async () => {
  const metadata = await generateMetadata({ params: Promise.resolve({ locale: "fi", token: TOKEN }) });
  expect(metadata).toEqual({ title: "Varauksesi | METSÄNILO", description: null, alternates: null, openGraph: { title: "METSÄNILO" }, twitter: { title: "METSÄNILO", card: "summary" }, robots: { index: false, follow: false }, referrer: "no-referrer" });
  const rule = (await nextConfig.headers!()).find(({ source }) => source === "/:locale(fi|en)/order/:path*")!;
  expect(Object.fromEntries(rule.headers.map(({ key, value }) => [key, value]))).toEqual({ "Referrer-Policy": "no-referrer", "X-Robots-Tag": "noindex, nofollow" });
  // Next.js then sends "private, no-store" by itself.
  expect(dynamic).toBe("force-dynamic");
  const { ignore } = (nextConfig.logging as { incomingRequests: { ignore: RegExp[] } }).incomingRequests;
  for (const locale of ["fi", "en"]) expect(ignore.some((pattern) => pattern.test(`/${locale}/order/${TOKEN}`))).toBe(true);
});

it("does not name the address in the error when the database fails", async () => {
  await database.run(sql`ALTER TABLE order_links RENAME TO order_links_away`);
  try {
    const error = await OrderLinkPage({ params: Promise.resolve({ locale: "fi", token: TOKEN }) }).then(() => undefined, (reason: unknown) => reason);
    expect(error).toBeInstanceOf(Error);
    expect(inspect(error, { depth: 9 })).not.toContain(TOKEN);
  } finally {
    await database.run(sql`ALTER TABLE order_links_away RENAME TO order_links`);
  }
});

it("tells about the page in the privacy notice only while it is on", async () => {
  const notice = async () => renderToStaticMarkup(await FinnishPrivacyNoticePage());
  expect(await notice()).toContain("Linkki lakkaa toimimasta 3 kuukautta sen jälkeen, kun varaus on päättynyt, kun teimme linkin tai kun viimeksi pyysimme arvostelua.");
  await database.update(shops).set({ orderPageVisible: false });
  expect(await notice()).not.toContain("yksityisellä linkillä");
});

it("has no text under 17 px in the old look, and only sizes that follow the browser's", () => {
  const css = readFileSync("src/app/[locale]/_looks/classic/classic.css", "utf8").split("\n").filter((line) => line.startsWith(".classic-order")).join("\n");
  const sizes = [...css.matchAll(/font-size: ([^;}]+)/g)].map(([, size]) => size);
  expect(sizes.length).toBeGreaterThan(5);
  for (const size of sizes) expect(parseFloat(size.replace("clamp(", "")), size).toBeGreaterThanOrEqual(1.0625);
  expect(css).not.toMatch(/font-size: [\d.]+px/);
});
