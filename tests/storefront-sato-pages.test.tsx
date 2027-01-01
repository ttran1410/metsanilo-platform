import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { migrate } from "drizzle-orm/libsql/migrator";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("next/headers", () => ({ headers: async () => new Headers() }));
vi.mock("next/navigation", async (importOriginal) => ({ ...await importOriginal<object>(), usePathname: () => "/fi", useSearchParams: () => new URLSearchParams() }));

import AboutPage from "@/app/[locale]/about/page";
import HowItWorksPage from "@/app/[locale]/how-it-works/page";
import ReviewsPage from "@/app/[locale]/reviews/page";
import WriteReviewPage from "@/app/[locale]/reviews/write/page";
import EnglishCookiesPage from "@/app/en/cookies/page";
import EnglishPrivacyNoticePage from "@/app/en/privacy/page";
import FinnishCookiesPage from "@/app/fi/evasteet/page";
import FinnishPrivacyNoticePage from "@/app/fi/tietosuoja/page";
import { createDatabaseConnection, resetDatabaseForTests, type Database } from "@/db/client";
import { reviews, shopPaymentMethods, shops } from "@/db/schema";
import { resetEnvForTests } from "@/lib/env";

const directory = mkdtempSync(join(tmpdir(), "metsanilo-sato-pages-"));
let database: Database;
let close: () => void;

beforeAll(async () => {
  Object.assign(process.env, { TURSO_DATABASE_URL: `file:${join(directory, "test.db")}`, SHOP_ID: "shop-main" });
  resetEnvForTests(); resetDatabaseForTests();
  ({ database, close } = createDatabaseConnection(process.env.TURSO_DATABASE_URL!));
  await migrate(database, { migrationsFolder: join(process.cwd(), "drizzle") });
  await database.insert(shops).values({ id: "shop-main", slug: "main", nameFi: "Testi", nameEn: "Test", timezone: "Europe/Helsinki", storefrontLook: "sato", storefrontTheme: "forest-harvest", pickupNameFi: "Nouto", pickupNameEn: "Pickup", pickupAddress: "Address", pickupInstructionsFi: "Ohje", pickupInstructionsEn: "Instruction", pickupTime: "20:00", contactPhone: "+358401234567", contactEmail: "shop@example.test" });
  await database.insert(shopPaymentMethods).values((["BANK_TRANSFER", "CARD"] as const).map((method) => ({ id: method, shopId: "shop-main", method, enabled: false, updatedAt: "2027-07-01T10:00:00.000Z" })));
});
beforeEach(async () => {
  await database.delete(reviews);
  await database.update(shops).set({ storefrontLook: "sato", reviewsVisible: true, howItWorksVisible: true, aboutUsVisible: true, reviewCount: 0, ratingAvg: 5 });
});
afterAll(() => {
  resetDatabaseForTests(); close();
  rmSync(directory, { recursive: true, force: true });
});

const params = (locale = "fi") => ({ params: Promise.resolve({ locale }), searchParams: Promise.resolve({}) });
const draw = async (page: Promise<ReactNode>) => renderToStaticMarkup(await page).replaceAll("\u00a0", " ");
const review = (id: string, rating: number, more: Partial<typeof reviews.$inferInsert> = {}) => ({ id, shopId: "shop-main", displayName: `Asiakas ${id}`, reviewerName: `Asiakas ${id}`, rating, originalText: `Teksti ${id}`, status: "APPROVED" as const, publicationAcknowledgement: true, createdAt: `2027-07-0${rating}T10:00:00.000Z`, updatedAt: "2027-07-09T10:00:00.000Z", ...more });

const pages = {
  how: () => HowItWorksPage(params()), about: () => AboutPage(params()), reviews: () => ReviewsPage(params()), write: () => WriteReviewPage(params()),
  "privacy fi": () => FinnishPrivacyNoticePage(), "privacy en": () => EnglishPrivacyNoticePage(), "cookies fi": () => FinnishCookiesPage(), "cookies en": () => EnglishCookiesPage(),
};

describe.each(Object.entries(pages))("%s", (name, page) => {
  it("is drawn by Sato, with one heading, the menu and both legal links at the bottom", async () => {
    const html = await draw(page());
    expect(html).toContain('class="sato"');
    expect(html).not.toContain("storefront-header");
    expect(html.match(/<h1/g)).toHaveLength(1);
    const legal = name.endsWith("en") ? ["/en/privacy", "/en/cookies"] : ["/fi/tietosuoja", "/fi/evasteet"];
    for (const href of legal) expect(html.split("<footer")[1]).toContain(`href="${href}"`);
  });
});

