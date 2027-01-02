// @vitest-environment happy-dom
import { act, createElement, useSyncExternalStore } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { shownText } from "./shown-text";

const { push } = vi.hoisted(() => ({ push: vi.fn() }));
// Like Next, which gives new search params after every history change.
vi.mock("next/navigation", () => ({
  useSearchParams: () => new URLSearchParams(useSyncExternalStore((listener) => { window.addEventListener("test:address", listener); return () => window.removeEventListener("test:address", listener); }, () => window.location.search)),
  useRouter: () => ({ push, replace: vi.fn() }),
  usePathname: () => window.location.pathname,
}));

import { AdminNavigation } from "@/app/admin/navigation";
import { ReviewsWorkspace } from "@/app/admin/reviews/reviews-workspace";
import * as referenceData from "@/app/admin/shared/reference-data-cache";

const review = (id: string, name: string, more = {}) => ({ id, displayName: name, contact: null, rating: 4, originalText: `Text of ${name}`, source: "PUBLIC_FORM", status: "PENDING", publicationAcknowledgement: true, acknowledgementSource: null, acknowledgedAt: null, verifiedBuyer: false, verificationType: "UNVERIFIED", featured: false, featuredUntil: null, moderationReason: null, rejectionReason: null, sellerReplyText: null, sellerRepliedAt: null, orderId: null, createdAt: "2026-08-20T10:00:00.000Z", ...more });
const summary = { pending: 60, approved: 7, featured: 2, rejected: 1, all: 68 };
const answer = (data: unknown, status = 200) => new Response(JSON.stringify(status < 400 ? { data } : { code: status === 404 ? "NOT_FOUND" : "INTERNAL", message: "No", correlationId: "support-1" }), { status });

let container: HTMLDivElement;
let root: Root;
let server: (url: URL, init?: RequestInit) => Response | Promise<Response>;

beforeEach(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  vi.useFakeTimers();
  push.mockClear();
  window.history.replaceState(null, "", "/admin/reviews");
  for (const method of ["pushState", "replaceState"] as const) {
    const original = window.history[method].bind(window.history);
    vi.spyOn(window.history, method).mockImplementation((...args) => { original(...args); window.dispatchEvent(new Event("test:address")); });
  }
  server = () => answer({ items: [review("r1", "Aino"), review("r2", "Mikko")], total: 60, summary });
  vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
    const url = new URL(String(input), "http://localhost");
    return url.pathname === "/api/admin/reviews" ? server(url, init) : answer([]);
  });
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
});
afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
  vi.useRealTimers();
  vi.restoreAllMocks();
});

const settle = (ms = 0) => act(async () => { await vi.advanceTimersByTimeAsync(ms); });
const show = async (permissions = {}) => { await act(async () => root.render(createElement(ReviewsWorkspace, { canCreate: false, canModerate: true, canFeature: true, ...permissions }))); await settle(); };
const text = () => shownText(container) ?? "";
const button = (name: string) => {
  const found = [...container.querySelectorAll("button")].find((element) => (element.getAttribute("aria-label") ?? shownText(element)) === name);
  if (!found) throw new Error(`No button "${name}" in: ${text()}`);
  return found;
};
const click = async (element: HTMLElement) => { await act(async () => element.click()); await settle(); };
const preview = () => container.querySelector("aside");
const confirmPublish = () => click(container.querySelector<HTMLElement>("[role=dialog] [type=submit]")!);
async function type(value: string) {
  const input = container.querySelector<HTMLInputElement>("input[type=search]")!;
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, value);
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
}

