import { afterEach, describe, expect, it, vi } from "vitest";
import {
  customerListPath,
  fetchCustomerList,
  loadCustomerList,
  readCustomerListData,
} from "@/app/admin/customers/list/customer-list-query";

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

const customer = { id: "customer-1", name: "Aino", mobile: null, matchStatus: "ACTIVE", marketingConsent: false, marketingConsentStatus: "UNKNOWN", updatedAt: "2026-01-01T00:00:00.000Z" };

describe("customer list query path", () => {
  it("forwards only the list parameters the API understands", () => {
    const params = new URLSearchParams({ q: "aino", filter: "vip", sort: "spend_desc", page: "2", limit: "50", selected: "customer-9", view: "table" });
    expect(customerListPath(params)).toBe("/api/admin/customers?q=aino&filter=vip&sort=spend_desc&page=2&limit=50");
    expect(customerListPath(new URLSearchParams())).toBe("/api/admin/customers?");
  });
});

describe("customer list response shapes", () => {
  it("accepts a bare array and a paged object, dropping an invalid summary", () => {
    expect(readCustomerListData([customer])).toEqual({ items: [customer] });
    expect(readCustomerListData({ items: [customer], summary: { totalCustomers: 1, vipCount: 0, totalLitres: 2.5, consentCount: 1 } })).toEqual({
      items: [customer],
      summary: { totalCustomers: 1, vipCount: 0, totalLitres: 2.5, consentCount: 1 },
    });
    expect(readCustomerListData({ items: [customer], summary: { totalCustomers: "1" } })).toEqual({ items: [customer], summary: undefined });
  });

  it("rejects responses without customer rows", () => {
    expect(readCustomerListData(null)).toBeNull();
    expect(readCustomerListData({})).toBeNull();
    expect(readCustomerListData({ items: "nope" })).toBeNull();
  });
});

describe("customer list query loading", () => {
  it("exposes a 403 message and correlation reference", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(jsonResponse({
      code: "FORBIDDEN",
      message: "Missing permission: customers.read.",
      correlationId: "corr-403",
    }, { status: 403 })));

    await expect(fetchCustomerList("/api/admin/customers?")).resolves.toEqual({
      ok: false,
      status: 403,
      message: "Missing permission: customers.read.",
      correlationId: "corr-403",
    });
  });

  it("handles non-JSON 500 responses with an HTTP fallback", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(new Response("Server error", { status: 500 })));

    await expect(fetchCustomerList("/api/admin/customers?")).resolves.toEqual({
      ok: false,
      status: 500,
      message: "Could not load customers (HTTP 500).",
    });
  });

  it("rejects a successful response without customer rows instead of treating it as empty", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(jsonResponse({ data: {} })));

    await expect(fetchCustomerList("/api/admin/customers?")).resolves.toEqual({
      ok: false,
      status: 200,
      message: "Could not load customers",
    });
  });

  it("returns an empty list only when the API says the shop has no customers", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(jsonResponse({ data: { items: [], total: 0 } })));

    await expect(fetchCustomerList("/api/admin/customers?")).resolves.toEqual({
      ok: true,
      data: { items: [], summary: undefined },
      correlationId: undefined,
    });
  });

  it("reports network failures and succeeds on a later retry", async () => {
    const fetchMock = vi.fn()
      .mockRejectedValueOnce(new TypeError("Failed to fetch"))
      .mockResolvedValueOnce(jsonResponse({ data: { items: [customer] } }));
    vi.stubGlobal("fetch", fetchMock);

    const onSuccess = vi.fn();
    const onError = vi.fn();
    const options = { path: "/api/admin/customers?", isCurrentRequest: () => true, onSuccess, onError };

    await loadCustomerList(options);
    expect(onSuccess).not.toHaveBeenCalled();
    expect(onError).toHaveBeenCalledWith("Could not load customers. Check your connection and try again.");

    await loadCustomerList(options);
    expect(onError).toHaveBeenCalledTimes(1);
    expect(onSuccess).toHaveBeenCalledWith({ items: [customer], summary: undefined });
  });

  it("ignores aborted requests and stale responses", async () => {
    vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new DOMException("Aborted", "AbortError")));
    const onError = vi.fn();
    const onSuccess = vi.fn();

    await loadCustomerList({ path: "/api/admin/customers?", isCurrentRequest: () => true, onSuccess, onError });
    expect(onError).not.toHaveBeenCalled();

    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(jsonResponse({ data: [] })));
    await loadCustomerList({ path: "/api/admin/customers?", isCurrentRequest: () => false, onSuccess, onError });
    expect(onSuccess).not.toHaveBeenCalled();
  });
});
