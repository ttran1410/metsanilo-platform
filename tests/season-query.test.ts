import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  fetchSeasonList,
  fetchSeasonSummary,
  loadSeasonList,
  loadSeasonSummary,
} from "@/app/admin/products/seasons/season-query";

afterEach(() => {
  vi.unstubAllGlobals();
});

function jsonResponse(body: unknown, init?: ResponseInit) {
  return new Response(JSON.stringify(body), {
    status: 200,
    headers: { "content-type": "application/json" },
    ...init,
  });
}

const summary = {
  availabilityDays: 10,
  plannedVolumeMl: 250000,
  reservedVolumeMl: 50000,
  remainingVolumeMl: 200000,
  orderCount: 8,
  orderedVolumeMl: 40000,
};

describe("season query loading", () => {
  it("exposes a season list 403 message and correlation reference", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(jsonResponse({
      code: "FORBIDDEN",
      message: "Missing permission: catalog.product.read.",
      correlationId: "corr-season-403",
    }, { status: 403 })));

    await expect(fetchSeasonList("product 1")).resolves.toEqual({
      ok: false,
      status: 403,
      code: "FORBIDDEN",
      message: "Missing permission: catalog.product.read.",
      correlationId: "corr-season-403",
    });
  });

  it("handles non-JSON 500 responses for seasons and summaries", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(new Response("Server error", { status: 500 })));

    await expect(fetchSeasonList("product-1")).resolves.toEqual({
      ok: false,
      status: 500,
      message: "Could not load harvest seasons (HTTP 500).",
    });
    await expect(fetchSeasonSummary("product-1", "season-1")).resolves.toEqual({
      ok: false,
      status: 500,
      message: "Could not load season metrics (HTTP 500).",
    });
  });

  it("returns season rows and summary metrics on success", async () => {
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(jsonResponse({ data: [{ id: "season-1", productId: "product-1" }] }))
      .mockResolvedValueOnce(jsonResponse({ data: { ...summary, season: { id: "season-1" } } }));
    vi.stubGlobal("fetch", fetchMock);

    await expect(fetchSeasonList("product-1")).resolves.toEqual({
      ok: true,
      data: [{ id: "season-1", productId: "product-1" }],
      correlationId: undefined,
    });
    await expect(fetchSeasonSummary("product-1", "season-1")).resolves.toEqual({
      ok: true,
      data: summary,
      correlationId: undefined,
    });
  });

  it("keeps capacity metrics when order metrics are withheld from the viewer", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(jsonResponse({ data: { ...summary, orderCount: null, orderedVolumeMl: null } })));

    await expect(fetchSeasonSummary("product-1", "season-1")).resolves.toMatchObject({
      ok: true,
      data: { ...summary, orderCount: null, orderedVolumeMl: null },
    });
  });

  it("rejects a summary response without metric fields", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(jsonResponse({ data: { season: { id: "season-1" } } })));

    await expect(fetchSeasonSummary("product-1", "season-1")).resolves.toEqual({
      ok: false,
      status: 200,
      message: "Could not load season metrics",
    });
  });

  it("reports list and summary network failures without swallowing them", async () => {
    vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new TypeError("Failed to fetch")));

    const onListError = vi.fn();
    const onListSuccess = vi.fn();
    await loadSeasonList({
      productId: "product-1",
      isCurrentRequest: () => true,
      onSuccess: onListSuccess,
      onError: onListError,
    });
    expect(onListSuccess).not.toHaveBeenCalled();
    expect(onListError).toHaveBeenCalledWith("Could not load harvest seasons. Check your connection and try again.");

    const onSummaryError = vi.fn();
    const onSummarySuccess = vi.fn();
    await loadSeasonSummary({
      productId: "product-1",
      seasonId: "season-1",
      isCurrentRequest: () => true,
      onSuccess: onSummarySuccess,
      onError: onSummaryError,
    });
    expect(onSummarySuccess).not.toHaveBeenCalled();
    expect(onSummaryError).toHaveBeenCalledWith("Could not load season metrics. Check your connection and try again.");
  });

  it("recovers on retry after a failed list request", async () => {
    vi.stubGlobal("fetch", vi.fn()
      .mockResolvedValueOnce(jsonResponse({ message: "Temporary outage" }, { status: 503 }))
      .mockResolvedValueOnce(jsonResponse({ data: [{ id: "season-1", productId: "product-1" }] })));

    const onSuccess = vi.fn();
    const onError = vi.fn();
    const options = {
      productId: "product-1",
      isCurrentRequest: () => true,
      onSuccess,
      onError,
    };

    await loadSeasonList(options);
    expect(onError).toHaveBeenCalledWith("Temporary outage");
    expect(onSuccess).not.toHaveBeenCalled();

    await loadSeasonList(options);
    expect(onSuccess).toHaveBeenCalledWith([{ id: "season-1", productId: "product-1" }]);
  });

  it("ignores aborted responses and wires error/retry states into the tracker", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(jsonResponse({ data: [] })));
    const onSuccess = vi.fn();
    await loadSeasonList({
      productId: "product-1",
      isCurrentRequest: () => false,
      onSuccess,
      onError: vi.fn(),
    });
    expect(onSuccess).not.toHaveBeenCalled();

    const trackerSource = readFileSync(
      resolve(process.cwd(), "src/app/admin/products/seasons/season-tracker.tsx"),
      "utf8",
    );
    expect(trackerSource).toContain("seasonsLoading");
    expect(trackerSource).toContain("seasonsError");
    expect(trackerSource).toContain("summaryError");
    expect(trackerSource).toContain("retrySeasons");
    expect(trackerSource).toContain("retrySummary");
    expect(trackerSource).toContain("Harvest seasons unavailable.");

    const workspaceSource = readFileSync(
      resolve(process.cwd(), "src/app/admin/products/products-workspace.tsx"),
      "utf8",
    );
    expect(workspaceSource).toContain("loadProductList");
    expect(workspaceSource).toContain("Showing stale products");
    expect(workspaceSource).toContain("retryProductsList");
  });
});
