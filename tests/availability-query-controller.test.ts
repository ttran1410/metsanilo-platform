import { afterEach, describe, expect, it, vi } from "vitest";
import { updateAvailability } from "@/app/admin/availability/actions/availability-admin-actions";
import {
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
});
