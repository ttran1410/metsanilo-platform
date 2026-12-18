import { describe, expect, it, vi } from "vitest";
import { createCustomerProfileLoader } from "@/app/admin/customers/detail/customer-profile-loader";
import type { CustomerProfile } from "@/app/admin/customers/types/customer-profile";

type PendingRequest = {
  url: string;
  signal: AbortSignal | null | undefined;
  resolve: (response: Response) => void;
  reject: (error: unknown) => void;
};

function profileFor(id: string) {
  return { customer: { id, name: `Customer ${id}` } } as unknown as CustomerProfile;
}

function jsonResponse(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
}

/** A fetch whose responses the test completes by hand, in any order. */
function manualFetch() {
  const requests: PendingRequest[] = [];
  const fetchImpl = vi.fn((input: string | URL | Request, init?: RequestInit) => new Promise<Response>((resolve, reject) => {
    requests.push({ url: String(input), signal: init?.signal, resolve, reject });
  }));
  return { requests, fetchImpl: fetchImpl as unknown as typeof fetch };
}

function createHarness() {
  const { requests, fetchImpl } = manualFetch();
  const events = { onLoading: vi.fn(), onProfile: vi.fn(), onError: vi.fn() };
  const loader = createCustomerProfileLoader(events, fetchImpl);
  return { loader, events, requests };
}

describe("customer profile loader", () => {
  it("lets the latest selection own the profile when responses complete out of order", async () => {
    const { loader, events, requests } = createHarness();

    const first = loader.load("customer-a");
    const second = loader.load("customer-b");
    expect(requests[0].signal?.aborted).toBe(true);

    requests[1].resolve(jsonResponse({ data: profileFor("customer-b") }));
    await second;
    // The earlier request resolves late and without honouring its abort signal.
    requests[0].resolve(jsonResponse({ data: profileFor("customer-a") }));
    await first;

    expect(events.onProfile).toHaveBeenCalledTimes(1);
    expect(events.onProfile).toHaveBeenCalledWith(profileFor("customer-b"));
    expect(events.onLoading.mock.calls.map(([id]) => id)).toEqual(["customer-a", "customer-b", null]);
    expect(loader.currentId).toBe("customer-b");
  });

  it("drops a response that arrives after the selection was cleared", async () => {
    const { loader, events, requests } = createHarness();

    const pending = loader.load("customer-a");
    loader.clear();
    requests[0].resolve(jsonResponse({ data: profileFor("customer-a") }));
    await pending;

    expect(events.onProfile).not.toHaveBeenCalled();
    expect(events.onError).not.toHaveBeenCalledWith(expect.stringMatching(/error/i));
    expect(events.onLoading).toHaveBeenLastCalledWith(null);
    expect(loader.currentId).toBe("");
  });

  it("reloads the customer selected at reload time, not the one selected earlier", async () => {
    const { loader, events, requests } = createHarness();

    const first = loader.load("customer-a");
    requests[0].resolve(jsonResponse({ data: profileFor("customer-a") }));
    await first;
    const second = loader.load("customer-b");
    requests[1].resolve(jsonResponse({ data: profileFor("customer-b") }));
    await second;

    const reload = loader.reload();
    expect(requests[2].url).toBe("/api/admin/customers/customer-b");
    requests[2].resolve(jsonResponse({ data: { ...profileFor("customer-b"), refreshed: true } }));
    await reload;

    expect(events.onProfile).toHaveBeenLastCalledWith({ ...profileFor("customer-b"), refreshed: true });
    expect(events.onProfile).not.toHaveBeenCalledWith(expect.objectContaining({ customer: expect.objectContaining({ id: "customer-a" }), refreshed: true }));
  });

  it("reuses the owning customer's request from ensure and only fetches a different one", async () => {
    const { loader, requests } = createHarness();

    void loader.load("customer-a");
    await loader.ensure("customer-a");
    expect(requests).toHaveLength(1);

    void loader.ensure("customer-c");
    expect(requests).toHaveLength(2);
    expect(requests[1].url).toBe("/api/admin/customers/customer-c");
    expect(requests[0].signal?.aborted).toBe(true);

    const reload = loader.reload();
    expect(requests[2].url).toBe("/api/admin/customers/customer-c");
    expect(requests[1].signal?.aborted).toBe(true);
    requests[2].resolve(jsonResponse({ data: profileFor("customer-c") }));
    await expect(reload).resolves.toBeUndefined();
  });

  it("reports API and network failures only for the request that still owns the selection", async () => {
    const { loader, events, requests } = createHarness();

    const notFound = loader.load("customer-a");
    requests[0].resolve(jsonResponse({ code: "NOT_FOUND", message: "Customer not found" }, 404));
    await notFound;
    expect(events.onError).toHaveBeenLastCalledWith("Customer not found");

    const offline = loader.load("customer-b");
    requests[1].reject(new TypeError("Failed to fetch"));
    await offline;
    expect(events.onError).toHaveBeenLastCalledWith("Network error while loading profile.");
    expect(events.onLoading).toHaveBeenLastCalledWith(null);

    const superseded = loader.load("customer-c");
    const current = loader.load("customer-d");
    requests[2].reject(new DOMException("Aborted", "AbortError"));
    await superseded;
    expect(events.onError).toHaveBeenLastCalledWith("");
    expect(events.onLoading).toHaveBeenLastCalledWith("customer-d");

    requests[3].resolve(jsonResponse({ data: profileFor("customer-d") }));
    await current;
    expect(events.onProfile).toHaveBeenCalledWith(profileFor("customer-d"));
  });

  it("reports a response through the callbacks current at completion time", async () => {
    const { loader, events, requests } = createHarness();
    const latest = { onLoading: vi.fn(), onProfile: vi.fn(), onError: vi.fn() };

    const pending = loader.load("customer-a");
    loader.setEvents(latest);
    requests[0].resolve(jsonResponse({ data: profileFor("customer-a") }));
    await pending;

    expect(latest.onProfile).toHaveBeenCalledWith(profileFor("customer-a"));
    expect(events.onProfile).not.toHaveBeenCalled();
  });

  it("fetches again after dispose so a remounted effect is not a no-op", async () => {
    const { loader, events, requests } = createHarness();

    const first = loader.ensure("customer-a");
    loader.dispose();
    expect(requests[0].signal?.aborted).toBe(true);
    requests[0].reject(new DOMException("Aborted", "AbortError"));
    await first;

    const second = loader.ensure("customer-a");
    expect(requests).toHaveLength(2);
    requests[1].resolve(jsonResponse({ data: profileFor("customer-a") }));
    await second;

    expect(events.onProfile).toHaveBeenCalledWith(profileFor("customer-a"));
    expect(events.onLoading).toHaveBeenLastCalledWith(null);
  });

  it("clears nothing but the pending request when no customer is selected", async () => {
    const { loader, events, requests } = createHarness();

    await expect(loader.reload()).resolves.toBeUndefined();
    expect(requests).toHaveLength(0);
    loader.clear();
    loader.dispose();
    expect(events.onProfile).not.toHaveBeenCalled();
  });
});
