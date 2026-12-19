import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { getAdminQuery, invalidateAdminQuery } from "@/app/admin/shared/query-cache";

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

describe("getAdminQuery", () => {
  let fetchMock: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    invalidateAdminQuery("test-scope");
    fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("returns successful empty data as data, not as a failure", async () => {
    fetchMock.mockResolvedValueOnce(json({ data: [], correlationId: "corr-ok" }));
    await expect(getAdminQuery<unknown[]>("/api/admin/things", "test-scope", "Unable to load things")).resolves.toEqual({ ok: true, data: [], correlationId: "corr-ok" });
  });

  it("keeps the status, stable code, and correlation ID of a forbidden response", async () => {
    fetchMock.mockResolvedValueOnce(json({ code: "FORBIDDEN", message: "Missing permission", correlationId: "corr-403" }, 403));
    await expect(getAdminQuery("/api/admin/things", "test-scope", "Unable to load things")).resolves.toEqual({
      ok: false, status: 403, code: "FORBIDDEN", message: "Missing permission", correlationId: "corr-403",
    });
  });

  it("distinguishes a server failure without a JSON body", async () => {
    fetchMock.mockResolvedValueOnce(new Response("Bad gateway", { status: 502, headers: { "x-correlation-id": "corr-502" } }));
    await expect(getAdminQuery("/api/admin/things", "test-scope", "Unable to load things")).resolves.toEqual({
      ok: false, status: 502, code: undefined, message: "Unable to load things (HTTP 502).", correlationId: "corr-502",
    });
  });

  it("reports a network failure with status 0", async () => {
    fetchMock.mockRejectedValueOnce(new TypeError("Failed to fetch"));
    await expect(getAdminQuery("/api/admin/things", "test-scope", "Unable to load things")).resolves.toEqual({
      ok: false, status: 0, message: "Unable to load things. Check your connection and try again.",
    });
  });

  it("does not serve a cached failure to the next read, but reuses a success", async () => {
    fetchMock
      .mockResolvedValueOnce(json({ code: "INTERNAL_ERROR", message: "Boom" }, 500))
      .mockResolvedValueOnce(json({ data: ["recovered"] }));
    expect((await getAdminQuery("/api/admin/things", "test-scope", "Unable to load things")).ok).toBe(false);
    expect(await getAdminQuery("/api/admin/things", "test-scope", "Unable to load things")).toEqual({ ok: true, data: ["recovered"], correlationId: undefined });
    expect(await getAdminQuery("/api/admin/things", "test-scope", "Unable to load things")).toEqual({ ok: true, data: ["recovered"], correlationId: undefined });
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });
});
