// @vitest-environment happy-dom
import { existsSync } from "node:fs";
import { act, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Permission, Role } from "@/lib/permissions";

const mocks = vi.hoisted(() => ({
  actor: null as { role: string; displayName: string; shopId: string } | null,
  items: [] as Array<{ id: string; label: string; enabled: boolean }>,
  granted: new Set<string>(),
  path: "/admin/orders",
  timezone: "Europe/Helsinki",
  stop: (reason: string): never => { throw new Error(reason); },
}));
vi.mock("next/navigation", () => ({ notFound: () => mocks.stop("NOT_FOUND"), redirect: (href: string) => mocks.stop(`REDIRECT ${href}`), usePathname: () => mocks.path }));
vi.mock("@/app/admin/ui/admin-font", () => ({ adminFont: { variable: "font" } }));
vi.mock("@/db/client", () => ({ db: () => ({}) }));
vi.mock("@/app/admin/portal-auth", () => ({
  adminContext: async () => ({ actor: mocks.actor ?? mocks.stop("REDIRECT /admin/login") }),
  adminNavigation: async () => mocks.items,
  adminLocation: async () => ({ country: "FI", usualCity: "Pori", timezone: mocks.timezone }),
  hasAdminPermission: async (permission: Permission) => mocks.granted.has(permission),
}));
vi.mock("@/app/admin/navigation", () => ({ AdminNavigation: ({ items, title }: { items: Array<{ label: string }>; title: ReactNode }) => <nav aria-label="Menu">{title}: {items.map(({ label }) => label).join(", ")}</nav> }));
vi.mock("@/app/admin/session-guard", () => ({ SessionGuard: () => null }));
vi.mock("@/app/admin/date-picker-bootstrap", () => ({ DatePickerBootstrap: () => null }));
vi.mock("@/app/admin/dashboard/dashboard-workspace", () => ({ AdminDashboard: () => null }));
vi.mock("@/app/admin/orders/[id]/edit/query-loader", () => ({ OrderEditQueryLoader: () => "edit form" }));

import UnknownAdminPage from "@/app/admin/[...missing]/page";
import AdminError from "@/app/admin/error";
import AdminNotFound from "@/app/admin/[...missing]/not-found";
import EditOrderPage from "@/app/admin/orders/[id]/edit/page";
import ManagerPage from "@/app/admin/page";
import { AdminRouteFrame } from "@/app/admin/route-frame";
import { setShopLocation, shopTimezone } from "@/app/admin/shared/shop-location";
import { PORI } from "./shop-location-setup";

let container: HTMLDivElement;
let root: Root;
const text = () => container.textContent ?? "";
const link = () => container.querySelector<HTMLAnchorElement>("main a");
/** Server components are functions here, so each is called before its result is drawn. */
async function draw(page: Promise<ReactNode> | ReactNode) {
  const frame = await page as { type: unknown; props: Parameters<typeof AdminRouteFrame>[0] };
  const drawn = frame.type === AdminRouteFrame ? await AdminRouteFrame(frame.props) : frame as unknown as ReactNode;
  container.innerHTML = renderToStaticMarkup(drawn);
}

beforeEach(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  mocks.actor = { role: "STAFF", displayName: "Pekka Example", shopId: "shop-main" };
  mocks.items = [{ id: "dashboard", label: "Dashboard", enabled: false }, { id: "orders", label: "Orders", enabled: true }];
  mocks.granted.clear();
  mocks.path = "/admin/orders";
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
});
afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
  vi.unstubAllGlobals();
});

