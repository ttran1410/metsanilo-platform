import { afterEach, describe, expect, it, vi } from "vitest";

const hookHarness = vi.hoisted(() => ({
  index: 0,
  state: [] as Array<{ value: unknown }>,
  refs: [] as Array<{ current: unknown }>,
}));

vi.mock("react", async (importOriginal) => {
  const actual = await importOriginal<typeof import("react")>();
  return {
    ...actual,
    useEffect: () => {},
    useMemo: (callback: () => unknown) => callback(),
    useRef: (initial: unknown) => {
      const index = hookHarness.index++;
      hookHarness.refs[index] ??= { current: initial };
      return hookHarness.refs[index];
    },
    useState: (initial: unknown) => {
      const index = hookHarness.index++;
      hookHarness.state[index] ??= { value: typeof initial === "function" ? (initial as () => unknown)() : initial };
      return [
        hookHarness.state[index].value,
        (next: unknown) => {
          hookHarness.state[index].value = typeof next === "function"
            ? (next as (value: unknown) => unknown)(hookHarness.state[index].value)
            : next;
        },
      ];
    },
  };
});

vi.mock("next/navigation", () => ({ useRouter: () => ({ replace: vi.fn() }) }));

import { isValidElement, type ReactElement, type ReactNode } from "react";
import { NotificationsWorkspace } from "@/app/admin/notifications/notifications-workspace";
import type { InboxData, NotificationItem } from "@/app/admin/notifications/notifications-query";

const item: NotificationItem = {
  id: "notification-1",
  category: "NEW_ORDER",
  title: "New order",
  body: "Order is waiting for review.",
  orderId: null,
  readAt: null,
  createdAt: "2026-08-23T12:00:00.000Z",
  severity: "STANDARD",
  relatedOrderState: null,
  deepLink: null,
};

function inbox(items: NotificationItem[], unreadCount: number): InboxData {
  return {
    items,
    page: 1,
    pageSize: 20,
    total: items.length,
    unreadCount,
    matchingUnreadCount: unreadCount,
    categories: ["NEW_ORDER"],
  };
}

type TestElement = ReactElement<Record<string, unknown>>;

function visitElements(node: ReactNode, visit: (element: TestElement) => void) {
  if (Array.isArray(node)) {
    for (const child of node) visitElements(child, visit);
  } else if (isValidElement(node)) {
    const element = node as TestElement;
    visit(element);
    visitElements(element.props.children as ReactNode, visit);
  }
}

function renderWorkspace(data: InboxData) {
  hookHarness.index = 0;
  return NotificationsWorkspace({
    initialData: data,
    initialFilters: { state: "UNREAD" },
    permissions: { canReadOrders: false, canReadAvailability: false, canReadReviews: false },
  });
}

function invokeHandler(handler: unknown) {
  if (typeof handler === "function") Reflect.apply(handler, undefined, []);
}

function jsonResponse(data: unknown) {
  return new Response(JSON.stringify({ data }), { status: 200, headers: { "content-type": "application/json" } });
}

afterEach(() => {
  hookHarness.index = 0;
  hookHarness.state = [];
  hookHarness.refs = [];
  vi.unstubAllGlobals();
});

describe("notification workspace selection", () => {
  it("marks an unread selection read and preserves its detail after the unread list refresh", async () => {
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(jsonResponse({ ...item, readAt: "2026-09-01T08:00:00.000Z" }))
      .mockResolvedValueOnce(jsonResponse(inbox([], 0)));
    vi.stubGlobal("fetch", fetchMock);
    vi.stubGlobal("window", { dispatchEvent: vi.fn() });
    vi.stubGlobal("CustomEvent", class {
      constructor(readonly type: string, readonly init: { detail: number }) {}
    });

    const tree = renderWorkspace(inbox([item], 1));
    let selectButton: TestElement | undefined;
    visitElements(tree, (element) => {
      if (element.type === "button" && typeof element.props.className === "string" && element.props.className.includes("notification-event")) {
        selectButton = element;
      }
    });
    expect(selectButton).toBeDefined();
    invokeHandler(selectButton?.props.onClick);

    await vi.waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(2));
    expect(fetchMock.mock.calls[0]?.[0]).toBe("/api/admin/notifications/notification-1/read");
    expect(fetchMock.mock.calls[1]?.[0]).toBe("/api/admin/notifications?state=UNREAD");

    const refreshedTree = renderWorkspace(inbox([], 0));
    let detailPanel: TestElement | undefined;
    visitElements(refreshedTree, (element) => {
      if (element.type === "aside" && element.props.className === "notification-detail-panel") detailPanel = element;
    });
    const detailText: string[] = [];
    visitElements(detailPanel, (element) => {
      if (typeof element.props.children === "string") detailText.push(element.props.children);
    });
    expect(detailText).toContain("New order");
  });

  it("does not call the read mutation when a read notification is selected", () => {
    const readItem = { ...item, readAt: "2026-09-01T08:00:00.000Z" };
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);

    const tree = renderWorkspace(inbox([readItem], 0));
    let selectButton: TestElement | undefined;
    visitElements(tree, (element) => {
      if (element.type === "button" && typeof element.props.className === "string" && element.props.className.includes("notification-event")) {
        selectButton = element;
      }
    });
    invokeHandler(selectButton?.props.onClick);

    expect(fetchMock).not.toHaveBeenCalled();
  });
});
