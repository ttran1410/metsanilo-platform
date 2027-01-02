import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ currentUser: vi.fn(), listUserPermissions: vi.fn(), redirect: vi.fn(), shopRows: vi.fn(), inboxInUse: vi.fn(), requestHeaders: new Headers() }));

// Model React's request-scoped `cache`: one memo per simulated request, cleared between tests.
const requestScope = vi.hoisted(() => ({ memos: new Map<unknown, Promise<unknown>>() }));
vi.mock("react", async (importOriginal) => ({
  ...(await importOriginal<typeof import("react")>()),
  cache: <T>(fn: () => Promise<T>) => () => {
    if (!requestScope.memos.has(fn)) requestScope.memos.set(fn, fn());
    return requestScope.memos.get(fn) as Promise<T>;
  },
}));
vi.mock("next/headers", () => ({ headers: async () => mocks.requestHeaders }));
vi.mock("next/navigation", () => ({ redirect: mocks.redirect }));
vi.mock("@/db/client", () => ({ db: () => ({ select: () => ({ from: () => ({ where: mocks.shopRows }) }) }) }));
vi.mock("@/domain/inbox/views", () => ({ inboxInUse: mocks.inboxInUse }));
vi.mock("@/domain/access", () => ({ currentUser: mocks.currentUser, listUserPermissions: mocks.listUserPermissions }));

import { adminContext, adminLocation, adminNavigation, hasAdminPermission } from "@/app/admin/portal-auth";
import { firstPermittedAdminHref } from "@/app/admin/shared/admin-links";
import { defaultPermissionsForRole } from "@/lib/permissions";
import { DomainError } from "@/domain/errors";
import { ADMIN_REQUESTED_PATH_HEADER } from "@/lib/safe-redirect";