describe("an unknown admin address (#1115)", () => {
  it("is not found for a signed-in person, and asks others to sign in", async () => {
    await expect(UnknownAdminPage()).rejects.toThrow("NOT_FOUND");
    mocks.actor = null;
    await expect(UnknownAdminPage()).rejects.toThrow("REDIRECT /admin/login");
  });

  it("keeps the menu and leads to the first page the person may open", async () => {
    await draw(AdminNotFound());
    expect(container.querySelector("nav")?.textContent).toBe("Page not found: Dashboard, Orders");
    expect(text()).toContain("This page does not exist");
    expect(link()?.textContent).toBe("Go to orders");
    expect(link()?.getAttribute("href")).toBe("/admin/orders");
  });

  it("is not part of the shared admin layout, which keeps its signed-out copy after signing in", () => {
    expect(existsSync("src/app/admin/not-found.tsx")).toBe(false);
  });

  it("has no button when the person may open nothing", async () => {
    mocks.items = [];
    await draw(AdminNotFound());
    expect(link()).toBeNull();
  });
});

it("gives every screen the shop's time zone (#1157)", async () => {
  const Clock = () => shopTimezone();
  mocks.timezone = "America/Los_Angeles";
  await draw(<AdminRouteFrame title="Orders"><Clock /></AdminRouteFrame>);
  expect(text()).toContain("America/Los_Angeles");
  mocks.timezone = "Europe/Helsinki";
  setShopLocation({ ...PORI, timezone: mocks.timezone });
});

describe("a page the person may not open (#1115)", () => {
  it.each<[Role, string]>([["STAFF", "Staff"], ["MANAGER", "Manager"], ["CONTENT_CREATOR", "Content creator"], ["ADMIN", "Admin"]])("names the role %s as %s", async (role, name) => {
    mocks.actor!.role = role;
    await draw(<AdminRouteFrame permission="shop_users.read" title="Users">secret</AdminRouteFrame>);
    expect(text()).toContain(`You cannot open UsersYour role is ${name}. Ask an admin`);
    expect(text()).not.toContain("secret");
  });

  it.each<[string, Permission[], boolean]>([["only change orders", ["orders.update"], false], ["only read orders", ["orders.read"], false], ["do both", ["orders.read", "orders.update"], true]])("needs both rights for the edit form: a person who may %s", async (_name, granted, opens) => {
    granted.forEach((permission) => mocks.granted.add(permission));
    await draw(EditOrderPage({ params: Promise.resolve({ id: "order-1" }) }));
    expect(text().includes("You cannot open Edit order")).toBe(!opens);
    expect(text().includes("edit form")).toBe(opens);
  });

  it("shows the same for the dashboard when nothing else can be opened", async () => {
    mocks.items = [];
    await draw(ManagerPage());
    expect(text()).toContain("You cannot open DashboardYour role is Staff.");
    expect(container.querySelector(".card")).toBeNull();
  });
});

describe("a page that fails on the server (#1115)", () => {
  const failure = Object.assign(new Error("SQLITE_ERROR: no such table: orders"), { digest: "2851337" });
  const button = (name: string) => [...container.querySelectorAll("button")].find((item) => item.textContent === name);

  it("says so with a support ID, never the message, and tries again", async () => {
    const retry = vi.fn();
    const writeText = vi.fn(async () => undefined);
    vi.stubGlobal("navigator", { clipboard: { writeText } });
    await act(async () => root.render(<AdminError error={failure} retry={retry} />));
    expect(container.querySelector("[role=alert]")?.textContent).toContain("This page did not load");
    expect(text()).toContain("support ID 2851337");
    expect(text()).not.toContain("SQLITE");
    expect(link()?.getAttribute("href")).toBe("/admin");
    await act(async () => button("Copy support ID")!.click());
    expect(writeText).toHaveBeenCalledWith("2851337");
    expect(button("Copied")).toBeDefined();
    await act(async () => button("Try again")!.click());
    expect(retry).toHaveBeenCalledOnce();
  });

  it("does not link the start page to itself, and offers no ID that support cannot find", async () => {
    mocks.path = "/admin";
    await act(async () => root.render(<AdminError error={new Error("undefined is not a function")} retry={() => undefined} />));
    expect(link()).toBeNull();
    expect(text()).not.toContain("support ID");
    expect(text()).not.toContain("undefined");
  });
});
