import type { CustomerProfile } from "../types/customer-profile";

export type CustomerProfileLoaderEvents = {
  /** The customer whose profile is being fetched, or null once no fetch is pending. */
  onLoading: (customerId: string | null) => void;
  onProfile: (profile: CustomerProfile) => void;
  onError: (message: string) => void;
};

export type CustomerProfileLoader = ReturnType<typeof createCustomerProfileLoader>;

/**
 * Owns the single in-flight profile request for the customer workspace.
 * The most recent `load`, `ensure`, `reload`, or `clear` call decides which
 * customer owns the profile; responses for any other customer are dropped,
 * whether or not the underlying fetch honoured its abort signal.
 */
export function createCustomerProfileLoader(initialEvents: CustomerProfileLoaderEvents, fetchImpl: typeof fetch = (input, init) => fetch(input, init)) {
  let events = initialEvents;
  let controller: AbortController | null = null;
  let currentId = "";

  function isCurrent(id: string, own: AbortController) {
    return !own.signal.aborted && currentId === id;
  }

  async function load(id: string): Promise<void> {
    controller?.abort();
    const own = new AbortController();
    controller = own;
    currentId = id;
    events.onLoading(id);
    events.onError("");
    try {
      const response = await fetchImpl(`/api/admin/customers/${id}`, { cache: "no-store", signal: own.signal, headers: { "x-admin-request-scope": "customer-detail" } });
      const body = (await response.json().catch(() => ({}))) as { data?: CustomerProfile; message?: string };
      if (!isCurrent(id, own)) return;
      events.onLoading(null);
      if (response.ok && body.data) events.onProfile(body.data);
      else events.onError(body.message ?? "Could not load customer profile.");
    } catch {
      if (!isCurrent(id, own)) return;
      events.onLoading(null);
      events.onError("Network error while loading profile.");
    }
  }

  return {
    get currentId() {
      return currentId;
    },
    /** Replace the callbacks later responses report through, for example with a component's latest props. */
    setEvents(next: CustomerProfileLoaderEvents) {
      events = next;
    },
    /** Fetch `id` now, superseding any pending request. */
    load,
    /** Fetch `id` unless it already owns the profile. */
    ensure(id: string) {
      return currentId === id ? Promise.resolve() : load(id);
    },
    /** Fetch the currently owning customer again, for example after a mutation. */
    reload() {
      return currentId ? load(currentId) : Promise.resolve();
    },
    /** Drop the selection: abort the pending request and ignore its response. */
    clear() {
      controller?.abort();
      controller = null;
      currentId = "";
      events.onLoading(null);
    },
    /** Abort without reporting; a later `ensure` fetches again (React re-runs effects in development). */
    dispose() {
      controller?.abort();
      controller = null;
      currentId = "";
    },
  };
}
