import { afterEach, describe, expect, it, vi } from "vitest";
import { inviteUser, resetUserPassword, updateUserPermission, updateUserRole, updateUserStatus } from "@/app/admin/users/actions/user-admin-actions";
import { handOverOrder } from "@/app/admin/orders/actions/order-admin-actions";

afterEach(() => { vi.restoreAllMocks(); vi.unstubAllGlobals(); });

describe("admin mutation action adapters", () => {
  it.each([
    { name: "handover", run: () => handOverOrder({ idempotencyKey: crypto.randomUUID(), orderId: "o1", expectedVersion: 1, payment: { amountCents: 1000, method: "CASH" } }) },
  ])("announces a successful order $name even if a follow-up read fails, but not a rejected mutation", async ({ run }) => {
    const browser = new EventTarget();
    vi.stubGlobal("window", browser);
    let invalidated = false;
    browser.addEventListener("metsanilo:orders-refreshed", () => { invalidated = true; });
    vi.spyOn(globalThis, "fetch")
      .mockResolvedValueOnce(new Response(JSON.stringify({ data: { id: "o1" } })))
      .mockRejectedValueOnce(new Error("Follow-up read failed"))
      .mockResolvedValueOnce(new Response(JSON.stringify({ message: "Order changed" }), { status: 409 }));

    await run();
    await expect(fetch("/api/admin/orders/o1")).rejects.toThrow("Follow-up read failed");
    expect(invalidated).toBe(true);
    invalidated = false;
    await expect(run()).rejects.toThrow("Order changed");
    expect(invalidated).toBe(false);
  });

  it("maps user status, password, invite, and permission commands", async () => {
    const fetchMock = vi.spyOn(globalThis, "fetch").mockResolvedValue(new Response(JSON.stringify({ data: { temporaryPassword: "x" } }), { status: 200 }));
    await updateUserStatus("u1", false);
    expect(fetchMock).toHaveBeenLastCalledWith("/api/admin/users/u1", expect.objectContaining({ method: "PATCH", body: JSON.stringify({ action: "active", active: false }) }));
    await resetUserPassword("u1");
    expect(fetchMock).toHaveBeenLastCalledWith("/api/admin/users/u1/password", expect.objectContaining({ method: "POST" }));
    await inviteUser({ displayName: "A", email: "a@example.com", role: "STAFF" });
    expect(fetchMock).toHaveBeenLastCalledWith("/api/admin/users", expect.objectContaining({ method: "POST" }));
    await updateUserPermission({ userId: "u1", permission: "orders.read", granted: true });
    expect(fetchMock).toHaveBeenLastCalledWith("/api/admin/users/u1/permissions", expect.objectContaining({ method: "PUT" }));
  });

  it("sends the typed role command and leaves self-downgrade enforcement to the server", async () => {
    const fetchMock = vi.spyOn(globalThis, "fetch").mockResolvedValue(new Response(JSON.stringify({ data: { id: "u1" } }), { status: 200 }));
    await updateUserRole({ userId: "u1", displayName: "Admin", nextRole: "STAFF" });
    expect(fetchMock).toHaveBeenCalledWith("/api/admin/users/u1", expect.objectContaining({ method: "PATCH", body: JSON.stringify({ action: "update", displayName: "Admin", role: "STAFF" }) }));
  });
});
