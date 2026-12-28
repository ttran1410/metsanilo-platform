import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { packages, products } from "@/db/schema";

const navigation = vi.hoisted(() => ({ search: "" }));
vi.mock("next/navigation", () => ({
  useRouter: () => ({ replace: vi.fn(), push: vi.fn(), refresh: vi.fn() }),
  useSearchParams: () => new URLSearchParams(navigation.search),
}));

import { ProductsWorkspace } from "@/app/admin/products/products-workspace";

const product: typeof products.$inferSelect = { id: "product-1", shopId: "shop-main", code: "BERRY-01", slug: "mustikka", nameFi: "Mustikka", nameEn: "Blueberry", descriptionFi: "Tuoreita marjoja.", descriptionEn: "Fresh berries.", availableFrom: "2026-07-01", availableThrough: "2026-09-30", active: true, showOnHomepage: true, showOnReserve: true, sortOrder: 0, color: "blue" };
const productPackage: typeof packages.$inferSelect = { id: "package-1", shopId: "shop-main", productId: product.id, labelFi: "1 litra", labelEn: "1 litre", volumeMl: 1000, priceCents: 4800, active: true, sortOrder: 0, isDefault: true };
const capabilities = { canEditCopy: false, canEditProducts: false, canDeleteProducts: false, canManagePackages: false, canManageMedia: false, canManageSeasons: false, canPlanCapacity: false };

function render(tab: "general" | "packages" | "channels", granted: Partial<typeof capabilities> = {}) {
  navigation.search = `tab=${tab}`;
  return renderToStaticMarkup(createElement(ProductsWorkspace, { initialProducts: [{ product, packages: [productPackage], media: [], sales: { state: "IN_SEASON" as const, windows: [], datesEditable: true } }], enforced: false, today: "2026-07-01", ...capabilities, ...granted }));
}

describe("product editor view-only notice (#455)", () => {
  beforeEach(() => {
    navigation.search = "";
  });

  it("shows a read-only product form with one notice naming the missing permission", () => {
    const html = render("general");

    expect(html.match(/View only: you need the <strong>Edit product names &amp; descriptions<\/strong> permission/g)).toHaveLength(1);
    expect(html).toContain("disabled=\"\"");
    expect(html).not.toContain("Save changes");
    expect(render("general", { canEditCopy: true })).not.toContain("View only");
  });

  it("lets a copy editor save names and descriptions while codes, dates, and visibility stay read-only (#603)", () => {
    const general = render("general", { canEditCopy: true });
    expect(general).toContain("Save changes");
    expect(general).not.toContain("View only");
    expect(render("channels", { canEditCopy: true })).toContain("View only: you need the <strong>Edit product codes, dates &amp; visibility</strong> permission");
    // Product write alone no longer edits copy.
    expect(render("general", { canEditProducts: true })).toContain("View only: you need the <strong>Edit product names &amp; descriptions</strong> permission");
  });

  it("names the package permission on the packages tab", () => {
    expect(render("packages", { canEditProducts: true })).toContain("View only: you need the <strong>Edit packages &amp; prices</strong> permission");
    expect(render("packages", { canEditProducts: true, canManagePackages: true })).not.toContain("View only");
    // One notice per form: the product notice stays off the packages tab.
    expect(render("packages").match(/View only/g)).toHaveLength(1);
  });
});
