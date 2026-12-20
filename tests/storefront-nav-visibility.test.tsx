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
import ReservePage from "@/app/[locale]/reserve/page";
import ReviewsPage from "@/app/[locale]/reviews/page";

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
    pickupTime: "20:00",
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
};

// Counts links across desktop navigation, the mobile menu and the footer.
const linkCount = (html: string, path: string) => html.split(`href="/en/${path}"`).length - 1;

const combinations = [true, false].flatMap((reviewsVisible) => [true, false].flatMap((howItWorksVisible) =>
  [true, false].map((aboutUsVisible) => ({ reviewsVisible, howItWorksVisible, aboutUsVisible }))));

describe("storefront navigation follows page-visibility settings", () => {
  it.each(Object.keys(pages) as Array<keyof typeof pages>)("links only visible pages on the %s page", async (page) => {
    // The reviews page itself returns 404 when reviews are hidden.
    for (const visibility of combinations.filter((v) => page !== "reviews" || v.reviewsVisible)) {
      await database.update(shops).set(visibility).where(eq(shops.id, "shop-main"));
      const html = renderToStaticMarkup(await pages[page]());
      const label = `${page} ${JSON.stringify(visibility)}`;

      expect(linkCount(html, "reviews"), label).toBe(visibility.reviewsVisible ? 3 : 0);
      expect(linkCount(html, "how-it-works"), label).toBe(visibility.howItWorksVisible ? 3 : 0);
      expect(linkCount(html, "about"), label).toBe(visibility.aboutUsVisible ? 3 : 0);
    }
  });
});
