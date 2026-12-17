import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { InboxData, InboxFilters } from "@/app/admin/notifications/notifications-query";

const hookHarness = vi.hoisted(() => ({ effects: [] as Array<() => unknown> }));

vi.mock("react", async (importOriginal) => {
  const actual = await importOriginal<typeof import("react")>();
  return {
    ...actual,
    useEffect: (effect: () => unknown) => hookHarness.effects.push(effect),
    useMemo: (callback: () => unknown) => callback(),
    useRef: (initial: unknown) => ({ current: initial }),
    useState: (initial: unknown) => [typeof initial === "function" ? (initial as () => unknown)() : initial, vi.fn()],
  };
});

vi.mock("next/navigation", () => ({ useRouter: () => ({ replace: vi.fn() }) }));

import { NotificationsWorkspace } from "@/app/admin/notifications/notifications-workspace";

const initialData: InboxData = {
  items: [],
  page: 1,
  pageSize: 20,
  total: 0,
  unreadCount: 0,
  matchingUnreadCount: 0,
  categories: [],
};

const initialFilters: InboxFilters = { state: "UNREAD" };

function jsonResponse(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });
}

function startWorkspace() {
  NotificationsWorkspace({
    initialData,
    initialFilters,
    permissions: { canReadOrders: false, canReadAvailability: false, canReadReviews: false },
    loadInitialFromApi: true,
  });
  for (const effect of hookHarness.effects) effect();
}

async function settleRequest() {
  await new Promise<void>((resolve) => setTimeout(resolve, 0));
}

describe("notification navigation count publication", () => {
  const events: Array<{ detail: number }> = [];

  beforeEach(() => {
    hookHarness.effects.length = 0;
    events.length = 0;
    vi.stubGlobal("window", { dispatchEvent: vi.fn((event: { detail: number }) => events.push(event)) });
    vi.stubGlobal("CustomEvent", class {
      constructor(readonly type: string, readonly init: { detail: number }) {}
      get detail() { return this.init.detail; }
    });
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("keeps the placeholder count unpublished while the initial load is delayed", async () => {
    let resolveResponse!: (response: Response) => void;
    const response = new Promise<Response>((resolve) => { resolveResponse = resolve; });
    vi.stubGlobal("fetch", vi.fn(() => response));

    startWorkspace();
    await Promise.resolve();

    expect(events).toEqual([]);

    resolveResponse(jsonResponse({ data: { ...initialData, unreadCount: 4, matchingUnreadCount: 4 } }));
    await settleRequest();

    expect(events.map((event) => event.detail)).toEqual([4]);
  });

  it("does not publish the placeholder count when the initial load fails", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(jsonResponse({ message: "Unavailable" }, 500)));

    startWorkspace();
    await settleRequest();

    expect(events).toEqual([]);
  });

  it("publishes zero after a successful empty inbox response", async () => {
    let resolveResponse!: (response: Response) => void;
    const response = new Promise<Response>((resolve) => { resolveResponse = resolve; });
    vi.stubGlobal("fetch", vi.fn(() => response));

    startWorkspace();
    await Promise.resolve();
    expect(events).toEqual([]);

    resolveResponse(jsonResponse({ data: initialData }));
    await settleRequest();

    expect(events.map((event) => event.detail)).toEqual([0]);
  });
});