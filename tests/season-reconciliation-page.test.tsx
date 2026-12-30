import { isValidElement, type ReactElement } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";

const { allowed } = vi.hoisted(() => ({ allowed: new Set<string>() }));
vi.mock("@/app/admin/portal-auth", () => ({ adminContext: async () => ({}), hasAdminPermission: async (permission: string) => allowed.has(permission) }));
vi.mock("@/app/admin/route-frame", () => ({ AdminRouteFrame: () => null }));
import SeasonReconciliationPage from "@/app/admin/seasons/reconciliation/page";

type Frame = ReactElement<{ permission: string; title: string; back: { href: string; label: string }; children: ReactElement<{ canReadOrders: boolean }> }>;
const frame = async () => {
  const page = await SeasonReconciliationPage();
  if (!isValidElement(page)) throw new Error("No page");
  return (page as Frame).props;
};

describe("Review orders header (#1119)", () => {
  beforeEach(() => allowed.clear());

  it("names the page, keeps its permission and leads back to Seasons", async () => {
    allowed.add("catalog.product.read").add("orders.read");
    const { permission, title, back, children } = await frame();
    expect({ permission, title, back }).toEqual({ permission: "orders.season_link", title: "Review orders", back: { href: "/admin/seasons", label: "Back to seasons" } });
    expect(children.props.canReadOrders).toBe(true);
  });

  it("does not lead to Seasons people who cannot open it", async () => {
    const { back, children } = await frame();
    expect(back).toEqual({ href: "/admin", label: "Back" });
    expect(children.props.canReadOrders).toBe(false);
  });
});
