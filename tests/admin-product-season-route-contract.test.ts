import { beforeEach, describe, expect, it, vi } from "vitest";

const { database, currentUser, hasUserPermission, updateAdminSeason, archiveAdminSeason, deleteAdminSeason } = vi.hoisted(() => ({
  database: {},
  currentUser: vi.fn(),
  hasUserPermission: vi.fn(),
  updateAdminSeason: vi.fn(),
  archiveAdminSeason: vi.fn(),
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
  archiveAdminSeason,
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
    archiveAdminSeason.mockResolvedValue({ id: "season-1" });
    deleteAdminSeason.mockResolvedValue(true);
  });

  it("passes the route product ID into update and archive actions", async () => {
    const params = Promise.resolve({ id: "product-1", seasonId: "season-1" });
    const update = await PATCH(
      new Request("http://localhost/api/admin/products/product-1/seasons/season-1", {
        method: "PATCH",
        body: JSON.stringify({ action: "update", nameEn: "Updated season", expectedVersion: 2 }),
      }),
      { params },
    );
    const archive = await PATCH(
      new Request("http://localhost/api/admin/products/product-1/seasons/season-1", {
        method: "PATCH",
        body: JSON.stringify({ action: "archive", expectedVersion: 2 }),
      }),
      { params },
    );

    expect(update.status).toBe(200);
    expect(archive.status).toBe(200);
    expect(updateAdminSeason).toHaveBeenCalledWith(
      database,
      expect.objectContaining({ shop: { id: "shop-test" } }),
      "season-1",
      "product-1",
      expect.objectContaining({ nameEn: "Updated season", expectedVersion: 2 }),
    );
    expect(archiveAdminSeason).toHaveBeenCalledWith(
      database,
      expect.objectContaining({ shop: { id: "shop-test" } }),
      "season-1",
      "product-1",
      expect.objectContaining({ expectedVersion: 2 }),
    );
  });

  it("passes both route IDs and the version into delete, and refuses a missing or malformed version", async () => {
    const params = Promise.resolve({ id: "product-1", seasonId: "season-1" });
    const valid = await DELETE(new Request("http://localhost/api/admin/products/product-1/seasons/season-1?expectedVersion=3", { method: "DELETE" }), { params });
    const missing = await DELETE(new Request("http://localhost/api/admin/products/product-1/seasons/season-1", { method: "DELETE" }), { params });
    const updateWithoutVersion = await PATCH(new Request("http://localhost/api/admin/products/product-1/seasons/season-1", { method: "PATCH", body: JSON.stringify({ action: "update", nameEn: "Updated season" }) }), { params });
    const malformed = await DELETE(new Request("http://localhost/api/admin/products/product-1/seasons/season-1?expectedVersion=abc", { method: "DELETE" }), { params });

    expect(valid.status).toBe(200);
    expect(deleteAdminSeason).toHaveBeenLastCalledWith(database, expect.anything(), "season-1", "product-1", { expectedVersion: 3 });
    expect([missing.status, updateWithoutVersion.status, malformed.status]).toEqual([422, 422, 422]);
    expect(await malformed.json()).toMatchObject({ code: "VALIDATION_ERROR", correlationId: expect.any(String) });
  });
});
