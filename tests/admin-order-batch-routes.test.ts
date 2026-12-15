import { beforeEach, describe, expect, it, vi } from "vitest";
import { DomainError } from "@/domain/errors";

const { database, currentUser, hasUserPermission, archiveAdminOrder, unarchiveAdminOrder, deleteAdminOrder } = vi.hoisted(() => ({
  database: {},
  currentUser: vi.fn(),
  hasUserPermission: vi.fn(),
  archiveAdminOrder: vi.fn(),
  unarchiveAdminOrder: vi.fn(),
  deleteAdminOrder: vi.fn(),
}));

vi.mock("@/db/client", () => ({ db: vi.fn(() => database) }));
vi.mock("@/domain/access", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/domain/access")>();
  return { ...actual, currentUser, hasUserPermission };
});
vi.mock("@/lib/env", () => ({ env: () => ({ SHOP_ID: "shop-test" }) }));
vi.mock("@/domain/admin-order-actions", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/domain/admin-order-actions")>();
  return { ...actual, archiveAdminOrder, unarchiveAdminOrder, deleteAdminOrder };
});

import { POST as batchArchive } from "@/app/api/admin/orders/batch-archive/route";
import { POST as batchDelete } from "@/app/api/admin/orders/batch-delete/route";

const actor = { id: "actor-1", email: "admin@example.com", role: "ADMIN" as const, shopId: "shop-test" };

function request(path: string, body: string) {
  return new Request(`http://localhost${path}`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body,
  });
}

const archiveRequest = (body: string) => request("/api/admin/orders/batch-archive", body);
const deleteRequest = (body: string) => request("/api/admin/orders/batch-delete", body);

beforeEach(() => {
  vi.clearAllMocks();
  currentUser.mockResolvedValue(actor);
  hasUserPermission.mockResolvedValue(true);
  archiveAdminOrder.mockImplementation(async (_database, _context, id) => ({ success: true, id, archived: true }));
  unarchiveAdminOrder.mockImplementation(async (_database, _context, id) => ({ success: true, id, archived: false }));
  deleteAdminOrder.mockImplementation(async (_database, _context, id) => ({ success: true, id }));
});

