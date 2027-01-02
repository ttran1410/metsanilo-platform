import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { eq } from "drizzle-orm";
import { migrate } from "drizzle-orm/libsql/migrator";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

const request = vi.hoisted(() => ({ headers: new Headers(), afterwards: [] as (() => Promise<void>)[] }));
vi.mock("next/headers", () => ({ headers: async () => request.headers }));
vi.mock("next/navigation", async (original) => ({ ...await original<object>(), usePathname: () => "/fi", useSearchParams: () => new URLSearchParams() }));
vi.mock("next/server", async (original) => ({ ...await original<object>(), after: (work: () => Promise<void>) => { request.afterwards.push(work); } }));
vi.mock("@/domain/page-visits", { spy: true });

import AboutPage from "@/app/[locale]/about/page";
import BecomeAPickerPage from "@/app/[locale]/become-a-picker/page";
import HowItWorksPage from "@/app/[locale]/how-it-works/page";
import StorefrontNotFound from "@/app/[locale]/not-found";
import ShopPage from "@/app/[locale]/page";
import ReservePage from "@/app/[locale]/reserve/page";
import ReviewsPage from "@/app/[locale]/reviews/page";
import WriteReviewPage from "@/app/[locale]/reviews/write/page";
import EnglishCookiesPage from "@/app/en/cookies/page";
import EnglishPrivacyNoticePage from "@/app/en/privacy/page";
import FinnishCookiesPage from "@/app/fi/evasteet/page";
import FinnishPrivacyNoticePage from "@/app/fi/tietosuoja/page";
import RootNotFound from "@/app/not-found";
import FrontDoor from "@/app/page";
import { createDatabaseConnection, resetDatabaseForTests, type Database } from "@/db/client";
import { pageVisitCounts, products, shops } from "@/db/schema";
import { countVisit, visitSource } from "@/domain/page-visits";
import { saveStorefrontThemeDraft } from "@/domain/storefront-themes";
import { resetBetterAuthForTests } from "@/lib/better-auth";
import { resetEnvForTests } from "@/lib/env";
import { provisionAuthenticatedTestUser } from "./auth-fixture";

const directory = mkdtempSync(join(tmpdir(), "metsanilo-page-visits-"));
const PHONE = "Mozilla/5.0 (iPhone; CPU iPhone OS 19_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/19.1 Mobile/15E148 Safari/604.1";
const shop = (id: string) => ({ id, slug: id, nameFi: "Testi", nameEn: "Test", timezone: "Europe/Helsinki", pickupNameFi: "Nouto", pickupNameEn: "Pickup", pickupAddress: "Test", pickupInstructionsFi: "Test", pickupInstructionsEn: "Test" });
const berry = (id: string, shopId: string) => ({ id, shopId, slug: id, code: id, nameFi: "Mustikka", nameEn: "Bilberry", descriptionFi: "", descriptionEn: "", availableFrom: "2027-01-01", availableThrough: "2027-12-31" });
let database: Database;
let close: () => void;
let staff: string;

beforeAll(async () => {
  Object.assign(process.env, { TURSO_DATABASE_URL: `file:${join(directory, "test.db")}`, SHOP_ID: "shop-main", BETTER_AUTH_URL: "http://localhost:3000/api/auth/better", BETTER_AUTH_SECRET: "test-only-better-auth-secret-at-least-32-characters" });
  resetEnvForTests(); resetDatabaseForTests(); resetBetterAuthForTests();
  ({ database, close } = createDatabaseConnection(process.env.TURSO_DATABASE_URL!));
  await migrate(database, { migrationsFolder: join(process.cwd(), "drizzle") });
  await database.insert(shops).values([shop("shop-other"), shop("shop-main")]);
  await database.insert(products).values([berry("bilberry", "shop-main"), berry("elsewhere", "shop-other")]);
  staff = (await provisionAuthenticatedTestUser(database, { shopId: "shop-main", id: "admin", email: "admin@example.test", password: "Valid!pass123", role: "ADMIN" })).headers.get("cookie")!;
});
beforeEach(async () => {
  request.afterwards = [];
  request.headers = new Headers({ "user-agent": PHONE, host: "shop.example" });
  await database.delete(pageVisitCounts);
  await database.update(shops).set({ visitCountingEnabled: true, storefrontLook: "sato", reviewsVisible: true, howItWorksVisible: true, aboutUsVisible: true, pickersVisible: true, timezone: "Europe/Helsinki" });
});
afterAll(() => {
  resetDatabaseForTests(); resetBetterAuthForTests(); close();
  rmSync(directory, { recursive: true, force: true });
});

