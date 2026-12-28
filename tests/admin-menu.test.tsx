// @vitest-environment happy-dom
import { act, createElement, useState } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const address = vi.hoisted(() => ({ value: "/admin/reviews" }));
vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn() }),
  usePathname: () => address.value.split("?")[0],
  useSearchParams: () => new URLSearchParams(address.value.split("?")[1]),
}));

import { AdminMenu, type MenuCounts } from "@/app/admin/menu";
import { AdminMenuVisit } from "@/app/admin/shared/menu-visit";

const items = [
  { id: "dashboard", label: "Dashboard", group: "Daily work", enabled: true },
  { id: "orders", label: "Orders", group: "Daily work", enabled: true, shortcuts: [
    { id: "to-confirm", label: "To confirm", href: "/admin/orders?view=NEEDS_CONFIRMATION" },
    { id: "packing", label: "Packing", href: "/admin/orders?mode=KANBAN" },
    { id: "pickup", label: "Pickup desk", href: "/admin/orders?mode=TERMINAL" },
  ] },
  { id: "reviews", label: "Reviews", group: "Catalog", enabled: true },
  { id: "users", label: "Users", group: "Manage", enabled: false },
];
let container: HTMLDivElement;
let root: Root;

async function render(at: string, counts: MenuCounts = {}, page?: React.ReactNode) {
  address.value = at;
  await act(async () => root.render(createElement("div", null, createElement(AdminMenu, { items, counts, role: "STAFF", displayName: "Mika Salonen", onOpenShortcutHelp: () => {} }), page)));
}
const pass = (ms: number) => act(async () => { await vi.advanceTimersByTimeAsync(ms); });
const find = (selector: string) => container.querySelector<HTMLElement>(selector);
const arrow = () => find('[aria-label="Shortcuts in Orders"]')!;
const link = (href: string) => container.querySelector<HTMLAnchorElement>(`.ui-menu a[href="${href}"]`);
const point = (element: HTMLElement, type: "pointerover" | "pointerout", pointerType = "mouse") => act(async () => { element.dispatchEvent(new PointerEvent(type, { bubbles: true, pointerType })); });

beforeEach(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  HTMLElement.prototype.showPopover = () => {};
  vi.useFakeTimers();
  vi.spyOn(window, "matchMedia").mockImplementation((query) => ({ matches: false, media: query, addEventListener: () => {}, removeEventListener: () => {} }) as unknown as MediaQueryList);
  container = document.createElement("div");
  document.body.append(container);
  // Links do not leave the test page.
  container.addEventListener("click", (event) => event.preventDefault());
  root = createRoot(container);
});
afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe("left menu (#944)", () => {
  it("shows a count only where work is waiting, and no module the person may not open", async () => {
    await render("/admin/reviews", { ordersTodayCount: 26, pendingReviewCount: 0 });
    expect(link("/admin/orders")?.textContent).toContain("26 not finished today");
    expect(link("/admin/reviews")?.textContent).toBe("Reviews");
    expect(link("/admin/users")).toBeNull();
  });

  it("opens the shortcuts under a module with a click on its arrow, and remembers it on the next page", async () => {
    await render("/admin/reviews");
    expect(link("/admin/orders?mode=KANBAN")).toBeNull();
    await act(async () => arrow().click());
    expect(arrow().getAttribute("aria-expanded")).toBe("true");
    await act(async () => root.unmount());
    root = createRoot(container);
    await render("/admin");
    expect(link("/admin/orders?mode=KANBAN")).not.toBeNull();
    await act(async () => arrow().click());
    expect(link("/admin/orders?mode=KANBAN")).toBeNull();
  });

  it("shows them beside the menu while a mouse points at the arrow, but not for a touch or a passing pointer", async () => {
    await render("/admin/reviews");
    await point(arrow(), "pointerover", "touch");
    await pass(500);
    expect(find(".ui-menu-peek")).toBeNull();
    await point(arrow(), "pointerover");
    await pass(100);
    await point(arrow(), "pointerout");
    await pass(500);
    expect(find(".ui-menu-peek")).toBeNull();
    await point(arrow(), "pointerover");
    await pass(150);
    expect(find('.ui-menu-peek a[href="/admin/orders?mode=KANBAN"]')).not.toBeNull();
    expect(arrow().getAttribute("aria-expanded")).toBe("false");
    // The way to the panel leaves the arrow for a moment.
    await point(arrow(), "pointerout");
    await pass(100);
    await point(find(".ui-menu-peek")!, "pointerover");
    await pass(500);
    expect(find(".ui-menu-peek")).not.toBeNull();
    await act(async () => { document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape" })); });
    expect(find(".ui-menu-peek")).toBeNull();
  });

  it("marks the shortcut you are on instead of its module", async () => {
    await render("/admin/orders?view=TODAY&mode=KANBAN");
    expect(link("/admin/orders?mode=KANBAN")?.getAttribute("aria-current")).toBe("page");
    expect(link("/admin/orders")?.getAttribute("aria-current")).toBeNull();
    expect(find('.ui-tabs [aria-current="page"]')?.textContent).toBe("Packing");
  });
});

it("starts the page again when the menu leads to another view of it, and never for the page's own changes (#944)", async () => {
  /** Reads the address once, as the order list does. */
  function Page() {
    const [openedAt] = useState(address.value);
    return createElement("output", null, openedAt);
  }
  const page = () => createElement(AdminMenuVisit, null, createElement(Page));
  await render("/admin/orders", {}, page());
  await render("/admin/orders?view=ALL", {}, page());
  expect(find("output")?.textContent).toBe("/admin/orders");
  await act(async () => link("/admin/orders?mode=KANBAN")!.click());
  expect(find("output")?.textContent).toBe("/admin/orders");
  await render("/admin/orders?mode=KANBAN", {}, page());
  expect(find("output")?.textContent).toBe("/admin/orders?mode=KANBAN");
});
