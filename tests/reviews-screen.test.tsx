// @vitest-environment happy-dom
import { act, createElement, useSyncExternalStore, type ReactElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { shownText } from "./shown-text";

vi.mock("next/navigation", () => ({
  useSearchParams: () => new URLSearchParams(useSyncExternalStore((listener) => { window.addEventListener("test:address", listener); return () => window.removeEventListener("test:address", listener); }, () => window.location.search)),
  useRouter: () => ({ push: vi.fn(), replace: vi.fn() }),
  usePathname: () => window.location.pathname,
}));

import { AddReviewDialog, EditReviewDialog, LinkBuyerDialog, PublicNameDialog } from "@/app/admin/reviews/review-dialogs";
import type { Review } from "@/app/admin/reviews/review-preview";
import { ReviewsWorkspace } from "@/app/admin/reviews/reviews-workspace";
import { AdminToastRegion } from "@/app/admin/ui/admin-messages";

const base: Review = {
  id: "r1", displayName: "Aino K.", reviewerName: "Aino K.", isAnonymous: false, contact: null, rating: 5, originalText: "Good berries", displayText: null, source: "MANUAL_IMPORT",
  acknowledgementSource: "WHATSAPP", verifiedBuyer: false, orderId: null, status: "PENDING", publicationAcknowledgement: true, featured: false, rejectionReason: null,
  sellerReplyText: null, sellerRepliedAt: null, createdAt: "2026-08-01T10:00:00.000Z",
};
const order = { id: "order-1", publicReference: "R-1", fulfillmentDate: "2026-12-14", productNameEn: "Blueberry", volumeMl: 5000 };
const sources = [{ key: "WHATSAPP", labelEn: "WhatsApp" }, { key: "PHONE", labelEn: "Phone call" }];
const answer = (data: unknown, status = 200) => new Response(JSON.stringify(status < 400 ? { data } : { code: "INTERNAL", message: "No" }), { status });

let container: HTMLDivElement;
let root: Root;
let server: (url: URL, init?: RequestInit) => Response | Promise<Response>;
let sent: Array<Record<string, unknown>>;
let phone: boolean;

beforeEach(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  vi.useFakeTimers();
  phone = false;
  sent = [];
  Object.assign(HTMLElement.prototype, { showPopover() {}, hidePopover() {} });
  vi.spyOn(window, "matchMedia").mockImplementation(() => ({ matches: phone, addEventListener() {}, removeEventListener() {} }) as unknown as MediaQueryList);
  window.history.replaceState(null, "", "/admin/reviews");
  for (const method of ["pushState", "replaceState"] as const) {
    const original = window.history[method].bind(window.history);
    vi.spyOn(window.history, method).mockImplementation((...args) => { original(...args); window.dispatchEvent(new Event("test:address")); });
  }
  server = () => answer(base);
  vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
    if (init?.method) sent.push(JSON.parse(String(init.body)));
    return server(new URL(String(input), "http://localhost"), init);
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
const render = async (element: ReactElement) => { await act(async () => root.render(element)); await settle(); };
const text = () => shownText(container) ?? "";
const click = async (element: Element | null | undefined) => { await act(async () => (element as HTMLElement).click()); await settle(); };
const button = (name: string) => [...container.querySelectorAll("button")].find((element) => (element.getAttribute("aria-label") ?? shownText(element)) === name);
const submit = () => click(container.querySelector("[role=dialog] [type=submit]"));
const field = (label: string) => {
  const found = [...container.querySelectorAll("label")].find((element) => element.textContent!.startsWith(label));
  return (found?.htmlFor ? document.getElementById(found.htmlFor) : found?.querySelector("input")) as HTMLInputElement;
};
async function type(input: HTMLElement, value: string) {
  await act(async () => {
    Object.getOwnPropertyDescriptor(Object.getPrototypeOf(input), "value")!.set!.call(input, value);
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
}
const facts = () => [...container.querySelectorAll("aside dl > div")].map((fact) => fact.textContent);

describe("the preview of a review (#955)", () => {
  const show = async (review: Review, permissions = {}) => {
    window.history.replaceState(null, "", "/admin/reviews?status=all&open=r1");
    server = (url) => url.pathname === "/api/admin/reviews" ? answer({ items: [review], total: 1 }) : answer([]);
    await render(createElement("div", null, createElement(ReviewsWorkspace, { canCreate: false, canModerate: true, canFeature: true, ...permissions }), createElement(AdminToastRegion)));
  };

  it("shows what was bought, with a link to the order", async () => {
    await show({ ...base, orderId: order.id, order, verifiedBuyer: true });
    expect(facts()).toContain("BoughtBlueberry 5 L, 14 Dec");
    expect(container.querySelector("aside dl a")?.getAttribute("href")).toBe("/admin/orders/order-1");
  });

  it("names no purchase for people who may not read orders", async () => {
    await show({ ...base, orderId: order.id, order: null, verifiedBuyer: true });
    expect(facts()).toContain("BuyerVerified buyer");
    expect(text()).not.toContain("Bought");
  });

  it("says why a review was rejected", async () => {
    await show({ ...base, status: "REJECTED", rejectionReason: "COMPETITOR" });
    expect(facts()).toContain("Rejected becauseFrom a competitor");
  });

  it("features a review without an end date (#750)", async () => {
    await show({ ...base, status: "APPROVED" });
    await click(button("Feature"));
    expect(sent).toEqual([{ id: "r1", featured: true }]);
  });

  it("goes back to the list after a decision on a phone", async () => {
    phone = true;
    await show(base);
    server = (url, init) => init?.method ? answer({ ...base, status: "APPROVED" }) : url.pathname === "/api/admin/reviews" ? answer({ items: [{ ...base, id: "r2", displayName: "Mikko", reviewerName: null }], total: 1 }) : answer([]);
    await click(button("Publish"));
    expect(container.querySelector("[role=dialog] blockquote")?.textContent).toBe("Good berriesAino K., public review, 5 of 5 stars");
    await submit();
    expect(container.querySelector("aside")).toBeNull();
    expect(window.location.search).toBe("?status=all");
    expect(text()).toContain("Review is on the shop page");
  });
});

describe("editing a review", () => {
  const edit = (review: Review) => render(createElement(EditReviewDialog, { review, sources, onClose: () => {}, onSaved: () => {} }));
  const needsOrder = "A verified buyer needs an order.";

  it.each([
    ["a matched customer", { verifiedBuyer: true, customerId: "c1" }],
    ["no link at all, from before the rule", { verifiedBuyer: true, customerId: null }],
  ])("keeps a buyer verified by %s without asking for an order", async (_name, state) => {
    await edit({ ...base, ...state });
    await submit();
    expect(sent).toEqual([{ id: "r1", rating: 5, acknowledgementSource: "WHATSAPP", orderId: "", verifiedBuyer: true, displayName: "Aino K." }]);
  });

  it("asks for an order to verify a buyer who has no link", async () => {
    await edit(base);
    await click(field("Verified buyer"));
    await submit();
    expect(sent).toEqual([]);
    expect(text()).toContain(needsOrder);
    await settle(1);
    expect(document.activeElement).toBe(field("Order number"));
  });

  it("asks for an order again when the only proof is taken away, but not when the customer stays", async () => {
    await edit({ ...base, verifiedBuyer: true, orderId: order.id, order });
    expect(field("Order number").value).toBe("R-1");
    await type(field("Order number"), "");
    await submit();
    expect(sent).toEqual([]);
    expect(text()).toContain(needsOrder);
    await act(async () => root.render(null));
    await edit({ ...base, verifiedBuyer: true, orderId: order.id, order, customerId: "c1" });
    await type(field("Order number"), "");
    await submit();
    expect(sent).toMatchObject([{ orderId: "", verifiedBuyer: true }]);
  });

  it("records the agreement with a new name, and keeps what was typed when the server refuses", async () => {
    await edit(base);
    await type(field("Reviewer"), "Aino Korhonen");
    expect(text()).toContain("The review goes back to To decide.");
    await submit();
    expect(text()).toContain("Write how the reviewer agreed.");
    server = () => answer(null, 500);
    await type(field("Note about"), "Asked by phone");
    await submit();
    expect(sent).toMatchObject([{ action: "publication_identity", isAnonymous: false, reviewerName: "Aino Korhonen", consentSource: "WHATSAPP", consentNote: "Asked by phone" }]);
    expect(text()).toContain("Not saved.");
    expect(field("Reviewer").value).toBe("Aino Korhonen");
  });
});

describe("other forms", () => {
  it("adds a review only when it is complete", async () => {
    await render(createElement(AddReviewDialog, { sources, onClose: () => {}, onSaved: () => {} }));
    await submit();
    expect(sent).toEqual([]);
    expect(container.querySelectorAll("[aria-invalid=true]")).toHaveLength(4);
    await type(field("Reviewer"), " Maija ");
    await type(field("What the reviewer wrote"), "Lovely fresh berries");
    await type(field("Order number"), "R-1");
    await type(field("Note about"), "Said yes on WhatsApp");
    await submit();
    expect(sent).toEqual([{ displayName: "Maija", reviewerName: "Maija", isAnonymous: false, rating: 5, originalText: "Lovely fresh berries", orderId: "R-1", verifiedBuyer: true, acknowledgementSource: "WHATSAPP", publicationConsentNote: "Said yes on WhatsApp" }]);
  });

  it("offers the review's own source when the shop no longer has it", async () => {
    await render(createElement(PublicNameDialog, { review: { ...base, acknowledgementSource: "OLD_FAIR" }, sources, onClose: () => {}, onSaved: () => {} }));
    expect(field("Asked through").value).toBe("OLD_FAIR");
    await type(field("Why"), "Asked for it");
    await submit();
    expect(sent).toEqual([{ id: "r1", action: "publication_identity", isAnonymous: true, reviewerName: "Aino K.", consentSource: "OLD_FAIR", consentNote: "Asked for it" }]);
  });
});

describe("linking a review to a buyer (#808)", () => {
  const customer = (name: string) => ({ id: `c-${name}`, name, mobile: "+358405550101", email: null });
  const asked = () => vi.mocked(fetch).mock.calls.map(([input]) => new URL(String(input), "http://localhost"));
  const show = (review: Review = base) => render(createElement(LinkBuyerDialog, { review, onClose: () => {}, onLinked: () => {} }));
  const search = (value: string) => type(container.querySelector<HTMLInputElement>("input[type=search]")!, value);

  it("asks the server for a few matches of exactly what was typed", async () => {
    server = () => answer({ items: [] });
    await show({ ...base, contact: "Äijälä & Co +1" });
    await settle(300);
    expect(asked().map((url) => [url.pathname, Object.fromEntries(url.searchParams)])).toEqual([
      ["/api/admin/orders", { q: "Äijälä & Co +1", page: "1", pageSize: "5" }],
      ["/api/admin/customers", { q: "Äijälä & Co +1", limit: "5" }],
    ]);
    await search("040 555 0101");
    await settle(300);
    expect(asked().at(-1)!.searchParams.get("q")).toBe("+358405550101");
    expect(text()).toContain("No order matches.");
  });

  it("never shows a late answer to an earlier search", async () => {
    server = async (url) => {
      const q = url.searchParams.get("q")!;
      await new Promise((resolve) => setTimeout(resolve, q === "Slow" ? 5000 : 10));
      return answer({ items: url.pathname.endsWith("customers") ? [customer(q)] : [] });
    };
    await show();
    await search("Slow");
    await settle(300);
    await search("Fast");
    await settle(400);
    expect(text()).toContain("Fast");
    await settle(6000);
    expect(text()).toContain("Fast");
    expect(text()).not.toContain("Slow");
  });

  it.each([["orders", "Orders"], ["customers", "Customers"]])("says when %s could not be searched, instead of no match", async (path, name) => {
    let status = 403;
    server = (url) => url.pathname.endsWith(path) ? answer({ items: [] }, status) : answer({ items: [] });
    await show();
    await settle(300);
    expect(text()).toContain(`${name} could not be searched.`);
    expect(text().match(/No (order|customer) matches\./g)).toHaveLength(1);
    status = 200;
    await click(button("Try again"));
    await settle(300);
    expect(text()).not.toContain("could not be searched");
  });

  it("links the chosen order or customer, and says why when it is refused", async () => {
    server = (url, init) => init?.method ? answer(null, 500) : answer({ items: url.pathname.endsWith("orders") ? [{ ...order, customerName: "Aino", mobile: null, email: null }] : [customer("Aino Laine"), { ...customer("Erased"), mobile: "ANONYMIZED-1" }] });
    await show();
    await settle(300);
    expect(text()).not.toContain("Erased");
    await click(button("Link R-1"));
    expect(text()).toContain("Not linked.");
    server = () => answer(base);
    await click(button("Link Aino Laine"));
    expect(sent).toEqual([
      { id: "r1", action: "link_identity", orderId: "order-1", verifiedBuyer: true },
      { id: "r1", action: "link_identity", customerId: "c-Aino Laine", verifiedBuyer: true },
    ]);
  });
});