const rows = () => database.select().from(pageVisitCounts).orderBy(pageVisitCounts.day, pageVisitCounts.page, pageVisitCounts.source);
const totals = async () => Object.fromEntries((await rows()).map(({ page, source, productId, visits }) => [[page, source, productId].filter(Boolean).join(" "), visits]));
/** Opens a page and then does what the server does once it is sent. */
async function open(page: Promise<ReactNode>, headers: Record<string, string> = {}) {
  for (const [name, value] of Object.entries(headers)) request.headers.set(name, value);
  const html = renderToStaticMarkup(await page);
  for (const work of request.afterwards.splice(0)) await work();
  return html;
}
const at = <Query extends object>(query: Query = {} as Query, locale = "fi") => ({ params: Promise.resolve({ locale }), searchParams: Promise.resolve(query) });

describe("opening a page", () => {
  it("adds one to the page's total of the day, in both languages, and saves nothing else", async () => {
    await open(ShopPage(at()));
    await open(ShopPage(at({}, "en")));
    await open(HowItWorksPage(at()));
    await open(ReviewsPage(at()));
    await open(WriteReviewPage(at()));
    await open(AboutPage(at()));
    await open(BecomeAPickerPage(at()));
    await open(ReservePage(at()));
    expect(await totals()).toEqual({ "HOME UNKNOWN": 2, "HOW_IT_WORKS UNKNOWN": 1, "REVIEWS UNKNOWN": 1, "WRITE_REVIEW UNKNOWN": 1, "ABOUT UNKNOWN": 1, "BECOME_A_PICKER UNKNOWN": 1, "RESERVE UNKNOWN": 1 });
    expect(Object.keys((await rows())[0]).sort()).toEqual(["day", "page", "productId", "shopId", "source", "visits"]);
  });

  it("counts the source of a shared link on every page", async () => {
    for (const page of [ShopPage, ReservePage, HowItWorksPage, ReviewsPage, WriteReviewPage, AboutPage, BecomeAPickerPage]) await open(page(at({ from: "sms" })));
    expect(await totals()).toEqual({ "HOME SMS": 1, "RESERVE SMS": 1, "HOW_IT_WORKS SMS": 1, "REVIEWS SMS": 1, "WRITE_REVIEW SMS": 1, "ABOUT SMS": 1, "BECOME_A_PICKER SMS": 1 });
  });

  it("counts the source of a shared link and the berry of a reservation link", async () => {
    await open(ReservePage(at({ product: "bilberry", from: "facebook" })));
    // One that the shop does not have, and one of another shop.
    await open(ReservePage(at({ product: "<script>" })));
    await open(ReservePage(at({ product: "elsewhere" })));
    expect(await totals()).toEqual({ "RESERVE FACEBOOK bilberry": 1, "RESERVE UNKNOWN": 2 });
  });

  it("keeps the source on the way from the front door", async () => {
    const door = (from?: string | string[]) => FrontDoor({ searchParams: Promise.resolve({ from }) });
    await expect(door()).rejects.toMatchObject({ digest: expect.stringContaining(";/fi;") });
    await expect(door("whatsapp")).rejects.toMatchObject({ digest: expect.stringContaining(";/fi?from=whatsapp;") });
    await expect(door("a&b=//evil")).rejects.toMatchObject({ digest: expect.stringContaining(";/fi?from=a%26b%3D%2F%2Fevil;") });
    await expect(door(["sms", "sms"])).rejects.toMatchObject({ digest: expect.stringContaining(";/fi;") });
  });

  it("counts after the page is sent, and a failed count breaks nothing", async () => {
    const problem = vi.spyOn(console, "error").mockImplementation(() => {});
    vi.mocked(countVisit).mockClear().mockRejectedValueOnce(new Error("file:secret.db is locked"));
    const page = await ShopPage(at());
    expect(countVisit).not.toHaveBeenCalled();
    expect(renderToStaticMarkup(page)).toContain("<h1");
    await expect(request.afterwards[0]()).resolves.toBeUndefined();
    expect(problem.mock.calls).toEqual([["Visit not counted", { page: "HOME", errorType: "Error" }]]);
    problem.mockRestore();
    expect(await rows()).toEqual([]);
  });
});

