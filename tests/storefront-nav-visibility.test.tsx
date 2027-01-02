import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { renderToStaticMarkup } from "react-dom/server";
import { eq } from "drizzle-orm";
import { migrate } from "drizzle-orm/libsql/migrator";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { createDatabaseConnection, resetDatabaseForTests, type Database } from "@/db/client";
import { reviews, shopPaymentMethods, shops } from "@/db/schema";
import { resetEnvForTests } from "@/lib/env";
import ShopPage from "@/app/[locale]/page";
import { loadHome, loadReserve } from "@/app/[locale]/_shop/load";
import { classic } from "@/app/[locale]/_looks/classic";
import { OrderForm } from "@/app/[locale]/_looks/classic/order-form";
import ReservePage from "@/app/[locale]/reserve/page";
import ReviewsPage from "@/app/[locale]/reviews/page";
import HowItWorksPage from "@/app/[locale]/how-it-works/page";
import AboutPage from "@/app/[locale]/about/page";
import BecomeAPickerPage from "@/app/[locale]/become-a-picker/page";
import EnglishCookiesPage from "@/app/en/cookies/page";
import EnglishPrivacyNoticePage from "@/app/en/privacy/page";
import FinnishCookiesPage from "@/app/fi/evasteet/page";
import FinnishPrivacyNoticePage from "@/app/fi/tietosuoja/page";
import { BROWSER_STORAGE } from "@/lib/browser-storage";

vi.mock("next/headers", () => ({ headers: async () => new Headers() }));
// Sato's language link reads the address.
vi.mock("next/navigation", async (importOriginal) => ({ ...await importOriginal<object>(), usePathname: () => "/en", useSearchParams: () => new URLSearchParams() }));

const directory = mkdtempSync(join(tmpdir(), "metsanilo-nav-visibility-"));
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
    pickupTime: "20:00", contactPhone: "+358401234567", contactEmail: "shop@example.test",
  });
});

afterAll(() => {
  closeDatabase();
  rmSync(directory, { recursive: true, force: true });
});

const pages = {
  home: (locale = "en") => ShopPage({ params: Promise.resolve({ locale }), searchParams: Promise.resolve({}) }),
  reserve: (locale = "en") => ReservePage({ params: Promise.resolve({ locale }), searchParams: Promise.resolve({}) }),
  reviews: () => ReviewsPage({ params: Promise.resolve({ locale: "en" }), searchParams: Promise.resolve({}) }),
  "how-it-works": () => HowItWorksPage({ params: Promise.resolve({ locale: "en" }), searchParams: Promise.resolve({}) }),
  about: () => AboutPage({ params: Promise.resolve({ locale: "en" }), searchParams: Promise.resolve({}) }),
  "become-a-picker": () => BecomeAPickerPage({ params: Promise.resolve({ locale: "en" }), searchParams: Promise.resolve({}) }),
};
type PageName = keyof typeof pages;

// The setting that turns a page itself off; it then answers 404.
const ownSetting: Partial<Record<PageName, keyof Visibility>> = { reviews: "reviewsVisible", "how-it-works": "howItWorksVisible", about: "aboutUsVisible", "become-a-picker": "pickersVisible" };

// Counts links across desktop navigation, the mobile menu and the footer.
const linkCount = (html: string, path: string) => html.split(`href="/en/${path}"`).length - 1;

type Visibility = { reviewsVisible: boolean; howItWorksVisible: boolean; aboutUsVisible: boolean; pickersVisible: boolean };
const combinations: Visibility[] = [true, false].flatMap((reviewsVisible) => [true, false].flatMap((howItWorksVisible) =>
  [true, false].flatMap((aboutUsVisible) => [true, false].map((pickersVisible) => ({ reviewsVisible, howItWorksVisible, aboutUsVisible, pickersVisible })))));

