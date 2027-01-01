import { mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, posix } from "node:path";
import { renderToStaticMarkup } from "react-dom/server";
import { eq } from "drizzle-orm";
import { migrate } from "drizzle-orm/libsql/migrator";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import StorefrontNotFound from "@/app/[locale]/not-found";
import RootNotFound from "@/app/not-found";
import { createDatabaseConnection, resetDatabaseForTests, type Database } from "@/db/client";
import { shops } from "@/db/schema";
import { isFinishedLook, newStorefrontLooks, STOREFRONT_LOOK_KEYS, storefrontAppearance, storefrontLook } from "@/domain/storefront-looks";
import { resetEnvForTests } from "@/lib/env";
import { ADMIN_REQUESTED_PATH_HEADER } from "@/lib/safe-redirect";

const request = vi.hoisted(() => ({ headers: new Headers() }));
vi.mock("next/headers", () => ({ headers: async () => request.headers }));
// The header of Sato reads the address for its link to the other language.
vi.mock("next/navigation", async (original) => ({ ...await original<typeof import("next/navigation")>(), usePathname: () => "/en/abc", useSearchParams: () => new URLSearchParams() }));

describe("which look and theme a shop page gets", () => {
  it.each([
    ["the shop's own", { storefrontLook: "classic", storefrontTheme: "arctic-mist" }, "arctic-mist"],
    ["classic and its first theme for an unknown look", { storefrontLook: "gone", storefrontTheme: "gone" }, "forest-harvest"],
    ["the first theme for an unknown one", { storefrontLook: "classic", storefrontTheme: "gone" }, "forest-harvest"],
    ["never a name that every object has", { storefrontLook: "constructor", storefrontTheme: "toString" }, "forest-harvest"],
    ["both defaults without a shop", undefined, "forest-harvest"],
  ])("is %s", (_name, shop, themeKey) => {
    expect(storefrontAppearance(shop)).toEqual({ lookKey: "classic", themeKey });
  });

  it("keeps all five themes of the shop before the redesign, and does not offer it as a look", () => {
    expect(storefrontLook("classic").themes.map(({ key }) => key)).toEqual(["forest-harvest", "nordic-ink", "berry-season", "arctic-mist", "midnight-spruce"]);
    expect(newStorefrontLooks()).not.toContain("classic");
  });

  it("can publish Sato, now that it has every page (#1143)", () => {
    expect(newStorefrontLooks()).toEqual(["sato"]);
    expect(isFinishedLook("sato")).toBe(true);
    expect(isFinishedLook("classic")).toBe(true);
  });
});

const APP = "src/app";
const LOOKS = `${APP}/[locale]/_looks`;
const SHOP = `${APP}/[locale]/_shop`;

function filesIn(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => entry.isDirectory() ? filesIn(`${dir}/${entry.name}`) : /\.(tsx?|css)$/.test(entry.name) ? [`${dir}/${entry.name}`] : []);
}

