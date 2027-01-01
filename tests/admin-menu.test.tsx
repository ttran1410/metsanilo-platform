// @vitest-environment happy-dom
import { readFileSync } from "node:fs";
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const address = vi.hoisted(() => ({ value: "/admin/reviews" }));
vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn() }),
  usePathname: () => address.value.split("?")[0],
  useSearchParams: () => new URLSearchParams(address.value.split("?")[1]),
}));

vi.mock("@/app/admin/portal-auth", () => ({ adminContext: async () => ({ actor: { id: "u1", role: "ADMIN" } }), adminPermissions: async () => [], hasAdminPermission: async () => true }));
vi.mock("@/app/admin/route-frame", () => ({ AdminRouteFrame: () => null }));

import SettingsPage from "@/app/admin/settings/page";
import UsersPage from "@/app/admin/users/page";
import { AdminMenu, type MenuCounts } from "@/app/admin/menu";
import { AdminNavigation } from "@/app/admin/navigation";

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
  root = createRoot(container);
  // Links do not leave the test page. After React, whose handlers must see the click as it was.
  container.addEventListener("click", (event) => event.preventDefault());
});
afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe("left menu (#944)", () => {
  it("has the role under the name, Sign out in the account menu and no arrow without shortcuts on a computer", async () => {
    await render("/admin/reviews");
    expect(find(".ui-account-button")?.textContent).toBe("MSMika SalonenStaff");
    expect(find(".ui-account-panel")?.textContent).toBe("My profileChange passwordView storefrontKeyboard shortcutsContact supportSign out");
    expect(find(".ui-menu-go")).toBeNull();
  });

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

  it("shows them beside the menu while a mouse points anywhere at the module, but not for a touch or a passing pointer", async () => {
    await render("/admin/reviews");
    const name = link("/admin/orders")!;
    await point(name, "pointerover", "touch");
    await pass(500);
    expect(find(".ui-menu-peek")).toBeNull();
    await point(name, "pointerover");
    await pass(100);
    await point(name, "pointerout");
    await pass(500);
    expect(find(".ui-menu-peek")).toBeNull();
    await point(link("/admin/reviews")!, "pointerover");
    await pass(500);
    expect(find(".ui-menu-peek")).toBeNull();
    await point(link("/admin/reviews")!, "pointerout");
    await point(name, "pointerover");
    await pass(150);
    expect(find('.ui-menu-peek a[href="/admin/orders?mode=KANBAN"]')).not.toBeNull();
    expect(arrow().getAttribute("aria-expanded")).toBe("false");
    // The way to the panel leaves the module for a moment.
    await point(name, "pointerout");
    await pass(100);
    await point(find(".ui-menu-peek")!, "pointerover");
    await pass(500);
    expect(find(".ui-menu-peek")).not.toBeNull();
    await act(async () => { document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape" })); });
    expect(find(".ui-menu-peek")).toBeNull();
  });

  it("opens and closes the shortcuts with the module's name on its own page, and otherwise opens that page", async () => {
    const shown = () => link("/admin/orders?mode=KANBAN") !== null;
    const clickName = (init: MouseEventInit = {}) => act(async () => { link("/admin/orders")!.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true, ...init })); });
    await render("/admin/orders");
    expect(shown()).toBe(true);
    await clickName();
    expect(shown()).toBe(false);
    await clickName({ metaKey: true });
    expect(shown()).toBe(false);
    await clickName();
    expect(shown()).toBe(true);
    // From a shortcut the name leads back to the whole list, and closes nothing.
    await render("/admin/orders?mode=KANBAN");
    await clickName();
    expect(shown()).toBe(true);
    // Closed on an earlier visit, they show again when the name opens the page.
    await act(async () => arrow().click());
    expect(shown()).toBe(false);
    await render("/admin/reviews");
    await clickName();
    await render("/admin/orders");
    expect(shown()).toBe(true);
  });

  it("marks the shortcut you are on instead of its module", async () => {
    await render("/admin/orders?view=TODAY&mode=KANBAN");
    expect(link("/admin/orders?mode=KANBAN")?.getAttribute("aria-current")).toBe("page");
    expect(link("/admin/orders")?.getAttribute("aria-current")).toBeNull();
    expect(find('.ui-tabs [aria-current="page"]')?.textContent).toBe("Packing");
  });

  it("marks the pickup desk on the deliveries, which open from it (#948)", async () => {
    await render("/admin/orders?mode=DELIVERIES");
    expect(link("/admin/orders?mode=TERMINAL")?.getAttribute("aria-current")).toBe("page");
    expect(find('.ui-tabs [aria-current="page"]')?.textContent).toBe("Pickup");
  });

  it("marks the module on each of its shortcuts while the menu is collapsed, because that hides them (#983)", async () => {
    const tablet = (query: string) => ({ matches: query === "(max-width: 1023px)", media: query, addEventListener: () => {}, removeEventListener: () => {} }) as unknown as MediaQueryList;
    vi.mocked(window.matchMedia).mockImplementation(tablet);
    const marks = (href: string) => [link(href)!.getAttribute("aria-current"), link(href)!.closest<HTMLElement>(".ui-menu-row")!.dataset.current];
    await render("/admin/orders?mode=KANBAN");
    expect(marks("/admin/orders")).toEqual(["true", "true"]);
    expect(marks("/admin/reviews")).toEqual([null, undefined]);
    await render("/admin/orders");
    expect(marks("/admin/orders")).toEqual(["page", "true"]);
  });
});

