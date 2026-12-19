import { isValidElement, type ReactElement, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

const { granted } = vi.hoisted(() => ({ granted: new Set<string>() }));

vi.mock("@/app/admin/portal-auth", () => ({
  adminContext: vi.fn(async () => ({ actor: { id: "actor-1" }, request: new Request("http://internal/admin") })),
  hasAdminPermission: vi.fn(async (permission: string) => granted.has(permission)),
}));
vi.mock("@/app/admin/route-frame", () => ({ AdminRouteFrame: ({ children }: { children: ReactNode }) => children }));

import ManagerPage from "@/app/admin/page";
import { AdminDashboard } from "@/app/admin/dashboard/dashboard-workspace";
import type { DashboardCapabilities } from "@/app/admin/dashboard/dashboard-capabilities";
import type { DashboardData } from "@/app/admin/dashboard/dashboard-data";

async function renderPageContent() {
  const frame = (await ManagerPage()) as ReactElement<{ children: ReactElement }>;
  return frame.props.children;
}

const data: DashboardData = {
  businessDate: "2026-08-20",
  asOf: "2026-08-20T09:42:00.000Z",
  unreadNotifications: 0,
  attentionCount: 1,
  overdueNew: [{ id: "order-1", publicReference: "MN-1", customerName: "Liisa", createdAt: "2026-08-20T09:00:00.000Z", ageMinutes: 42, mobile: null, version: 1 }],
  unconfirmedDeliveryCount: 0,
  funnel: { intake: { count: 1, volumeLitres: 1 }, confirm: { count: 0, volumeLitres: 0 }, packing: { count: 0, volumeLitres: 0 }, ready: { count: 0, volumeLitres: 0 }, done: { count: 0, volumeLitres: 0 } },
  volume: { capacityLitres: 10, reservedLitres: 1, remainingLitres: 9, percentage: 10, pickupVolumeLitres: 1, pickupCrates: 1, deliveryVolumeLitres: 0, deliveryCrates: 0 },
  financials: { grossBookedCents: 1000, collectedCents: 0, outstandingCents: 1000, collectedPercentage: 0, fulfilledSalesCents: 0, fulfilledLitres: 0 },
  lookahead: [{ label: "Today", date: "2026-08-20", capacityLitres: 10, reservedLitres: 1, remainingLitres: 9, percentage: 10 }],
  attention: [],
  activity: [],
};

const allCapabilities: DashboardCapabilities = { canReadOrders: true, canReadAvailability: true, canReadReports: true, canReadNotifications: true, canTransitionOrders: true };

describe("dashboard page permission", () => {
  beforeEach(() => granted.clear());

  it.each([
    [[], false],
    [["orders.read"], false],
    [["dashboard.read"], true],
    [["dashboard.read", "orders.read"], true],
  ])("with %j grants renders the dashboard: %s", async (permissions, allowed) => {
    permissions.forEach((permission) => granted.add(permission));

    const content = await renderPageContent();

    expect(isValidElement(content) && content.type === AdminDashboard).toBe(allowed);
    if (!allowed) expect(renderToStaticMarkup(content)).toContain("You do not have access to the dashboard.");
  });

  it("passes each linked module's read permission as a separate capability", async () => {
    ["dashboard.read", "availability.read", "notifications.read", "orders.transition"].forEach((permission) => granted.add(permission));

    const content = (await renderPageContent()) as ReactElement<{ capabilities: DashboardCapabilities }>;

    expect(content.props.capabilities).toEqual({ canReadOrders: false, canReadAvailability: true, canReadReports: false, canReadNotifications: true, canTransitionOrders: true });
  });
});

describe("dashboard module links", () => {
  it("links to Orders, Availability and Reports when the user can open them", () => {
    const html = renderToStaticMarkup(<AdminDashboard initialData={data} capabilities={allCapabilities} />);

    expect(html).toContain('href="/admin/orders?view=triage"');
    expect(html).toContain('href="/admin/orders?view=TODAY&amp;status=NEW"');
    expect(html).toContain('href="/admin/orders?view=TODAY&amp;status=FULFILLED&amp;archive=ALL"');
    expect(html).toContain('href="/admin/availability"');
    expect(html).toContain('href="/admin/reports"');
  });

  it("keeps the figures but drops links to modules the user cannot open", () => {
    const html = renderToStaticMarkup(<AdminDashboard initialData={data} capabilities={{ ...allCapabilities, canReadOrders: false, canReadAvailability: false, canReadReports: false }} />);

    expect(html).not.toContain('href="/admin/orders');
    expect(html).not.toContain('href="/admin/availability');
    expect(html).not.toContain('href="/admin/reports');
    expect(html).toContain("admin-overview-stage");
    expect(html).toContain("admin-overview-day");
  });
});

describe("dashboard order actions", () => {
  it("offers Quick confirm and Run automation to users who can transition orders", () => {
    const html = renderToStaticMarkup(<AdminDashboard initialData={data} capabilities={allCapabilities} />);

    expect(html).toContain("Quick confirm");
    expect(html).toContain("Run automation now");
  });

  it("hides Quick confirm and Run automation from read-only users but still lists the waiting order", () => {
    const html = renderToStaticMarkup(<AdminDashboard initialData={data} capabilities={{ ...allCapabilities, canTransitionOrders: false }} />);

    expect(html).not.toContain("Quick confirm");
    expect(html).not.toContain("Run automation now");
    expect(html).toContain("MN-1");
  });
});

describe("dashboard money figures (#455)", () => {
  const render = (financials: DashboardData["financials"]) => renderToStaticMarkup(<AdminDashboard initialData={{ ...data, financials }} capabilities={allCapabilities} />);

  it("hides recognized sales and payment figures the server left out, keeping the rest of each panel", () => {
    const html = render({ fulfilledLitres: 2.5 });

    expect(html).not.toContain("Recognized sales");
    expect(html).not.toMatch(/Booked|Collected|Due at handover/);
    expect(html).toContain("Payment figures need the View payment status permission.");
    expect(html).toContain("Fulfilled litres");
    expect(html).toContain("Today&#x27;s payments");
  });

  it("shows each figure the server returned", () => {
    const html = render({ grossBookedCents: 1000, collectedCents: 0, outstandingCents: 1000, collectedPercentage: 0, fulfilledLitres: 0 });

    expect(html).not.toContain("Recognized sales");
    expect(html).toContain("Due at handover");
    expect(html).not.toContain("View payment status permission");
    expect(render(data.financials)).toContain("Recognized sales");
  });
});

describe("orders awaiting identity review (#604 A2)", () => {
  it("offers no Quick confirm for a waiting order whose customer link needs review", () => {
    const pending = { ...data.overdueNew[0], pendingIdentityReview: true };
    const html = renderToStaticMarkup(<AdminDashboard initialData={{ ...data, overdueNew: [pending] }} capabilities={allCapabilities} />);

    expect(html).not.toContain("Quick confirm");
    expect(html).toContain("Customer link needs review");
    expect(renderToStaticMarkup(<AdminDashboard initialData={data} capabilities={allCapabilities} />)).toContain("Quick confirm");
  });
});