describe("admin portal permission checks", () => {
  beforeEach(() => {
    requestScope.memos.clear();
    mocks.requestHeaders = new Headers({ cookie: "session=1" });
    // Like Next's `redirect`, stop rendering by throwing.
    mocks.redirect.mockReset().mockImplementation((url: string) => {
      throw new Error(`NEXT_REDIRECT ${url}`);
    });
    mocks.currentUser.mockReset().mockResolvedValue({ id: "usr_staff", shopId: "shop-main", role: "STAFF", mustChangePassword: false });
    mocks.inboxInUse.mockReset().mockResolvedValue(false);
    mocks.listUserPermissions.mockReset().mockResolvedValue(["orders.read", "orders.update", "dashboard.read"]);
  });

  it("looks up the session and permissions once per request, however many checks run", async () => {
    await adminContext();
    const navigation = await adminNavigation();
    const checks = await Promise.all([hasAdminPermission("orders.update"), hasAdminPermission("orders.delete"), hasAdminPermission("orders.read")]);

    expect(checks).toEqual([true, false, true]);
    expect(navigation.filter((item) => item.enabled).map((item) => item.id)).toEqual(["dashboard", "orders"]);
    expect(mocks.currentUser).toHaveBeenCalledTimes(1);
    expect(mocks.listUserPermissions).toHaveBeenCalledTimes(1);
  });

  it("reads where the shop is from its row, once per request (#1157)", async () => {
    const location = { country: "US", usualCity: "", timezone: "America/Los_Angeles" };
    mocks.shopRows.mockReset().mockResolvedValue([{ ...location, contactPhone: "+358409990000" }]);
    const read = { ...location, phone: "+358409990000" };
    expect(await Promise.all([adminLocation(), adminLocation()])).toEqual([read, read]);
    expect(mocks.shopRows).toHaveBeenCalledTimes(1);
  });

  it.each([
    ["session lookup", () => mocks.currentUser.mockRejectedValue(new Error("database unavailable"))],
    ["permission lookup", () => mocks.listUserPermissions.mockRejectedValue(new Error("database unavailable"))],
  ])("denies every capability when the %s fails", async (_name, fail) => {
    fail();
    expect(await hasAdminPermission("orders.read")).toBe(false);
    expect((await adminNavigation()).some((item) => item.enabled)).toBe(false);
  });

  it.each([
    ["a Content creator with default permissions", defaultPermissionsForRole("CONTENT_CREATOR"), "/admin/products"],
    ["a user who can only read reviews", ["reviews.read"], "/admin/reviews"],
    ["a user with the dashboard", ["dashboard.read", "orders.read"], "/admin/orders"],
    ["a user who can open nothing", [], null],
  ])("finds the first module other than the dashboard that %s can open (#531)", async (_name, permissions, expected) => {
    mocks.listUserPermissions.mockResolvedValue(permissions);

    expect(firstPermittedAdminHref(await adminNavigation())).toBe(expected);
  });

  it("leaves out the menu's shortcuts the user may not open (#944)", async () => {
    const shortcuts = async (permissions: string[], id: string) => {
      requestScope.memos.clear();
      mocks.listUserPermissions.mockResolvedValue(permissions);
      return (await adminNavigation()).find((item) => item.id === id)?.shortcuts?.map((shortcut) => shortcut.id);
    };
    expect(await shortcuts(["orders.read"], "orders")).toEqual(["to-confirm", "packing", "pickup"]);
    expect(await shortcuts(["orders.read", "orders.payment.write"], "orders")).toContain("unpaid");
    expect(await shortcuts(["orders.read", "waiting_list.read"], "orders")).toEqual(["to-confirm", "packing", "pickup", "waiting-list"]);
    expect(await shortcuts(defaultPermissionsForRole("STAFF"), "orders")).toContain("waiting-list");
    expect(await shortcuts(["availability.read"], "availability")).toEqual([]);
    expect(await shortcuts(defaultPermissionsForRole("STAFF"), "customers")).toEqual([]);
    expect(await shortcuts(defaultPermissionsForRole("MANAGER"), "customers")).toEqual(["duplicates", "data-ends"]);
    expect(await shortcuts(["customers.read", "customers.retention.manage"], "customers")).toEqual(["data-ends"]);
    expect(await shortcuts(["catalog.product.read"], "products")).toEqual(["needs-work"]);
    expect(await shortcuts(["theme.manage"], "storefront")).toEqual(["theme"]);
    expect((await adminNavigation()).find((item) => item.id === "storefront")).toMatchObject({ enabled: true, href: "/admin/theme" });
  });

  it("gives a phone's menu the waiting list for whoever may read it, also without orders (#1211)", async () => {
    const item = async (permissions: string[]) => {
      requestScope.memos.clear();
      mocks.listUserPermissions.mockResolvedValue(permissions);
      return (await adminNavigation()).find(({ id }) => id === "waiting-list");
    };
    expect(await item(["waiting_list.read"])).toMatchObject({ enabled: true, phoneOnly: true, group: "Daily work" });
    expect(await item(["orders.read"])).toMatchObject({ enabled: false });
  });

  it("shows Pickers after Customers, with To decide, only to roles that may read pickers (#1185)", async () => {
    const pickers = async (role: Parameters<typeof defaultPermissionsForRole>[0]) => {
      requestScope.memos.clear();
      mocks.listUserPermissions.mockResolvedValue(defaultPermissionsForRole(role));
      const items = await adminNavigation();
      return { at: items.findIndex(({ id }) => id === "pickers") - items.findIndex(({ id }) => id === "customers"), item: items.find(({ id }) => id === "pickers") };
    };
    for (const role of ["ADMIN", "MANAGER"] as const) expect(await pickers(role)).toMatchObject({ at: 1, item: { enabled: true, group: "Daily work", shortcuts: [{ id: "to-decide", href: "/admin/pickers?view=decide" }, { id: "trips", href: "/admin/pickers/trips" }, { id: "to-pay", href: "/admin/pickers/to-pay" }] } });
    for (const role of ["STAFF", "CONTENT_CREATOR"] as const) expect((await pickers(role)).item).toMatchObject({ enabled: false });
  });

  it("opens the trips from Pickers for somebody who may see only the trips (#1189)", async () => {
    requestScope.memos.clear();
    mocks.listUserPermissions.mockResolvedValue(["picking.read"]);
    const item = (await adminNavigation()).find(({ id }) => id === "pickers");
    expect(item).toMatchObject({ enabled: true, href: "/admin/pickers/trips", shortcuts: [{ id: "trips" }] });
  });

  it("shows Inbox after Orders only with inbox.read and once the shop uses it, with Bot answers under it, and asks for that only with the right (#1203, #1206)", async () => {
    const inbox = async (role: Parameters<typeof defaultPermissionsForRole>[0]) => {
      requestScope.memos.clear();
      mocks.listUserPermissions.mockResolvedValue(defaultPermissionsForRole(role));
      const items = await adminNavigation();
      const at = items.findIndex(({ id }) => id === "inbox");
      return { after: items[at - 1].id, item: items[at] };
    };
    expect(await inbox("STAFF")).toMatchObject({ after: "orders", item: { enabled: false } });
    mocks.inboxInUse.mockResolvedValue(true);
    expect(await inbox("STAFF")).toMatchObject({ after: "orders", item: { enabled: true, group: "Daily work", shortcuts: [{ href: "/admin/inbox" }, { href: "/admin/inbox/bot-answers" }] } });
    mocks.inboxInUse.mockRejectedValue(new Error("database unavailable"));
    expect((await inbox("STAFF")).item.enabled).toBe(false);
    mocks.inboxInUse.mockClear().mockResolvedValue(true);
    expect((await inbox("CONTENT_CREATOR")).item.enabled).toBe(false);
    expect(mocks.inboxInUse).not.toHaveBeenCalled();
  });

  describe("redirects keep the requested page (#530)", () => {
    const expireSession = () => mocks.currentUser.mockRejectedValue(new DomainError("UNAUTHORIZED", "Session expired", 401));

    it.each([
      ["a deep link with its query", "/admin/orders?filter=active", "/admin/login?next=%2Fadmin%2Forders%3Ffilter%3Dactive"],
      ["no header", null, "/admin/login?next=%2Fadmin"],
      ["an external URL", "https://evil.example/admin", "/admin/login?next=%2Fadmin"],
      ["a protocol-relative URL", "//evil.example/admin", "/admin/login?next=%2Fadmin"],
      ["a non-admin path", "/fi/shop", "/admin/login?next=%2Fadmin"],
    ])("sends an expired session to login with %s", async (_name, requestedPath, expected) => {
      if (requestedPath) mocks.requestHeaders.set(ADMIN_REQUESTED_PATH_HEADER, requestedPath);
      expireSession();
      await expect(adminContext()).rejects.toThrow(`NEXT_REDIRECT ${expected}`);
    });

    it("keeps the requested page through the forced password change", async () => {
      mocks.requestHeaders.set(ADMIN_REQUESTED_PATH_HEADER, "/admin/profile");
      mocks.currentUser.mockResolvedValue({ id: "usr_staff", shopId: "shop-main", role: "STAFF", mustChangePassword: true });
      await expect(adminContext()).rejects.toThrow("NEXT_REDIRECT /admin/change-password?next=%2Fadmin%2Fprofile");
    });

    it("lets a first password open the page that changes it, but nobody who is signed out (#962)", async () => {
      mocks.currentUser.mockResolvedValue({ id: "usr_staff", shopId: "shop-main", role: "STAFF", mustChangePassword: true });
      await expect(adminContext({ firstPassword: true })).resolves.toMatchObject({ actor: { id: "usr_staff" } });
      requestScope.memos.clear();
      expireSession();
      await expect(adminContext({ firstPassword: true })).rejects.toThrow("NEXT_REDIRECT /admin/login?next=%2Fadmin");
    });
  });
});
