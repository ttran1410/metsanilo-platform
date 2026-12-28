// @vitest-environment happy-dom
import { act, createElement, useSyncExternalStore } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { shownText } from "./shown-text";

// Like Next, which gives new search params after every history change.
vi.mock("next/navigation", () => ({
  useSearchParams: () => new URLSearchParams(useSyncExternalStore((listener) => { window.addEventListener("test:address", listener); return () => window.removeEventListener("test:address", listener); }, () => window.location.search)),
}));

import { ReviewsWorkspace } from "@/app/admin/reviews/reviews-workspace";

const review = (id: string, name: string, more = {}) => ({ id, displayName: name, contact: null, rating: 4, originalText: `Text of ${name}`, displayText: null, source: "PUBLIC_FORM", status: "PENDING", publicationAcknowledgement: true, acknowledgementSource: null, acknowledgedAt: null, verifiedBuyer: false, verificationType: "UNVERIFIED", featured: false, featuredUntil: null, moderationReason: null, rejectionReason: null, sellerReplyText: null, sellerRepliedAt: null, orderId: null, createdAt: "2026-08-20T10:00:00.000Z", ...more });
const summary = { pending: 60, approved: 7, featured: 2, rejected: 1, all: 68 };
const answer = (data: unknown, status = 200) => new Response(JSON.stringify(status < 400 ? { data } : { code: status === 404 ? "NOT_FOUND" : "INTERNAL", message: "No", correlationId: "support-1" }), { status });

let container: HTMLDivElement;
let root: Root;
let server: (url: URL, init?: RequestInit) => Response | Promise<Response>;

beforeEach(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  vi.useFakeTimers();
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
    expect(button("Previous page").disabled).toBe(true);
    await click(button("Next page"));
    expect(window.location.search).toBe("?page=2");
    await click(button("Published7"));
    expect(window.location.search).toBe("?status=approved");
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

  it("sends a rejection with its reason, then closes the preview and loads the list again", async () => {
    window.history.replaceState(null, "", "/admin/reviews?open=r1");
    await show();
    const sent: unknown[] = [];
    server = (_url, init) => {
      if (init?.method === "PATCH") { sent.push(JSON.parse(String(init.body))); return answer(review("r1", "Aino", { status: "REJECTED" })); }
      return answer({ items: [review("r2", "Mikko")], total: 1, summary });
    };
    await click(button("Reject"));
    await click([...container.querySelectorAll<HTMLButtonElement>("[role=alertdialog] button")].find((element) => shownText(element) === "Reject")!);
    expect(sent).toEqual([{ id: "r1", status: "REJECTED", rejectionReason: "SPAM" }]);
    expect(window.location.search).toBe("");
    expect(text()).not.toContain("Text of Aino");
  });

  it("keeps the focus in the list when a decision removes the open row, also when nothing is left (#984)", async () => {
    let items = ["Aino", "Mikko", "Sari"].map((name, index) => review(`r${index + 1}`, name));
    server = async (_url, init) => {
      await new Promise((resolve) => setTimeout(resolve, 10));
      if (init?.method !== "PATCH") return answer({ items, total: items.length, summary });
      items = items.filter(({ id }) => id !== JSON.parse(String(init.body)).id);
      return answer(review("r0", "Decided"));
    };
    await show();
    await settle(10);
    const publish = async (id: string) => {
      container.querySelector<HTMLElement>(`[data-row=${id}]`)!.focus();
      await click(container.querySelector<HTMLElement>(`[data-row=${id}]`)!);
      button("Publish").focus();
      await click(button("Publish"));
      await click([...container.querySelectorAll<HTMLButtonElement>("[role=alertdialog] button")].find((element) => shownText(element) === "Publish")!);
      await settle(50);
      return document.activeElement as HTMLElement;
    };
    expect((await publish("r2")).dataset.row).toBe("r3");
    expect((await publish("r3")).dataset.row).toBe("r1");
    const title = await publish("r1");
    expect(title.textContent).toBe("Every review is decided");
    // happy-dom focuses any element; a browser needs the tabindex.
    expect(title.getAttribute("tabindex")).toBe("-1");
  });

  it("keeps the review open and says why when a change is refused", async () => {
    window.history.replaceState(null, "", "/admin/reviews?open=r1");
    await show();
    server = (_url, init) => init?.method === "PATCH" ? new Response(JSON.stringify({ message: "Somebody else changed it." }), { status: 409 }) : answer({ items: [review("r1", "Aino")], total: 1, summary });
    await click(button("Publish"));
    await click([...container.querySelectorAll<HTMLButtonElement>("[role=alertdialog] button")].find((element) => shownText(element) === "Publish")!);
    expect(preview()?.querySelector("[role=alert]")?.textContent).toContain("Somebody else changed it.");
  });

  it("does not offer to publish without a recorded agreement", async () => {
    window.history.replaceState(null, "", "/admin/reviews?open=r1");
    server = () => answer({ items: [review("r1", "Aino", { publicationAcknowledgement: false })], total: 1, summary });
    await show();
    expect(button("Publish").disabled).toBe(true);
    expect(preview()?.textContent).toContain("Cannot be published yet.");
  });

  it("shows everything but changes nothing in a view-only role", async () => {
    window.history.replaceState(null, "", "/admin/reviews?open=r1");
    await show({ canModerate: false, canFeature: false });
    expect(text()).toContain("You can look, but not change reviews.");
    expect(preview()?.textContent).toContain("Text of Aino");
    expect([...preview()!.querySelectorAll("button")].map((element) => element.getAttribute("aria-label"))).toEqual(["Close preview"]);
  });
});
