import { describe, expect, it } from "vitest";
import type { PublicProduct } from "@/app/[locale]/_shop/catalog";
import { resolveReserveSelection } from "@/app/[locale]/_shop/reserve-selection";

const product = (id: string, packages: Array<[string, number]>, remainingMl: number): PublicProduct => ({
  id,
  name: id,
  description: "",
  media: [],
  packages: packages.map(([packageId, volumeMl]) => ({ id: packageId, label: packageId, volumeMl, priceCents: 1000 })),
  dates: [{ date: "2099-08-13", remainingMl, acceptsOrders: true, soldOut: false }],
});

// Only 6 litres remain for berries, so its 10 l package cannot be ordered.
const products = [
  product("berries", [["berries-5l", 5000], ["berries-10l", 10000]], 6000),
  product("mushrooms", [["mushrooms-1kg", 1000]], 5000),
  product("sold-out", [["sold-out-5l", 5000]], 0),
];

describe("reserve page deep-link selection", () => {
  it.each([
    ["an unknown package", "unknown-package"],
    ["a package belonging to another product", "mushrooms-1kg"],
  ])("explains %s instead of silently substituting the default", (_case, packageId) => {
    expect(resolveReserveSelection(products, { product: "berries", package: packageId })).toEqual({
      initialProductId: "berries",
      initialPackageId: undefined,
      notice: "invalid-package",
    });
  });

  it("marks a known package without capacity as sold out", () => {
    expect(resolveReserveSelection(products, { product: "berries", package: "berries-10l" })).toEqual({
      initialProductId: "berries",
      initialPackageId: undefined,
      notice: "sold-out",
    });
  });

  it("selects an orderable requested package without a notice", () => {
    expect(resolveReserveSelection(products, { product: "berries", package: "berries-5l" })).toEqual({
      initialProductId: "berries",
      initialPackageId: "berries-5l",
      notice: undefined,
    });
  });

  it("uses the default package without a notice when no package is requested", () => {
    expect(resolveReserveSelection(products, { product: "berries" })).toEqual({
      initialProductId: "berries",
      initialPackageId: undefined,
      notice: undefined,
    });
  });

  it.each([
    ["an unknown product", { product: "unknown", package: "berries-5l" }, "", "invalid-selection"],
    ["a package without a product", { package: "berries-5l" }, undefined, "invalid-selection"],
    ["a sold-out product", { product: "sold-out", package: "sold-out-5l" }, "", "sold-out"],
  ] as const)("reports %s", (_case, query, initialProductId, notice) => {
    expect(resolveReserveSelection(products, query)).toEqual({ initialProductId, initialPackageId: undefined, notice });
  });
});