describe("admin list, shown with Reviews (#943)", () => {
  it("turns the page in the address, and starts again at page one with another view", async () => {
    await show();
    expect(text()).toContain("1–2 of 60 reviews");
    expect(text()).toContain("Page 1 of 3");
    expect(button("Previous page").getAttribute("aria-disabled")).toBe("true");
    await click(button("Previous page"));
    expect(window.location.search).toBe("");
    await click(button("Next page"));
    expect(window.location.search).toBe("?page=2");
    await click(button("Published7"));
    expect(window.location.search).toBe("?status=approved");
  });

  it("keeps the page buttons able to hold the focus, and turns one page at a time (#989)", async () => {
    await show();
    const next = button("Next page");
    next.focus();
    let arrive: (response: Response) => void = () => {};
    server = () => new Promise((resolve) => { arrive = resolve; });
    await click(next);
    // A browser takes the focus from a disabled button, and Enter then does nothing.
    expect([next.disabled, next.getAttribute("aria-disabled")]).toEqual([false, "true"]);
    await click(next);
    expect(window.location.search).toBe("?page=2");
    server = () => answer({ items: [review("r3", "Sari")], total: 60, summary });
    arrive(await server(new URL("http://localhost")));
    await settle();
    expect(next.hasAttribute("aria-disabled")).toBe(false);
    await click(next);
    expect(window.location.search).toBe("?page=3");
    // The last page.
    expect([next.disabled, next.getAttribute("aria-disabled")]).toEqual([false, "true"]);
    await click(next);
    expect(window.location.search).toBe("?page=3");
    expect(document.activeElement).toBe(next);
  });

  it("scrolls the selected view into sight when the list opens and when Back changes it (#985)", async () => {
    // A phone 390 px wide, with views of 120 px that start at the left edge.
    vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(function (this: HTMLElement) {
      const views = this.closest(".ui-list-views");
      if (this === views) return new DOMRect(0, 0, 390, 64);
      return this.parentElement === views ? new DOMRect([...views!.children].indexOf(this) * 120 - views!.scrollLeft, 0, 120, 44) : new DOMRect();
    });
    const selected = () => { const { left, right } = container.querySelector(".ui-list-views [aria-current]")!.getBoundingClientRect(); return left >= 0 && right <= 390; };
    window.history.replaceState(null, "", "/admin/reviews?status=all");
    await show();
    expect(button("All68").getAttribute("aria-current")).toBe("true");
    expect(selected()).toBe(true);
    await act(async () => window.history.replaceState(null, "", "/admin/reviews"));
    expect(button("To decide60").getAttribute("aria-current")).toBe("true");
    expect(selected()).toBe(true);
  });

  it("searches when typing stops and drops an older answer that arrives late", async () => {
    await show();
    const waiting: Record<string, (response: Response) => void> = {};
    server = (url) => new Promise((resolve) => { waiting[url.searchParams.get("q")!] = resolve; });
    await type("Ai");
    await settle(299);
    expect(waiting).toEqual({});
    await settle(1);
    await type("Aino");
    await settle(300);
    expect(Object.keys(waiting)).toEqual(["Ai", "Aino"]);
    waiting.Aino(answer({ items: [review("r1", "Aino")], total: 1, summary }));
    await settle();
    waiting.Ai(answer({ items: [review("r3", "Aila")], total: 1, summary }));
    await settle();
    expect(window.location.search).toBe("?q=Aino");
    expect(text()).toContain("1–1 of 1 review");
    expect(text()).not.toContain("Aila");
  });

  it("names what does not match and clears search and filters together", async () => {
    window.history.replaceState(null, "", "/admin/reviews?q=Virtanen&rating=2");
    server = (url) => answer(url.searchParams.get("q") ? { items: [], total: 0, summary } : { items: [review("r1", "Aino")], total: 1, summary });
    await show();
    expect(text()).toContain("No review matches “Virtanen”");
    expect(text()).toContain("You are looking at To decide, 2 stars only.");
    await click(button("Clear filters"));
    expect(window.location.search).toBe("");
    expect(container.querySelector<HTMLInputElement>("input[type=search]")!.value).toBe("");
    expect(text()).toContain("Aino");
  });

  it("writes one result in the singular in the filter panel (#993)", async () => {
    const matchMedia = vi.spyOn(window, "matchMedia").mockImplementation((query) => ({ matches: query.includes("max-width"), media: query, addEventListener: () => {}, removeEventListener: () => {} }) as unknown as MediaQueryList);
    server = () => answer({ items: [review("r1", "Aino")], total: 1, summary });
    await show();
    await click(button("Filter"));
    expect(matchMedia).toHaveBeenCalled();
    expect(button("Show 1 review")).toBeDefined();
  });

  it("keeps the tabs working when the rows fail, and tries again", async () => {
    server = () => answer(null, 500);
    await show();
    expect(container.querySelector("[role=alert]")?.textContent).toContain("Reviews did not load");
    expect(button("Copy support ID")).toBeDefined();
    server = () => answer({ items: [review("r1", "Aino")], total: 1, summary });
    await click(button("Try again"));
    expect(text()).toContain("1–1 of 1 review");
  });

  it("goes to the last page when the page in the address is gone", async () => {
    window.history.replaceState(null, "", "/admin/reviews?page=9");
    server = (url) => answer({ items: Number(url.searchParams.get("page")) > 3 ? [] : [review("r1", "Aino")], total: 60, summary });
    await show();
    expect(window.location.search).toBe("?page=3");
    expect(text()).toContain("51–51 of 60 reviews");
  });

  it("opens the preview from the row, and Escape closes it and returns to the row", async () => {
    await show();
    const row = container.querySelector<HTMLButtonElement>("[data-row=r2]")!;
    row.focus();
    await click(row);
    expect(window.location.search).toBe("?open=r2");
    expect(preview()?.textContent).toContain("Text of Mikko");
    await act(async () => { button("Close preview").focus(); document.activeElement!.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true })); });
    await settle();
    expect(preview()).toBeNull();
    expect((document.activeElement as HTMLElement).dataset.row).toBe("r2");
  });

  /** A click with a mouse has a count, and Enter, Space and screen readers send none. */
  const press = async (id: string, detail: number) => {
    const row = container.querySelector<HTMLButtonElement>(`[data-row=${id}]`)!;
    row.focus();
    await act(async () => row.dispatchEvent(new MouseEvent("click", { bubbles: true, detail })));
    await settle();
  };
  const focused = () => document.activeElement as HTMLElement;

  it("moves the focus into the preview when a row is opened with the keyboard (#959)", async () => {
    await show();
    await press("r2", 0);
    expect(preview()!.contains(focused())).toBe(true);
    expect(focused().textContent).toBe("Mikko");
    await act(async () => { focused().dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true })); });
    await settle();
    expect(focused().dataset.row).toBe("r2");
    // Back in the list while the preview stays: another row, then the same row again.
    await press("r2", 0);
    await press("r1", 0);
    expect(focused().textContent).toBe("Aino");
    await press("r1", 0);
    expect(focused().textContent).toBe("Aino");
    expect(preview()!.contains(focused())).toBe(true);
  });

  it("leaves the focus on the row when it is opened with a mouse", async () => {
    await show();
    await press("r2", 1);
    expect(preview()).not.toBeNull();
    expect(focused().dataset.row).toBe("r2");
  });

  it("loads a linked review that is on another page, and says when it is gone", async () => {
    window.history.replaceState(null, "", "/admin/reviews?open=r9");
    const list = { items: [review("r1", "Aino")], total: 1, summary };
    server = (url) => url.searchParams.has("id") ? answer({ review: review("r9", "Sari"), season: null }) : answer(list);
    await show();
    expect(preview()?.textContent).toContain("Text of Sari");
    await act(async () => root.unmount());
    root = createRoot(container);
    server = (url) => url.searchParams.has("id") ? answer(null, 404) : answer(list);
    await show();
    expect(preview()?.textContent).toContain("This review does not exist");
  });

  it("rejects only with a reason, then opens the next review and says so in its title", async () => {
    window.history.replaceState(null, "", "/admin/reviews?open=r1");
    await show();
    const sent: unknown[] = [];
    server = (_url, init) => {
      if (init?.method === "PATCH") { sent.push(JSON.parse(String(init.body))); return answer(review("r1", "Aino", { status: "REJECTED" })); }
      return answer({ items: [review("r2", "Mikko")], total: 1, summary });
    };
    await click(button("Reject"));
    await click(button("Reject review"));
    expect(sent).toEqual([]);
    expect(container.querySelector("[role=dialog] [role=alert]")?.textContent).toBe("Choose a reason.");
    await click([...container.querySelectorAll<HTMLElement>("[role=dialog] label")].find((label) => label.textContent === "Bad language")!);
    await click(button("Reject review"));
    expect(sent).toEqual([{ id: "r1", status: "REJECTED", rejectionReason: "PROFANITY" }]);
    expect(window.location.search).toBe("?open=r2");
    expect(preview()?.textContent).toContain("Text of Mikko");
    expect(document.activeElement?.textContent).toBe("Mikko");
    expect(text()).not.toContain("Text of Aino");
  });

  it("goes down the list, then up, and ends on the title when nothing is left (#955, #984)", async () => {
    let items = ["Aino", "Mikko", "Sari"].map((name, index) => review(`r${index + 1}`, name));
    server = async (_url, init) => {
      await new Promise((resolve) => setTimeout(resolve, 10));
      if (init?.method !== "PATCH") return answer({ items, total: items.length, summary });
      items = items.filter(({ id }) => id !== JSON.parse(String(init.body)).id);
      return answer(review("r0", "Decided"));
    };
    await show();
    await settle(10);
    const publish = async () => {
      button("Publish").focus();
      await click(button("Publish"));
      await confirmPublish();
      await settle(50);
      return document.activeElement as HTMLElement;
    };
    await click(container.querySelector<HTMLElement>("[data-row=r2]")!);
    expect((await publish()).textContent).toBe("Sari");
    expect((await publish()).textContent).toBe("Aino");
    const title = await publish();
    expect(preview()).toBeNull();
    expect(title.textContent).toBe("All reviews are decided");
    // happy-dom focuses any element; a browser needs the tabindex.
    expect(title.getAttribute("tabindex")).toBe("-1");
  });

  it("keeps the preview and its focus when a change takes the review out of the view (#1015)", async () => {
    window.history.replaceState(null, "", "/admin/reviews?view=featured&open=r2");
    let featured = true;
    const mikko = () => review("r2", "Mikko", { rating: 5, status: "APPROVED", featured });
    server = async (url, init) => {
      await new Promise((resolve) => setTimeout(resolve, 10));
      if (init?.method === "PATCH") { featured = false; return answer(mikko()); }
      if (url.searchParams.has("id")) return answer({ review: mikko(), season: null });
      const items = [review("r1", "Aino", { status: "APPROVED", featured: true }), ...(featured ? [mikko()] : [])];
      return answer({ items, total: items.length, summary });
    };
    await show();
    await settle(50);
    const before = preview();
    button("Stop featuring").focus();
    await click(button("Stop featuring"));
    // The change, the list, then the review by itself.
    for (let answers = 0; answers < 3; answers += 1) await settle(50);
    expect(container.querySelector("[data-row=r2]")).toBeNull();
    expect(preview()).toBe(before);
    expect(document.activeElement).toBe(button("Feature"));
  });

  it("keeps the review open and says why when a change is refused", async () => {
    window.history.replaceState(null, "", "/admin/reviews?open=r1");
    await show();
    server = (_url, init) => init?.method === "PATCH" ? new Response(JSON.stringify({ message: "Somebody else changed it." }), { status: 409 }) : answer({ items: [review("r1", "Aino")], total: 1, summary });
    await click(button("Publish"));
    await confirmPublish();
    expect(window.location.search).toBe("?open=r1");
    expect(preview()?.querySelector("[role=alert]")?.textContent).toContain("Somebody else changed it.");
  });

  describe("text that is not saved (#982)", () => {
    const write = async (value: string) => {
      await act(async () => {
        const field = preview()!.querySelector("textarea")!;
        Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!.call(field, value);
        field.dispatchEvent(new Event("input", { bubbles: true }));
      });
    };
    const reply = async (name: string) => {
      await click(button(`More actions for ${name}`));
      await click([...document.querySelectorAll<HTMLElement>("[role=menuitem]")].find((item) => item.textContent === "Reply to the reviewer")!);
    };
    const question = () => container.querySelector("[role=alertdialog]");
    const ways: Array<[string, () => Promise<void>, string]> = [
      ["another review", () => click(container.querySelector<HTMLElement>("[data-row=r2]")!), "?page=2&open=r2"],
      ["closing the preview", () => click(button("Close preview")), "?page=2"],
      ["another view", () => click(button("Published7")), "?status=approved"],
      ["a search", async () => { await type("Mikko"); await settle(300); }, "?q=Mikko"],
      ["a filter", async () => { await act(async () => { const filter = container.querySelector<HTMLSelectElement>("[aria-label=Rating]")!; filter.value = "5"; filter.dispatchEvent(new Event("change", { bubbles: true })); }); await settle(); }, "?rating=5"],
      ["another page", () => click(button("Next page")), "?page=3"],
      ["Back", async () => { await act(async () => window.history.replaceState(null, "", "/admin/reviews?page=2")); await settle(); }, "?page=2"],
    ];
    beforeEach(async () => {
      window.history.replaceState(null, "", "/admin/reviews?page=2&open=r1");
      server = () => answer({ items: [review("r1", "Aino", { rating: 5, status: "APPROVED" }), review("r2", "Mikko")], total: 60, summary });
      await show();
      await reply("Aino");
    });

    it.each(ways)("asks before %s drops it, and keeps everything or leaves", async (_name, leave, address) => {
      await write("Better words");
      await leave();
      expect(question()?.textContent).toContain("The text you wrote is not saved.");
      expect(preview()?.querySelector("textarea")?.value).toBe("Better words");
      await click(button("Keep writing"));
      expect(question()).toBeNull();
      expect(window.location.search).toBe("?page=2&open=r1");
      expect(preview()?.querySelector("textarea")?.value).toBe("Better words");
      expect(container.querySelector<HTMLInputElement>("input[type=search]")!.value).toBe("");
      await leave();
      await click(button("Discard the text"));
      expect(question()).toBeNull();
      expect(window.location.search).toBe(address);
      expect(container.querySelector("textarea")).toBeNull();
    });

    it.each(ways)("does not ask before %s when nothing changed", async (_name, leave, address) => {
      await leave();
      expect(question()).toBeNull();
      expect(window.location.search).toBe(address);
      await act(async () => window.history.replaceState(null, "", "/admin/reviews?page=2&open=r1"));
      await settle();
      expect(container.querySelector("textarea")).toBeNull();
    });

    describe("on the way to another admin page (#1012)", () => {
      const find = (selector: string) => document.querySelector<HTMLElement>(selector)!;
      let shell: Root;
      let shellBox: HTMLDivElement;
      /** Clicks, and says whether the page may still follow the link. */
      const follow = async (selector: string, init: MouseEventInit = {}) => {
        const event = new MouseEvent("click", { bubbles: true, cancelable: true, ...init });
        let open = false;
        // Asked last; then the test itself stops the browser from leaving.
        window.addEventListener("click", (last) => { open = !last.defaultPrevented; last.preventDefault(); }, { once: true });
        await act(async () => { find(selector).dispatchEvent(event); });
        await settle();
        return open;
      };
      const openSearch = () => click(find(".ui-header-search"));
      const closePage = () => { const event = new Event("beforeunload", { cancelable: true }); window.dispatchEvent(event); return event.defaultPrevented; };
      const leaveBy: Array<[string, () => Promise<unknown>, string]> = [
        ["the menu", () => follow('.ui-menu a[href="/admin/orders"]'), "/admin/orders"],
        ["a button in the header", () => follow(".ui-header-new"), "/admin/manual-orders"],
        ["a search result", async () => { await openSearch(); await follow('.ui-search-results a[href="/admin/orders"]'); }, "/admin/orders"],
        ["Enter in the search", async () => { await openSearch(); await act(async () => { find(".ui-search input").dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true })); }); await settle(); }, "/admin/orders"],
        ["the bell", () => follow(".ui-header-bell"), "/admin/notifications"],
      ];

      beforeEach(async () => {
        const others = vi.mocked(fetch).getMockImplementation()!;
        vi.mocked(fetch).mockImplementation(async (input, init) => String(input).includes("navigation-summary") ? answer({ triageCount: 0, unreadCount: 1 }) : others(input, init));
        shellBox = document.createElement("div");
        document.body.append(shellBox);
        shell = createRoot(shellBox);
        const items = [{ id: "orders", label: "Orders", enabled: true, group: "Work" }, { id: "notifications", label: "Notifications", enabled: true }, { id: "manual-orders", label: "New order", enabled: true }];
        await act(async () => shell.render(createElement(AdminNavigation, { role: "STAFF", displayName: "Mika", items })));
        await settle(1);
      });
      afterEach(async () => { await act(async () => shell.unmount()); shellBox.remove(); });

      it.each(leaveBy)("asks before %s drops it, and keeps everything or goes on", async (_name, leave, href) => {
        await write("Better words");
        await leave();
        expect(question()?.textContent).toContain("The text you wrote is not saved.");
        // Nothing covers the question, and it has the focus.
        expect(question()!.contains(document.activeElement)).toBe(true);
        expect(find(".ui-search-backdrop")).toBeNull();
        expect(push).not.toHaveBeenCalled();
        await click(button("Keep writing"));
        expect(question()).toBeNull();
        expect(push).not.toHaveBeenCalled();
        expect(preview()?.querySelector("textarea")?.value).toBe("Better words");
        await leave();
        await click(button("Discard the text"));
        expect(push.mock.calls).toEqual([[href]]);
        expect(question()).toBeNull();
        expect(closePage()).toBe(false);
      });

      it("does not ask when nothing changed, or after saving", async () => {
        expect(await follow(".ui-header-new")).toBe(true);
        expect(closePage()).toBe(false);
        await write("Better words");
        await click(button("Save"));
        expect(await follow(".ui-header-new")).toBe(true);
        expect(question()).toBeNull();
        expect(closePage()).toBe(false);
      });

      it("does not ask when the link opens somewhere else, because this page stays", async () => {
        await write("Better words");
        expect(await follow(".ui-header-new", { metaKey: true })).toBe(true);
        expect(await follow('a[href^="mailto:"]')).toBe(true);
        expect(question()).toBeNull();
      });

      it("lets the browser ask before the tab closes or loads again", async () => {
        await write("Better words");
        expect(closePage()).toBe(true);
        await click(button("Cancel"));
        expect(closePage()).toBe(false);
      });

      it("forgets where the person was going when the text gets saved in the meantime", async () => {
        await write("Better words");
        let finish: (response: Response) => void = () => {};
        const list = server;
        server = (url, init) => init?.method === "PATCH" ? new Promise((resolve) => { finish = resolve; }) : list(url, init);
        await click(button("Save"));
        await follow(".ui-header-new");
        expect(question()).not.toBeNull();
        await act(async () => finish(answer(review("r1", "Aino"))));
        await settle();
        expect(question()).toBeNull();
        await reply("Aino");
        await write("Other words");
        expect(question()).toBeNull();
      });
    });

    it("leaves without asking when the review itself is deleted", async () => {
      await write("Better words");
      server = (url, init) => init?.method === "DELETE" ? answer(review("r1", "Aino")) : url.searchParams.has("id") ? answer(null, 404) : answer({ items: [review("r2", "Mikko")], total: 60, summary });
      await click(button("More actions for Aino"));
      await click([...document.querySelectorAll<HTMLElement>("[role=menuitem]")].find((item) => item.textContent === "Delete for good")!);
      await click([...question()!.querySelectorAll("button")].find((element) => shownText(element) === "Delete for good")!);
      expect(question()).toBeNull();
      expect(preview()).toBeNull();
      expect(window.location.search).toBe("?page=2");
    });

    it("keeps text written on another review when a slow save of the first one ends", async () => {
      await write("Better words");
      let finish: (response: Response) => void = () => {};
      const list = server;
      server = (url, init) => init?.method === "PATCH" ? new Promise((resolve) => { finish = resolve; }) : list(url, init);
      await click(button("Save"));
      await click(container.querySelector<HTMLElement>("[data-row=r2]")!);
      await click(button("Discard the text"));
      await reply("Mikko");
      await write("Words for Mikko");
      await act(async () => finish(answer(review("r1", "Aino"))));
      await settle();
      expect(preview()?.querySelector("textarea")?.value).toBe("Words for Mikko");
    });

    it("stays on the review when its page of the list is gone", async () => {
      await write("Better words");
      server = (url, init) => init?.method === "PATCH" ? answer(review("r1", "Aino"))
        : url.searchParams.has("id") ? answer({ review: review("r1", "Aino"), season: null })
          : answer({ items: url.searchParams.get("page") === "1" ? [review("r2", "Mikko")] : [], total: 1, summary });
      await click(button("Feature"));
      await settle();
      expect(question()).toBeNull();
      expect(window.location.search).toBe("?open=r1");
      expect(text()).toContain("1–1 of 1 review");
      expect(preview()?.querySelector("textarea")?.value).toBe("Better words");
      await click(container.querySelector<HTMLElement>("[data-row=r2]")!);
      expect(question()).not.toBeNull();
      await click(button("Keep writing"));
      expect(window.location.search).toBe("?open=r1");
      expect(preview()?.querySelector("textarea")?.value).toBe("Better words");
    });

    it("turns Publish and Reject off, and says why, until the text is saved or cancelled", async () => {
      const decisions = () => [button("Publish").disabled, button("Reject").disabled];
      const reason = "Save or cancel your text first.";
      await click(container.querySelector<HTMLElement>("[data-row=r2]")!);
      await reply("Mikko");
      expect(decisions()).toEqual([false, false]);
      await write("Better words");
      expect(decisions()).toEqual([true, true]);
      expect(preview()?.textContent).toContain(reason);
      await click(button("Cancel"));
      expect(decisions()).toEqual([false, false]);
      expect(preview()?.textContent).not.toContain(reason);
      await reply("Mikko");
      await write("Better words");
      await click(button("Save"));
      expect(decisions()).toEqual([false, false]);
    });

    it("does not offer the reply while one is being written, because it would take its place", async () => {
      await click(button("More actions for Aino"));
      const actions = [...document.querySelectorAll("[role=menuitem]")].map((item) => item.textContent);
      expect(actions).toContain("Edit review");
      expect(actions).not.toContain("Reply to the reviewer");
    });
  });

  it("does not offer to publish without a recorded agreement", async () => {
    window.history.replaceState(null, "", "/admin/reviews?open=r1");
    server = () => answer({ items: [review("r1", "Aino", { publicationAcknowledgement: false })], total: 1, summary });
    await show();
    expect(button("Publish").disabled).toBe(true);
    expect(preview()?.textContent).toContain("Cannot be published yet.");
  });

  it.each([["SMS", "Text message"], ["MARKET_STALL", "Market stall in Pori"], ["OLD_FAIR", "Old fair"], [null, "Added by staff"]])("names the source %s in words (#986)", async (acknowledgementSource, name) => {
    window.history.replaceState(null, "", "/admin/reviews?open=r1");
    const sources = [{ key: "SMS", labelEn: "Text message" }, { key: "MARKET_STALL", labelEn: "Market stall in Pori" }];
    vi.spyOn(referenceData, "getAdminOrderSources").mockResolvedValue(sources as never);
    server = () => answer({ items: [review("r1", "Aino", { source: "WHATSAPP", acknowledgementSource })], total: 1, summary });
    await show();
    expect([...preview()!.querySelectorAll("dl > div")].map((fact) => fact.textContent)).toContain(`Came through${name}`);
  });

  it("shows everything but changes nothing in a view-only role", async () => {
    window.history.replaceState(null, "", "/admin/reviews?open=r1");
    await show({ canModerate: false, canFeature: false });
    expect(text()).toContain("You can look, but not change reviews.");
    expect(preview()?.textContent).toContain("Text of Aino");
    expect([...preview()!.querySelectorAll("button")].map((element) => element.getAttribute("aria-label"))).toEqual(["Close preview"]);
  });
});
