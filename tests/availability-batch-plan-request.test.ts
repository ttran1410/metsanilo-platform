import { describe, expect, it, vi } from "vitest";
import { getAvailabilityPlanBatchLimitError, getScopedAvailabilityPlanSeasonId, loadAvailabilityPlanPreviews, submitAvailabilityPlanBatch } from "@/app/admin/availability/planning/batch-plan-request";

const reviewedPlans = [{ productId: "berries" }];

describe("availability batch plan preflight limits", () => {
  it("accepts selections at the product and row limits", () => {
    expect(getAvailabilityPlanBatchLimitError({ productCount: 20, dateCount: 50 })).toBeNull();
    expect(getAvailabilityPlanBatchLimitError({ productCount: 3, dateCount: 333 })).toBeNull();
  });

  it("rejects selections over product or total row limits before fetching previews", async () => {
    expect(getAvailabilityPlanBatchLimitError({ productCount: 21, dateCount: 1 })).toContain("at most 20 products");
    expect(getAvailabilityPlanBatchLimitError({ productCount: 3, dateCount: 334 })).toContain("1000 planned rows");
    expect(getAvailabilityPlanBatchLimitError({ productCount: 2, dateCount: 367 })).toContain("366 dates");

    const fetchImpl = vi.fn(async () => new Response(JSON.stringify({ data: { productId: "berries" } }), { status: 200 }));
    await expect(loadAvailabilityPlanPreviews({
      productIds: Array.from({ length: 21 }, (_, index) => `product-${index}`),
      previewBody: (productId) => ({ productId, dates: ["2099-08-13"] }),
      dateCount: 1,
      isCurrent: () => true,
      fetchImpl: fetchImpl as unknown as typeof fetch,
    })).rejects.toThrow("at most 20 products");
    expect(fetchImpl).not.toHaveBeenCalled();

    await expect(loadAvailabilityPlanPreviews({
      productIds: ["berries", "blueberries", "raspberries"],
      previewBody: (productId) => ({ productId }),
      dateCount: 334,
      isCurrent: () => true,
      fetchImpl: fetchImpl as unknown as typeof fetch,
    })).rejects.toThrow("1000 planned rows");
    expect(fetchImpl).not.toHaveBeenCalled();
  });
});

describe("availability batch plan season scoping", () => {
  it("attaches the selected season only to the product that owns it", () => {
    const season = { seasonId: "summer", productId: "berries" };

    expect(getScopedAvailabilityPlanSeasonId("berries", season)).toBe("summer");
    expect(getScopedAvailabilityPlanSeasonId("blueberries", season)).toBeUndefined();
    expect(getScopedAvailabilityPlanSeasonId("ALL", season)).toBeUndefined();
    expect(getScopedAvailabilityPlanSeasonId("berries", { seasonId: "summer" })).toBeUndefined();
    expect(getScopedAvailabilityPlanSeasonId("berries", undefined)).toBeUndefined();
  });
});

describe("availability batch plan preview loading", () => {
  it("discards pending preview responses after the inputs are invalidated", async () => {
    let isCurrent = true;
    let resolveFetch!: (response: Response) => void;
    const fetchImpl = vi.fn(() => new Promise<Response>((resolve) => {
      resolveFetch = resolve;
    }));

    const pending = loadAvailabilityPlanPreviews<{ productId: string }>({
      productIds: ["berries", "blueberries"],
      previewBody: (productId) => ({ productId, capacityMl: 50000 }),
      isCurrent: () => isCurrent,
      fetchImpl: fetchImpl as unknown as typeof fetch,
    });
    expect(fetchImpl).toHaveBeenCalledTimes(1);

    isCurrent = false;
    resolveFetch(new Response(JSON.stringify({ data: { productId: "berries" } }), { status: 200 }));
    await expect(pending).resolves.toBeNull();
    expect(fetchImpl).toHaveBeenCalledTimes(1);
  });

  it("ignores a stale preview error instead of replacing the edited preview state", async () => {
    let isCurrent = true;
    let resolveFetch!: (response: Response) => void;
    const fetchImpl = vi.fn(() => new Promise<Response>((resolve) => {
      resolveFetch = resolve;
    }));

    const pending = loadAvailabilityPlanPreviews<{ productId: string }>({
      productIds: ["berries"],
      previewBody: (productId) => ({ productId, capacityMl: 50000 }),
      isCurrent: () => isCurrent,
      fetchImpl: fetchImpl as unknown as typeof fetch,
    });

    isCurrent = false;
    resolveFetch(new Response(JSON.stringify({ message: "Capacity preview failed" }), { status: 422 }));
    await expect(pending).resolves.toBeNull();
  });

  it("shows the plain preview failure, not the JSON parser's text, for a non-JSON error body", async () => {
    const fetchImpl = vi.fn(async () => new Response("<html>502 Bad Gateway</html>", { status: 502 }));

    await expect(loadAvailabilityPlanPreviews({
      productIds: ["berries"],
      previewBody: (productId) => ({ productId, capacityMl: 50000 }),
      isCurrent: () => true,
      fetchImpl: fetchImpl as unknown as typeof fetch,
    })).rejects.toThrow(/^Capacity preview failed$/);
  });
});