describe("the inbox and its shortcuts (#1206)", () => {
  const inbox = { id: "inbox", label: "Inbox", group: "Daily work", enabled: true, shortcuts: [
    { id: "needs-reply", label: "Needs reply", href: "/admin/inbox" },
    { id: "bot-answers", label: "Bot answers", href: "/admin/inbox/bot-answers" },
  ] };
  const counts = { inboxCount: 3, unknownQuestionCount: 2 };
  const show = async (at: string) => {
    address.value = at;
    await act(async () => root.render(createElement(AdminMenu, { items: [items[0], inbox], counts, role: "STAFF", displayName: "Mika Salonen", onOpenShortcutHelp: () => {} })));
  };
  const marked = () => [...container.querySelectorAll(".ui-menu [aria-current=page]")].map((entry) => entry.getAttribute("href"));
  const said = (words: string) => container.querySelector(".ui-menu")!.textContent!.split(words).length - 1;

  it("counts missed questions on Bot answers, and says who waits for a reply only once", async () => {
    await show("/admin");
    expect(said("3 waiting for a reply")).toBe(1);
    expect(said("2 not understood")).toBe(0);
    await show("/admin/inbox/bot-answers");
    expect(said("3 waiting for a reply")).toBe(1);
    expect(link("/admin/inbox/bot-answers")?.textContent).toContain("2 not understood");
  });

  it("marks the page you are on, and the module in a view that has no shortcut", async () => {
    await show("/admin/inbox/bot-answers?view=missed");
    expect(marked()).toEqual(["/admin/inbox/bot-answers"]);
    const at = async (address: string) => { await show(address); return [...container.querySelectorAll(".ui-menu [aria-current=page]")].map((entry) => entry.textContent!.includes("Needs reply") ? "Needs reply" : "Inbox"); };
    expect(await at("/admin/inbox")).toEqual(["Needs reply"]);
    expect(await at("/admin/inbox?view=done")).toEqual(["Inbox"]);
  });
});

describe("the waiting list in the menu (#1211)", () => {
  const list = { id: "waiting-list", label: "Waiting list", group: "Daily work", enabled: true, phoneOnly: true };
  const orders = { ...items[1], shortcuts: [...items[1].shortcuts!, { id: "waiting-list", label: "Waiting list", href: "/admin/waiting-list" }] };
  const show = async (at: string, entries: Parameters<typeof AdminMenu>[0]["items"] = [items[0], orders, list]) => {
    address.value = at;
    await act(async () => root.render(createElement(AdminMenu, { items: entries, counts: { waitingListToContactCount: 2 }, role: "STAFF", displayName: "Mika Salonen", onOpenShortcutHelp: () => {} })));
  };
  const own = () => find('[data-module="waiting-list"] a');

  it("is an item of its own with its number on a phone, which leaves out Orders with its shortcuts", async () => {
    vi.mocked(window.matchMedia).mockImplementation((query) => ({ matches: query === "(max-width: 639px)", media: query, addEventListener: () => {}, removeEventListener: () => {} }) as unknown as MediaQueryList);
    await show("/admin/waiting-list");
    expect(own()?.getAttribute("href")).toBe("/admin/waiting-list");
    expect(own()?.textContent).toContain("2 to contact");
    expect(own()?.getAttribute("aria-current")).toBe("page");
    // It opens from Menu, so that tab is marked and not Orders.
    expect(find('.ui-tabs [aria-current="page"]')).toBeNull();
    expect(find(".ui-tabs button")?.dataset.current).toBe("true");
  });

  it("stays only a shortcut under Orders on a computer", async () => {
    await show("/admin/waiting-list");
    expect(own()).toBeNull();
    expect(link("/admin/waiting-list")?.textContent).toContain("2 to contact");
    await show("/admin/waiting-list", [items[0], list]);
    expect(link("/admin/waiting-list")).toBeNull();
  });
});

