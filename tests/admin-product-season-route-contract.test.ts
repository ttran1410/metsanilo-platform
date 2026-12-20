import { beforeEach, describe, expect, it, vi } from "vitest";

const { database, currentUser, hasUserPermission, updateAdminSeason, extendAdminSeason, deleteAdminSeason } = vi.hoisted(() => ({
  database: {},
  currentUser: vi.fn(),
  hasUserPermission: vi.fn(),
  updateAdminSeason: vi.fn(),
  extendAdminSeason: vi.fn(),
  deleteAdminSeason: vi.fn(),
}));

vi.mock("@/db/client", () => ({ db: vi.fn(() => database) }));
vi.mock("@/domain/access", () => ({
  currentUser,
  hasUserPermission,
  assertOperationalAccess: vi.fn(),
}));
vi.mock("@/domain/admin-season-actions", () => ({
  deleteAdminSeason,
  extendAdminSeason,
  getAdminSeasonSummary: vi.fn(),
  updateAdminSeason,
}));
vi.mock("@/lib/env", () => ({ env: () => ({ SHOP_ID: "shop-test" }) }));

import { DELETE, PATCH } from "@/app/api/admin/products/[id]/seasons/[seasonId]/route";

describe("product season route contract", () => {
  beforeEach(() => {
    currentUser.mockResolvedValue({ id: "actor-1", role: "ADMIN", shopId: "shop-test", email: "admin@example.com" });
    hasUserPermission.mockResolvedValue(true);
    updateAdminSeason.mockResolvedValue({ id: "season-1" });
    extendAdminSeason.mockResolvedValue({ id: "season-1" });
    deleteAdminSeason.mockResolvedValue(true);
  });

  it("passes the route product ID into update and extend actions", async () => {
    const params = Promise.resolve({ id: "product-1", seasonId: "season-1" });
    const update = await PATCH(
      new Request("http://localhost/api/admin/products/product-1/seasons/season-1", {
        method: "PATCH",
        body: JSON.stringify({ nameEn: "Updated season" }),
      }),
      { params },
    );
    const extend = await PATCH(
      new Request("http://localhost/api/admin/products/product-1/seasons/season-1", {
        method: "PATCH",
        body: JSON.stringify({ action: "extend", additionalDays: 14 }),
      }),
      { params },
    );

    expect(update.status).toBe(200);
    expect(extend.status).toBe(200);
    expect(updateAdminSeason).toHaveBeenCalledWith(
      database,
      expect.objectContaining({ shop: { id: "shop-test" } }),
      "season-1",
      "product-1",
      expect.objectContaining({ nameEn: "Updated season" }),
    );
    expect(extendAdminSeason).toHaveBeenCalledWith(
      database,
      expect.objectContaining({ shop: { id: "shop-test" } }),
      "season-1",
      "product-1",
      14,
    );
  });

  it("passes both route IDs into the delete action", async () => {
    const response = await DELETE(
      new Request("http://localhost/api/admin/products/product-1/seasons/season-1", { method: "DELETE" }),
      { params: Promise.resolve({ id: "product-1", seasonId: "season-1" }) },
    );

    expect(response.status).toBe(200);
    expect(deleteAdminSeason).toHaveBeenCalledWith(
      database,
      expect.objectContaining({ shop: { id: "shop-test" } }),
      "season-1",
      "product-1",
      { expectedVersion: undefined },
    );
  });

  it("forwards a valid delete version and refuses a malformed one", async () => {
    const params = Promise.resolve({ id: "product-1", seasonId: "season-1" });
    const valid = await DELETE(new Request("http://localhost/api/admin/products/product-1/seasons/season-1?expectedVersion=3", { method: "DELETE" }), { params });
    const malformed = await DELETE(new Request("http://localhost/api/admin/products/product-1/seasons/season-1?expectedVersion=abc", { method: "DELETE" }), { params });

    expect(valid.status).toBe(200);
    expect(deleteAdminSeason).toHaveBeenLastCalledWith(database, expect.anything(), "season-1", "product-1", { expectedVersion: 3 });
    expect(malformed.status).toBe(422);
    expect(await malformed.json()).toMatchObject({ code: "VALIDATION_ERROR", correlationId: expect.any(String) });
  });
});
