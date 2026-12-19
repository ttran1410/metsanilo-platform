import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ currentUser: vi.fn(), listUserPermissions: vi.fn() }));

// Model React's request-scoped `cache`: one memo per simulated request, cleared between tests.
const requestScope = vi.hoisted(() => ({ memos: new Map<unknown, Promise<unknown>>() }));
vi.mock("react", async (importOriginal) => ({
  ...(await importOriginal<typeof import("react")>()),
  cache: <T>(fn: () => Promise<T>) => () => {
    if (!requestScope.memos.has(fn)) requestScope.memos.set(fn, fn());
    return requestScope.memos.get(fn) as Promise<T>;
  },
}));
vi.mock("next/headers", () => ({ headers: async () => new Headers({ cookie: "session=1" }) }));
vi.mock("next/navigation", () => ({ redirect: vi.fn() }));
vi.mock("@/db/client", () => ({ db: () => ({}) }));
vi.mock("@/domain/access", () => ({ currentUser: mocks.currentUser, listUserPermissions: mocks.listUserPermissions }));

import { adminContext, adminNavigation, hasAdminPermission } from "@/app/admin/portal-auth";

describe("admin portal permission checks", () => {
  beforeEach(() => {
    requestScope.memos.clear();
    mocks.currentUser.mockReset().mockResolvedValue({ id: "usr_staff", shopId: "shop-main", role: "STAFF", mustChangePassword: false });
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

  it.each([
    ["session lookup", () => mocks.currentUser.mockRejectedValue(new Error("database unavailable"))],
    ["permission lookup", () => mocks.listUserPermissions.mockRejectedValue(new Error("database unavailable"))],
  ])("denies every capability when the %s fails", async (_name, fail) => {
    fail();
    expect(await hasAdminPermission("orders.read")).toBe(false);
    expect((await adminNavigation()).some((item) => item.enabled)).toBe(false);
  });
});
