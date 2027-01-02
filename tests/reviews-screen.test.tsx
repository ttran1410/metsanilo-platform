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
  id: "r1", displayName: "Aino K.", reviewerName: "Aino K.", isAnonymous: false, contact: null, rating: 5, originalText: "Good berries", source: "MANUAL_IMPORT",
  acknowledgementSource: "WHATSAPP", verifiedBuyer: false, orderId: null, status: "PENDING", publicationAcknowledgement: true, featured: false, rejectionReason: null,
  sellerReplyText: null, sellerRepliedAt: null, createdAt: "2026-08-01T10:00:00.000Z", updatedAt: "2026-08-01T10:00:00.000Z",
};
/** Every change names the copy it is made on (#1112). */
const copy = { expectedUpdatedAt: base.updatedAt };
const order = { id: "order-1", publicReference: "R-1", fulfillmentDate: "2026-12-14", productNameEn: "Blueberry", volumeMl: 5000 };
const found: NonNullable<Review["match"]> = { kind: "FOUND", by: "PHONE", orderId: order.id, order: { ...order, customerName: "Aino Korhonen" }, choices: 1, reviewId: null, customers: [] };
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

  it("shows the order that the contact finds, and publishes with it", async () => {
    await show({ ...base, contact: "+358405550101", match: found }, { canLinkIdentity: true });
    expect(facts()).toEqual(expect.arrayContaining(["BoughtBlueberry 5 L, 14 Dec", "Found byThe phone number"]));
    expect(facts()).not.toContain("BuyerNot matched");
    expect(button("Choose another order")).toBeUndefined();
    await click(button("Publish"));
    expect(container.querySelector("[role=dialog] footer")?.textContent).toBe("Aino K., verified buyer, 5 of 5 stars");
    expect(field("Show as a verified buyer").checked).toBe(true);
    await submit();
    expect(sent).toEqual([{ ...copy, id: "r1", status: "APPROVED", foundOrderId: "order-1" }]);
  });

  it.each([["@marja.tili", "@mar ••• tili"], ["aino@example.fi", "ai•••@example.fi"], ["+358405550101", "+358 ••• 0101"]])("hides the middle of the contact %s", async (contact, shown) => {
    await show({ ...base, contact });
    expect(facts()).toContain(`Contact${shown}`);
  });

  it("publishes without the words when staff take the tick away", async () => {
    await show({ ...base, match: found });
    await click(button("Publish"));
    await click(field("Show as a verified buyer"));
    expect(container.querySelector("[role=dialog] footer")?.textContent).toBe("Aino K., public review, 5 of 5 stars");
    await submit();
    expect(sent).toEqual([{ ...copy, id: "r1", status: "APPROVED", foundOrderId: "order-1", verifiedBuyer: false }]);
  });

  it("says that the newest of several orders was chosen, and lets staff choose another", async () => {
    await show({ ...base, match: { ...found, choices: 3 } }, { canLinkIdentity: true });
    expect(text()).toContain("This phone number has 3 orders without a review. The newest was chosen.");
    await click(button("Choose another order"));
    expect(container.querySelector("[role=dialog] h2")?.textContent).toBe("Link to a buyer");
  });

  it("connects an older order only when staff say so", async () => {
    await show({ ...base, match: { ...found, kind: "OLDER", choices: 0 } }, { canLinkIdentity: true });
    expect(text()).toContain("This phone number has an older order. Aino Korhonen bought Blueberry 5 L, 14 Dec. It is more than 3 months ago, so you decide.");
    expect(facts()).toContain("BuyerNot matched");
    await click(button("Connect this order"));
    await click(button("Publish"));
    expect(container.querySelector("[role=dialog]")!.textContent).toContain("An older order was found.");
    await submit();
    expect(sent).toEqual([{ ...copy, id: "r1", action: "link_identity", orderId: "order-1", verifiedBuyer: true }, { ...copy, id: "r1", status: "APPROVED", foundOrderId: null }]);
  });

  it.each<[string, Partial<typeof found>, string, string | undefined]>([
    ["two customers", { kind: "SEVERAL_CUSTOMERS", by: "FACEBOOK", orderId: null, order: null, customers: ["Marja Koskinen", "Mikko Koskinen"] }, "Two customers have this Facebook username. Marja Koskinen and Mikko Koskinen.", "Choose the buyer"],
    ["an open order", { kind: "NOT_HANDED_OVER" }, "The order is not handed over yet. Aino Korhonen reserved Blueberry 5 L, 14 Dec. The buyer is verified by itself after the handover.", undefined],
    ["an order with a review", { kind: "TAKEN", reviewId: "r9" }, "The order already has a review. Blueberry 5 L, 14 Dec. One order verifies one review.", "Open that review"],
  ])("explains %s", async (_name, match, words, action) => {
    await show({ ...base, match: { ...found, choices: 0, ...match } }, { canLinkIdentity: true });
    expect(text()).toContain(words);
    expect(facts()).toContain("BuyerNot matched");
    if (action) expect(button(action)).toBeDefined();
    if (action === "Open that review") { await click(button(action)); expect(window.location.search).toContain("open=r9"); }
  });

  it.each<[string, Partial<typeof found>, string]>([["an older order", { kind: "OLDER" }, "somebody who can link reviews decides"], ["several customers", { kind: "SEVERAL_CUSTOMERS", by: "EMAIL" }, "Several customers have this email."]])("names nobody and offers nothing about %s to people without the permissions", async (_name, match, words) => {
    await show({ ...base, match: { ...found, order: null, ...match } });
    expect(text()).toContain(words);
    for (const name of ["Connect this order", "Choose the buyer", "Choose another order"]) expect(button(name)).toBeUndefined();
  });

  it("names a customer who bought before the website, and asks for nothing about a decided review", async () => {
    await show({ ...base, status: "REJECTED", verifiedBuyer: true, customerId: "c1", customer: { id: "c1", name: "Eila Esimerkki" }, match: null });
    expect(facts()).toContain("BuyerVerified buyer, Eila Esimerkki");
    await act(async () => root.render(null));
    await show({ ...base, status: "REJECTED", match: { ...found, kind: "OLDER" } });
    expect(text()).not.toContain("has an older order");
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

  it("offers Feature only for a review with 5 stars, also to people who may only feature (#1506)", async () => {
    await show({ ...base, rating: 4, status: "APPROVED" });
    expect(button("Feature")).toBeUndefined();
    await show({ ...base, rating: 4, status: "APPROVED" }, { canModerate: false });
    expect([...container.querySelectorAll("aside button")].map((element) => element.getAttribute("aria-label"))).toEqual(["Close preview"]);
  });

  it("says that a review featured before with fewer stars is not on the home page, and lets staff stop it (#1506)", async () => {
    await show({ ...base, rating: 4, status: "APPROVED", featured: true });
    expect(text()).toContain("Not on the home page.");
    await click(button("Stop featuring"));
    expect(sent).toEqual([{ ...copy, id: "r1", featured: false }]);
  });

  it("has no way to write another text than the customer's own (#1506)", async () => {
    await show({ ...base, status: "APPROVED" });
    expect(container.querySelector(".ui-review-text")?.textContent).toBe("Good berries");
    expect(button("Edit the published text")).toBeUndefined();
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
  const editBuyer = (review: Review) => render(createElement(EditReviewDialog, { review, sources, canChooseBuyer: true, onClose: () => {}, onSaved: () => {} }));
  const chosen = () => container.querySelector(".ui-review-chosen")?.textContent;
  const saved = { ...copy, id: "r1", acknowledgementSource: "WHATSAPP", displayName: "Aino K." };

  it.each<[string, Partial<Review>, string]>([
    ["an order", { verifiedBuyer: true, orderId: order.id, order, customer: { id: "c1", name: "Aino Korhonen" } }, "Blueberry 5 L, 14 DecAino Korhonen, R-1Verified buyerChange"],
    ["a saved customer", { verifiedBuyer: true, customerId: "c1", customer: { id: "c1", name: "Eila Esimerkki" } }, "Eila EsimerkkiSaved customer without an orderVerified buyerChange"],
    ["no link at all, from before the rule", { verifiedBuyer: true }, "A buyer from before the websiteNo order or customer is linkedVerified buyerChange"],
    ["an order that the contact finds", { match: found }, "Blueberry 5 L, 14 DecAino Korhonen, R-1Found by the phone numberVerified buyerChange"],
  ])("shows a buyer with %s, and leaves it alone when nothing is chosen", async (_name, state, words) => {
    await editBuyer({ ...base, ...state });
    expect(chosen()).toBe(words);
    await submit();
    expect(sent).toEqual([saved]);
  });

  it("shows the stars and the words, but not as fields (#1506)", async () => {
    await edit({ ...base, rating: 2 });
    const own = container.querySelector("[role=dialog] blockquote")!;
    expect(own.textContent).toBe("Good berries");
    expect(own.querySelector("[role=img]")?.getAttribute("aria-label")).toBe("2 of 5 stars");
    expect(container.querySelectorAll("[role=dialog] textarea")).toHaveLength(0);
    expect(field("Rating")).toBeUndefined();
    await submit();
    expect(Object.keys(sent[0])).not.toEqual(expect.arrayContaining(["rating"]));
  });

  it("takes the buyer away, and says so before the save", async () => {
    await editBuyer({ ...base, verifiedBuyer: true, orderId: order.id, order });
    await click(button("Change"));
    expect(text()).toContain("Without a choice the review has no “Verified buyer”.");
    await submit();
    expect(sent).toEqual([{ ...saved, orderId: "", verifiedBuyer: false }]);
  });

  it("does not promise to take away an order that is only found", async () => {
    await editBuyer({ ...base, match: found });
    await click(button("Change"));
    expect(text()).toContain("Without a choice, the order found by the phone number stays.");
    await submit();
    expect(sent).toEqual([saved]);
  });

  it("keeps the keyboard in the field, and asks before a choice is lost", async () => {
    server = (url) => url.pathname.endsWith("/buyers") ? answer({ orders: { items: [{ ...order, id: "order-2", publicReference: "R-2", customerName: "Ville", state: "FREE" }], more: false }, customers: { items: [], more: false } }) : answer([]);
    const onClose = vi.fn();
    await render(createElement(EditReviewDialog, { review: { ...base, verifiedBuyer: true, orderId: order.id, order }, sources, canChooseBuyer: true, onClose, onSaved: () => {} }));
    expect(document.activeElement).toBe(field("Reviewer"));
    await click(button("Change"));
    const search = container.querySelector<HTMLInputElement>("input[type=search]")!;
    expect(document.activeElement).toBe(search);
    await type(search, "Ville");
    await settle(300);
    await click(button("Choose Blueberry 5 L, 14 Dec, Ville"));
    expect(document.activeElement).toBe(button("Change"));
    expect(document.getElementById(button("Change")!.getAttribute("aria-describedby")!)?.textContent).toContain("Ville");
    await click(button("Cancel"));
    expect(text()).toContain("Leave without saving?");
    expect(onClose).not.toHaveBeenCalled();
  });

  it("closes without a question when nobody changed the buyer", async () => {
    const onClose = vi.fn();
    await render(createElement(EditReviewDialog, { review: { ...base, verifiedBuyer: true, orderId: order.id, order }, sources, canChooseBuyer: true, onClose, onSaved: () => {} }));
    await click(button("Cancel"));
    expect(onClose).toHaveBeenCalledOnce();
  });

  it("saves another choice", async () => {
    server = (url, init) => init?.method ? answer(base) : url.pathname.endsWith("/buyers") ? answer({ orders: { items: [{ ...order, id: "order-2", publicReference: "R-2", customerName: "Ville", state: "FREE" }], more: false }, customers: { items: [], more: false } }) : answer([]);
    await editBuyer(base);
    await type(container.querySelector<HTMLInputElement>("input[type=search]")!, "Ville");
    await settle(300);
    await click(button("Choose Blueberry 5 L, 14 Dec, Ville"));
    await submit();
    expect(sent).toEqual([{ ...saved, orderId: "order-2", verifiedBuyer: true }]);
  });

  it("does not show the buyer to people who may not choose one", async () => {
    await edit({ ...base, verifiedBuyer: true, orderId: order.id });
    expect(text()).not.toContain("Who bought the berries?");
    await submit();
    expect(sent).toEqual([saved]);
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
  const buyers = { orders: { items: [{ ...order, customerName: "Riitta Aalto", state: "FREE" }], more: false }, customers: { items: [{ id: "c8", name: "Helmi Ranta", mobile: "+358405550128", email: null, city: "Ulvila" }], more: false } };
  const add = (canChooseBuyer = true) => render(createElement(AddReviewDialog, { sources, canChooseBuyer, onClose: () => {}, onSaved: () => {} }));
  const choose = async (name: string) => {
    server = (url, init) => init?.method ? answer(base) : url.pathname.endsWith("/buyers") ? answer(buyers) : answer([]);
    await type(container.querySelector<HTMLInputElement>("input[type=search]")!, "aa");
    await settle(300);
    await click(button(name));
  };
  const fill = async () => { await act(async () => { const rating = field("Rating") as unknown as HTMLSelectElement; rating.value = "4"; rating.dispatchEvent(new Event("change", { bubbles: true })); }); await type(field("What the reviewer wrote"), "Lovely fresh berries"); await type(field("Note about"), "Said yes on WhatsApp"); };
  const complete = { isAnonymous: false, rating: 4, originalText: "Lovely fresh berries", acknowledgementSource: "WHATSAPP", publicationConsentNote: "Said yes on WhatsApp" };

  it("adds a review only when it is complete, and gives no stars by itself", async () => {
    await add();
    await submit();
    expect(sent).toEqual([]);
    expect(container.querySelectorAll("[aria-invalid=true]")).toHaveLength(4);
    expect(text()).toContain("Choose the stars.");
    await type(field("Reviewer"), " Maija ");
    await fill();
    await submit();
    expect(sent).toEqual([{ ...complete, displayName: "Maija", reviewerName: "Maija" }]);
  });

  it.each([["Choose Blueberry 5 L, 14 Dec, Riitta Aalto", "Riitta A.", { orderId: "order-1" }], ["Choose Helmi Ranta", "Helmi R.", { orderId: "", customerId: "c8" }]])("fills in the short name after %s", async (name, short, buyer) => {
    await add();
    await choose(name);
    expect(field("Reviewer").value).toBe(short);
    await fill();
    await submit();
    expect(sent).toEqual([{ ...complete, displayName: short, reviewerName: short, ...buyer }]);
  });

  it("keeps a name that somebody wrote, and clears one that came with the buyer", async () => {
    await add();
    await choose("Choose Helmi Ranta");
    await click(button("Change"));
    expect(field("Reviewer").value).toBe("");
    await type(field("Reviewer"), "Helmi Esimerkki");
    await choose("Choose Helmi Ranta");
    expect(field("Reviewer").value).toBe("Helmi Esimerkki");
  });

  it("does not save the form with Enter in the search", async () => {
    await add();
    const event = new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true });
    await act(async () => { container.querySelector("input[type=search]")!.dispatchEvent(event); });
    expect(event.defaultPrevented).toBe(true);
  });

  it("has no search for people who may not read orders and customers", async () => {
    await add(false);
    expect(container.querySelector("input[type=search]")).toBeNull();
    expect(text()).toContain("Somebody who may see orders and customers can choose later who bought the berries.");
  });

  it("offers the review's own source when the shop no longer has it", async () => {
    await render(createElement(PublicNameDialog, { review: { ...base, acknowledgementSource: "OLD_FAIR" }, sources, onClose: () => {}, onSaved: () => {} }));
    expect(field("Asked through").value).toBe("OLD_FAIR");
    await type(field("Why"), "Asked for it");
    await submit();
    expect(sent).toEqual([{ ...copy, id: "r1", action: "publication_identity", isAnonymous: true, reviewerName: "Aino K.", consentSource: "OLD_FAIR", consentNote: "Asked for it" }]);
  });
});

describe("linking a review to a buyer (#808, #1216)", () => {
  const some = (name: string, state = "FREE") => ({ ...order, id: `o-${name}`, publicReference: `R-${name}`, customerName: name, state });
  const buyers = (orders: unknown[] = [], customers: unknown[] = [], more = false) => ({ orders: { items: orders, more }, customers: { items: customers, more: false } });
  const eila = { id: "c1", name: "Eila Esimerkki", mobile: "+358405550101", email: null, city: "Pori" };
  const asked = () => vi.mocked(fetch).mock.calls.map(([input]) => new URL(String(input), "http://localhost"));
  const show = (review: Review = base) => render(createElement(LinkBuyerDialog, { review, onClose: () => {}, onLinked: () => {} }));
  const search = (value: string) => type(container.querySelector<HTMLInputElement>("input[type=search]")!, value);

  it("starts with the contact, and asks the server for exactly what was typed", async () => {
    server = () => answer(buyers());
    await show({ ...base, contact: "Äijälä & Co +1" });
    await settle(300);
    await search("040 555 0101");
    await settle(300);
    expect(asked().map((url) => [url.pathname, Object.fromEntries(url.searchParams)])).toEqual([["/api/admin/reviews/buyers", { q: "Äijälä & Co +1" }], ["/api/admin/reviews/buyers", { q: "040 555 0101" }]]);
    expect(text()).toContain("Nothing found. Check the number, or search by name.");
    await search("0");
    await settle(300);
    expect(asked()).toHaveLength(2);
    expect(text()).toContain("Write at least 2 letters or 3 numbers.");
  });

  it("never shows a late answer to an earlier search", async () => {
    server = async (url) => {
      const q = url.searchParams.get("q")!;
      await new Promise((resolve) => setTimeout(resolve, q === "Slow" ? 5000 : 10));
      return answer(buyers([some(q)]));
    };
    await show();
    await search("Slow");
    await settle(300);
    await search("Fast");
    await settle(400);
    expect(text()).toContain("Fast, R-Fast");
    await settle(6000);
    expect(text()).toContain("Fast");
    expect(text()).not.toContain("Slow");
  });

  it("says when the search failed, instead of nothing found", async () => {
    let status = 403;
    server = () => answer(buyers(), status);
    await show();
    await settle(300);
    expect(text()).toContain("The search did not work.");
    expect(text()).not.toContain("Nothing found");
    status = 200;
    await click(button("Try again"));
    await settle(300);
    expect(text()).not.toContain("did not work");
    expect(text()).toContain("Nothing found");
  });

  it("offers only orders that can verify a buyer, and customers without an order", async () => {
    server = () => answer(buyers([some("Free"), some("Taken", "HAS_REVIEW"), some("Open", "NOT_HANDED_OVER")], [eila], true));
    await show();
    await settle(300);
    expect([...container.querySelectorAll<HTMLElement>("li")].map((row) => shownText(row))).toEqual(["Blueberry 5 L, 14 DecFree, R-FreeChoose", "Blueberry 5 L, 14 DecTaken, R-TakenHas a review", "Blueberry 5 L, 14 DecOpen, R-OpenNot handed over yet", "Eila Esimerkki+358 40 555 0101, PoriChoose"]);
    expect(text()).toContain("For berries bought before the website.");
    expect(text()).toContain("Only the first ones show.");
  });

  it("links the chosen order or customer, says why when it is refused, and searches again", async () => {
    server = (url, init) => init?.method ? Response.json({ code: "ORDER_ALREADY_REVIEWED", message: "This order already has a review." }, { status: 409 }) : answer(buyers([some("Aino")], [eila]));
    await show();
    await settle(300);
    server = (url, init) => init?.method ? Response.json({ code: "ORDER_ALREADY_REVIEWED", message: "This order already has a review." }, { status: 409 }) : answer(buyers([some("Aino", "HAS_REVIEW")], [eila]));
    await click(button("Choose Blueberry 5 L, 14 Dec, Aino"));
    expect(text()).toContain("Not linked. This order already has a review.");
    await settle(300);
    expect(text()).toContain("Has a review");
    server = () => answer(base);
    await click(button("Choose Eila Esimerkki"));
    expect(sent).toEqual([
      { ...copy, id: "r1", action: "link_identity", orderId: "o-Aino", verifiedBuyer: true },
      { ...copy, id: "r1", action: "link_identity", orderId: "", customerId: "c1", verifiedBuyer: true },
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
    colleague({ isAnonymous: true });
    changedFields = ["isAnonymous"];
    await submit();
    await click(button("Publish"));
    await act(async () => arrive());
    await settle();
    expect(facts()).toContain("Shown asAnonymous");
    expect(container.querySelector("[role=dialog] blockquote footer")?.textContent).toContain("Aino K.");
    await submit();
    expect(versions()).toEqual([base.updatedAt, base.updatedAt]);
    expect(text()).toContain("Maija changed the name");
  });

  it("keeps the text being written, shows the other one, and saves over it only on the second try", async () => {
    await show(base);
    await more("Reply to the reviewer");
    await type(area(), "My words");
    colleague({ sellerReplyText: "Her words", sellerRepliedAt: LATER });
    changedFields = ["sellerReplyText"];
    await click(button("Save"));
    expect(text()).toContain("Maija changed the shop's reply (1 Aug, 14.00). Your text is kept.");
    expect(area().value).toBe("My words");
    expect(container.querySelector("aside")!.textContent).toContain("Her words");
    await click(button("Save"));
    expect(sent).toEqual([{ ...copy, id: "r1", sellerReplyText: "My words" }, { id: "r1", sellerReplyText: "My words", expectedUpdatedAt: LATER }]);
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
    await more("Reply to the reviewer");
    colleague({ sellerReplyText: "Her words", sellerRepliedAt: LATER });
    changedFields = ["sellerReplyText"];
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
    colleague({ acknowledgementSource: "PHONE" });
    changedFields = ["acknowledgementSource"];
    await submit();
    expect(text()).toContain("Maija changed how it came through (1 Aug, 14.00).");
    expect([field("Reviewer").value, field("Came through").value, field("Note about").value]).toEqual(["Aino Korhonen", "PHONE", "Asked by phone"]);
    await submit();
    expect(sent.at(-1)).toMatchObject({ acknowledgementSource: "PHONE", reviewerName: "Aino Korhonen", expectedUpdatedAt: LATER });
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
    server = (url, init) => url.pathname.endsWith("/buyers") ? answer({ orders: { items: [{ ...order, customerName: "Aino", state: "FREE" }], more: false }, customers: { items: [], more: false } }) : usual(url, init);
    await more("Link to a buyer");
    await settle(300);
    colleague({ orderId: "order-9" });
    changedFields = ["orderId", "customerId", "verifiedBuyer"];
    await click(button("Choose Blueberry 5 L, 14 Dec, Aino"));
    await settle(300);
    expect(text()).toContain("Maija changed the buyer (1 Aug, 14.00). It is linked to a buyer now.");
    await click(button("Choose Blueberry 5 L, 14 Dec, Aino"));
    expect(versions()).toEqual([base.updatedAt, LATER]);
  });

  it("says that somebody else changed it when nobody is known", async () => {
    await show(base);
    await click(button("Publish"));
    server = (url, init) => init?.method ? Response.json({ code: "STALE_VERSION", message: "Changed", detail: { changedFields: [], updatedBy: null, updatedAt: null } }, { status: 409 }) : answer({ items: [base], total: 1 });
    await submit();
    expect(text()).toContain("Somebody else changed this review.");
  });

  it.each<[string, Partial<Review>]>([["to decide", {}], ["published", { status: "APPROVED" }]])("has one main button and a quiet Cancel while the reply to a review %s is written", async (_name, state) => {
    await show({ ...base, ...state });
    await more("Reply to the reviewer");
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

describe("the list of reviews (#1216)", () => {
  it.each([[false], [true]])("shows how the buyer stands, on a phone: %s", async (small) => {
    phone = small;
    const rows: Array<Partial<Review>> = [{ verifiedBuyer: true }, { match: found }, { match: { ...found, kind: "OLDER" } }, { match: { ...found, kind: "SEVERAL_CUSTOMERS" } }, { match: { ...found, kind: "NOT_HANDED_OVER" } }, {}];
    server = (url) => url.pathname === "/api/admin/reviews" ? answer({ items: rows.map((row, index) => ({ ...base, ...row, id: `r${index}` })), total: rows.length }) : answer([]);
    await render(createElement(ReviewsWorkspace, { canCreate: false, canModerate: true, canFeature: true }));
    const shown = small ? [...container.querySelectorAll(".ui-list-phone-row > span:last-child")] : [...container.querySelectorAll("tbody td:last-child")];
    expect(shown.map((cell) => cell.textContent)).toEqual(["Verified buyer", "Verified buyer", "Older order", "Choose buyer", "Not matched", "Not matched"]);
  });
});