describe("not counted", () => {
  // Staff are not counted while they try a look either.
  it("[REP-09] Visits count opened pages, not people. Signed-in staff are not counted", async () => {
    // One person, two openings.
    await open(ShopPage(at()));
    await open(ShopPage(at()));
    expect(await totals()).toEqual({ "HOME UNKNOWN": 2 });
    await database.delete(pageVisitCounts);
    await open(ShopPage(at()), { cookie: staff });
    await database.update(shops).set({ storefrontLook: "classic" });
    await saveStorefrontThemeDraft(database, { lookKey: "classic", themeKey: "nordic-ink" }, "admin");
    expect(await open(ShopPage(at()), { cookie: `${staff}; metsanilo-try-look=1` })).toContain("Nordic ink");
    expect(await open(ShopPage(at({ "look-preview": "classic.nordic-ink" })), { cookie: staff })).toContain('data-theme="nordic-ink"');
    expect(await rows()).toEqual([]);
  });

  it("pages that do not exist or are off, the privacy notice and Cookies", async () => {
    for (const page of [StorefrontNotFound, RootNotFound, FinnishPrivacyNoticePage, EnglishPrivacyNoticePage, FinnishCookiesPage, EnglishCookiesPage]) await open(page());
    await database.update(shops).set({ reviewsVisible: false, howItWorksVisible: false, aboutUsVisible: false, pickersVisible: false });
    for (const page of [ReviewsPage, WriteReviewPage, HowItWorksPage, AboutPage, BecomeAPickerPage]) await expect(open(page(at()))).rejects.toMatchObject({ digest: expect.stringContaining("404") });
    await expect(open(ShopPage(at({}, "sv")))).rejects.toMatchObject({ digest: expect.stringContaining("404") });
    expect(request.afterwards).toEqual([]);
    expect(await rows()).toEqual([]);
  });

  it("the review page of the shop before the redesign, which only leads to the reviews", async () => {
    await database.update(shops).set({ storefrontLook: "classic" });
    await expect(open(WriteReviewPage(at()))).rejects.toMatchObject({ digest: expect.stringContaining(";/fi/reviews;") });
    expect(request.afterwards).toEqual([]);
  });

  it("anything while the shop does not count", async () => {
    await database.update(shops).set({ visitCountingEnabled: false });
    await open(ShopPage(at()));
    expect(await rows()).toEqual([]);
  });
});

describe("the two texts", () => {
  it.each([
    ["Finnish Cookies", FinnishCookiesPage, "Laskemme sivujen avaukset"], ["English Cookies", EnglishCookiesPage, "We count page openings"],
    ["Finnish privacy notice", FinnishPrivacyNoticePage, "Laskemme myös, montako kertaa sivumme avataan"], ["Finnish basis", FinnishPrivacyNoticePage, "Peruste on oikeutettu etumme nähdä, miten kauppaamme käytetään."], ["English basis", EnglishPrivacyNoticePage, "The basis is our legitimate interest in seeing how our shop is used."], ["English privacy notice", EnglishPrivacyNoticePage, "We also count how many times our pages are opened"],
  ])("%s says that visits are counted only while they are", async (_name, page, words) => {
    for (const storefrontLook of ["classic", "sato"]) {
      await database.update(shops).set({ storefrontLook, visitCountingEnabled: true });
      expect(await open(page()), storefrontLook).toContain(words);
      await database.update(shops).set({ visitCountingEnabled: false });
      // Only the sentence about visits: the privacy notice also says that the public forms count sends (#1196).
      expect(await open(page()), storefrontLook).not.toContain(words);
    }
  });
});

describe("the total", () => {
  const home = { page: "HOME", source: "UNKNOWN" } as const;

  it("counts all who open the page at the same moment", async () => {
    await Promise.all(Array.from({ length: 12 }, () => countVisit(database, home)));
    expect((await rows()).map(({ visits }) => visits)).toEqual([12]);
  });

  it("follows the day of the shop's time zone", async () => {
    // Midnight in Finland is 21.00 UTC in summer, in New York 04.00.
    await countVisit(database, home, new Date("2027-07-20T20:59:59Z"));
    await countVisit(database, home, new Date("2027-07-20T21:00:00Z"));
    await database.update(shops).set({ timezone: "America/New_York" });
    await countVisit(database, { ...home, source: "SMS" }, new Date("2027-07-20T03:59:59Z"));
    expect((await rows()).map(({ day, source }) => [day, source])).toEqual([["2027-07-19", "SMS"], ["2027-07-20", "UNKNOWN"], ["2027-07-21", "UNKNOWN"]]);
  });

  it("belongs to one shop, with its own switch", async () => {
    await database.insert(pageVisitCounts).values({ shopId: "shop-other", day: "2027-07-20", ...home, visits: 7 });
    const now = new Date("2027-07-20T10:00:00Z");
    await countVisit(database, home, now);
    expect((await rows()).map(({ shopId, visits }) => [shopId, visits]).sort()).toEqual([["shop-main", 1], ["shop-other", 7]]);
    await database.update(shops).set({ visitCountingEnabled: false }).where(eq(shops.id, "shop-main"));
    await countVisit(database, home, now);
    expect((await rows()).map(({ visits }) => visits).sort()).toEqual([1, 7]);
  });
});

