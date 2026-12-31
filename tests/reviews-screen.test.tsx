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
import { setShopLocation } from "@/app/admin/shared/shop-location";
import { AdminToastRegion } from "@/app/admin/ui/admin-messages";
import { PORI } from "./shop-location-setup";

const base: Review = {
  id: "r1", displayName: "Aino K.", reviewerName: "Aino K.", isAnonymous: false, contact: null, rating: 5, originalText: "Good berries", displayText: null, source: "MANUAL_IMPORT",
  acknowledgementSource: "WHATSAPP", verifiedBuyer: false, orderId: null, status: "PENDING", publicationAcknowledgement: true, featured: false, rejectionReason: null,
  sellerReplyText: null, sellerRepliedAt: null, createdAt: "2026-08-01T10:00:00.000Z", updatedAt: "2026-08-01T10:00:00.000Z",
};
/** Every change names the copy it is made on (#1112). */
const copy = { expectedUpdatedAt: base.updatedAt };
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
  vi.useFakeTimers({ now: new Date("2026-12-20T10:00:00Z") });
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
    if (init?.method) sent.push(init.body ? JSON.parse(String(init.body)) : Object.fromEntries(new URL(String(input), "http://localhost").searchParams));
    return server(new URL(String(input), "http://localhost"), init);
  });
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
});
afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
  setShopLocation(PORI);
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

  it("keeps the order's own day in a time zone behind UTC (#1157)", async () => {
    setShopLocation({ ...PORI, timezone: "America/Los_Angeles" });
    await show({ ...base, createdAt: "2026-12-14T03:00:00.000Z", orderId: order.id, order, verifiedBuyer: true });
    expect(facts()).toContain("BoughtBlueberry 5 L, 14 Dec");
    expect(text()).toContain("13 Dec");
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
    expect(sent).toEqual([{ ...copy, id: "r1", featured: true }]);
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
    expect(sent).toEqual([{ ...copy, id: "r1", rating: 5, acknowledgementSource: "WHATSAPP", orderId: "", verifiedBuyer: true, displayName: "Aino K." }]);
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
    expect(sent).toEqual([{ ...copy, id: "r1", action: "publication_identity", isAnonymous: true, reviewerName: "Aino K.", consentSource: "OLD_FAIR", consentNote: "Asked for it" }]);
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
    expect(asked().at(-1)!.searchParams.get("q")).toBe("040 555 0101");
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
    expect(text()).toContain("Fast+358 40 555 0101");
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
      { ...copy, id: "r1", action: "link_identity", orderId: "order-1", verifiedBuyer: true },
      { ...copy, id: "r1", action: "link_identity", customerId: "c-Aino Laine", verifiedBuyer: true },
    ]);
  });
});

