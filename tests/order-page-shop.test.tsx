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
vi.mock("next/navigation", async (original) => ({ ...await original<object>(), usePathname: () => "/fi/order/x", useRouter: () => ({ refresh: () => undefined }), useSearchParams: () => new URLSearchParams() }));
vi.mock("next/server", async (original) => ({ ...await original<object>(), after: () => { throw new Error("an order's page was counted as a visit"); } }));

import OrderLinkPage, { dynamic, generateMetadata } from "@/app/[locale]/order/[token]/page";
import EnglishPrivacyNoticePage from "@/app/en/privacy/page";
import FinnishPrivacyNoticePage from "@/app/fi/tietosuoja/page";
import { createDatabaseConnection, resetDatabaseForTests, type Database } from "@/db/client";
import { orderCustomerIdentityReviews, orderLinks, orderPayments, orders, packages, products, reviews, shops } from "@/db/schema";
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
  for (const table of [reviews, orderCustomerIdentityReviews, orderLinks, orderPayments, orders]) await database.delete(table);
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

  const place = { pickupName: "Porin tori", pickupAddress: "Kauppatori 1, 28100 Pori", pickupInstructions: "Punainen auto", pickupTime: "20:00", deliveryFeeCents: 0, finalTotalCents: 9400, completedAt: null };
  const DELIVERY = { fulfillmentMethod: "DELIVERY", pickupName: null, pickupAddress: null, pickupInstructions: null, pickupTime: null } as const;
  it.each<[string, Values, string | null, string | null]>([
    ["2027-08-09", { status: "CONFIRMED" }, "Nähdään torstaina 12.8.", "See you on Thursday 12 August."],
    ["2027-08-12", { status: "PICKING" }, "Nähdään tänään.", "See you today."],
    ["2027-08-12", { status: "READY" }, "Voit noutaa ne tänään klo 20.00 mennessä.", "You can pick them up today by 20:00."],
    ["2027-08-11", { status: "READY" }, "Voit noutaa ne torstaina 12.8. klo 20.00 mennessä.", "You can pick them up on Thursday 12 August by 20:00."],
    ["2027-08-13", { status: "READY" }, null, null],
    ["2027-08-09", { status: "CONFIRMED", ...DELIVERY }, "Tuomme marjat torstaina 12.8.", "We bring the berries on Thursday 12 August."],
    ["2027-08-12", { status: "READY", ...DELIVERY }, "Tuomme ne tänään.", "We bring them today."],
    ["2027-08-12", { status: "OUT_FOR_DELIVERY", ...DELIVERY }, "Tuomme ne tänään.", "We bring them today."],
    ["2027-08-13", { status: "OUT_FOR_DELIVERY", ...DELIVERY }, null, null],
  ])("says when, on %s: %o", async (day, values, fi, en) => {
    vi.setSystemTime(new Date(`${day}T09:00:00.000Z`));
    await change({ ...place, ...values });
    for (const [locale, lead] of [["fi", fi], ["en", en]] as const) {
      const { body } = await read(locale);
      expect(body.match(/^<h1.*?<\/h1>(?:<p[^>]*>(.*?)<\/p>)?/)![1] ?? null).toBe(lead);
    }
  });

  it("shows the place, the price, how to pay and the steps of a pickup", async () => {
    await change({ ...place, status: "CONFIRMED", createdAt: "2027-08-09T06:05:00.000Z", contactedAt: "2027-08-09T11:12:00.000Z" });
    const { text, body } = await read();
    expect(text).toContain("Varaus saatu , Valmis ma 9.8. klo 09.05 Vahvistettu , Valmis ma 9.8. klo 14.12 Valmis noudettavaksi Noudettu");
    expect(text).toContain("Torstai 12.8. klo 20.00 mennessä Paikka Porin tori Kauppatori 1, 28100 Pori Punainen auto Avaa kartta");
    expect(text).toMatch(/Hinta 94 € Sinun ei tarvitse maksaa mitään etukäteen\. Voit maksaa .+ Varausnumero/);
    expect(text).toContain("Jos et pääse tulemaan, kerro meille mahdollisimman pian.");
    expect(body).toContain('href="https://www.google.com/maps/search/?api=1&amp;query=Kauppatori%201%2C%2028100%20Pori"');
    expect((await read("en")).text).toContain("Reservation received , Done Mon 9 Aug, 09:05 Confirmed , Done Mon 9 Aug, 14:12 Ready for pickup Collected");
  });

  it("shows what is known of the price of a delivery, and never the address", async () => {
    await change({ ...place, ...DELIVERY, status: "CONFIRMED", deliveryFeeCents: null, finalTotalCents: null });
    let { text } = await read();
    expect(text).toContain("Paikka Kotiinkuljetus Antamaasi osoitteeseen Hinta 94 € Kuljetuksen hinta sovitaan erikseen Sinun");
    expect(text).not.toMatch(/Salakuja|Ulvila|Avaa kartta/);
    await change({ deliveryFeeCents: 800, finalTotalCents: 10200, status: "OUT_FOR_DELIVERY" });
    ({ text } = await read());
    expect(text).toContain("Hinta 102 € Sisältää kuljetuksen 8 € Sinun");
    expect(text).toMatch(/Vahvistettu , Valmis Matkalla , Valmis Toimitettu/);
    await change({ deliveryFeeCents: 0, finalTotalCents: 9400 });
    expect((await read()).text).toContain("Hinta 94 € Sisältää kuljetuksen Sinun");
  });

  it.each([
    [{ fulfillmentMethod: "PICKUP" }, "Jos et pääse tulemaan, kerro meille mahdollisimman pian. En pääse tulemaan Jos haluat vaihtaa päivää, soita tai lähetä viesti.", "If you can’t come, please tell us as soon as possible. I can’t come To change the day, call or send a message.",
      "Pyysit varauksen perumista Kerroit, ettet pääse tulemaan. Varaus on voimassa, kunnes vahvistamme perumisen. Jos pääsetkin tulemaan, soita tai lähetä viesti."],
    [DELIVERY, "Jos et voi ottaa toimitusta vastaan, kerro meille mahdollisimman pian. En voi ottaa toimitusta vastaan Jos haluat vaihtaa päivää, soita tai lähetä viesti.", "If you can’t take the delivery, please tell us as soon as possible. I can’t take the delivery To change the day, call or send a message.",
      "Pyysit varauksen perumista Kerroit, ettet voi ottaa toimitusta vastaan. Varaus on voimassa, kunnes vahvistamme perumisen. Jos voitkin ottaa sen vastaan, soita tai lähetä viesti."],
  ] as const)("lets the customer ask to cancel until the berries leave, with words for the way they get them (#1221): %o", async (values, fi, en, asked) => {
    await change({ ...place, ...values, status: "CONFIRMED" });
    expect((await read()).text).toContain(fi);
    expect((await read("en")).text).toContain(en);
    await database.update(shops).set({ contactPhone: "" });
    expect((await read()).text).toContain("Jos haluat vaihtaa päivää, lähetä sähköpostia.");
    await database.update(shops).set({ contactEmail: "" });
    const alone = (await read()).text;
    expect(alone).toMatch(/En pääse tulemaan|En voi ottaa toimitusta vastaan/);
    expect(alone).not.toContain("vaihtaa päivää");
    await database.update(shops).set({ contactPhone: "+358405550123" });
    await change({ cancelAskedAt: "2027-08-11T06:50:00.000Z" });
    const waiting = (await read()).text;
    expect(waiting).toContain(asked);
    expect(waiting).not.toMatch(/Nähdään|Tuomme|kerro meille|vaihtaa päivää/);
    // It stays on an order that moved on.
    await change({ status: values.fulfillmentMethod === "DELIVERY" ? "OUT_FOR_DELIVERY" : "PICKED_UP" });
    expect((await read()).text).not.toMatch(/perumista|En pääse|En voi ottaa|kerro meille/);
  });

  it("says that the order is paid, or what is left, and how to pay only while something is", async () => {
    await change({ ...place, status: "CONFIRMED" });
    const pay = (id: string, amountCents: number) => database.insert(orderPayments).values({ id, shopId: "shop-main", orderId: "one", kind: "PAYMENT", amountCents, method: "CASH", idempotencyKey: id, recordedAt: "2027-08-09T09:00:00.000Z", actor: "u1" });
    await pay("first", 5000);
    let { text } = await read();
    expect(text).toContain("Hinta 94 € Maksamatta 44 €");
    expect(text).toContain("Voit maksaa");
    await pay("rest", 4400);
    ({ text } = await read());
    expect(text).toContain("Hinta 94 € Maksettu");
    expect(text).not.toMatch(/Voit maksaa|Maksamatta/);
  });

  it("leads back to reserving after a cancelled or missed order, but not while the shop is paused", async () => {
    for (const status of ["CANCELLED", "NO_SHOW"] as const) {
      await change({ ...place, status });
      const { text, body } = await read();
      expect(body).toContain('href="/fi/reserve"');
      expect(text).not.toMatch(/94 €|Porin tori|Vahvistettu/);
    }
    await change({ status: "CANCELLED" });
    expect((await read()).text).toContain("Voit varata uudelleen milloin vain.");
    await database.update(shops).set({ active: false });
    const { text, body } = await read();
    expect(body).not.toContain('href="/fi/reserve"');
    expect(text).not.toContain("Voit varata uudelleen");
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

it("tells about the page, and that we may ask for a review, in the privacy notice only while it is on", async () => {
  const notice = async () => renderToStaticMarkup(await FinnishPrivacyNoticePage());
  const english = async () => renderToStaticMarkup(await EnglishPrivacyNoticePage());
  expect(await notice()).toContain("Uudella varauksella on oma sivu, joka avataan yksityisellä linkillä. Myös vanhemmalla varauksella voi olla sellainen.");
  expect(await notice()).toContain("Kun olet saanut marjat, voimme lähettää sinulle viestin ja kysyä, millainen kokemus oli.");
  expect(await english()).toContain("A new reservation has its own page, which opens with a private link. An older reservation can have one too.");
  expect(await english()).toContain("After you have received the berries, we may send you a message and ask how it was.");
  expect(await notice()).toContain("Linkki lakkaa toimimasta 3 kuukautta sen jälkeen, kun varaus on päättynyt, kun teimme linkin tai kun viimeksi pyysimme arvostelua.");
  expect(await notice()).toContain("Voit myös pyytää sivulla varauksen perumista. Tallennamme, milloin pyysit sitä.");
  expect(await notice()).toContain("kirjoitat arvostelun, pyydät varauksen perumista, käytät");
  await database.update(shops).set({ orderPageVisible: false });
  expect(await notice()).not.toContain("yksityisellä linkillä");
  expect(await notice()).not.toContain("millainen kokemus oli");
  expect(await english()).not.toContain("ask how it was");
});

it("has no text under 17 px in the old look, and only sizes that follow the browser's", () => {
  const css = readFileSync("src/app/[locale]/_looks/classic/classic.css", "utf8").split("\n").filter((line) => line.startsWith(".classic-order")).join("\n");
  const sizes = [...css.matchAll(/font-size: ([^;}]+)/g)].map(([, size]) => size);
  expect(sizes.length).toBeGreaterThan(5);
  for (const size of sizes) expect(parseFloat(size.replace("clamp(", "")), size).toBeGreaterThanOrEqual(1.0625);
  expect(css).not.toMatch(/font-size: [\d.]+px/);
});
