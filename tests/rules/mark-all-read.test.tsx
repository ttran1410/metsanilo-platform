import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { migrate } from "drizzle-orm/libsql/migrator";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterAll, beforeAll, expect, it, vi } from "vitest";
import { NotificationsWorkspace } from "@/app/admin/notifications/notifications-workspace";
import { GET as ALERTS, POST as MARK } from "@/app/api/admin/notifications/route";
import { createDatabaseConnection, resetDatabaseForTests, type Database } from "@/db/client";
import { notifications, shops } from "@/db/schema";
import { resetEnvForTests } from "@/lib/env";
import { provisionAuthenticatedTestUser } from "../auth-fixture";

// The real screen on top of the real requests, as the owner approved it (#1513). All people are made up.
// Only the page comes from happy-dom. Its own Request and Headers drop the cookies that the sign-in needs.
await vi.hoisted(async () => {
  const { Window } = await import("happy-dom");
  const window = new Window({ url: "http://localhost/admin/notifications", width: 1280, height: 800 });
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true, window, self: window, document: window.document, HTMLElement: window.HTMLElement, localStorage: window.localStorage, sessionStorage: window.sessionStorage, CustomEvent: window.CustomEvent });
});
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: () => undefined, back: () => undefined }), usePathname: () => "/admin/notifications", useSearchParams: () => new URLSearchParams() }));

const SHOP = "shop-main";
const directory = mkdtempSync(join(tmpdir(), "metsanilo-mark-all-read-"));
let database: Database;
let closeDatabase = () => {};
let root: Root;

beforeAll(async () => {
  const url = `file:${join(directory, "test.db")}`;
  Object.assign(process.env, { TURSO_DATABASE_URL: url, SHOP_ID: SHOP });
  resetEnvForTests();
  resetDatabaseForTests();
  ({ database, close: closeDatabase } = createDatabaseConnection(url));
  await migrate(database, { migrationsFolder: "./drizzle" });
  await database.insert(shops).values({ id: SHOP, slug: SHOP, nameFi: "Kauppa", nameEn: "Shop", timezone: "Europe/Helsinki", active: true, pickupNameFi: "Nouto", pickupNameEn: "Pickup", pickupAddress: "Tie 1", pickupInstructionsFi: "Ohje", pickupInstructionsEn: "Info", pickupTime: "18:00" });
  await database.insert(notifications).values(["first", "second"].map((id) => ({ id, shopId: SHOP, eventKey: id, category: "NEW_ORDER", title: "New order", body: id, createdAt: new Date().toISOString() })));
});
afterAll(async () => {
  await act(async () => root.unmount());
  vi.unstubAllGlobals();
  closeDatabase();
  resetDatabaseForTests();
  resetEnvForTests();
  rmSync(directory, { recursive: true, force: true });
});

const signIn = async (id: string) => (await provisionAuthenticatedTestUser(database, { id, shopId: SHOP, role: "STAFF", email: `${id}@example.com`, password: "Valid!pass123" })).headers.get("cookie")!;
const ask = (cookie: string, path: string, init: RequestInit = {}) => new Request(`http://localhost${path}`, { method: init.method ?? "GET", body: init.body, headers: { "content-type": "application/json", origin: "http://localhost", host: "localhost", cookie } });
const unread = async (cookie: string) => (await (await ALERTS(ask(cookie, "/api/admin/notifications?state=UNREAD"))).json()).data.unreadCount;
const button = (name: string, where: ParentNode = document) => [...where.querySelectorAll<HTMLElement>("button")].find((one) => one.textContent?.trim() === name);
const press = (element: HTMLElement | undefined) => act(async () => element!.click());

it('[ALERT-06] "Mark all as read" asks first, and marks only your own', async () => {
  const [anna, matti] = [await signIn("anna"), await signIn("matti")];
  vi.stubGlobal("fetch", (path: string, init?: RequestInit) => (init?.method === "POST" ? MARK : ALERTS)(ask(anna, path, init)));
  const page = document.body.appendChild(document.createElement("div"));
  root = createRoot(page);
  await act(async () => root.render(<><div id="ui-header-actions" /><div id="ui-header-back" /><NotificationsWorkspace canReadOrders canReadAvailability canReadReviews canConfirm /></>));
  await vi.waitFor(() => expect(button("Mark all as read")).toBeDefined());

  const dialog = () => document.querySelector<HTMLElement>("[role=dialog]");
  await press(button("Mark all as read"));
  expect(dialog()!.textContent).toContain("Mark 2 notifications as read?");
  await press(button("Cancel", dialog()!));
  expect(await unread(anna)).toBe(2);

  await press(button("Mark all as read"));
  await act(async () => { dialog()!.querySelector("form")!.requestSubmit(); });
  await vi.waitFor(async () => expect(await unread(anna)).toBe(0));
  expect(await unread(matti)).toBe(2);
});
