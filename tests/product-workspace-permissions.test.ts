import { describe, expect, it } from "vitest";
import { getProductWorkspaceCapabilities } from "@/app/admin/products/product-workspace-capabilities";

describe("product workspace permissions", () => {
  it.each([
    ["catalog.product.delete", { canEditCopy: false, canEditProducts: false, canDeleteProducts: true, canManagePackages: false, canManageMedia: false, canManageSeasons: false, canPlanCapacity: false }],
    ["catalog.package.write", { canEditCopy: false, canEditProducts: false, canDeleteProducts: false, canManagePackages: true, canManageMedia: false, canManageSeasons: false, canPlanCapacity: false }],
    ["media.write", { canEditCopy: false, canEditProducts: false, canDeleteProducts: false, canManagePackages: false, canManageMedia: true, canManageSeasons: false, canPlanCapacity: false }],
    ["catalog.product.write", { canEditCopy: false, canEditProducts: true, canDeleteProducts: false, canManagePackages: false, canManageMedia: false, canManageSeasons: true, canPlanCapacity: false }],
    ["catalog.product.copy", { canEditCopy: true, canEditProducts: false, canDeleteProducts: false, canManagePackages: false, canManageMedia: false, canManageSeasons: false, canPlanCapacity: false }],
  ] as const)("maps an isolated %s grant only to its matching capability", async (grantedPermission, expected) => {
    const capabilities = await getProductWorkspaceCapabilities(async (permission) => permission === grantedPermission);

    expect(capabilities).toEqual(expected);
  });

  it("plans capacity only with both reading and changing availability (#820)", async () => {
    const canPlan = async (...granted: string[]) => (await getProductWorkspaceCapabilities(async (permission) => granted.includes(permission))).canPlanCapacity;
    expect([await canPlan("availability.read"), await canPlan("availability.write"), await canPlan("availability.read", "availability.write")]).toEqual([false, false, true]);
  });
});