describe("admin order batch routes", () => {
  it.each([
    ["null JSON", "null"],
    ["empty IDs", JSON.stringify({ ids: [] })],
    ["non-array IDs", JSON.stringify({ ids: "order-1" })],
    ["empty ID", JSON.stringify({ ids: [""] })],
    ["whitespace ID", JSON.stringify({ ids: ["   "] })],
    ["null ID", JSON.stringify({ ids: [null] })],
    ["object ID", JSON.stringify({ ids: [{ id: "order-1" }] })],
    ["duplicate IDs", JSON.stringify({ ids: ["order-1", "order-1"] })],
    ["too many IDs", JSON.stringify({ ids: Array.from({ length: 101 }, (_, index) => `order-${index}`) })],
    ["unknown field", JSON.stringify({ ids: ["order-1"], extra: true })],
  ])("rejects malformed delete commands before mutation (%s)", async (_name, body) => {
    const response = await batchDelete(deleteRequest(body));

    expect(response.status).toBe(422);
    expect(await response.json()).toMatchObject({ code: "VALIDATION_ERROR", correlationId: expect.any(String) });
    expect(deleteAdminOrder).not.toHaveBeenCalled();
  });

  it.each([
    ["null JSON", "null"],
    ["empty IDs", JSON.stringify({ ids: [] })],
    ["malformed ID", JSON.stringify({ ids: [42] })],
    ["duplicate IDs", JSON.stringify({ ids: ["order-1", "order-1"] })],
    ["too many IDs", JSON.stringify({ ids: Array.from({ length: 101 }, (_, index) => `order-${index}`) })],
    ["unknown field", JSON.stringify({ ids: ["order-1"], extra: true })],
    ["unknown action", JSON.stringify({ ids: ["order-1"], action: "archive-ish" })],
    ["null action", JSON.stringify({ ids: ["order-1"], action: null })],
    ["wrong action type", JSON.stringify({ ids: ["order-1"], action: 1 })],
  ])("rejects malformed archive commands before mutation (%s)", async (_name, body) => {
    const response = await batchArchive(archiveRequest(body));

    expect(response.status).toBe(422);
    expect(await response.json()).toMatchObject({ code: "VALIDATION_ERROR", correlationId: expect.any(String) });
    expect(archiveAdminOrder).not.toHaveBeenCalled();
    expect(unarchiveAdminOrder).not.toHaveBeenCalled();
  });

  it("preserves the omitted archive action default and accepts the 100-ID boundary", async () => {
    const ids = Array.from({ length: 100 }, (_, index) => `existing-text-id-${index}`);
    const response = await batchArchive(archiveRequest(JSON.stringify({ ids })));
    const body = await response.json();

    expect(response.status).toBe(200);
    expect(body.data.action).toBe("archive");
    expect(body.data.outcomes).toHaveLength(100);
    expect(archiveAdminOrder).toHaveBeenCalledTimes(100);
    expect(archiveAdminOrder).toHaveBeenCalledWith(database, { actor, shop: { id: "shop-test" } }, ids[0]);
  });

  it("returns completed, skipped, failed, and not-processed archive outcomes in input order", async () => {
    archiveAdminOrder
      .mockResolvedValueOnce({ success: true, id: "order-1", archived: true })
      .mockRejectedValueOnce(new DomainError("INVALID_TRANSITION", "Internal domain text", 400))
      .mockRejectedValueOnce(new Error("database details must not be exposed"));

    const response = await batchArchive(archiveRequest(JSON.stringify({ ids: ["order-1", "order-2", "order-3", "order-4"] })));
    const body = await response.json();

    expect(response.status).toBe(200);
    expect(body.data.outcomes).toEqual([
      { id: "order-1", status: "succeeded" },
      { id: "order-2", status: "skipped", code: "INVALID_TRANSITION", reason: expect.any(String) },
      { id: "order-3", status: "failed", code: "INTERNAL_ERROR", reason: expect.any(String) },
      { id: "order-4", status: "not_processed", reason: expect.any(String) },
    ]);
    expect(body.data).toMatchObject({ succeededCount: 1, skippedCount: 1, failedCount: 1, notProcessedCount: 1 });
    expect(JSON.stringify(body)).not.toContain("database details");
    expect(archiveAdminOrder).toHaveBeenCalledTimes(3);
  });

  it("continues after expected delete skips and reports other domain failures per item", async () => {
    deleteAdminOrder
      .mockResolvedValueOnce({ success: true, id: "order-1" })
      .mockRejectedValueOnce(new DomainError("PAYMENT_EXISTS", "Sensitive order details", 400))
      .mockRejectedValueOnce(new DomainError("NOT_FOUND", "Order not found", 404))
      .mockResolvedValueOnce({ success: true, id: "order-4" });

    const response = await batchDelete(deleteRequest(JSON.stringify({ ids: ["order-1", "order-2", "order-3", "order-4"] })));
    const body = await response.json();

    expect(response.status).toBe(200);
    expect(body.data.outcomes).toEqual([
      { id: "order-1", status: "succeeded" },
      { id: "order-2", status: "skipped", code: "PAYMENT_EXISTS", reason: expect.any(String) },
      { id: "order-3", status: "failed", code: "NOT_FOUND", reason: expect.any(String) },
      { id: "order-4", status: "succeeded" },
    ]);
    expect(body.data).toMatchObject({ succeededCount: 2, skippedCount: 1, failedCount: 1, notProcessedCount: 0 });
    expect(JSON.stringify(body)).not.toContain("Sensitive order details");
  });

  it("keeps batch delete behind its permission boundary", async () => {
    hasUserPermission.mockResolvedValue(false);

    const response = await batchDelete(deleteRequest(JSON.stringify({ ids: ["order-1"] })));

    expect(response.status).toBe(403);
    expect(await response.json()).toMatchObject({ code: "FORBIDDEN" });
    expect(deleteAdminOrder).not.toHaveBeenCalled();
  });
});