it("changes the language of a page whose address has another name in the other one", async () => {
  const language = async (page: Promise<ReactNode>) => (await draw(page)).match(/<a[^>]*class="sato-language"[^>]*>/)![0].match(/href="([^"]+)"/)![1];
  expect(await language(FinnishPrivacyNoticePage())).toBe("/en/privacy");
  expect(await language(EnglishPrivacyNoticePage())).toBe("/fi/tietosuoja");
  expect(await language(FinnishCookiesPage())).toBe("/en/cookies");
  expect(await language(EnglishCookiesPage())).toBe("/fi/evasteet");
});

it("has a list of contents in the privacy notice, and each line leads to its part", async () => {
  const html = await draw(FinnishPrivacyNoticePage());
  const links = [...html.split('class="sato-contents"')[1].split("</nav>")[0].matchAll(/href="#([^"]+)">([^<]+)</g)];
  expect(links.length).toBeGreaterThan(4);
  for (const [, id, heading] of links) expect(html).toContain(`<section id="${id}"><h2>${heading}</h2>`);
  expect(html).not.toMatch(/rekisteriimme/);
});

it("tells how to pay in the one sentence made from the methods in Settings, once (#1198)", async () => {
  const html = await draw(HowItWorksPage(params()));
  const english = await draw(HowItWorksPage(params("en")));
  expect(html.split("Sinun ei tarvitse maksaa mitään etukäteen. Voit maksaa käteisellä tai MobilePaylla, kun noudat marjat tai kun tuomme ne sinulle.")).toHaveLength(2);
  expect(english.split("You don’t need to pay anything in advance. You can pay in cash or with MobilePay when you collect your berries or when we deliver them.")).toHaveLength(2);
  expect(html).not.toMatch(/Ei ennakkomaksua|Maksat vasta/);
  expect(html).toContain("Kerro varausnumero, nimesi ja puhelinnumerosi.");
});

it("says that a reservation can be cancelled on its own page only while that page is on (#1221)", async () => {
  const cancel = "Kerro varausnumero, nimesi ja puhelinnumerosi. Jos sinulla on linkki varauksesi sivulle, voit pyytää perumista myös siellä.";
  await database.update(shops).set({ orderPageVisible: true });
  expect(await draw(HowItWorksPage(params()))).toContain(cancel);
  await database.update(shops).set({ orderPageVisible: false });
  expect(await draw(HowItWorksPage(params()))).not.toContain("voit pyytää perumista");
});

describe("reviews", () => {
  it("shows the real average and how many gave each number of stars", async () => {
    await database.insert(reviews).values([review("5", 5, { verifiedBuyer: true, sellerReplyText: "Kiitos!" }), review("2", 2)]);
    await database.update(shops).set({ reviewCount: 2, ratingAvg: 3.5, starDistributionJson: JSON.stringify({ 5: 1, 4: 0, 3: 0, 2: 1, 1: 0 }) });
    const html = await draw(ReviewsPage(params()));
    expect(html).toContain("<strong>3,5</strong> / 5");
    expect(html).toContain("2 julkaistua arvostelua");
    expect([...html.matchAll(/width:(\d+)%/g)].map(([, width]) => width)).toEqual(["50", "0", "0", "50", "0"]);
    expect(html.match(/Vahvistettu ostaja<\/span>/g)).toHaveLength(1);
    expect(html).toContain("Vahvistettu ostaja tarkoittaa, että olemme tarkistaneet hänen ostaneen meiltä. Muiden arvostelujen kirjoittajia emme ole tarkistaneet.");
    expect(html).toContain("Kiitos!");
    expect(html).toContain('href="/fi/reviews/write"');
  });

  it("invites to the first one, without stars that nobody gave", async () => {
    const html = await draw(ReviewsPage(params()));
    expect(html).toContain("Ei vielä arvosteluja");
    expect(html).toContain('href="/fi/reviews/write"');
    expect(html).not.toMatch(/★|5,0|<select|Vahvistettu ostaja/);
  });

  it("leads from the address of the form to the popup's page in the shop before the redesign", async () => {
    await database.update(shops).set({ storefrontLook: "classic" });
    await expect(WriteReviewPage(params("en"))).rejects.toMatchObject({ digest: expect.stringContaining(";/en/reviews;") });
  });
});

it("opens no page that is turned off, and leaves it out of the menu", async () => {
  await database.update(shops).set({ reviewsVisible: false, howItWorksVisible: false, aboutUsVisible: false });
  for (const name of ["how", "about", "reviews", "write"] as const) await expect(pages[name]()).rejects.toMatchObject({ digest: expect.stringContaining("404") });
  const html = await draw(FinnishCookiesPage());
  expect(html).toContain('href="/fi/reserve"');
  expect(html).not.toMatch(/href="\/fi\/(reviews|how-it-works|about)"/);
});
