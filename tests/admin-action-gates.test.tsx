// @vitest-environment happy-dom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const navigation = vi.hoisted(() => ({ params: new URLSearchParams() }));
vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), refresh: vi.fn() }),
  useSearchParams: () => navigation.params,
  usePathname: () => "/admin",
}));
// Row menus render their items only when opened; list them so their labels can be asserted.
vi.mock("@/app/admin/ui/admin-row-action-menu", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/app/admin/ui/admin-row-action-menu")>()),
  AdminRowActionMenu: ({ items }: { items: { label: string }[] }) => createElement("ul", null, items.map((item) => createElement("li", { key: item.label }, item.label))),
}));

import { ReviewsWorkspace } from "@/app/admin/reviews/reviews-workspace";

let container: HTMLDivElement;
let root: Root;

beforeEach(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  navigation.params = new URLSearchParams();
  vi.spyOn(globalThis, "fetch").mockResolvedValue(new Response(JSON.stringify({ data: [] })));
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
});
afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
  vi.restoreAllMocks();
});

const text = () => container.textContent ?? "";

describe("actions follow the permission their request needs (#604)", () => {
  it("offers linking a review only to moderators who can search orders and customers (B8)", async () => {
    const review = { id: "r1", displayName: "Aino", contact: "aino@example.com", rating: 5, originalText: "Great berries.", displayText: null, source: "PUBLIC_FORM", status: "PENDING", publicationAcknowledgement: true, acknowledgementSource: "PUBLIC_FORM", acknowledgedAt: "2026-08-20T10:00:00.000Z", verifiedBuyer: false, verificationType: null, featured: false, featuredUntil: null, moderationReason: null, rejectionReason: null, sellerReplyText: null, sellerRepliedAt: null, orderId: null, createdAt: "2026-08-20T10:00:00.000Z" };
    navigation.params = new URLSearchParams("open=r1");
    vi.mocked(fetch).mockImplementation(async () => new Response(JSON.stringify({ data: { items: [review], total: 1 } })));
    for (const canLinkIdentity of [false, true]) {
      await act(async () => root.render(createElement(ReviewsWorkspace, { key: String(canLinkIdentity), canCreate: false, canModerate: true, canFeature: false, canLinkIdentity })));
      expect(text().includes("Link to a buyer"), `canLinkIdentity=${canLinkIdentity}`).toBe(canLinkIdentity);
      expect(text()).toContain("Edit review");
    }
  });
});