describe("the open phone menu (#976)", () => {
  const menuTab = () => find(".ui-tabs button")!;
  const isOpen = () => menuTab().getAttribute("aria-expanded") === "true";
  const click = (selector: string, init: MouseEventInit = {}) => act(async () => { find(selector)!.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true, ...init })); });
  const openSearch = () => click(".ui-header-search");
  const hidePopover = vi.fn();

  async function openMenuAt(at: string, { dashboard = true, ...page }: { dashboard?: boolean; title?: string; back?: { href: string; label: string } } = {}) {
    address.value = at;
    hidePopover.mockClear();
    HTMLElement.prototype.hidePopover = hidePopover;
    vi.spyOn(globalThis, "fetch").mockImplementation(async (url) => new Response(JSON.stringify({ data: String(url).includes("navigation-summary") ? { triageCount: 3, unreadCount: 1 } : { items: [], total: 0 } })));
    const all = [...items.map((entry) => entry.id === "dashboard" ? { ...entry, enabled: dashboard } : entry), { id: "notifications", label: "Notifications", enabled: true }, { id: "manual-orders", label: "New order", enabled: true }];
    await act(async () => root.render(createElement(AdminNavigation, { items: all, role: "STAFF", displayName: "Mika Salonen", ...page })));
    await pass(1);
    await act(async () => menuTab().click());
    expect(isOpen()).toBe(true);
  }

  it.each([
    ["orders needing attention", "/admin/orders", '.ui-shell-header a[href="/admin/orders?view=TRIAGE"]'],
    ["the logo", "/admin", ".ui-shell-header .admin-brand"],
    ["the bell", "/admin/notifications", '.ui-header-bell'],
    ["New order", "/admin/manual-orders", ".ui-header-new"],
    ["My profile", "/admin/profile", '.ui-account-panel a[href="/admin/profile"]'],
    ["Change password", "/admin/change-password", '.ui-account-panel a[href="/admin/change-password"]'],
  ])("closes when %s leads to the page you are on", async (_name, at, selector) => {
    // The header has the orders needing attention only without the dashboard, which lists them.
    await openMenuAt(at, { dashboard: !selector.includes("TRIAGE") });
    // Another tab opens, and this one stays as it is.
    await click(selector, { metaKey: true });
    expect(isOpen()).toBe(true);
    await click(selector);
    expect(isOpen()).toBe(false);
    expect(hidePopover).toHaveBeenCalledTimes(selector.includes("account") ? 1 : 0);
  });

  it("closes when a search result is opened with a tap or Enter", async () => {
    await openMenuAt("/admin/orders");
    await openSearch();
    await click('.ui-search-results a[href="/admin/orders"]');
    expect(isOpen()).toBe(false);

    await act(async () => menuTab().click());
    await openSearch();
    await act(async () => { find(".ui-search input")!.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true })); });
    expect(find(".ui-search")).toBeNull();
    expect(isOpen()).toBe(false);
  });

  it("stays when search is closed without choosing anything", async () => {
    await openMenuAt("/admin/orders");
    await openSearch();
    await act(async () => { find(".ui-search-backdrop")!.dispatchEvent(new MouseEvent("mousedown", { bubbles: true })); });
    expect(find(".ui-search")).toBeNull();
    expect(isOpen()).toBe(true);
    const escape = () => act(async () => { document.activeElement!.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })); });
    await openSearch();
    await pass(1);
    await escape();
    expect(find("[role=dialog]")).toBeNull();
    expect(isOpen()).toBe(true);
    await escape();
    expect(isOpen()).toBe(false);
  });

  it.each([
    ["the title and arrow of the page behind it", { title: "Order MN-1", back: { href: "/admin/orders", label: "Back to orders" } }, [".ui-header-title", ".ui-header-back"]],
    ["the logo on a page without a title", {}, [".ui-shell-header .admin-brand"]],
  ])("says Menu in the header instead of %s, and only on a phone (#989)", async (_name, page, behind) => {
    const { happyDOM } = window as unknown as { happyDOM: { setViewport(size: { width: number }): void } };
    const width = window.innerWidth;
    const style = document.createElement("style");
    style.textContent = readFileSync("src/app/admin/ui/admin-menu.css", "utf8");
    const shown = (selector: string) => {
      // happy-dom keeps an element's old style when only a sibling changed; adding the sheet again clears that.
      document.head.append(style);
      return getComputedStyle(find(selector)!).display !== "none";
    };
    try {
      happyDOM.setViewport({ width: 390 });
      await openMenuAt("/admin/orders/o1", page);
      expect(find(".ui-header-menu-title")?.textContent).toBe("Menu");
      expect(shown(".ui-header-menu-title")).toBe(true);
      expect(behind.map(shown)).toEqual(behind.map(() => false));

      await act(async () => menuTab().click());
      expect(shown(".ui-header-menu-title")).toBe(false);
      expect(behind.map(shown)).toEqual(behind.map(() => true));

      // The window can grow while the menu is open.
      await act(async () => menuTab().click());
      happyDOM.setViewport({ width: 1280 });
      expect(shown(".ui-header-menu-title")).toBe(false);
      // A computer never has the logo in the header.
      expect(behind.map(shown)).toEqual(behind.map((selector) => !selector.includes("admin-brand")));
    } finally {
      style.remove();
      happyDOM.setViewport({ width });
    }
  });

  describe("as in its picture (#989)", () => {
    beforeEach(() => vi.mocked(window.matchMedia).mockImplementation((query) => ({ matches: query === "(max-width: 639px)", media: query, addEventListener: () => {}, removeEventListener: () => {} }) as unknown as MediaQueryList));

    it.each([
      ["a list", undefined],
      ["one record, whose header has no room for them", { href: "/admin/orders", label: "Back to orders" }],
    ])("has only search and notifications in the header, also over %s", async (_name, back) => {
      const { happyDOM } = window as unknown as { happyDOM: { setViewport(size: { width: number }): void } };
      const width = window.innerWidth;
      const style = document.createElement("style");
      style.textContent = readFileSync("src/app/admin/ui/admin-menu.css", "utf8");
      const shown = (selector: string) => {
        document.head.append(style);
        return getComputedStyle(find(selector)!).display !== "none";
      };
      const extra = [".ui-header-new", ".ui-header-triage", "#ui-header-actions"];
      const kept = [".ui-header-search", ".ui-header-bell"];
      try {
        happyDOM.setViewport({ width: 390 });
        await openMenuAt("/admin/orders", { dashboard: false, back });
        find("#ui-header-actions")!.append(document.createElement("button"));
        expect(extra.map(shown)).toEqual([false, false, false]);
        expect(kept.map(shown)).toEqual([true, true]);
        await act(async () => menuTab().click());
        // The page's own button takes the place of New order.
        expect(extra.map(shown)).toEqual([false, !back, true]);
        expect(kept.map(shown)).toEqual([!back, !back]);
      } finally {
        style.remove();
        happyDOM.setViewport({ width });
      }
    });

    it("opens My profile from the name, and closes also when you are on it", async () => {
      await openMenuAt("/admin/profile");
      const profile = find('.ui-account > a[href="/admin/profile"]')!;
      expect(profile.textContent).toContain("Mika Salonen");
      expect(profile.textContent).toContain("My profile");
      expect(profile.getAttribute("aria-current")).toBe("page");
      await click('.ui-account > a[href="/admin/profile"]');
      expect(isOpen()).toBe(false);
    });

    it("signs out with its own button, and keeps the rest of the account menu", async () => {
      await openMenuAt("/admin/orders");
      const panel = find(".ui-account-panel")!;
      expect(find(`[popovertarget="${panel.id}"]`)?.getAttribute("aria-label")).toBe("More about your account");
      expect([...panel.querySelectorAll("a, button")].map((entry) => entry.textContent)).toEqual(["Change password", "View storefront", "Keyboard shortcuts", "Contact support"]);
      const signOut = [...container.querySelectorAll<HTMLElement>(".ui-account button")].filter((button) => button.textContent === "Sign out");
      expect(signOut).toHaveLength(1);
      await act(async () => signOut[0].click());
      expect(fetch).toHaveBeenCalledWith("/api/auth/better/sign-out", expect.objectContaining({ method: "POST" }));
    });

    it("points right at a module that only opens its page, and down at one with shortcuts", async () => {
      await openMenuAt("/admin");
      expect(link("/admin/reviews")!.querySelector(".ui-menu-go")).not.toBeNull();
      expect(link("/admin/orders")!.querySelector(".ui-menu-go")).toBeNull();
      expect(arrow()).not.toBeNull();
    });
  });
});