describe("somebody else changed the review meanwhile (#1112)", () => {
  const LATER = "2026-08-01T11:00:00.000Z";
  const said = "Maija changed the decision (1 Aug, 14.00).";
  /** The server's review. Every change is refused until it is made on this copy. */
  let now: Review;
  let changedFields: string[];
  const show = async (first: Review, view = "all") => {
    now = first;
    changedFields = ["status", "rejectionReason"];
    window.history.replaceState(null, "", `/admin/reviews?status=${view}&open=r1`);
    server = (url, init) => {
      if (url.pathname !== "/api/admin/reviews") return answer([]);
      if (init?.method) return sent.at(-1)!.expectedUpdatedAt === now.updatedAt ? answer(now) : Response.json({ code: "STALE_VERSION", message: "Changed", detail: { changedFields, updatedBy: "Maija", updatedAt: LATER } }, { status: 409 });
      if (url.searchParams.has("id")) return answer({ review: now, season: null, order: null });
      const here = view === "all" || now.status === "PENDING";
      return answer({ items: here ? [now] : [], total: here ? 1 : 0 });
    };
    await render(createElement(ReviewsWorkspace, { canCreate: false, canModerate: true, canFeature: true, canLinkIdentity: true }));
  };
  const colleague = (change: Partial<Review>) => { now = { ...now, ...change, updatedAt: LATER }; };
  const more = async (item: string) => { await click(button("More actions for Aino K.")); await click([...document.querySelectorAll("[role=menuitem]")].find((element) => shownText(element) === item)); };
  const versions = () => sent.map(({ expectedUpdatedAt }) => expectedUpdatedAt);
  const area = () => container.querySelector<HTMLTextAreaElement>("aside textarea")!;

  it.each(["all", "pending"])("does not publish, says who rejected it, and shows the rejection in the view %s", async (view) => {
    await show(base, view);
    await click(button("Publish"));
    colleague({ status: "REJECTED", rejectionReason: "SPAM" });
    await submit();
    expect(container.querySelector("[role=dialog]")).toBeNull();
    expect(text()).toContain(said);
    expect(facts()).toContain("Rejected becauseSpam");
    await click(button("Publish"));
    await submit();
    expect(versions()).toEqual([base.updatedAt, LATER]);
  });

  it("loads the list and the review again after any refusal, also of a deletion", async () => {
    await show(base);
    await more("Delete for good");
    colleague({ status: "REJECTED", rejectionReason: "SPAM" });
    await click(button("Delete for good"));
    expect(sent).toEqual([{ ...copy, id: "r1" }]);
    expect(text()).toContain(said);
    expect(facts()).toContain("Rejected becauseSpam");
    const usual = server;
    server = (url, init) => init?.method ? answer(null, 500) : usual(url, init);
    now = { ...now, rejectionReason: "COMPETITOR" };
    await click(button("Publish"));
    await submit();
    expect(facts()).toContain("Rejected becauseFrom a competitor");
  });

  it("decides on what the popup showed, not on what loaded behind it", async () => {
    await show(base);
    // The list of the last change is still on its way when the next popup opens.
    await click(button("Reject"));
    const usual = server;
    let arrive = () => {};
    server = (url, init) => init?.method || url.pathname !== "/api/admin/reviews" ? usual(url, init) : new Promise((resolve) => { arrive = () => resolve(usual(url)); });
    await click(container.querySelector("[role=dialog] input[type=radio]"));
    colleague({ displayText: "Other words" });
    changedFields = ["displayText"];
    await submit();
    await click(button("Publish"));
    await act(async () => arrive());
    await settle();
    expect(container.querySelector("aside .ui-review-text")?.textContent).toBe("Other words");
    expect(container.querySelector("[role=dialog] blockquote p")?.textContent).toBe("Good berries");
    await submit();
    expect(versions()).toEqual([base.updatedAt, base.updatedAt]);
    expect(text()).toContain("Maija changed the published text");
  });

  it("keeps the text being written, shows the other one, and saves over it only on the second try", async () => {
    await show(base);
    await click(button("Edit the published text"));
    await type(area(), "My words");
    colleague({ displayText: "Her words" });
    changedFields = ["displayText"];
    await click(button("Save"));
    expect(text()).toContain("Maija changed the published text (1 Aug, 14.00). Your text is kept.");
    expect(area().value).toBe("My words");
    expect(container.querySelector("aside .ui-review-text")?.textContent).toBe("Her words");
    await click(button("Save"));
    expect(sent).toEqual([{ ...copy, id: "r1", displayText: "My words" }, { id: "r1", displayText: "My words", expectedUpdatedAt: LATER }]);
    expect(area()).toBeNull();
  });

  it("shows the colleague's reply beside the one being written", async () => {
    await show({ ...base, status: "APPROVED" });
    await more("Reply to the reviewer");
    await type(area(), "My reply");
    colleague({ sellerReplyText: "Her reply", sellerRepliedAt: LATER });
    changedFields = ["sellerReplyText"];
    await click(button("Save"));
    expect(text()).toContain("Maija changed the shop's reply (1 Aug, 14.00). Your text is kept.");
    expect(container.querySelector("aside")!.textContent).toContain("Her reply");
    expect(area().value).toBe("My reply");
  });

  it("does not take a newer copy as read when another text loads while writing", async () => {
    await show({ ...base, status: "APPROVED" });
    await click(button("Edit the published text"));
    colleague({ displayText: "Her words" });
    changedFields = ["displayText"];
    // Featuring is refused and loads the new text, which the person has not read in the form.
    await click(button("Feature"));
    await type(area(), "My words");
    await click(button("Save"));
    expect(versions()).toEqual([base.updatedAt, base.updatedAt]);
  });

  it("keeps what was typed in the details, and takes in what the colleague changed", async () => {
    await show(base);
    await more("Edit review");
    await type(field("Reviewer"), "Aino Korhonen");
    await type(field("Note about"), "Asked by phone");
    colleague({ rating: 2 });
    changedFields = ["rating"];
    await submit();
    expect(text()).toContain("Maija changed the rating (1 Aug, 14.00).");
    expect([field("Reviewer").value, field("Rating").value, field("Note about").value]).toEqual(["Aino Korhonen", "2", "Asked by phone"]);
    await submit();
    expect(sent.at(-1)).toMatchObject({ rating: 2, reviewerName: "Aino Korhonen", expectedUpdatedAt: LATER });
    expect(container.querySelector("[role=dialog]")).toBeNull();
  });

  it("still hides the name when a colleague did it first", async () => {
    await show(base);
    await more("Make anonymous");
    await type(field("Why"), "Asked for it");
    colleague({ isAnonymous: true });
    changedFields = ["isAnonymous"];
    await submit();
    expect(text()).toContain("Maija changed the name");
    await submit();
    expect(sent.at(-1)).toMatchObject({ isAnonymous: true, consentNote: "Asked for it", expectedUpdatedAt: LATER });
  });

  it("says that somebody else linked the review, before it links it again", async () => {
    await show(base);
    const usual = server;
    server = (url, init) => url.pathname.endsWith("/orders") ? answer({ items: [{ ...order, customerName: "Aino", mobile: null, email: null }] }) : url.pathname.endsWith("/customers") ? answer({ items: [] }) : usual(url, init);
    await more("Link to a buyer");
    await settle(300);
    colleague({ orderId: "order-9" });
    changedFields = ["orderId", "customerId", "verifiedBuyer"];
    await click(button("Link R-1"));
    expect(text()).toContain("Maija changed the buyer (1 Aug, 14.00). It is linked to a buyer now.");
    await click(button("Link R-1"));
    expect(versions()).toEqual([base.updatedAt, LATER]);
  });

  it("says that somebody else changed it when nobody is known", async () => {
    await show(base);
    await click(button("Publish"));
    server = (url, init) => init?.method ? Response.json({ code: "STALE_VERSION", message: "Changed", detail: { changedFields: [], updatedBy: null, updatedAt: null } }, { status: 409 }) : answer({ items: [base], total: 1 });
    await submit();
    expect(text()).toContain("Somebody else changed this review.");
  });

  it.each<[string, Partial<Review>]>([["to decide", {}], ["published", { status: "APPROVED" }]])("has one main button and a quiet Cancel while the text of a review %s is edited", async (_name, state) => {
    await show({ ...base, ...state });
    await click(button("Edit the published text"));
    await type(area(), "My words");
    expect([...container.querySelectorAll("aside .ui-button-main")].map((element) => shownText(element))).toEqual(["Save"]);
    expect(button("Cancel")!.className).toContain("ui-button-quiet");
    await click(button("Cancel"));
    expect([...container.querySelectorAll("aside .ui-button-main")]).toHaveLength(1);
  });

  it.each<[Review["status"], boolean]>([["PENDING", true], ["APPROVED", true], ["REJECTED", false], ["HIDDEN", false]])("advises to reject instead of deleting a review that is %s: %s", async (status, reject) => {
    await show({ ...base, status });
    await more("Delete for good");
    const advice = container.querySelector("[role=alertdialog]")!.textContent!;
    expect(advice.includes("Reject it instead")).toBe(reject);
    expect(advice.includes("leave it as it is")).toBe(!reject);
  });
});