/** The files that a file imports, from the root of the repository. Reads `import`, `import()`, `export … from` and CSS `@import`. */
function importsOf(file: string, code: string) {
  return [...code.matchAll(/(?:\bfrom|\bimport|\bimport\s*\(|@import(?:\s+url\()?)\s*["']([^"']+)["']/g)].map(([, path]) => path)
    .map((path) => path.startsWith("@/") ? `src/${path.slice(2)}` : path.startsWith(".") ? posix.join(posix.dirname(file), path) : path);
}

const lookOf = (path: string) => path.startsWith(`${LOOKS}/`) ? STOREFRONT_LOOK_KEYS.find((key) => `${path}/`.startsWith(`${LOOKS}/${key}/`)) ?? path.slice(LOOKS.length + 1).match(/^([^/]+)\//)?.[1] : undefined;
/** Imports that go into the folder of a look from outside that folder. */
const intoLooks = (file: string, code: string) => importsOf(file, code).filter((path) => lookOf(path) && lookOf(path) !== lookOf(file)).map((path) => `${file} → ${path}`);

describe("one private folder for each look", () => {
  const sources = filesIn(APP).map((file) => ({ file, code: readFileSync(file, "utf8") }));

  it("has a folder for every look, and no other", () => {
    expect(readdirSync(LOOKS, { withFileTypes: true }).filter((entry) => entry.isDirectory()).map((entry) => entry.name).sort()).toEqual([...STOREFRONT_LOOK_KEYS].sort());
  });

  it("finds an import from another look, however it is written", () => {
    const file = `${LOOKS}/kirkas/home-page.tsx`;
    for (const code of ['import { A } from "../classic/a";', 'import "../classic/classic.css";', 'const a = import("../classic/a");', 'export * from "@/app/[locale]/_looks/classic";', '@import "../classic/classic.css";', "import type { A } from '../classic/a';", "@import url('../classic/a.css');"]) {
      expect(intoLooks(file, code), code).toHaveLength(1);
    }
    for (const code of ['import { A } from "./a";', 'import type { Look } from "../look";', 'import { B } from "../../_shop/catalog";']) expect(intoLooks(file, code), code).toEqual([]);
  });

  it("lets nothing import from inside a look, except the two files that choose one", () => {
    const allowed = [...STOREFRONT_LOOK_KEYS.flatMap((key) => [`${LOOKS}/show-look.tsx → ${LOOKS}/${key}`, `${LOOKS}/look-styles.tsx → ${LOOKS}/${key}/styles`]),
      // The theme page of the admin shows the colours that the shop has.
      `${APP}/admin/theme/storefront-theme.tsx → ${LOOKS}/classic/themes.css`];
    expect(sources.flatMap(({ file, code }) => intoLooks(file, code)).sort()).toEqual(allowed.sort());
  });

  it("loads the styles of a look only through its styles.tsx", () => {
    const loaded = sources.filter(({ file }) => lookOf(file)).flatMap(({ file, code }) => importsOf(file, code).filter((path) => path.endsWith(".css")).map(() => file));
    expect(new Set(loaded)).toEqual(new Set(STOREFRONT_LOOK_KEYS.map((key) => `${LOOKS}/${key}/styles.tsx`)));
  });

  it("loads those styles only when the look is on show", () => {
    // Any other way of importing sends the styles of every look to every page (Next.js 16.3).
    const code = readFileSync(`${LOOKS}/look-styles.tsx`, "utf8");
    expect(code).toMatch(/^"use client";/);
    for (const key of STOREFRONT_LOOK_KEYS) {
      expect(code).toContain(`${key}: dynamic(() => import("./${key}/styles")),`);
      expect(code).not.toContain(`from "./${key}`);
      expect(readFileSync(`${LOOKS}/${key}/styles.tsx`, "utf8")).toMatch(/^"use client";/);
      // Or the build leaves out what older browsers need.
      for (const file of filesIn(`${LOOKS}/${key}`).filter((name) => name.endsWith(".css"))) expect(readFileSync(file, "utf8"), file).toContain('@reference "tailwindcss";');
    }
  });

  it("loads the chat window only when the customer opens it (#1200)", () => {
    const window = `${LOOKS}/sato/chat-window`;
    const importers = sources.filter(({ code, file }) => importsOf(file, code).some((path) => path.replace(/\.tsx$/, "") === window)).map(({ file, code }) => ({ file, dynamic: /\bimport\(\s*["']\.\/chat-window["']\s*\)/.test(code), statically: /^\s*(?:import|export)\s[^;]*?(?:from\s*)?["']\.\/chat-window["']/m.test(code) }));
    expect(importers).toEqual([{ file: `${LOOKS}/sato/chat.tsx`, dynamic: true, statically: false }]);
    // Its conversation, calls and reservation (#1210) are reached only through the window.
    const importing = (path: string) => sources.filter(({ code, file }) => importsOf(file, code).includes(path)).map(({ file }) => file).sort();
    expect(importing(`${SHOP}/use-chat`)).toEqual([`${LOOKS}/sato/chat-order.tsx`, `${window}.tsx`]);
    expect(importing(`${LOOKS}/sato/chat-order`)).toEqual([`${window}.tsx`]);
  });

  it("keeps the shared part free of looks", () => {
    expect(filesIn(SHOP).flatMap((file) => importsOf(file, readFileSync(file, "utf8")).filter((path) => path.startsWith(LOOKS)))).toEqual([]);
  });

  it("lets no page choose a look or a theme", () => {
    const pages = [...filesIn(`${APP}/[locale]`).filter((file) => !file.startsWith(LOOKS) && !file.startsWith(SHOP)), ...filesIn(`${APP}/fi`), ...filesIn(`${APP}/en`), `${APP}/not-found.tsx`, `${APP}/privacy-notice.tsx`, `${APP}/cookies-page.tsx`];
    expect(pages.length).toBeGreaterThan(10);
    for (const file of pages) expect(readFileSync(file, "utf8"), file).not.toMatch(/data-theme|resolveStorefront|storefrontAppearance|storefrontTheme|className="storefront/);
  });
});

describe("the page not found pages", () => {
  const directory = mkdtempSync(join(tmpdir(), "metsanilo-looks-"));
  const url = `file:${join(directory, "test.db")}`;
  let database: Database;
  let closeDatabase: () => void;
  const open = (path: string) => {
    process.env.TURSO_DATABASE_URL = path;
    resetEnvForTests();
    resetDatabaseForTests();
  };

  beforeAll(async () => {
    process.env.SHOP_ID = "shop-main";
    open(url);
    const connection = createDatabaseConnection(url);
    database = connection.database;
    closeDatabase = connection.close;
    await migrate(database, { migrationsFolder: join(process.cwd(), "drizzle") });
    await database.insert(shops).values({
      id: "shop-main", slug: "main", nameFi: "Testikauppa", nameEn: "Test shop", timezone: "Europe/Helsinki", storefrontTheme: "arctic-mist",
      pickupNameFi: "Nouto", pickupNameEn: "Pickup", pickupAddress: "Address", pickupInstructionsFi: "Ohje", pickupInstructionsEn: "Instruction",
      pickupTime: "20:00", contactPhone: "+358401234567", contactEmail: "shop@example.test",
    });
  });
  beforeEach(() => { request.headers = new Headers(); open(url); });
  afterAll(() => {
    closeDatabase();
    rmSync(directory, { recursive: true, force: true });
  });

  it.each([
    ["fi", "Etsimääsi sivua ei löytynyt", "/fi/reserve"],
    ["en", "We couldn&#x27;t find that page", "/en/reserve"],
  ])("speaks %s inside the shop, in the shop's theme", async (locale, title, reserve) => {
    request.headers.set("x-storefront-locale", locale);
    const html = renderToStaticMarkup(await StorefrontNotFound());
    for (const part of [title, `href="${reserve}"`, 'data-theme="arctic-mist"']) expect(html).toContain(part);
    await database.update(shops).set({ storefrontTheme: "nordic-ink" }).where(eq(shops.id, "shop-main"));
    expect(renderToStaticMarkup(await StorefrontNotFound())).toContain('data-theme="nordic-ink"');
    await database.update(shops).set({ storefrontTheme: "arctic-mist" }).where(eq(shops.id, "shop-main"));
  });

  it("speaks Finnish for an address in another language, as before", async () => {
    expect(renderToStaticMarkup(await StorefrontNotFound())).toContain("Etsimääsi sivua ei löytynyt");
  });

  // Next.js draws the root page for an address without a route, such as /en/abc.
  it.each([
    ["fi", "sato", "Sivua ei löytynyt", "We could not find that page"],
    ["en", "sato", "We could not find that page", "Sivua ei löytynyt"],
    ["en", "classic", "We couldn&#x27;t find that page", "Etsimääsi sivua ei löytynyt"],
  ])("speaks %s for an address of the shop that no page has, in the look %s (#1422)", async (locale, look, title, other) => {
    request.headers.set("x-storefront-locale", locale);
    await database.update(shops).set({ storefrontLook: look, storefrontTheme: look === "sato" ? "forest-harvest" : "arctic-mist" }).where(eq(shops.id, "shop-main"));
    const html = renderToStaticMarkup(await RootNotFound());
    await database.update(shops).set({ storefrontLook: "classic", storefrontTheme: "arctic-mist" }).where(eq(shops.id, "shop-main"));
    expect(html).toContain(title);
    expect(html).toContain(`href="/${locale}"`);
    expect(html).not.toContain(other);
  });

  it("follows the shop's theme outside the shop too, but does not read the shop for the admin", async () => {
    const outside = renderToStaticMarkup(await RootNotFound());
    for (const part of ["Page not found", 'href="/fi"', 'data-theme="arctic-mist"']) expect(outside).toContain(part);
    request.headers.set(ADMIN_REQUESTED_PATH_HEADER, "/admin/orders");
    expect(renderToStaticMarkup(await RootNotFound())).toContain('data-theme="forest-harvest"');
  });

  it("still shows when the shop cannot be read, because Next.js draws it with every page", async () => {
    open("file:/nonexistent/no.db");
    expect(renderToStaticMarkup(await RootNotFound())).toContain('data-theme="forest-harvest"');
    expect(renderToStaticMarkup(await StorefrontNotFound())).toContain('data-theme="forest-harvest"');
  });
});
