import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { updateAvailability } from "@/app/admin/availability/actions/availability-admin-actions";
import { useFreezeActionController } from "@/app/admin/availability/actions/use-freeze-action-controller";
import { useSaveAvailabilityActionController } from "@/app/admin/availability/actions/use-save-availability-action-controller";
import {
  clampTablePage,
  createAvailabilityFilterHandlers,
  daysForView,
  fetchAvailabilityQuery,
  invalidateAvailabilityQueries,
  loadAvailabilityWorkspace,
  resolveNextAvailabilityFilter,
} from "@/app/admin/availability/query/use-availability-query-controller";

afterEach(() => {
  invalidateAvailabilityQueries();
  vi.unstubAllGlobals();
});

describe("availability query cache", () => {
  function response(version: number) {
    return new Response(JSON.stringify({ data: { version } }));
  }

  function errorResponse(
    status: number,
    payload: { code?: string; message?: string; correlationId?: string },
    headers?: Record<string, string>,
  ) {
    return new Response(JSON.stringify(payload), {
      status,
      headers: {
        "content-type": "application/json",
        ...headers,
      },
    });
  }

  it("deduplicates in-flight requests but fetches fresh data after a completed query", async () => {
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(response(1))
      .mockResolvedValueOnce(response(2));
    vi.stubGlobal("fetch", fetchMock);

    const path = "/api/admin/availability?startDate=2099-08-13&days=7&productId=ALL";
    const firstRequest = fetchAvailabilityQuery(path);
    expect(fetchAvailabilityQuery(path)).toBe(firstRequest);
    await expect(firstRequest).resolves.toMatchObject({ ok: true, data: { version: 1 } });

    await expect(fetchAvailabilityQuery(path)).resolves.toMatchObject({ ok: true, data: { version: 2 } });
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it("forces post-mutation refreshes to bypass older in-flight reads", async () => {
    let resolveOldRequest!: (response: Response) => void;
    let resolveFreshRequest!: (response: Response) => void;
    const fetchMock = vi.fn()
      .mockImplementationOnce(() => new Promise<Response>((resolve) => { resolveOldRequest = resolve; }))
      .mockImplementationOnce(() => new Promise<Response>((resolve) => { resolveFreshRequest = resolve; }));
    vi.stubGlobal("fetch", fetchMock);

    const path = "/api/admin/availability?startDate=2099-08-14&days=7&productId=ALL";
    const oldRequest = fetchAvailabilityQuery(path);
    const freshRequest = fetchAvailabilityQuery(path, true);
    expect(fetchMock).toHaveBeenCalledTimes(2);

    resolveOldRequest(response(1));
    await oldRequest;
    expect(fetchAvailabilityQuery(path)).toBe(freshRequest);
    expect(fetchMock).toHaveBeenCalledTimes(2);

    resolveFreshRequest(response(2));
    await expect(freshRequest).resolves.toMatchObject({ ok: true, data: { version: 2 } });
  });

  it("invalidates in-flight queries when updateAvailability succeeds", async () => {
    let resolveOldRead!: (response: Response) => void;
    const fetchMock = vi.fn()
      .mockImplementationOnce(() => new Promise<Response>((resolve) => { resolveOldRead = resolve; }))
      .mockResolvedValueOnce(new Response(JSON.stringify({ data: { id: "a1", version: 2 } }), { status: 200 }))
      .mockResolvedValueOnce(response(2));
    vi.stubGlobal("fetch", fetchMock);

    const path = "/api/admin/availability?startDate=2099-08-15&days=7&productId=ALL";
    const preWriteRead = fetchAvailabilityQuery(path);

    await updateAvailability({
      id: "a1",
      operation: "CAPACITY",
      expectedVersion: 1,
      capacityMl: 25000,
    });

    const postWriteRead = fetchAvailabilityQuery(path);
    expect(postWriteRead).not.toBe(preWriteRead);
    await expect(postWriteRead).resolves.toMatchObject({ ok: true, data: { version: 2 } });

    resolveOldRead(response(1));
    await expect(preWriteRead).resolves.toMatchObject({ ok: true, data: { version: 1 } });
    expect(fetchMock).toHaveBeenCalledTimes(3);
  });

  it("propagates JSON 403/500 messages and correlation IDs through onError while retaining previous data", async () => {
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(errorResponse(403, {
        code: "FORBIDDEN",
        message: "Missing permission: availability.read.",
        correlationId: "corr-403",
      }))
      .mockResolvedValueOnce(errorResponse(500, {
        code: "INTERNAL_ERROR",
        message: "An unexpected server error occurred.",
      }, { "x-correlation-id": "corr-500" }));
    vi.stubGlobal("fetch", fetchMock);

    let currentWorkspace: unknown = { startDate: "2099-08-16", rows: [{ id: "existing" }] };
    const onSuccess = vi.fn((next) => { currentWorkspace = next; });
    const onError = vi.fn();
    const onLoadingChange = vi.fn();

    await loadAvailabilityWorkspace({
      start: "2099-08-16",
      days: 7,
      productId: "ALL",
      seasonId: "ALL",
      isCurrentRequest: () => true,
      onLoadingChange,
      onSuccess,
      onError,
    });

    expect(onSuccess).not.toHaveBeenCalled();
    expect(currentWorkspace).toEqual({ startDate: "2099-08-16", rows: [{ id: "existing" }] });
    expect(onError).toHaveBeenLastCalledWith("Missing permission: availability.read. (Reference: corr-403)");
    expect(onLoadingChange).toHaveBeenLastCalledWith(false);

    await loadAvailabilityWorkspace({
      start: "2099-08-16",
      days: 7,
      productId: "ALL",
      seasonId: "ALL",
      forceFresh: true,
      isCurrentRequest: () => true,
      onLoadingChange,
      onSuccess,
      onError,
    });

    expect(onSuccess).not.toHaveBeenCalled();
    expect(onError).toHaveBeenLastCalledWith("An unexpected server error occurred. (Reference: corr-500)");
  });

  it("handles non-JSON HTTP error responses without throwing and preserves request-order protection", async () => {
    let resolveStaleError!: (response: Response) => void;
    const fetchMock = vi.fn()
      .mockImplementationOnce(() => new Promise<Response>((resolve) => { resolveStaleError = resolve; }))
      .mockResolvedValueOnce(new Response("Bad Gateway", { status: 502 }));
    vi.stubGlobal("fetch", fetchMock);

    let currentRequestId = 0;
    const onSuccess = vi.fn();
    const onError = vi.fn();
    const onLoadingChange = vi.fn();

    const firstId = ++currentRequestId;
    const stalePromise = loadAvailabilityWorkspace({
      start: "2099-08-17",
      days: 7,
      productId: "ALL",
      seasonId: "ALL",
      isCurrentRequest: () => firstId === currentRequestId,
      onLoadingChange,
      onSuccess,
      onError,
    });

    const secondId = ++currentRequestId;
    await loadAvailabilityWorkspace({
      start: "2099-08-18",
      days: 7,
      productId: "ALL",
      seasonId: "ALL",
      isCurrentRequest: () => secondId === currentRequestId,
      onLoadingChange,
      onSuccess,
      onError,
    });

    expect(onError).toHaveBeenCalledTimes(1);
    expect(onError).toHaveBeenLastCalledWith("Could not refresh availability data (HTTP 502).");

    resolveStaleError(errorResponse(403, { message: "Stale error should be ignored", correlationId: "stale-corr" }));
    await stalePromise;

    expect(onError).toHaveBeenCalledTimes(1);
    expect(onSuccess).not.toHaveBeenCalled();
  });

  it("requests the new season on ALL <-> season transitions and resets seasonId to ALL when switching products", async () => {
    const fetchMock = vi.fn()
      .mockImplementation(async () => response(1));
    vi.stubGlobal("fetch", fetchMock);

    const onSuccess = vi.fn();
    const onError = vi.fn();
    const onLoadingChange = vi.fn();

    // 1. ALL -> specific season
    const toSeason = resolveNextAvailabilityFilter(
      { productId: "prod-1", seasonId: "ALL" },
      { type: "SEASON", seasonId: "season-2026" },
    );
    expect(toSeason).toEqual({ productId: "prod-1", seasonId: "season-2026" });
    await loadAvailabilityWorkspace({
      start: "2099-08-19",
      days: 7,
      productId: toSeason.productId,
      seasonId: toSeason.seasonId,
      isCurrentRequest: () => true,
      onLoadingChange,
      onSuccess,
      onError,
    });
    expect(fetchMock).toHaveBeenNthCalledWith(
      1,
      "/api/admin/availability?startDate=2099-08-19&days=7&productId=prod-1&seasonId=season-2026",
    );

    // 2. Specific season -> ALL
    const toAllSeasons = resolveNextAvailabilityFilter(
      toSeason,
      { type: "SEASON", seasonId: "ALL" },
    );
    expect(toAllSeasons).toEqual({ productId: "prod-1", seasonId: "ALL" });
    await loadAvailabilityWorkspace({
      start: "2099-08-19",
      days: 7,
      productId: toAllSeasons.productId,
      seasonId: toAllSeasons.seasonId,
      isCurrentRequest: () => true,
      onLoadingChange,
      onSuccess,
      onError,
    });
    expect(fetchMock).toHaveBeenNthCalledWith(
      2,
      "/api/admin/availability?startDate=2099-08-19&days=7&productId=prod-1",
    );

    // 3. Switching product while a specific season is selected resets seasonId to ALL
    const switchProduct = resolveNextAvailabilityFilter(
      { productId: "prod-1", seasonId: "season-2026" },
      { type: "PRODUCT", productId: "prod-2" },
    );
    expect(switchProduct).toEqual({ productId: "prod-2", seasonId: "ALL" });
    await loadAvailabilityWorkspace({
      start: "2099-08-19",
      days: 7,
      productId: switchProduct.productId,
      seasonId: switchProduct.seasonId,
      isCurrentRequest: () => true,
      onLoadingChange,
      onSuccess,
      onError,
    });
    expect(fetchMock).toHaveBeenNthCalledWith(
      3,
      "/api/admin/availability?startDate=2099-08-19&days=7&productId=prod-2",
    );
    expect(onError).not.toHaveBeenCalled();
  });

  it("wires UI filter handlers to reset table page, update filter state, and fetch with explicit productId and seasonId", () => {
    const setTablePage = vi.fn();
    const setProductFilter = vi.fn();
    const setSeasonFilter = vi.fn();
    const fetchWorkspaceForDates = vi.fn();

    // 1. ALL -> specific season
    const fromAllSeasons = createAvailabilityFilterHandlers({
      currentStartDate: "2099-08-19",
      productFilter: "prod-1",
      seasonFilter: "ALL",
      setTablePage,
      setProductFilter,
      setSeasonFilter,
      setSharedSeasonFilter: vi.fn(),
      fetchWorkspaceForDates,
    });
    fromAllSeasons.handleSeasonFilterChange("season-2026");
    expect(setTablePage).toHaveBeenCalledWith(1);
    expect(setSeasonFilter).toHaveBeenCalledWith("season-2026");
    expect(fetchWorkspaceForDates).toHaveBeenLastCalledWith("2099-08-19", undefined, "prod-1", "season-2026");

    // 2. Specific season -> ALL
    const fromSpecificSeason = createAvailabilityFilterHandlers({
      currentStartDate: "2099-08-19",
      productFilter: "prod-1",
      seasonFilter: "season-2026",
      setTablePage,
      setProductFilter,
      setSeasonFilter,
      setSharedSeasonFilter: vi.fn(),
      fetchWorkspaceForDates,
    });
    fromSpecificSeason.handleSeasonFilterChange("ALL");
    expect(setSeasonFilter).toHaveBeenLastCalledWith("ALL");
    expect(fetchWorkspaceForDates).toHaveBeenLastCalledWith("2099-08-19", undefined, "prod-1", "ALL");

    // 3. Switching product while a specific season is selected resets seasonFilter to ALL
    fromSpecificSeason.handleProductFilterChange("prod-2");
    expect(setProductFilter).toHaveBeenLastCalledWith("prod-2");
    expect(setSeasonFilter).toHaveBeenLastCalledWith("ALL");
    expect(fetchWorkspaceForDates).toHaveBeenLastCalledWith("2099-08-19", undefined, "prod-2", "ALL");

    // 4. Verify AvailabilityWorkspace binds both <select> controls to these handlers
    const workspaceSource = readFileSync(
      resolve(process.cwd(), "src/app/admin/availability/availability-workspace.tsx"),
      "utf8",
    );
    expect(workspaceSource).toContain("const { handleProductFilterChange, handleSeasonFilterChange, handleSharedSeasonFilterChange } = createAvailabilityFilterHandlers(");
    expect(workspaceSource).toContain("onChange={(event) => handleSharedSeasonFilterChange(event.target.value)}");
    expect(workspaceSource).toContain("onChange={(event) => handleProductFilterChange(event.target.value)}");
    expect(workspaceSource).toContain("onChange={(event) => handleSeasonFilterChange(event.target.value)}");
  });

  it("requests one shared season across products and keeps it when the product changes (#482)", async () => {
    const fetchMock = vi.fn().mockImplementation(async () => new Response(JSON.stringify({ data: { version: 1 } })));
    vi.stubGlobal("fetch", fetchMock);
    await loadAvailabilityWorkspace({
      start: "2099-08-19", days: 7, productId: "ALL", seasonId: "ALL", sharedSeasonId: "summer",
      isCurrentRequest: () => true, onLoadingChange: vi.fn(), onSuccess: vi.fn(), onError: vi.fn(),
    });
    expect(fetchMock).toHaveBeenLastCalledWith("/api/admin/availability?startDate=2099-08-19&days=7&productId=ALL&sharedSeasonId=summer");

    const setSharedSeasonFilter = vi.fn();
    const fetchWorkspaceForDates = vi.fn();
    const handlers = createAvailabilityFilterHandlers({
      currentStartDate: "2099-08-19", productFilter: "prod-1", seasonFilter: "ALL",
      setTablePage: vi.fn(), setProductFilter: vi.fn(), setSeasonFilter: vi.fn(), setSharedSeasonFilter, fetchWorkspaceForDates,
    });
    handlers.handleSharedSeasonFilterChange("summer");
    expect(setSharedSeasonFilter).toHaveBeenLastCalledWith("summer");
    expect(fetchWorkspaceForDates).toHaveBeenLastCalledWith("2099-08-19", undefined, "prod-1", "ALL", { sharedSeasonId: "summer" });
    handlers.handleProductFilterChange("prod-2");
    expect(setSharedSeasonFilter).toHaveBeenCalledTimes(1);
  });

  it("computes daysForView for TABLE, WEEK, and MONTH views and clamps table pagination on dataset shrink", () => {
    expect(daysForView("WEEK", "2026-08-17")).toBe(7);
    expect(daysForView("TABLE", "2026-08-17")).toBe(30);
    expect(daysForView("MONTH", "2026-08-01")).toBe(31);
    expect(daysForView("MONTH", "2026-04-01")).toBe(30);
    expect(daysForView("MONTH", "2026-02-01")).toBe(28);
    expect(daysForView("MONTH", "2028-02-01")).toBe(29);

    expect(clampTablePage(1, 0, 20)).toBe(1);
    expect(clampTablePage(3, 0, 20)).toBe(1);
    expect(clampTablePage(3, 15, 20)).toBe(1);
    expect(clampTablePage(3, 25, 20)).toBe(2);
    expect(clampTablePage(2, 45, 20)).toBe(2);
    expect(clampTablePage(0, 45, 20)).toBe(1);
  });

  it("retains the 30-day window after save and freeze mutations in TABLE mode while keeping WEEK and MONTH windows", async () => {
    const fetchMock = vi.fn().mockImplementation(async (input: string) => {
      if (input.startsWith("/api/admin/availability/")) {
        return new Response(JSON.stringify({ data: { id: "a1", version: 2 } }), { status: 200 });
      }
      return response(2);
    });
    vi.stubGlobal("fetch", fetchMock);

    const onError = vi.fn();
    const onSuccess = vi.fn();
    const onLoadingChange = vi.fn();

    const triggerRefresh = async (viewMode: "WEEK" | "MONTH" | "TABLE", startDate: string) => {
      await loadAvailabilityWorkspace({
        start: startDate,
        days: daysForView(viewMode, startDate),
        productId: "ALL",
        seasonId: "ALL",
        forceFresh: true,
        showLoading: false,
        isCurrentRequest: () => true,
        onLoadingChange,
        onSuccess,
        onError,
      });
    };

    const save = useSaveAvailabilityActionController({
      onError,
      onSuccess: () => {
        void triggerRefresh("TABLE", "2099-08-01");
      },
    });
    await save({ id: "a1", version: 1, capacityMl: 20000 });
    await vi.waitFor(() => {
      expect(fetchMock).toHaveBeenCalledWith(
        "/api/admin/availability?startDate=2099-08-01&days=30&productId=ALL",
      );
    });

    const freeze = useFreezeActionController({
      onError,
      onSuccess: () => {
        void triggerRefresh("TABLE", "2099-08-01");
      },
    });
    await freeze(
      { id: "a1", version: 2, capacityMl: 20000, reservedMl: 5000, soldOut: false, businessDate: "2099-08-01" },
      "Rainy day",
    );
    await vi.waitFor(() => {
      expect(fetchMock).toHaveBeenLastCalledWith(
        "/api/admin/availability?startDate=2099-08-01&days=30&productId=ALL",
      );
    });

    await triggerRefresh("WEEK", "2099-08-03");
    expect(fetchMock).toHaveBeenLastCalledWith(
      "/api/admin/availability?startDate=2099-08-03&days=7&productId=ALL",
    );

    await triggerRefresh("MONTH", "2099-08-01");
    expect(fetchMock).toHaveBeenLastCalledWith(
      "/api/admin/availability?startDate=2099-08-01&days=31&productId=ALL",
    );
    expect(onError).not.toHaveBeenCalled();

    const workspaceSource = readFileSync(
      resolve(process.cwd(), "src/app/admin/availability/availability-workspace.tsx"),
      "utf8",
    );
    expect(workspaceSource).toContain("daysForView(viewMode, nextStart)");
    expect(workspaceSource).toContain("daysForView(mode, nextStart)");
    expect(workspaceSource).toContain("clampTablePage(tablePage, rows.length, tableLimit)");
    expect(workspaceSource).not.toMatch(/refreshWorkspaceForDates\([^)]*,\s*viewMode\s*===/);
  });
});