it("gives the reservation form the shop's country and usual city (#1172)", async () => {
  const form = async () => {
    const find = (node: unknown): Record<string, unknown> | undefined => {
      if (Array.isArray(node)) return node.map(find).find(Boolean);
      const { type, props } = (node ?? {}) as { type?: unknown; props?: Record<string, unknown> };
      // The page of the look is a component of its own, so look inside it.
      if (type === classic.ReservePage) return find((classic.ReservePage as (props: unknown) => unknown)(props));
      return type === OrderForm ? props : props && find(props.children);
    };
    return find(await pages.reserve());
  };
  expect(await form()).toMatchObject({ country: "FI", usualCity: "Pori" });
  await database.update(shops).set({ country: "NO", usualCity: "" }).where(eq(shops.id, "shop-main"));
  expect(await form()).toMatchObject({ country: "NO", usualCity: "" });
  await database.update(shops).set({ country: "FI", usualCity: "Pori" }).where(eq(shops.id, "shop-main"));
});

// Pausing the web shop (`active: false`) only stops web orders; the page settings and contact details stay (#1158).
// In every look: the shop before the redesign, and Sato (#1186).
describe.each(["classic", "sato"].flatMap((storefrontLook) => [{ active: true, storefrontLook }, { active: false, storefrontLook }]))("storefront pages follow page-visibility settings (look $storefrontLook, shop active: $active)", ({ active, storefrontLook }) => {
  afterAll(() => database.update(shops).set({ storefrontLook: "classic" }).where(eq(shops.id, "shop-main")));
  it.each(Object.keys(pages) as PageName[])("the %s page links only visible pages, shows the contact details and is 404 when off", async (page) => {
    for (const visibility of combinations) {
      await database.update(shops).set({ ...visibility, active, storefrontLook }).where(eq(shops.id, "shop-main"));
      const label = `${page} ${JSON.stringify({ ...visibility, active, storefrontLook })}`;
      const setting = ownSetting[page];
      if (setting && !visibility[setting]) {
        await expect(pages[page](), label).rejects.toHaveProperty("digest", "NEXT_HTTP_ERROR_FALLBACK;404");
        continue;
      }
      const html = renderToStaticMarkup(await pages[page]());
      // Sato's reservation shows its footer only after the steps.
      const footer = !(storefrontLook === "sato" && page === "reserve" && active);
      const shown = footer ? 3 : 2;

      expect(linkCount(html, "reviews"), label).toBe(visibility.reviewsVisible ? shown : 0);
      expect(linkCount(html, "how-it-works"), label).toBe(visibility.howItWorksVisible ? shown : 0);
      expect(linkCount(html, "about"), label).toBe(visibility.aboutUsVisible ? shown : 0);
      // Only at the bottom, never in the menu at the top (#1186).
      expect(linkCount(html, "become-a-picker"), label).toBe(visibility.pickersVisible && footer ? 1 : 0);
      if (visibility.pickersVisible && footer) expect(html.slice(html.indexOf("<footer")), label).toContain('href="/en/become-a-picker"');
      // No floating reserve button over the picker form on a phone.
      if (page === "become-a-picker") expect(html, label).not.toContain("mobile-reserve-cta");
      expect(html, label).toContain('href="tel:+358401234567"');
      // The steps of Sato's reservation show the phone, and the email only without one.
      if (footer) expect(html, label).toContain('href="mailto:shop@example.test"');
      // Always at the bottom, whatever is hidden (#1251).
      if (footer) expect(html.slice(html.indexOf("<footer")), label).toMatch(/href="\/en\/privacy".*href="\/en\/cookies"/);
    }
  });
});

it("shows the chosen reviews on the home and reservation pages only while the shop shows its reviews", async () => {
  const setVisible = (reviewsVisible: boolean) => database.update(shops).set({ reviewsVisible }).where(eq(shops.id, "shop-main"));
  await database.insert(reviews).values({ id: "chosen", shopId: "shop-main", displayName: "Aino E.", rating: 5, originalText: "Fresh berries", status: "APPROVED", featured: true, createdAt: "2026-07-01T09:00:00.000Z", updatedAt: "2026-07-01T09:00:00.000Z" });
  try {
    for (const visible of [true, false]) {
      await setVisible(visible);
      for (const page of ["home", "reserve"] as const) expect(renderToStaticMarkup(await pages[page]()).includes("Fresh berries"), `${page}, visible ${visible}`).toBe(visible);
    }
  } finally {
    await setVisible(true);
    await database.delete(reviews).where(eq(reviews.id, "chosen"));
  }
});