describe("availability batch plan request outcomes", () => {
  it("submits the reviewed plans once to the batch endpoint", async () => {
    const fetchImpl = vi.fn(async () => new Response(JSON.stringify({ data: [] }), { status: 200 }));

    await expect(submitAvailabilityPlanBatch(reviewedPlans, fetchImpl as unknown as typeof fetch)).resolves.toEqual({ ok: true });
    expect(fetchImpl).toHaveBeenCalledTimes(1);
    expect(fetchImpl).toHaveBeenCalledWith("/api/admin/availability/plan/batch", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ plans: reviewedPlans }),
    });
  });

  it.each([500, 502, 504])("refreshes availability and treats HTTP %i as an uncertain outcome", async (status) => {
    const fetchImpl = vi.fn(async () => new Response(JSON.stringify({ code: "INTERNAL_ERROR", message: "Server error" }), { status }));

    const result = await submitAvailabilityPlanBatch(reviewedPlans, fetchImpl as unknown as typeof fetch);

    expect(result).toMatchObject({ ok: false, failure: { clearPreview: true, refreshAvailability: true } });
    if (!result.ok) {
      expect(result.failure.message).toContain("could not be confirmed");
      expect(result.failure.message).toContain("before retrying");
      expect(result.failure.message).not.toContain("Nothing was applied");
    }
  });

  it("treats a network failure as uncertain and requests a refresh", async () => {
    const fetchImpl = vi.fn(async () => {
      throw new TypeError("network failed");
    });

    const result = await submitAvailabilityPlanBatch(reviewedPlans, fetchImpl as unknown as typeof fetch);

    expect(result).toMatchObject({ ok: false, failure: { clearPreview: true, refreshAvailability: true } });
  });

  it.each([200, 400, 409, 502])("treats an unreadable HTTP %i response as uncertain and requests a refresh", async (status) => {
    const fetchImpl = vi.fn(async () => new Response("not json", { status }));

    const result = await submitAvailabilityPlanBatch(reviewedPlans, fetchImpl as unknown as typeof fetch);

    expect(result).toMatchObject({ ok: false, failure: { clearPreview: true, refreshAvailability: true } });
    if (!result.ok) {
      expect(result.failure.message).toContain("could not be confirmed");
      expect(result.failure.message).not.toContain("Nothing was applied");
    }
  });

  it("clears a stale preview without claiming the operator can retry immediately", async () => {
    const fetchImpl = vi.fn(async () => new Response(JSON.stringify({ code: "STALE_VERSION", message: "Availability changed for 2099-08-14" }), { status: 409 }));

    const result = await submitAvailabilityPlanBatch(reviewedPlans, fetchImpl as unknown as typeof fetch);

    expect(result).toMatchObject({ ok: false, failure: { clearPreview: true, refreshAvailability: false } });
    if (!result.ok) {
      expect(result.failure.message).toContain("Nothing was applied");
      expect(result.failure.message).toContain("preview the plan again before retrying");
    }
  });

  it("reports known validation conflicts as unapplied without requiring a refresh", async () => {
    const fetchImpl = vi.fn(async () => new Response(JSON.stringify({ code: "BELOW_RESERVED", message: "Capacity cannot be below reserved volume" }), { status: 409 }));

    const result = await submitAvailabilityPlanBatch(reviewedPlans, fetchImpl as unknown as typeof fetch);

    expect(result).toMatchObject({ ok: false, failure: { clearPreview: false, refreshAvailability: false } });
    if (!result.ok) {
      expect(result.failure.message).toContain("Nothing was applied");
    }
  });
});
