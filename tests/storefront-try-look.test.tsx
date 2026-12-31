import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { eq } from "drizzle-orm";
import { migrate } from "drizzle-orm/libsql/migrator";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

const request = vi.hoisted(() => ({ headers: new Headers() }));
vi.mock("next/headers", () => ({ headers: async () => request.headers }));
vi.mock("@/domain/access", { spy: true });

import AboutPage from "@/app/[locale]/about/page";
import StorefrontNotFound from "@/app/[locale]/not-found";
import ShopPage from "@/app/[locale]/page";
import ReservePage from "@/app/[locale]/reserve/page";
import FinnishPrivacyNoticePage from "@/app/fi/tietosuoja/page";
import RootNotFound from "@/app/not-found";
import { DELETE as stopTrying, POST as startTrying } from "@/app/api/admin/storefront-theme/try/route";
import { createDatabaseConnection, resetDatabaseForTests, type Database } from "@/db/client";
import { shops, users } from "@/db/schema";
import { requirePermission } from "@/domain/access";
import { discardStorefrontThemeDraft, publishStorefrontThemeDraft, saveStorefrontThemeDraft } from "@/domain/storefront-themes";
import { resetBetterAuthForTests } from "@/lib/better-auth";
import { BROWSER_STORAGE } from "@/lib/browser-storage";
import { resetEnvForTests } from "@/lib/env";
import { ADMIN_REQUESTED_PATH_HEADER } from "@/lib/safe-redirect";
import { provisionAuthenticatedTestUser } from "./auth-fixture";

const directory = mkdtempSync(join(tmpdir(), "metsanilo-try-look-"));
const TRYING = "metsanilo-try-look=1";
const nordic = { lookKey: "classic", themeKey: "nordic-ink" };
let database: Database;
let close: () => void;
let staff: string;
let helper: string;
let draftId: string;

beforeAll(async () => {
  Object.assign(process.env, { TURSO_DATABASE_URL: `file:${join(directory, "test.db")}`, SHOP_ID: "shop-main", BETTER_AUTH_URL: "http://localhost:3000/api/auth/better", BETTER_AUTH_SECRET: "test-only-better-auth-secret-at-least-32-characters" });
  resetEnvForTests(); resetDatabaseForTests(); resetBetterAuthForTests();
  ({ database, close } = createDatabaseConnection(process.env.TURSO_DATABASE_URL!));
  await migrate(database, { migrationsFolder: join(process.cwd(), "drizzle") });
  await database.insert(shops).values({ id: "shop-main", slug: "main", nameFi: "Testi", nameEn: "Test", timezone: "Europe/Helsinki", active: true, storefrontTheme: "arctic-mist", pickupNameFi: "Nouto", pickupNameEn: "Pickup", pickupAddress: "Test", pickupInstructionsFi: "Test", pickupInstructionsEn: "Test", pickupTime: "20:00" });
  const signIn = async (email: string, role: "ADMIN" | "STAFF") => (await provisionAuthenticatedTestUser(database, { shopId: "shop-main", id: role, email, password: "Valid!pass123", role })).headers.get("cookie")!;
  staff = await signIn("admin@example.test", "ADMIN");
  helper = await signIn("staff@example.test", "STAFF");
});
beforeEach(async () => {
  await database.update(shops).set({ storefrontTheme: "arctic-mist" });
  await database.update(users).set({ mustChangePassword: false });
  draftId = (await saveStorefrontThemeDraft(database, nordic, "ADMIN")).id;
  vi.mocked(requirePermission).mockClear();
});
afterAll(() => {
  resetDatabaseForTests(); resetBetterAuthForTests(); close();
  rmSync(directory, { recursive: true, force: true });
});

const home = (query = {}) => ShopPage({ params: Promise.resolve({ locale: "fi" }), searchParams: Promise.resolve(query) });
const visit = (cookie: string, headers: Record<string, string> = {}) => { request.headers = new Headers({ ...(cookie && { cookie }), ...headers }); };
const html = async (page: Promise<ReactNode>) => renderToStaticMarkup(await page);
const LIVE = 'data-theme="arctic-mist"';
const TRIED = 'data-theme="nordic-ink"';
const BAR = "Kokeilet ulkoasua Nordic ink.";
function expectLive(page: string) {
  expect(page).toContain(LIVE);
  for (const part of [TRIED, BAR, "noindex"]) expect(page).not.toContain(part);
}