it("gives a look only the settings it may show, because a look can pass them to the browser", async () => {
  const shown = ["aboutUsVisible", "chatEnabled", "contactEmail", "contactPhone", "howItWorksVisible", "logoUrl", "pickersVisible", "reviewsVisible", "storefrontLook", "storefrontTheme"];
  expect(Object.keys((await loadHome("en"))!.shop).sort()).toEqual(shown);
  expect(Object.keys((await loadReserve("en", {}))!.shop).sort()).toEqual(shown);
});

it("gives the reservation only the ways to pay that are on in Settings (#1141)", async () => {
  await database.update(shops).set({ active: true });
  const methods = async () => (await loadReserve("en", {}))!.reservation!.paymentMethods;
  expect(await methods()).toEqual(["CASH", "BANK_TRANSFER", "MOBILEPAY", "CARD", "OTHER"]);
  await database.insert(shopPaymentMethods).values({ id: "off", shopId: "shop-main", method: "CARD", enabled: false, updatedAt: "2027-07-01T08:00:00.000Z" });
  expect(await methods()).toEqual(["CASH", "BANK_TRANSFER", "MOBILEPAY", "OTHER"]);
  await database.delete(shopPaymentMethods);
});

describe("a paused web shop (#917)", () => {
  const set = (values: Partial<typeof shops.$inferInsert>) => database.update(shops).set(values).where(eq(shops.id, "shop-main"));
  beforeEach(() => set({ active: false, contactPhone: "+358401234567", contactEmail: "shop@example.test" }));
  afterAll(() => set({ active: true, contactPhone: "+358401234567", contactEmail: "shop@example.test" }));

  it.each([
    ["home", "fi", "Verkkovaraukset ovat tauolla", "Soita +358 40 123 4567"],
    ["home", "en", "Online reservations are paused", "Call +358 40 123 4567"],
    ["reserve", "fi", "Verkkovaraukset ovat tauolla", "Soita +358 40 123 4567"],
    ["reserve", "en", "Online reservations are paused", "Call +358 40 123 4567"],
  ] as const)("the %s page says so in %s, with ways to reach the shop and nothing to reserve", async (page, locale, title, call) => {
    const paused = renderToStaticMarkup(await pages[page](locale));
    expect(paused).toContain(title);
    expect(paused).toContain(call);
    expect(paused).toContain('href="sms:+358401234567"');
    expect(paused.match(/<h1/g)).toHaveLength(1);
    // The menu and the footer keep their three links to the page.
    expect(paused.split(`href="/${locale}/reserve`)).toHaveLength(4);
    expect(paused).not.toMatch(/Seuraava nouto|Next pickup|reserve-title/);

    await set({ active: true });
    const open = renderToStaticMarkup(await pages[page](locale));
    expect(open).not.toContain(title);
    expect(open).toMatch(page === "home" ? /Valitse omasi|Choose yours/ : /reserve-title/);
  });

  it("offers email when the shop has no phone number, and no button without either", async () => {
    await set({ contactPhone: "" });
    const email = renderToStaticMarkup(await pages.home());
    expect(email).toContain("Send us an email");
    expect(email).not.toMatch(/href="(tel|sms):|Call or send/);
    await set({ contactEmail: "" });
    const neither = renderToStaticMarkup(await pages.home());
    expect(neither).toContain("Online reservations are paused");
    expect(neither).not.toMatch(/href="(tel|sms|mailto):|Send us/);
  });

  it("keeps its own message for a shop that does not exist", async () => {
    process.env.SHOP_ID = "shop-missing";
    resetEnvForTests();
    try {
      for (const page of ["home", "reserve"] as const) {
        const html = renderToStaticMarkup(await pages[page]());
        expect(html).toContain("Shop is not configured.");
        expect(html).not.toContain("paused");
      }
    } finally {
      process.env.SHOP_ID = "shop-main";
      resetEnvForTests();
    }
  });
});

describe("the privacy notice and the Cookies page (#1251)", () => {
  const set = (values: Partial<typeof shops.$inferInsert>) => database.update(shops).set(values).where(eq(shops.id, "shop-main"));
  afterAll(() => set({ contactPhone: "+358401234567", contactEmail: "", businessName: "", businessId: "" }));

  it.each([
    ["fi", FinnishCookiesPage, "Kauppa ei tallenna evästeitä, kun katselet ja varaat", "/en/cookies", "/fi/tietosuoja"],
    ["en", EnglishCookiesPage, "The shop stores no cookies when you look around and reserve", "/fi/evasteet", "/en/privacy"],
  ] as const)("Cookies says what is stored in %s, from the list, and links to the other language and the notice", async (locale, Page, title, otherLanguage, notice) => {
    await set({ contactPhone: "+358401234567", storefrontTheme: "midnight-spruce" });
    const html = renderToStaticMarkup(await Page());
    expect(html).toContain('data-theme="midnight-spruce"');
    for (const part of [title, `href="${otherLanguage}"`, `href="${notice}"`, 'href="tel:+358401234567"', "metsanilo-chat", ...BROWSER_STORAGE.filter(({ who }) => who === "staff").flatMap(({ key, purpose, time }) => [key, purpose[locale], time[locale].replaceAll("'", "&#x27;")])]) expect(html).toContain(part);
    await set({ contactPhone: "", storefrontTheme: "forest-harvest" });
    expect(renderToStaticMarkup(await Page())).not.toContain("tel:");
  });

  it.each([
    ["fi", FinnishPrivacyNoticePage, "Rekisterinpitäjä on Marja Oy (Y-tunnus 1234567-1).", "Rekisterinpitäjä on METSÄNILO.", "/en/privacy", "/fi/evasteet"],
    ["en", EnglishPrivacyNoticePage, "The data controller is Marja Oy (business ID 1234567-1).", "The data controller is METSÄNILO.", "/fi/tietosuoja", "/en/cookies"],
  ] as const)("the notice names the company from Settings in %s and links to Cookies", async (_locale, Page, company, withoutCompany, otherLanguage, cookies) => {
    await set({ businessName: "Marja Oy", businessId: "1234567-1" });
    const html = renderToStaticMarkup(await Page());
    for (const part of [company, `href="${otherLanguage}"`, `href="${cookies}"`]) expect(html).toContain(part);
    await set({ businessName: "", businessId: "" });
    expect(renderToStaticMarkup(await Page())).toContain(withoutCompany);
  });

  it.each([["fi", FinnishPrivacyNoticePage], ["en", EnglishPrivacyNoticePage]] as const)("the notice gives the email from Settings in %s, and always has one (#1519)", async (_locale, Page) => {
    const addresses = async () => [...renderToStaticMarkup(await Page()).matchAll(/<a[^>]*href="mailto:([^"]+)"[^>]*>([^<]+)</g)].map(([, href, text]) => [href, text]);
    await set({ contactEmail: "tiedot@marja.example" });
    expect(new Set((await addresses()).flat())).toEqual(new Set(["tiedot@marja.example"]));
    await set({ contactEmail: "" });
    const [own, ...others] = await addresses();
    expect(own[0]).toMatch(/@/);
    expect(own[1]).toBe(own[0]);
    expect(others).toEqual([]);
  });

  it.each([
    ["fi", FinnishPrivacyNoticePage, "Kirjanpitäjämme saa kirjanpitoa varten tiedot myynneistä ja marjoista, jotka ostamme poimijoilta. Niissä on asiakkaan tai poimijan nimi, päivä, marjat ja summa.", "Voit pyytää meiltä lisätietoa siirrosta ja kopion näistä ehdoista.", "näkee vain METSÄNILOn"],
    ["en", EnglishPrivacyNoticePage, "For bookkeeping, our accountant gets details of our sales and of the berries we buy from pickers. They include the name of the customer or picker, the day, the berries and the sum.", "You can ask us for more information about the transfer and for a copy of these terms.", "only METSÄNILO staff"],
  ] as const)("the notice says in %s who else gets data, and how to ask about a transfer (#1519, #1531)", async (_locale, Page, accountant, copy, onlyStaff) => {
    const html = renderToStaticMarkup(await Page());
    expect(html).toContain(accountant);
    expect(html).toContain(copy);
    expect(html).not.toContain(onlyStaff);
  });
});
