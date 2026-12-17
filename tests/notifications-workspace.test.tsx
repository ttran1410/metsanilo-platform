import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

vi.mock("next/navigation", () => ({
  useRouter: () => ({ replace: vi.fn() }),
}));

import { NotificationsWorkspace, notificationTimeGroup } from "@/app/admin/notifications/notifications-workspace";

function renderWorkspace(relatedOrderState: "AVAILABLE" | "UNAVAILABLE") {
  const orderId = relatedOrderState === "AVAILABLE" ? "order-valid" : "order-missing";
  return renderToStaticMarkup(createElement(NotificationsWorkspace, {
    initialData: {
      items: [{
        id: "notification-1",
        category: "NEW_ORDER",
        title: "New order",
        body: "Order is waiting for review.",
        orderId,
        readAt: null,
        createdAt: "2026-08-23T12:00:00.000Z",
        severity: "STANDARD",
        relatedOrderState,
        deepLink: relatedOrderState === "AVAILABLE" ? `/admin/orders/${orderId}` : null,
      }],
      page: 1,
      pageSize: 20,
      total: 1,
      unreadCount: relatedOrderState === "AVAILABLE" ? 1 : 0,
      matchingUnreadCount: relatedOrderState === "AVAILABLE" ? 1 : 0,
      categories: ["NEW_ORDER"],
    },
    initialFilters: { state: "ALL" },
    permissions: { canReadOrders: true, canReadAvailability: true, canReadReviews: true },
  }));
}

describe("notification history actions", () => {
  it("groups Helsinki calendar dates across daylight-saving transitions", () => {
    expect(notificationTimeGroup(
      "2026-10-25T21:30:00.000Z",
      "Europe/Helsinki",
      new Date("2026-10-26T00:30:00.000Z"),
    )).toBe("Yesterday");

    expect(notificationTimeGroup(
      "2026-03-29T10:00:00.000Z",
      "Europe/Helsinki",
      new Date("2026-03-30T10:00:00.000Z"),
    )).toBe("Yesterday");
  });

  it("uses the configured shop timezone instead of browser-local date components", () => {
    expect(notificationTimeGroup(
      "2026-08-23T10:00:00.000Z",
      "Europe/Helsinki",
      new Date("2026-08-23T22:30:00.000Z"),
    )).toBe("Yesterday");

    expect(notificationTimeGroup(
      "2026-08-23T10:00:00.000Z",
      "America/Los_Angeles",
      new Date("2026-08-23T22:30:00.000Z"),
    )).toBe("Today");
  });

  it("renders unavailable linked notifications as history without read or open actions", () => {
    const html = renderWorkspace("UNAVAILABLE");

    expect(html).toContain("History (related order unavailable)");
    expect(html).toContain("The related order is unavailable. This notification remains in history.");
    expect(html).not.toContain("Mark read");
    expect(html).not.toContain("Mark unread");
    expect(html).not.toContain("Open related record");
  });

  it("keeps actions for notifications with an available related order", () => {
    const html = renderWorkspace("AVAILABLE");

    expect(html).toContain("Unread");
    expect(html).toContain("Mark read");
    expect(html).toContain("Open related record");
  });

  it("limits the notification search input to the shared query boundary", () => {
    const html = renderWorkspace("AVAILABLE");

    expect(html).toMatch(/<input\b[^>]*\bmaxlength="120"/i);
  });
});
