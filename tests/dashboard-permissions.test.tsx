import { isValidElement, type ReactElement, type ReactNode } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";

const { granted, navigation, redirect } = vi.hoisted(() => ({
  granted: new Set<string>(),
  navigation: { items: [] as { id: string; enabled: boolean }[] },
  redirect: vi.fn((href: string) => { throw new Error(`NEXT_REDIRECT ${href}`); }),
}));

vi.mock("next/navigation", () => ({ redirect }));
vi.mock("@/app/admin/portal-auth", () => ({
  adminContext: vi.fn(async () => ({ actor: { id: "actor-1", shopId: "shop-main" }, request: new Request("http://internal/admin") })),
  adminNavigation: vi.fn(async () => navigation.items),
  hasAdminPermission: vi.fn(async (permission: string) => granted.has(permission)),
}));
vi.mock("@/db/client", () => ({ db: () => ({}) }));
vi.mock("@/domain/products", () => ({ listProductLabels: async () => [] }));
vi.mock("@/app/admin/route-frame", () => ({ AdminRouteFrame: ({ children }: { children: ReactNode }) => children }));

import ManagerPage from "@/app/admin/page";
import { AdminDashboard } from "@/app/admin/dashboard/dashboard-workspace";
import type { DashboardCapabilities } from "@/app/admin/dashboard/dashboard-capabilities";

async function renderPageContent() {
  const frame = (await ManagerPage()) as ReactElement<{ children: ReactElement; permission?: string }>;
  // Without the permission the frame shows its own "You cannot open" (tests/admin-page-states.test.tsx).
  return frame.props.permission && !granted.has(frame.props.permission) ? null : frame.props.children;
}

describe("dashboard page permission", () => {
  beforeEach(() => {
    granted.clear();
    navigation.items = [];
    redirect.mockClear();
  });

  it.each([
    [[], false],
    [["orders.read"], false],
    [["dashboard.read"], true],
    [["dashboard.read", "orders.read"], true],
  ])("with %j grants renders the dashboard: %s", async (permissions, allowed) => {
    permissions.forEach((permission) => granted.add(permission));

    const content = await renderPageContent();

    expect(isValidElement(content) && content.type === AdminDashboard).toBe(allowed);
    if (!allowed) expect(content).toBeNull();
  });

  it("passes each permission as its own capability", async () => {
    ["dashboard.read", "availability.read", "orders.transition", "orders.payment.read", "customers.identity.resolve", "waiting_list.read", "inbox.reply"].forEach((permission) => granted.add(permission));

    const content = (await renderPageContent()) as ReactElement<{ capabilities: DashboardCapabilities }>;

    expect(content.props.capabilities).toEqual({ canReadOrders: false, canReadAvailability: true, canPlanCapacity: false, canReadPaymentsReport: false, canTransitionOrders: true, canUpdateOrders: false, canRecordPayment: false, canReadWaitingList: true, canWriteWaitingList: false, canReplyInInbox: true });
  });

  it("sends a user without the dashboard to the first module they can open (#531)", async () => {
    navigation.items = [{ id: "dashboard", enabled: false }, { id: "orders", enabled: false }, { id: "reviews", enabled: true }, { id: "media", enabled: true }];

    await expect(renderPageContent()).rejects.toThrow("NEXT_REDIRECT /admin/reviews");
    expect(redirect).toHaveBeenCalledWith("/admin/reviews");
  });

  it("renders the dashboard without redirecting when the user has it, whatever else they can open", async () => {
    granted.add("dashboard.read");
    navigation.items = [{ id: "dashboard", enabled: true }, { id: "reviews", enabled: true }];

    const content = await renderPageContent();

    expect(isValidElement(content) && content.type === AdminDashboard).toBe(true);
    expect(redirect).not.toHaveBeenCalled();
  });

  it("keeps the no-access message when no module is enabled", async () => {
    navigation.items = [{ id: "dashboard", enabled: false }, { id: "reviews", enabled: false }];

    const content = await renderPageContent();

    expect(redirect).not.toHaveBeenCalled();
    expect(content).toBeNull();
  });
});
