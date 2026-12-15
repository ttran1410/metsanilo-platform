import { beforeEach, describe, expect, it, vi } from "vitest";
import type { AdminOrder } from "@/app/admin/orders/types/admin-order";

vi.mock("react", () => ({ useCallback: (callback: unknown) => callback }));

import { useOrderBulkActionController } from "@/app/admin/orders/actions/use-order-bulk-action-controller";

function controllerOptions(overrides: Partial<Parameters<typeof useOrderBulkActionController>[0]> = {}) {
  return {
    selected: ["order-1", "order-2", "order-3", "order-4"],
    pendingDelete: null,
    onSelectedChange: vi.fn(),
    onDeletePendingClear: vi.fn(),
    onDeletingChange: vi.fn(),
    onArchivingChange: vi.fn(),
    onBatchResult: vi.fn(),
    onError: vi.fn(),
    refresh: vi.fn(async () => undefined),
    ...overrides,
  };
}

type BatchResponse = {
  ok: boolean;
  json: () => Promise<{ data: { outcomes: Array<{ id: string; status: "succeeded" }> } }>;
};

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((resolvePromise) => {
    resolve = resolvePromise;
  });
  return { promise, resolve };
}

function selectionState(initial: string[]) {
  let current = initial;
  const onSelectedChange = vi.fn((next: string[] | ((selection: string[]) => string[])) => {
    current = typeof next === "function" ? next(current) : next;
  });
  return {
    onSelectedChange,
    current: () => current,
    add: (id: string) => { current = [...current, id]; },
  };
}

function successfulBatchResponse(id: string): BatchResponse {
  return { ok: true, json: async () => ({ data: { outcomes: [{ id, status: "succeeded" }] } }) };
}

beforeEach(() => {
  vi.stubGlobal("window", { dispatchEvent: vi.fn() });
});

describe("order bulk action controller partial results", () => {
  it("keeps skipped, failed, and unprocessed archive selections and refreshes changed orders", async () => {
    const selected = ["order-1", "order-2", "order-3", "order-4"];
    const state = selectionState(selected);
    vi.stubGlobal("fetch", vi.fn(async () => ({
      ok: true,
      json: async () => ({ data: { outcomes: [
        { id: "order-1", status: "succeeded" },
        { id: "order-2", status: "skipped", reason: "Active order" },
        { id: "order-3", status: "failed", reason: "Not found" },
        { id: "order-4", status: "not_processed", reason: "Batch stopped" },
      ] } }),
    })));
    const options = controllerOptions({ selected, onSelectedChange: state.onSelectedChange });
    const controller = useOrderBulkActionController(options);

    await controller.archive("archive");

    expect(state.current()).toEqual(["order-2", "order-3", "order-4"]);
    expect(options.onBatchResult).toHaveBeenCalledWith(expect.objectContaining({
      action: "archive",
      summary: "Archived 1 · Skipped 1 · Failed 1 · Not processed 1",
      tone: "error",
    }));
    expect(options.refresh).toHaveBeenCalledTimes(1);
    expect(window.dispatchEvent).toHaveBeenCalledTimes(1);
    expect(options.onError).not.toHaveBeenCalled();
  });

  it("clears successful no-op selections without refreshing unchanged orders", async () => {
    const selected = ["order-1", "order-2"];
    const state = selectionState(selected);
    vi.stubGlobal("fetch", vi.fn(async () => ({
      ok: true,
      json: async () => ({ data: { outcomes: [
        { id: "order-1", status: "already_done", reason: "Already archived" },
        { id: "order-2", status: "skipped", reason: "Active order" },
      ] } }),
    })));
    const options = controllerOptions({ selected, onSelectedChange: state.onSelectedChange });
    const controller = useOrderBulkActionController(options);

    await controller.archive("archive");

    expect(state.current()).toEqual(["order-2"]);
    expect(options.refresh).not.toHaveBeenCalled();
    expect(window.dispatchEvent).not.toHaveBeenCalled();
    expect(options.onBatchResult).toHaveBeenCalledWith(expect.objectContaining({
      action: "archive",
      summary: "Already done 1 · Skipped 1",
      tone: "warning",
    }));
  });

  it("preserves unpaid selections when batch deletion partially succeeds", async () => {
    const selected = ["order-1", "order-2", "paid-order"];
    const state = selectionState(selected);
    vi.stubGlobal("fetch", vi.fn(async () => ({
      ok: true,
      json: async () => ({ data: { outcomes: [
        { id: "order-1", status: "succeeded" },
        { id: "order-2", status: "failed", reason: "Not found" },
      ] } }),
    })));
    const options = controllerOptions({
      selected,
      onSelectedChange: state.onSelectedChange,
      pendingDelete: {
        deletable: [{ id: "order-1" } as AdminOrder, { id: "order-2" } as AdminOrder],
        skippedPaid: [{ id: "paid-order" } as AdminOrder],
      },
    });
    const controller = useOrderBulkActionController(options);

    await controller.confirmDelete();

    expect(state.current()).toEqual(["order-2", "paid-order"]);
    expect(options.onDeletePendingClear).toHaveBeenCalledTimes(1);
    expect(options.onBatchResult).toHaveBeenCalledWith(expect.objectContaining({
      action: "delete",
      summary: "Deleted 1 · Skipped 1 · Failed 1",
      tone: "error",
    }));
    expect(options.refresh).toHaveBeenCalledTimes(1);
  });

  it("preserves archive selections added while the request is in flight", async () => {
    const selected = ["order-1", "order-2"];
    const state = selectionState(selected);
    const response = deferred<BatchResponse>();
    vi.stubGlobal("fetch", vi.fn(() => response.promise));
    const options = controllerOptions({ selected, onSelectedChange: state.onSelectedChange });
    const controller = useOrderBulkActionController(options);

    const operation = controller.archive("archive");
    state.add("order-new");
    response.resolve(successfulBatchResponse("order-1"));
    await operation;

    expect(state.current()).toEqual(["order-2", "order-new"]);
    expect(state.onSelectedChange).toHaveBeenCalledWith(expect.any(Function));
    expect(options.onBatchResult).toHaveBeenCalledWith(expect.objectContaining({
      summary: "Archived 1",
      tone: "success",
    }));
  });

  it("preserves delete selections added while the request is in flight", async () => {
    const selected = ["order-1", "order-2"];
    const state = selectionState(selected);
    const response = deferred<BatchResponse>();
    vi.stubGlobal("fetch", vi.fn(() => response.promise));
    const options = controllerOptions({
      selected,
      onSelectedChange: state.onSelectedChange,
      pendingDelete: { deletable: [{ id: "order-1" } as AdminOrder], skippedPaid: [] },
    });
    const controller = useOrderBulkActionController(options);

    const operation = controller.confirmDelete();
    state.add("order-new");
    response.resolve(successfulBatchResponse("order-1"));
    await operation;

    expect(state.current()).toEqual(["order-2", "order-new"]);
    expect(state.onSelectedChange).toHaveBeenCalledWith(expect.any(Function));
  });
});