describe("trying a look in the shop", () => {
  it.each([
    ["home", () => home()],
    ["reservation", () => ReservePage({ params: Promise.resolve({ locale: "fi" }), searchParams: Promise.resolve({}) })],
    ["about us", () => AboutPage({ params: Promise.resolve({ locale: "fi" }), searchParams: Promise.resolve({}) })],
    ["privacy notice", () => FinnishPrivacyNoticePage()],
    ["page not found", () => StorefrontNotFound()],
    ["page not found outside the shop", () => RootNotFound()],
  ])("shows the draft, the bar and no search engines on %s", async (_name, page) => {
    visit(`${staff}; ${TRYING}`);
    const tried = await html(page());
    for (const part of [TRIED, BAR, "Asiakkaat eivät näe sitä vielä. Varaukset ovat oikeita.", "Lopeta kokeilu", '<meta name="robots" content="noindex, nofollow"/>']) expect(tried).toContain(part);
    expect(tried).not.toContain(LIVE);
    visit("");
    expectLive(await html(page()));
  });

  it("speaks English in the English shop", async () => {
    visit(`${staff}; ${TRYING}`, { "x-storefront-locale": "en" });
    const page = await html(ShopPage({ params: Promise.resolve({ locale: "en" }), searchParams: Promise.resolve({}) }));
    expect(page).toContain("You are trying the look Nordic ink.");
    expect(page).toContain("Customers do not see it yet. Reservations are real.");
    expect(page).toContain("Stop trying");
  });

  it("asks for no sign-in from a customer, who has no such cookie", async () => {
    for (const cookie of ["", "other=1", "x-metsanilo-try-look=1", staff]) {
      visit(cookie);
      expectLive(await html(home()));
    }
    expect(requirePermission).not.toHaveBeenCalled();
  });

  it.each([
    ["nobody is signed in", () => TRYING],
    ["the session is not real", () => `better-auth.session_token=made-up; ${TRYING}`],
    ["the person may not change the look", () => `${helper}; ${TRYING}`],
  ])("shows the live shop when %s", async (_name, cookie) => {
    visit(cookie());
    expectLive(await html(home()));
    expectLive(await html(home({ "look-preview": "classic.nordic-ink" })));
    expect(requirePermission).toHaveBeenCalled();
  });

  it("shows the live shop to somebody who still has a first password, and when the check breaks", async () => {
    await database.update(users).set({ mustChangePassword: true }).where(eq(users.id, "ADMIN"));
    visit(`${staff}; ${TRYING}`);
    expectLive(await html(home()));
    await database.update(users).set({ mustChangePassword: false });
    vi.mocked(requirePermission).mockRejectedValueOnce(new Error("database is away"));
    expectLive(await html(home()));
  });

  it("ends when the draft is published or discarded", async () => {
    visit(`${staff}; ${TRYING}`);
    await discardStorefrontThemeDraft(database, draftId, "ADMIN");
    expectLive(await html(home()));
    const { id } = await saveStorefrontThemeDraft(database, nordic, "ADMIN");
    await publishStorefrontThemeDraft(database, id, nordic, "ADMIN");
    const page = await html(home());
    expect(page).toContain(TRIED);
    expect(page).not.toContain(BAR);
    expect(page).not.toContain("noindex");
  });

  it("does not check for the page not found that is drawn with every admin page", async () => {
    visit(`${staff}; ${TRYING}`, { [ADMIN_REQUESTED_PATH_HEADER]: "/admin/orders" });
    await html(RootNotFound());
    expect(requirePermission).not.toHaveBeenCalled();
  });
});

describe("the small picture of the shop in the admin", () => {
  it("shows the look in its address to staff, without the bar and whatever this browser is trying", async () => {
    visit(`${staff}; ${TRYING}`);
    const page = await html(home({ "look-preview": "classic.berry-season" }));
    expect(page).toContain('data-theme="berry-season"');
    expect(page).toContain("noindex");
    expect(page).not.toContain("Kokeilet");
  });

  it.each(["classic.gone", "gone.nordic-ink", "nordic-ink", ".", ["classic.nordic-ink"]])("ignores %s", async (value) => {
    visit(staff);
    expectLive(await html(home({ "look-preview": value })));
  });

  it("no longer lets everybody preview a theme", async () => {
    visit("");
    expectLive(await html(home({ "theme-preview": "nordic-ink", "look-preview": "classic.nordic-ink" })));
  });
});

describe("/api/admin/storefront-theme/try", () => {
  const send = (method: "POST" | "DELETE", cookie: string, origin = "http://localhost") => (method === "POST" ? startTrying : stopTrying)(new Request(`${origin}/api/admin/storefront-theme/try`, { method, headers: cookie ? { cookie } : {} }));

  it("sets a cookie that only the server reads and that ends with the browser, and clears it", async () => {
    const started = await send("POST", staff, "https://shop.example");
    expect(started.status).toBe(200);
    expect(started.headers.getSetCookie()).toEqual([`${TRYING}; Path=/; HttpOnly; SameSite=Lax; Secure`]);
    expect((await send("POST", staff)).headers.getSetCookie()).toEqual([`${TRYING}; Path=/; HttpOnly; SameSite=Lax`]);
    expect((await send("DELETE", staff)).headers.getSetCookie()).toEqual(["metsanilo-try-look=; Max-Age=0; Path=/; HttpOnly; SameSite=Lax"]);
    expect(BROWSER_STORAGE.find(({ key }) => key === "metsanilo-try-look")).toMatchObject({ kind: "cookie", who: "staff" });
  });

  it.each(["POST", "DELETE"] as const)("%s needs a sign-in and the right to change the look", async (method) => {
    for (const [cookie, status] of [["", 401], [helper, 403]] as const) {
      const response = await send(method, cookie);
      expect(response.status).toBe(status);
      expect(response.headers.getSetCookie()).toEqual([]);
    }
  });
});