describe("where somebody came from", () => {
  const source = (headers: Record<string, string>, from?: unknown) => visitSource(new Headers({ "user-agent": PHONE, host: "shop.example", ...headers }), from);

  it.each([
    ["https://l.facebook.com/", "FACEBOOK"], ["https://m.facebook.com/", "FACEBOOK"], ["https://l.instagram.com/", "INSTAGRAM"], ["https://web.whatsapp.com/", "WHATSAPP"],
    ["https://www.google.com/", "GOOGLE"], ["https://www.google.fi/", "GOOGLE"], ["https://google.co.uk/", "GOOGLE"], ["android-app://com.google.android.googlequicksearchbox/", "GOOGLE"],
    ["https://mail.google.com/", "OTHER_SITE"], ["https://notfacebook.com/", "OTHER_SITE"], ["https://www.satakunta.example/marjat", "OTHER_SITE"],
    ["https://shop.example/fi", "INSIDE"], ["not an address", "UNKNOWN"],
  ])("%s is %s", (referer, expected) => expect(source({ referer })).toBe(expected));

  it("believes the shared link before the site, but not when somebody goes on inside the shop", () => {
    expect(source({ referer: "https://l.facebook.com/" }, "instagram")).toBe("INSTAGRAM");
    expect(source({}, "SMS")).toBe("SMS");
    for (const from of ["tiktok", "constructor", "", ["sms", "sms"], undefined]) expect(source({}, from)).toBe("UNKNOWN");
    expect(source({ referer: "https://shop.example/fi?from=facebook" }, "facebook")).toBe("INSIDE");
    expect(source({ "sec-fetch-site": "same-origin" }, "facebook")).toBe("INSIDE");
    // Behind the host's own proxy.
    expect(source({ host: "internal:3000", "x-forwarded-host": "shop.example", referer: "https://shop.example/en" })).toBe("INSIDE");
  });

  it.each([
    ["Googlebot", "Mozilla/5.0 AppleWebKit/537.36 (KHTML, like Gecko; compatible; Googlebot/2.1; +http://www.google.com/bot.html) Chrome/140.0.0.0 Safari/537.36"],
    ["Bing", "Mozilla/5.0 (compatible; bingbot/2.0; +http://www.bing.com/bingbot.htm)"],
    ["an AI crawler", "Mozilla/5.0 AppleWebKit/537.36 (KHTML, like Gecko; compatible; GPTBot/1.2; +https://openai.com/gptbot)"],
    ["the Facebook preview", "facebookexternalhit/1.1 (+http://www.facebook.com/externalhit_uatext.php)"],
    ["the WhatsApp preview", "WhatsApp/2.23.20.0 A"],
    ["the iMessage preview", "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_11_1) AppleWebKit/601.2.4 (KHTML, like Gecko) Version/9.0.1 Safari/601.2.4 facebookexternalhit/1.1 Facebot Twitterbot/1.0"],
    ["a headless browser", "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) HeadlessChrome/140.0.0.0 Safari/537.36"],
    ["curl", "curl/8.7.1"], ["a program without a name", ""],
  ])("does not count %s", (_name, userAgent) => expect(source({ "user-agent": userAgent })).toBeNull());

  it.each([
    ["Chrome on Android", "Mozilla/5.0 (Linux; Android 10; K) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Mobile Safari/537.36"],
    ["a CUBOT phone", "Mozilla/5.0 (Linux; Android 9; CUBOT X19) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/99.0.0.0 Mobile Safari/537.36"],
    ["the browser inside Facebook", `${PHONE} [FBAN/FBIOS;FBAV/530.0.0.40.75;FBDV/iPhone15,2]`],
    ["the browser inside Instagram", `${PHONE} Instagram 390.0.0.28.85 (iPhone15,2; iOS 19_1; fi_FI)`],
    ["the Google app", "Mozilla/5.0 (iPhone; CPU iPhone OS 19_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) GSA/380.0.1 Mobile/15E148 Safari/604.1"],
  ])("counts %s", (_name, userAgent) => expect(source({ "user-agent": userAgent })).toBe("UNKNOWN"));

  // The first name is the one on https.
  it.each(["__Secure-better-auth.session_token=x", "a=1; __Secure-better-auth.session_token=x", "a=1; better-auth.session_token=x"])("does not count a browser with the sign-in %s", (cookie) => expect(source({ cookie })).toBeNull());

  it("does not count a page that the browser loads before anybody opens it", () => {
    for (const headers of [{ "sec-purpose": "prefetch" }, { "sec-purpose": "prefetch;prerender" }, { purpose: "prefetch" }] as Record<string, string>[]) expect(source(headers)).toBeNull();
  });
});
