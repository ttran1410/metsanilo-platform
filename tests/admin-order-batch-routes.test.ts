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
import { DELETE as deleteOrder } from "@/app/api/admin/orders/[id]/route";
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
  const named = (...ids: unknown[]) => ids.map((id) => ({ id, publicReference: "R-1" }));
  const reason = "Test order";
  it.each([
    ["null JSON", "null"],
    ["no orders", JSON.stringify({ orders: [], reason })],
    ["non-array orders", JSON.stringify({ orders: "order-1", reason })],
    ["empty ID", JSON.stringify({ orders: named(""), reason })],
    ["whitespace ID", JSON.stringify({ orders: named("   "), reason })],
    ["null ID", JSON.stringify({ orders: named(null), reason })],
    ["object ID", JSON.stringify({ orders: named({ id: "order-1" }), reason })],
    ["duplicate IDs", JSON.stringify({ orders: named("order-1", "order-1"), reason })],
    ["too many IDs", JSON.stringify({ orders: named(...Array.from({ length: 101 }, (_, index) => `order-${index}`)), reason })],
    ["unknown field", JSON.stringify({ orders: named("order-1"), reason, extra: true })],
    ["IDs without their numbers (#1120)", JSON.stringify({ ids: ["order-1"], reason })],
    ["missing number (#1120)", JSON.stringify({ orders: [{ id: "order-1" }], reason })],
    ["empty number (#1120)", JSON.stringify({ orders: [{ id: "order-1", publicReference: " " }], reason })],
    ["missing reason (#1120)", JSON.stringify({ orders: named("order-1") })],
    ["empty reason (#1120)", JSON.stringify({ orders: named("order-1"), reason: "  " })],
    ["too long reason (#1120)", JSON.stringify({ orders: named("order-1"), reason: "x".repeat(501) })],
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

  it.each([
    ["PAYMENT_DUE", "Money is still owed. Take the payment first."],
    ["MONEY_TO_RETURN", "The customer paid too much. Return the extra money first."],
  ])("skips an order with open money, says why, and archives the others (#1169, #600): %s", async (code, reason) => {
    archiveAdminOrder.mockRejectedValueOnce(new DomainError(code, "Internal domain text", 409));

    const body = await (await batchArchive(archiveRequest(JSON.stringify({ ids: ["order-1", "order-2"] })))).json();

    expect(body.data.outcomes).toEqual([
      { id: "order-1", status: "skipped", code, reason },
      { id: "order-2", status: "succeeded" },
    ]);
    // Not an open order, which is what this number counts.
    expect(body.data).toMatchObject({ skippedCount: 1, skippedActiveCount: 0 });
  });

  it("continues after expected delete skips and reports other domain failures per item", async () => {
    deleteAdminOrder
      .mockResolvedValueOnce({ success: true, id: "order-1" })
      .mockRejectedValueOnce(new DomainError("PAYMENT_EXISTS", "Sensitive order details", 400))
      .mockRejectedValueOnce(new DomainError("NOT_FOUND", "Order not found", 404))
      .mockResolvedValueOnce({ success: true, id: "order-4" });

    const response = await batchDelete(deleteRequest(JSON.stringify({ orders: named("order-1", "order-2", "order-3", "order-4"), reason })));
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

  it("checks each order's own number and says which one is wrong (#1120)", async () => {
    deleteAdminOrder.mockRejectedValueOnce(new DomainError("VALIDATION_ERROR", "Internal text", 422));
    const response = await batchDelete(deleteRequest(JSON.stringify({ orders: [{ id: "order-1", publicReference: "R-9" }, { id: "order-2", publicReference: "R-2" }], reason: " Test order " })));

    expect((await response.json()).data.outcomes).toEqual([
      { id: "order-1", status: "failed", code: "VALIDATION_ERROR", reason: "The order number does not match this order." },
      { id: "order-2", status: "succeeded" },
    ]);
    expect(deleteAdminOrder.mock.calls.map(([, , input]) => input)).toEqual([{ orderId: "order-1", publicReference: "R-9", reason }, { orderId: "order-2", publicReference: "R-2", reason }]);
  });

  describe("one order (#1120)", () => {
    const remove = (body?: unknown) => deleteOrder(new Request("http://localhost/api/admin/orders/order-1", { method: "DELETE", ...(body !== undefined && { body: JSON.stringify(body) }) }), { params: Promise.resolve({ id: "order-1" }) });

    it("passes the typed number and the reason on", async () => {
      expect((await remove({ publicReference: "R-1", reason: " Test order " })).status).toBe(200);
      expect(deleteAdminOrder).toHaveBeenCalledWith(database, { actor, shop: { id: "shop-test" } }, { orderId: "order-1", publicReference: "R-1", reason });
    });

    it.each([["no body", undefined], ["no reason", { publicReference: "R-1" }], ["an empty reason", { publicReference: "R-1", reason: " " }], ["no number", { reason }], ["an unknown field", { publicReference: "R-1", reason, extra: true }]])("refuses %s", async (_name, body) => {
      const response = await remove(body);
      expect(response.status).toBeGreaterThanOrEqual(400);
      expect(response.status).toBeLessThan(500);
      expect(deleteAdminOrder).not.toHaveBeenCalled();
    });

    it.each([["signed out", new DomainError("UNAUTHORIZED", "Authentication required", 401), 401], ["without orders.delete", actor, 403]])("refuses somebody %s", async (_name, user, status) => {
      if (user instanceof Error) currentUser.mockRejectedValue(user); else currentUser.mockResolvedValue(user);
      hasUserPermission.mockResolvedValue(false);
      expect((await remove({ publicReference: "R-1", reason })).status).toBe(status);
      expect(deleteAdminOrder).not.toHaveBeenCalled();
    });
  });

  it("keeps batch delete behind its permission boundary", async () => {
    hasUserPermission.mockResolvedValue(false);

    const response = await batchDelete(deleteRequest(JSON.stringify({ orders: named("order-1"), reason })));

    expect(response.status).toBe(403);
    expect(await response.json()).toMatchObject({ code: "FORBIDDEN" });
    expect(deleteAdminOrder).not.toHaveBeenCalled();
  });
});