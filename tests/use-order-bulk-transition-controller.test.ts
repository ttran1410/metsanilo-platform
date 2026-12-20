import { beforeEach, describe, expect, it, vi } from "vitest";
import type { AdminOrder } from "@/app/admin/orders/types/admin-order";

vi.mock("react", () => ({ useCallback: (callback: unknown) => callback }));

import { useOrderBulkTransitionController } from "@/app/admin/orders/actions/use-order-bulk-transition-controller";

function order(id: string, version = 1) {
  return { id, publicReference: `M-${id}`, version } as AdminOrder;
}

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), { status });
}

function setup(orders: AdminOrder[], responses: Array<Response | Error>, initialSelection: string[]) {
  let selection = initialSelection;
  const fetchMock = vi.fn(async () => {
    const next = responses.shift();
    if (next instanceof Error) throw next;
    return next!;
  });
  vi.stubGlobal("fetch", fetchMock);
  const options = {
    pending: { target: "READY" as const, orders },
    reason: "",
    onSelectedChange: vi.fn((next: string[] | ((current: string[]) => string[])) => {
      selection = typeof next === "function" ? next(selection) : next;
    }),
    onPendingClear: vi.fn(),
    onTransitioningChange: vi.fn(),
    onBatchResult: vi.fn(),
    refresh: vi.fn(async () => undefined),
  };
  return { options, fetchMock, selection: () => selection };
}

beforeEach(() => {
  vi.stubGlobal("window", { dispatchEvent: vi.fn() });
});

describe("order bulk transition controller partial results", () => {
  it("continues past a rejected order, reports each outcome, and refreshes the moved ones", async () => {
    const { options, fetchMock, selection } = setup(
      [order("order-1"), order("order-2", 4), order("order-3")],
      [
        json({ data: { id: "order-1" } }),
        json({ code: "VERSION_CONFLICT", message: "The order was changed by someone else." }, 409),
        json({ data: { id: "order-3" } }),
      ],
      ["order-1", "order-2", "order-3", "order-other"],
    );

    await useOrderBulkTransitionController(options)();

    expect(fetchMock).toHaveBeenCalledTimes(3);
    expect(selection()).toEqual(["order-2", "order-other"]);
    expect(options.onBatchResult).toHaveBeenCalledWith({
      action: "transition",
      summary: "Move to READY: Moved 2 · Failed 1",
      tone: "error",
      outcomes: [
        { id: "order-1", reference: "M-order-1", status: "succeeded" },
        { id: "order-2", reference: "M-order-2", status: "failed", reason: "The order was changed by someone else." },
        { id: "order-3", reference: "M-order-3", status: "succeeded" },
      ],
    });
    expect(options.onPendingClear).toHaveBeenCalledTimes(1);
    expect(options.onTransitioningChange.mock.calls).toEqual([[true], [false]]);
    expect(window.dispatchEvent).toHaveBeenCalledTimes(1);
    expect(options.refresh).toHaveBeenCalledTimes(1);
  });

  it("stops at an unexpected failure and marks the remaining orders not processed", async () => {
    const { options, fetchMock, selection } = setup(
      [order("order-1"), order("order-2"), order("order-3")],
      [json({ data: { id: "order-1" } }), json({ code: "INTERNAL_ERROR", message: "Something went wrong." }, 500)],
      ["order-1", "order-2", "order-3"],
    );

    await useOrderBulkTransitionController(options)();

    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(selection()).toEqual(["order-2", "order-3"]);
    expect(options.onBatchResult).toHaveBeenCalledWith(expect.objectContaining({
      summary: "Move to READY: Moved 1 · Failed 1 · Not processed 1",
      tone: "error",
      outcomes: [
        { id: "order-1", reference: "M-order-1", status: "succeeded" },
        { id: "order-2", reference: "M-order-2", status: "failed", reason: "Processing stopped after an unexpected failure." },
        { id: "order-3", reference: "M-order-3", status: "not_processed", reason: "Not processed because the batch stopped after an unexpected failure." },
      ],
    }));
    expect(options.refresh).toHaveBeenCalledTimes(1);
  });

  it("does not refresh when no order moved", async () => {
    const { options, selection } = setup(
      [order("order-1")],
      [new TypeError("Failed to fetch")],
      ["order-1"],
    );

    await useOrderBulkTransitionController(options)();

    expect(selection()).toEqual(["order-1"]);
    expect(options.onBatchResult).toHaveBeenCalledWith(expect.objectContaining({ summary: "Move to READY: Failed 1", tone: "error" }));
    expect(options.onPendingClear).toHaveBeenCalledTimes(1);
    expect(window.dispatchEvent).not.toHaveBeenCalled();
    expect(options.refresh).not.toHaveBeenCalled();
  });
});
