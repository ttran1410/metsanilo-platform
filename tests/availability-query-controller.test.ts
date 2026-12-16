import { afterEach, describe, expect, it, vi } from "vitest";
import { fetchAvailabilityQuery } from "@/app/admin/availability/query/use-availability-query-controller";

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("availability query cache", () => {
  function response(version: number) {
    return new Response(JSON.stringify({ data: { version } }));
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
});
