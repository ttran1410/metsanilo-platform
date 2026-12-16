import { afterEach, describe, expect, it, vi } from "vitest";
import { fetchAvailabilityQuery } from "@/app/admin/availability/query/use-availability-query-controller";

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("availability query cache", () => {
  it("deduplicates in-flight requests but fetches fresh data after a completed query", async () => {
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(new Response(JSON.stringify({ data: { version: 1 } })))
      .mockResolvedValueOnce(new Response(JSON.stringify({ data: { version: 2 } })));
    vi.stubGlobal("fetch", fetchMock);

    const path = "/api/admin/availability?startDate=2099-08-13&days=7&productId=ALL";
    const firstRequest = fetchAvailabilityQuery(path);
    expect(fetchAvailabilityQuery(path)).toBe(firstRequest);
    await expect(firstRequest).resolves.toMatchObject({ ok: true, data: { version: 1 } });

    await expect(fetchAvailabilityQuery(path)).resolves.toMatchObject({ ok: true, data: { version: 2 } });
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });
});