describe("header and shortcuts follow the design (#1117)", () => {
  const all = [...items, { id: "notifications", label: "Notifications", enabled: true }, { id: "manual-orders", label: "New order", enabled: true }];
  const show = async (page: { title?: string; back?: { href: string; label: string; phoneOnly?: boolean } } = {}) => {
    vi.spyOn(globalThis, "fetch").mockImplementation(async () => Response.json({ data: { triageCount: 0, unreadCount: 0 } }));
    await act(async () => root.render(createElement(AdminNavigation, { items: all, role: "STAFF", displayName: "Mika Salonen", ...page })));
    await pass(1);
  };
  /** Runs `check` with the real styles at each width. */
  async function at(widths: number[], check: (width: number, style: (selector: string) => CSSStyleDeclaration) => void) {
    const { happyDOM } = window as unknown as { happyDOM: { setViewport(size: { width: number }): void } };
    const before = window.innerWidth;
    const sheet = document.createElement("style");
    // happy-dom matches `:has(> .a .b)` also without any `.b`, so the rule for a page's own main button is left out.
    const css = readFileSync("src/app/admin/ui/admin-menu.css", "utf8");
    const own = ",\n/* A page has one main button, and its own comes before New order. */\n.ui-header-row:has(> .ui-header-actions .ui-header-new.ui-button-main) > .ui-header-new {";
    expect(css).toContain(own);
    sheet.textContent = css.replace(own, " {");
    try {
      for (const width of widths) {
        happyDOM.setViewport({ width });
        check(width, (selector) => { sheet.remove(); document.head.append(sheet); return getComputedStyle(find(selector)!); });
      }
    } finally {
      sheet.remove();
      happyDOM.setViewport({ width: before });
    }
  }

  it("shows + New on a phone, with the whole name for a screen reader", async () => {
    await show();
    expect(find(".ui-header-new")?.textContent).toBe("New order");
    const actions = find("#ui-header-actions")!;
    actions.innerHTML = '<button class="ui-button ui-button-second ui-header-new"><span>Export</span></button>';
    await at([390], (_, style) => {
      expect(style("a.ui-header-new > span").position).not.toBe("absolute");
      expect(style("a.ui-header-new > span > span").position).toBe("absolute");
      expect(style("a.ui-header-new").width).not.toBe("44px");
      // A second button, such as Export, keeps only its icon.
      expect(style("button.ui-header-new > span").position).toBe("absolute");
      expect(style("button.ui-header-new").width).toBe("44px");
    });
    await at([1280], (_, style) => expect(style("a.ui-header-new > span > span").position).not.toBe("absolute"));
  });

  it("has a way back that only a phone shows, and a computer keeps New order", async () => {
    for (const width of [390, 1280]) {
      // A new header each time: happy-dom keeps the old style of an element when only the width changed.
      await act(async () => root.render(null));
      await show({ title: "Settings", back: { href: "/admin", label: "Back to the start", phoneOnly: true } });
      expect(find(".ui-header-back")?.getAttribute("aria-label")).toBe("Back to the start");
      await at([width], (_, style) => {
        expect(style(".ui-header-back").display === "none").toBe(width === 1280);
        expect(style(".ui-header-new").display === "none").toBe(width === 390);
      });
    }
  });

  it.each([["Users", UsersPage], ["Settings", SettingsPage]])("gives %s the way back", async (title, page) => {
    expect((await page()).props).toMatchObject({ title, back: { href: "/admin", label: "Back to the start", phoneOnly: true } });
  });

  it("opens the shortcuts in the shared dialog, closes them with Escape and gives the focus back", async () => {
    await show();
    find(".ui-header-search")!.focus();
    const key = (name: string) => act(async () => { document.activeElement!.dispatchEvent(new KeyboardEvent("keydown", { key: name, bubbles: true })); });
    await key("?");
    const dialog = find("[role=dialog]")!;
    expect(dialog.classList.contains("ui-dialog")).toBe(true);
    expect(dialog.querySelector("h2")?.textContent).toBe("Keyboard shortcuts");
    expect(dialog.querySelectorAll("dt")).toHaveLength(4);
    expect(dialog.contains(document.activeElement)).toBe(true);
    await key("Escape");
    expect(find("[role=dialog]")).toBeNull();
    expect(document.activeElement).toBe(find(".ui-header-search"));
  });

  it("has none of the old shortcut styles left", () => {
    expect(readFileSync("src/app/globals.css", "utf8")).not.toMatch(/admin-shortcut-help|admin-command-backdrop/);
  });
});
