import { describe, expect, it } from "vitest";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { defaultPermissionsForRole, PERMISSIONS } from "@/lib/permissions";

// The agreed role matrix from #603. Listed by hand so a change to the defaults has to change this test too.
describe("role permission defaults (#603)", () => {
  it("gives STAFF floor work: orders, payments, sold-out locks, and customers, without refunds, prices, capacity planning, or review moderation", () => {
    expect([...defaultPermissionsForRole("STAFF")].sort()).toEqual([
      "availability.read", "availability.sold_out",
      "catalog.product.read",
      "customers.read", "customers.write",
      "dashboard.read",
      "inbox.read", "inbox.reply",
      "media.read", "media.write", "notifications.read",
      "orders.create", "orders.payment.read", "orders.payment.write", "orders.read", "orders.transition", "orders.update",
      "reports.capacity.read",
      "reviews.create", "reviews.read",
      "waiting_list.read", "waiting_list.write",
    ]);
  });

  it("gives CONTENT_CREATOR the catalog to read, product copy, media, the storefront theme, and reviews", () => {
    expect([...defaultPermissionsForRole("CONTENT_CREATOR")].sort()).toEqual([
      "catalog.product.copy", "catalog.product.read",
      "media.read", "media.write",
      "reviews.create", "reviews.moderate", "reviews.read",
      "theme.manage",
    ]);
  });

  it("gives MANAGER everything except deleting orders and exporting the audit log, and ADMIN everything", () => {
    expect(PERMISSIONS.filter((permission) => !defaultPermissionsForRole("MANAGER").includes(permission))).toEqual(["orders.delete", "audit.export"]);
    expect(defaultPermissionsForRole("ADMIN")).toEqual([...PERMISSIONS]);
  });

  it("lists only permissions some code checks, so Users & permissions offers no dead checkboxes", () => {
    const source = (dir: string): string[] => readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
      const path = join(dir, entry.name);
      if (entry.isDirectory()) return source(path);
      return /\.tsx?$/.test(entry.name) && path !== join("src", "lib", "permissions.ts") ? [readFileSync(path, "utf8")] : [];
    });
    const code = source("src").join("\n");
    expect(PERMISSIONS.filter((permission) => !code.includes(`"${permission}"`))).toEqual([]);
  });
});
