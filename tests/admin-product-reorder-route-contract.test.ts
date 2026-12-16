import { beforeEach, describe, expect, it, vi } from "vitest";

const { database, currentUser, hasUserPermission, moveAdminProduct } = vi.hoisted(() => ({
  database: {},
  currentUser: vi.fn(),
  hasUserPermission: vi.fn(),
  moveAdminProduct: vi.fn(),
}));

vi.mock("@/db/client", () => ({ db: vi.fn(() => database) }));
vi.mock("@/domain/access", () => ({
  currentUser,
  hasUserPermission,
  assertOperationalAccess: vi.fn(),
}));
vi.mock("@/domain/admin-products-actions", () => ({
  createAdminProduct: vi.fn(),
  getAdminProducts: vi.fn(),
  listAdminProducts: vi.fn(),
  moveAdminProduct,
}));
vi.mock("@/lib/env", () => ({ env: () => ({ SHOP_ID: "shop-test" }) }));

import { PATCH } from "@/app/api/admin/products/route";

describe("admin product reorder route contract", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    currentUser.mockResolvedValue({ id: "actor-1", role: "ADMIN", shopId: "shop-test", email: "admin@example.com" });
    hasUserPermission.mockResolvedValue(true);
    moveAdminProduct.mockResolvedValue({ productId: "product-1", moved: true });
  });

  it("passes one product and direction to the shop-scoped move action", async () => {
    const response = await PATCH(new Request("http://localhost/api/admin/products", {
      method: "PATCH",
      body: JSON.stringify({ action: "move", productId: "product-1", direction: "up" }),
    }));

    expect(response.status).toBe(200);
    expect(moveAdminProduct).toHaveBeenCalledWith(
      database,
      expect.objectContaining({ shop: { id: "shop-test" } }),
      "product-1",
      "up",
    );
    expect(await response.json()).toMatchObject({ data: { productId: "product-1", moved: true } });
  });

  it.each([
    { action: "move", productId: "product-1", direction: "sideways" },
    { action: "move", productIds: ["product-1", "product-2"], direction: "up" },
  ])("rejects unsupported reorder payloads: %o", async (body) => {
    const response = await PATCH(new Request("http://localhost/api/admin/products", {
      method: "PATCH",
      body: JSON.stringify(body),
    }));

    expect(response.status).toBe(422);
    expect(await response.json()).toMatchObject({ code: "VALIDATION_ERROR" });
    expect(moveAdminProduct).not.toHaveBeenCalled();
  });

  it("enforces product write permission for move commands", async () => {
    hasUserPermission.mockResolvedValue(false);

    const response = await PATCH(new Request("http://localhost/api/admin/products", {
      method: "PATCH",
      body: JSON.stringify({ action: "move", productId: "product-1", direction: "down" }),
    }));

    expect(response.status).toBe(403);
    expect(moveAdminProduct).not.toHaveBeenCalled();
  });
});
