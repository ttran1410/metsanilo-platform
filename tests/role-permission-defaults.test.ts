import { describe, expect, it } from "vitest";
import { defaultPermissionsForRole, PERMISSIONS } from "@/lib/permissions";

// The agreed role matrix from #603. Listed by hand so a change to the defaults has to change this test too.
describe("role permission defaults (#603)", () => {
  it("gives STAFF floor work: orders, payments, sold-out locks, and customers, without refunds, prices, capacity planning, or review moderation", () => {
    expect([...defaultPermissionsForRole("STAFF")].sort()).toEqual([
      "availability.read", "availability.sold_out",
      "catalog.package.read", "catalog.product.read",
      "customers.consent.read", "customers.read", "customers.write",
      "dashboard.read", "delivery.read", "delivery.write",
      "media.read", "media.write", "notifications.read",
      "orders.create", "orders.payment.read", "orders.payment.write", "orders.read", "orders.transition", "orders.update",
      "reports.capacity.read",
      "reviews.create", "reviews.read", "reviews.write",
    ]);
  });

  it("gives CONTENT_CREATOR the catalog to read, product copy, media, the storefront theme, and reviews", () => {
    expect([...defaultPermissionsForRole("CONTENT_CREATOR")].sort()).toEqual([
      "catalog.package.read", "catalog.product.copy", "catalog.product.read",
      "cms.edit", "cms.read",
      "media.read", "media.write",
      "reviews.create", "reviews.moderate", "reviews.read", "reviews.write",
      "theme.manage",
    ]);
  });

  it("gives MANAGER everything except deleting orders and exporting the audit log, and ADMIN everything", () => {
    expect(PERMISSIONS.filter((permission) => !defaultPermissionsForRole("MANAGER").includes(permission))).toEqual(["orders.delete", "audit.export"]);
    expect(defaultPermissionsForRole("ADMIN")).toEqual([...PERMISSIONS]);
  });
});
