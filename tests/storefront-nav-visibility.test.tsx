import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { renderToStaticMarkup } from "react-dom/server";
import { eq } from "drizzle-orm";
import { migrate } from "drizzle-orm/libsql/migrator";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createDatabaseConnection, resetDatabaseForTests, type Database } from "@/db/client";
import { shops } from "@/db/schema";
import { resetEnvForTests } from "@/lib/env";
import ShopPage from "@/app/[locale]/page";
import { OrderForm } from "@/app/[locale]/order-form";
import ReservePage from "@/app/[locale]/reserve/page";
import ReviewsPage from "@/app/[locale]/reviews/page";
import HowItWorksPage from "@/app/[locale]/how-it-works/page";
import AboutPage from "@/app/[locale]/about/page";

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
  home: () => ShopPage({ params: Promise.resolve({ locale: "en" }), searchParams: Promise.resolve({}) }),
  reserve: () => ReservePage({ params: Promise.resolve({ locale: "en" }), searchParams: Promise.resolve({}) }),
  reviews: () => ReviewsPage({ params: Promise.resolve({ locale: "en" }) }),
  "how-it-works": () => HowItWorksPage({ params: Promise.resolve({ locale: "en" }) }),
  about: () => AboutPage({ params: Promise.resolve({ locale: "en" }) }),
};
type PageName = keyof typeof pages;

// The setting that turns a page itself off; it then answers 404.
const ownSetting: Partial<Record<PageName, keyof Visibility>> = { reviews: "reviewsVisible", "how-it-works": "howItWorksVisible", about: "aboutUsVisible" };

// Counts links across desktop navigation, the mobile menu and the footer.
const linkCount = (html: string, path: string) => html.split(`href="/en/${path}"`).length - 1;

type Visibility = { reviewsVisible: boolean; howItWorksVisible: boolean; aboutUsVisible: boolean };
const combinations: Visibility[] = [true, false].flatMap((reviewsVisible) => [true, false].flatMap((howItWorksVisible) =>
  [true, false].map((aboutUsVisible) => ({ reviewsVisible, howItWorksVisible, aboutUsVisible }))));

it("gives the reservation form the shop's country and usual city (#1172)", async () => {
  const form = async () => {
    const find = (node: unknown): Record<string, unknown> | undefined => {
      if (Array.isArray(node)) return node.map(find).find(Boolean);
      const { type, props } = (node ?? {}) as { type?: unknown; props?: Record<string, unknown> };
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
describe.each([{ active: true }, { active: false }])("storefront pages follow page-visibility settings (shop active: $active)", ({ active }) => {
  // A paused shop's home and reserve pages have no menu yet (#917).
  const pageNames = (Object.keys(pages) as PageName[]).filter((page) => active || !["home", "reserve"].includes(page));

  it.each(pageNames)("the %s page links only visible pages, shows the contact details and is 404 when off", async (page) => {
    for (const visibility of combinations) {
      await database.update(shops).set({ ...visibility, active }).where(eq(shops.id, "shop-main"));
      const label = `${page} ${JSON.stringify({ ...visibility, active })}`;
      const setting = ownSetting[page];
      if (setting && !visibility[setting]) {
        await expect(pages[page](), label).rejects.toHaveProperty("digest", "NEXT_HTTP_ERROR_FALLBACK;404");
        continue;
      }
      const html = renderToStaticMarkup(await pages[page]());

      expect(linkCount(html, "reviews"), label).toBe(visibility.reviewsVisible ? 3 : 0);
      expect(linkCount(html, "how-it-works"), label).toBe(visibility.howItWorksVisible ? 3 : 0);
      expect(linkCount(html, "about"), label).toBe(visibility.aboutUsVisible ? 3 : 0);
      expect(html, label).toContain('href="tel:+358401234567"');
      expect(html, label).toContain('href="mailto:shop@example.test"');
    }
  });
});
