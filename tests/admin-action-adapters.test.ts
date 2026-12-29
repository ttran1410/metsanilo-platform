import { afterEach, describe, expect, it, vi } from "vitest";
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
});
