// @vitest-environment happy-dom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn(), replace: vi.fn(), refresh: vi.fn() }), useSearchParams: () => new URLSearchParams(), usePathname: () => "/admin/orders/order-1" }));

import { OrderDetailView } from "@/app/admin/orders/[id]/order-detail-view";
import { AskForReviewDialog } from "@/app/admin/orders/detail/customer-link";
import type { OrderDetailCapabilities } from "@/app/admin/orders/detail/order-detail-capabilities";
import type { OrderDetail } from "@/app/admin/orders/detail/order-detail-query";
import { AdminToastRegion } from "@/app/admin/ui/admin-messages";
import type { CustomerLink } from "@/domain/order-links";
import { shownText } from "./shown-text";

/** The card "Customer's link" on an order (#1219). */
const SECRET = "7c1e04b9d2f84a6b9e3350c7a18f42de";
const PATH = `/fi/order/${SECRET}`;
/** The end is the midnight after the last day, in Pori. */
const UNTIL_20_MARCH = "2027-03-20T22:00:00.000Z";
type Open = Extract<CustomerLink["link"], { state: "OPEN" }>;
const works = (values: Partial<Open> = {}): Open => ({ state: "OPEN", path: PATH, endsAt: UNTIL_20_MARCH, reviewAskedAt: null, formClosed: false, ...values });
const linkOf = (link: CustomerLink["link"], values: Partial<CustomerLink> = {}): CustomerLink => ({ link, review: null, reviewRejected: false, cannotAsk: null, ...values });
const NONE = { state: "NONE" } as const;
const ENDED = { state: "ENDED", path: PATH, endedAt: UNTIL_20_MARCH } as const;
const notYet = { cannotAsk: "NOT_HANDED_OVER" } as const;

const all = { canUpdate: true, canTransition: true, canRecordPayment: true, canRecordRefund: true, canOverrideRefundWindow: true, canDelete: true, canOverrideDeliveryFee: true, canChangeItemPrice: true } satisfies OrderDetailCapabilities;
const entry = (action: string, actorName: string | null = "Anna Koski") => ({ id: action, action, actor: "u1", actorName, detailsJson: "{}", createdAt: "2026-12-20T09:00:00.000Z" });
function makeDetail(customerLink: CustomerLink, order: Partial<OrderDetail["order"]> = {}, audit: OrderDetail["audit"] = []): OrderDetail {
  return {
    order: {
      id: "order-1", publicReference: "R-1001", status: "PICKED_UP", version: 7, customerId: "customer-1", customerName: "Aino Korhonen", mobile: "+358405550116", email: null, facebookProfile: null, locale: "fi",
      productId: "p1", productNameFi: "Mustikka", productNameEn: "Blueberry", packageLabelFi: "10 litraa", packageLabelEn: "10 litres", quantity: 1, volumeMl: 10_000,
      itemSubtotalCents: 4700, deliveryFeeCents: 0, finalTotalCents: 4700, fulfillmentDate: "2026-12-20", fulfillmentMethod: "PICKUP", pickupName: "Porin tori", pickupAddress: "Testikatu 2", pickupTime: "18:00",
      streetAddress: null, postalCode: null, city: null, orderSource: "WEBSITE", statusReason: null, createdAt: "2026-12-20T08:00:00.000Z", updatedAt: "2026-12-20T08:00:00.000Z", ...order,
    } as OrderDetail["order"],
    notes: [], audit, customerLink, payments: [], paymentSummary: { paidCents: 4700, refundedCents: 0, outstandingCents: 0, toReturnCents: 0, status: "PAID" },
  };
}

let root: Root;
let server: OrderDetail;
let writes: Array<{ path: string; method: string; body?: Record<string, unknown> }>;
let onLink: (body: { askForReview?: boolean } | undefined, method: string) => Response;
let copied: string[];
let opened: string[];

beforeEach(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  vi.useFakeTimers({ toFake: ["Date"], now: new Date("2026-12-20T10:00:00Z") });
  document.body.innerHTML = '<h1 id="ui-header-heading"></h1><div id="ui-header-actions"></div><div id="page"></div>';
  root = createRoot(document.getElementById("page")!);
  [writes, copied, opened] = [[], [], []];
  onLink = (body) => { server = { ...server, customerLink: linkOf(works({ reviewAskedAt: body?.askForReview ? "2026-12-20T10:00:00.000Z" : null }), { cannotAsk: server.customerLink.cannotAsk }) }; return Response.json({ data: server.customerLink }); };
  Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText: async (text: string) => { copied.push(text); } } });
  // Not in happy-dom: the tooltip of the button that has the focus.
  Object.assign(HTMLElement.prototype, { showPopover() {}, hidePopover() {} });
  vi.spyOn(window, "open").mockImplementation((url) => { opened.push(String(url)); return null; });
  // The message opens in another app, which happy-dom does not have.
  document.addEventListener("click", stopLinks);
  vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
    const path = String(input);
    const method = init?.method ?? "GET";
    if (method !== "GET") {
      const body = init?.body ? JSON.parse(String(init.body)) : undefined;
      writes.push({ path, method, body });
      return path.endsWith("/link") ? onLink(body, method) : Response.json({ data: { id: "review-1" } });
    }
    if (path.endsWith("/order-sources")) return Response.json({ data: [{ key: "WEBSITE", labelEn: "Website" }, { key: "WHATSAPP", labelEn: "WhatsApp" }] });
    return Response.json({ data: server });
  });
});
const stopLinks = (event: Event) => { if ((event.target as Element).closest("a")) event.preventDefault(); };
afterEach(async () => {
  await act(async () => root.unmount());
  document.removeEventListener("click", stopLinks);
  vi.useRealTimers();
  vi.restoreAllMocks();
});

const usePhoneScreen = () => vi.spyOn(window, "matchMedia").mockImplementation((query) => ({ matches: true, media: query, addEventListener() {}, removeEventListener() {} }) as unknown as MediaQueryList);
async function open(detail: OrderDetail, access: { canUpdate?: boolean; canCreateReviews?: boolean; canReadCustomers?: boolean } = {}) {
  server = detail;
  const { canUpdate = true, canCreateReviews = true, canReadCustomers = true } = access;
  await act(async () => root.render(createElement("div", { key: crypto.randomUUID() }, createElement(OrderDetailView, { initial: detail, capabilities: { ...all, canUpdate }, canCreateReviews, canReadCustomers }), createElement(AdminToastRegion))));
}
const clean = (text: string | null | undefined) => (text ?? "").replace(/\s+/g, " ").trim();
const nameOf = (element: Element) => clean(element.getAttribute("aria-label") ?? shownText(element));
const card = () => document.querySelector('section[aria-label="Customer’s link"]')!;
const dialog = () => document.querySelector('[role="dialog"], [role="alertdialog"]');
const names = (within: ParentNode) => [...within.querySelectorAll("button, a")].map(nameOf);
const find = (name: string, within: ParentNode) => [...within.querySelectorAll<HTMLElement>("button, a")].find((element) => nameOf(element) === name);
async function press(name: string, within: ParentNode = dialog() ?? document) {
  const target = find(name, within);
  if (!target) throw new Error(`No control “${name}”`);
  await act(async () => target.click());
  await act(async () => { await new Promise((done) => setTimeout(done)); });
}
const field = (label: string) => document.getElementById([...document.querySelectorAll("label")].find((element) => clean(element.textContent).startsWith(label))?.htmlFor ?? "") as HTMLInputElement;
const type = (label: string, value: string) => act(async () => {
  const input = field(label);
  Object.getOwnPropertyDescriptor(Object.getPrototypeOf(input), "value")!.set!.call(input, value);
  input.dispatchEvent(new Event(input.tagName === "SELECT" ? "change" : "input", { bubbles: true }));
});
const MORE = "More for the link";
const linkWrites = () => writes.filter(({ path }) => path === "/api/admin/orders/order-1/link").map(({ method, body }) => body ? `${method} ${body.askForReview}` : method);

describe("the card for each order", () => {
  it.each<[string, OrderDetail, string, string[]]>([
    ["new, with a link", makeDetail(linkOf(works({ endsAt: null }), notYet), { status: "NEW" }), "The page says that the reservation has arrived.", ["Write to Aino", MORE]],
    ["just reserved in the web shop", makeDetail(linkOf(works({ endsAt: null }), notYet), { status: "NEW" }, [{ ...entry("order.link_created", null), actor: "public" }]), "Aino got it with the reservation. It shows the day, place and price.", ["Write to Aino", MORE]],
    ["confirmed, no link yet", makeDetail(linkOf(NONE, notYet), { status: "CONFIRMED" }), "No link Writing to the customer makes the link.", ["Write to Aino"]],
    ["a delivery that is packed", makeDetail(linkOf(works({ endsAt: null }), notYet), { status: "READY", fulfillmentMethod: "DELIVERY" }), "The page says that the berries are packed.", ["Write to Aino", MORE]],
    ["turned off", makeDetail(linkOf(NONE, notYet), { status: "CONFIRMED" }, [entry("order.link_turned_off"), entry("order.link_created")]), "No link The old one was turned off. A new link gets a new address.", ["Make a link"]],
    ["cancelled", makeDetail(linkOf(works(), notYet), { status: "CANCELLED" }), "The page says that the order is cancelled. It works until 20 Mar 2027.", ["Write to Aino", MORE]],
    ["cancelled long ago", makeDetail(linkOf(ENDED, notYet), { status: "CANCELLED" }), "Ended The link worked until 20 Mar 2027.", []],
    ["not asked", makeDetail(linkOf(works())), "Not asked The page now shows the review form. It works until 20 Mar 2027.", ["Ask for a review", MORE, "Add their answer"]],
    ["asked", makeDetail(linkOf(works({ reviewAskedAt: "2026-12-20T09:00:00.000Z" })), {}, [entry("order.review_asked")]), "Asked Anna Koski asked for a review 20 Dec. The page now shows the review form. It works until 20 Mar 2027.", ["Ask again", MORE, "Add their answer"]],
    ["no link after the handover", makeDetail(linkOf(NONE)), "No link Asking for a review makes the link.", ["Ask for a review", "Add their answer"]],
    ["turned off after the handover", makeDetail(linkOf(NONE), {}, [entry("order.link_turned_off")]), "No link The old link was turned off. Asking for a review makes a new link.", ["Ask for a review", "Add their answer"]],
    ["ended", makeDetail(linkOf(ENDED)), "Ended The link worked until 20 Mar 2027. Asking for a review opens the same link again for 3 months.", ["Ask for a review", "Add their answer"]],
    ["a rejected review", makeDetail(linkOf(works({ formClosed: true }), { reviewRejected: true })), "Rejected The review was rejected. The customer can write a new one when you ask again.", ["Ask again", MORE, "Add their answer"]],
    ["a review that is gone", makeDetail(linkOf(works({ formClosed: true }))), "The review was rejected or deleted. The customer can write a new one when you ask again.", ["Ask again", MORE, "Add their answer"]],
    ["asked again after a rejected review", makeDetail(linkOf(works({ reviewAskedAt: "2026-12-20T09:00:00.000Z" }), { reviewRejected: true })), "Asked The review was rejected. Asked for a review 20 Dec. The page now shows the review form. It works until 20 Mar 2027.", ["Ask again", MORE, "Add their answer"]],
    ["money returned", makeDetail(linkOf(works(), { cannotAsk: "REFUNDED" }), { status: "REFUNDED" }), "The money was returned, so there is no need to ask. The page still has the review form. It works until 20 Mar 2027.", ["Copy the link", MORE]],
    ["reviews hidden", makeDetail(linkOf(works(), { cannotAsk: "REVIEWS_HIDDEN" })), "Reviews are hidden in the shop, so the page only says thank you. It works until 20 Mar 2027.", ["Copy the link", MORE]],
    ["the customer erased", makeDetail(linkOf(NONE, { cannotAsk: "CUSTOMER_ERASED" })), "No link The customer’s data was erased, and the link with it.", []],
    ["a review", makeDetail(linkOf(works(), { cannotAsk: "HAS_REVIEW", review: { id: "review-1", rating: 4, status: "PENDING" } })), "To decide", ["Open the review", MORE]],
  ])("%s", async (_case, detail, text, buttons) => {
    await open(detail);
    // The heading, the badge and the text stand beside each other without a space.
    const joined = (words: string) => words.replace(/\s/g, "");
    expect(joined(shownText(card()))).toContain(joined(`Customer’s link${text}`));
    expect(names(card())).toEqual(buttons);
  });

  it("says that the page is off, and offers nothing", async () => {
    await open(makeDetail(linkOf(works(), { cannotAsk: "PAGE_OFF" })));
    expect(shownText(card())).toContain("turned off in Settings");
    expect(names(card())).toEqual([]);
  });

  it("hides what somebody may not do", async () => {
    await open(makeDetail(linkOf(works({ path: null }))), { canUpdate: false });
    expect(names(card())).toEqual(["Add their answer"]);
    await open(makeDetail(linkOf(works())), { canCreateReviews: false });
    expect(names(card())).toEqual([MORE]);
    await open(makeDetail(linkOf(works())), { canReadCustomers: false });
    expect(names(card())).toEqual(["Ask for a review", MORE]);
    await open(makeDetail(linkOf(works(), { cannotAsk: "HAS_REVIEW" })));
    expect(shownText(card())).toContain("This order has a review.");
    expect(card().querySelector(".ui-review-stars")).toBeNull();
  });
});

describe("writing about the order", () => {
  it.each<[OrderDetail["order"]["status"], string]>([
    ["NEW", "Saimme varauksesi"], ["CONFIRMED", "Varauksesi on vahvistettu"], ["PICKING", "Varauksesi on vahvistettu"], ["READY", "Marjasi ovat valmiina"], ["OUT_FOR_DELIVERY", "Marjasi ovat matkalla"],
    ["CUSTOMER_DECLINED", "on peruttu"], ["CANCELLED", "on peruttu"], ["CANCELLED_BY_CUSTOMER", "on peruttu"], ["REJECTED", "on peruttu"], ["NO_SHOW", "ei noudettu"],
  ])("has the message that fits an order that is %s", async (status, words) => {
    await open(makeDetail(linkOf(works({ endsAt: null }), notYet), { status }));
    await press("Write to Aino", card());
    expect(field("Message").value).toContain(words);
  });

  it("makes a new link after the old one was turned off", async () => {
    await open(makeDetail(linkOf(NONE, notYet), { status: "CONFIRMED" }, [entry("order.link_turned_off")]));
    await press("Make a link", card());
    expect(linkWrites()).toEqual(["POST false"]);
    expect(document.body.textContent).toContain("New link made");
    expect(names(card())).toEqual(["Write to Aino", MORE]);
  });
});

describe("the ready message of a step (#1220)", () => {
  const box = () => dialog()!.querySelector("textarea")!;
  const choose = async (way: string) => {
    await act(async () => [...dialog()!.querySelectorAll("label")].find((label) => shownText(label) === way)!.querySelector("input")!.click());
    await act(async () => { await new Promise((done) => setTimeout(done)); });
  };
  const confirming = async () => { await open(makeDetail(linkOf(NONE, notYet), { status: "NEW", fulfillmentDate: "2026-12-22" })); await press("Confirm"); };

  it("has the link when staff confirm by message, and asks for none before a phone call", async () => {
    await confirming();
    await choose("Phone");
    expect(linkWrites()).toEqual([]);
    await choose("Text message");
    expect(linkWrites()).toEqual(["POST false"]);
    expect(box().value).toContain("Tiedot löydät täältä: [linkki]");
    expect(dialog()!.textContent).toContain("[linkki] becomes Aino’s own link.");
    await press("Copy the message");
    expect(copied[0]).toContain(`${window.location.origin}${PATH}`);
    // One main button: the one that confirms.
    expect([...dialog()!.querySelectorAll(".ui-button-main")].map(nameOf)).toEqual(["Confirm order"]);
  });

  it("does not call a failed copy a success, and drops the warning when a copy works (#1518)", async () => {
    await confirming();
    await choose("Text message");
    const works = navigator.clipboard.writeText.bind(navigator.clipboard);
    navigator.clipboard.writeText = async () => { throw new Error("denied"); };
    await press("Copy the message");
    expect(dialog()!.querySelector(".ui-note-needs")!.textContent).toContain("The message was not copied. Try again.");
    // A toast of an earlier test can still be on screen, but this failure is not in one.
    expect(document.querySelector(".ui-toast")?.textContent ?? "").not.toContain("not copied");
    navigator.clipboard.writeText = works;
    await press("Copy the message");
    expect(dialog()!.textContent).not.toContain("The message was not copied.");
  });

  it("keeps what staff wrote when they look at another way", async () => {
    await confirming();
    await choose("WhatsApp");
    await type("Message", "Moi! [linkki]");
    await choose("Phone");
    await choose("Text message");
    expect(box().value).toBe("Moi! [linkki]");
  });

  it.each<[string, () => Response]>([
    ["the page is off", () => Response.json({ code: "ORDER_PAGE_OFF", message: "Off" }, { status: 409 })],
    ["somebody may not make a link", () => Response.json({ code: "FORBIDDEN", message: "No" }, { status: 403 })],
    ["the shop does not answer", () => { throw new TypeError("offline"); }],
    ["the link has ended", () => Response.json({ data: linkOf(ENDED, notYet) })],
  ])("comes without a link when %s, and the order can be confirmed", async (_case, answer) => {
    onLink = answer;
    await confirming();
    await choose("Text message");
    expect(box().value).toContain("Varauksesi on vahvistettu");
    expect(box().value).not.toMatch(/linkki|Tiedot/);
    expect(dialog()!.textContent).not.toContain("[linkki]");
    await press("Confirm order");
    expect(writes.at(-1)).toMatchObject({ path: "/api/admin/orders/order-1/status", body: { status: "CONFIRMED", contactChannel: "SMS" } });
  });

  it("waits 5 seconds for the link, then comes without it", async () => {
    const wait = new AbortController();
    const timeout = vi.spyOn(AbortSignal, "timeout").mockReturnValue(wait.signal);
    await confirming();
    const answer = vi.mocked(globalThis.fetch).getMockImplementation()!;
    vi.mocked(globalThis.fetch).mockImplementation((input, init) => String(input).endsWith("/link")
      ? new Promise((_, reject) => init!.signal!.addEventListener("abort", () => reject(init!.signal!.reason))) : answer(input, init));
    await choose("Text message");
    expect(timeout).toHaveBeenCalledWith(5000);
    expect(dialog()!.textContent).toContain("Getting the link…");
    await act(async () => wait.abort());
    expect(box().value).toContain("Varauksesi on vahvistettu");
    expect(box().value).not.toContain("[linkki]");
  });
});

describe("asking for a review", () => {
  it("has a ready message, and counts as asked only when it is copied or opened", async () => {
    await open(makeDetail(linkOf(works())));
    await press("Ask for a review", card());
    expect(shownText(dialog()!)).toContain("To Aino Korhonen, +358 40 555 0116. In Finnish, like the order.");
    expect(field("Message").value).toContain("Voit kirjoittaa arvostelun täällä: [linkki]");
    // On a computer the main button copies.
    expect(find("Copy the message", dialog()!)!.className).toContain("ui-button-main");
    expect(find("Open text message", dialog()!)!.className).not.toContain("ui-button-main");
    expect(linkWrites()).toEqual([]);

    await press("Copy the message");
    expect(copied).toEqual([expect.stringContaining(`täällä: ${window.location.origin}${PATH}\nVoit myös`)]);
    expect(linkWrites()).toEqual(["POST true"]);
    expect(shownText(dialog()!)).toContain("Saved as asked.");
    // The same message in another app is not a second question.
    await press("Open WhatsApp");
    expect(linkWrites()).toEqual(["POST true"]);
    await press("Close");
    expect(names(card())[0]).toBe("Ask again");
    expect(document.body.textContent).not.toContain(SECRET);
  });

  it("opens the text message with the whole text, as the main button on a phone", async () => {
    usePhoneScreen();
    await open(makeDetail(linkOf(works())));
    await press("Ask for a review", card());
    const sms = find("Open text message", dialog()!) as HTMLAnchorElement;
    expect(sms.className).toContain("ui-button-main");
    expect(find("Copy the message", dialog()!)!.className).not.toContain("ui-button-main");
    expect(decodeURIComponent(sms.getAttribute("href")!)).toBe(`sms:+358405550116?&body=${field("Message").value.replace("[linkki]", `${window.location.origin}${PATH}`)}`);
    await press("Open text message");
    expect(linkWrites()).toEqual(["POST true"]);
  });

  it("makes the link when there is none, which is not yet asking", async () => {
    await open(makeDetail(linkOf(NONE)));
    await press("Ask for a review", card());
    expect(linkWrites()).toEqual(["POST false"]);
    expect(names(dialog()!)).toContain("Copy the message");
    await press("Close");
    expect(names(card())[0]).toBe("Ask for a review");
  });

  it("says when the link is missing from the text", async () => {
    await open(makeDetail(linkOf(works())));
    await press("Ask for a review", card());
    await type("Message", "Hei Aino!");
    expect(shownText(dialog()!)).toContain("The message has no link now. Write [linkki] where it should be.");
  });

  it("can try again when the link was not made", async () => {
    await open(makeDetail(linkOf(NONE)));
    const answer = onLink;
    onLink = () => Response.json({ code: "INTERNAL_ERROR", message: "Something failed", correlationId: "support-1" }, { status: 500 });
    await press("Ask for a review", card());
    expect(shownText(dialog()!)).toContain("The link is not ready.");
    expect(dialog()!.textContent).toContain("support-1");
    expect(names(dialog()!)).not.toContain("Copy the message");
    onLink = answer;
    await press("Try again");
    expect(names(dialog()!)).toContain("Copy the message");
    expect(linkWrites()).toEqual(["POST false", "POST false"]);
  });

  it("says when it was not saved, and can try again", async () => {
    await open(makeDetail(linkOf(ENDED)));
    const answer = onLink;
    onLink = () => { throw new TypeError("Failed to fetch"); };
    await press("Ask for a review", card());
    await press("Copy the message");
    expect(shownText(dialog()!)).toContain("It is not known if this was saved as asked.");
    onLink = answer;
    await press("Try again");
    expect(shownText(dialog()!)).toContain("Saved as asked.");
    expect(linkWrites()).toEqual(["POST true", "POST true"]);
  });

  it("writes by email to a customer without a phone number", async () => {
    await open(makeDetail(linkOf(works()), { mobile: null, email: "aino@example.com", locale: "en" }));
    await press("Ask for a review", card());
    expect(shownText(dialog()!)).toContain("In English, like the order.");
    expect(names(dialog()!)).toEqual(expect.arrayContaining(["Open email", "Copy the message"]));
    expect(names(dialog()!)).not.toContain("Open text message");
  });

  it("writing about the order never counts as asking", async () => {
    await open(makeDetail(linkOf(works({ endsAt: null }), notYet), { status: "READY" }));
    await press("Write to Aino", card());
    expect(field("Message").value).toContain("Marjasi ovat valmiina: Mustikka 10 l.");
    expect(field("Message").value).toContain("Tiedot löydät täältä: [linkki]");
    await press("Copy the message");
    expect(linkWrites()).toEqual([]);
  });

  it("loads the order first from the customer's page", async () => {
    server = makeDetail(linkOf(works()));
    const onAsked = vi.fn();
    await act(async () => root.render(createElement(AskForReviewDialog, { orderId: "order-1", onAsked, onClose() {} })));
    await act(async () => { await new Promise((done) => setTimeout(done)); });
    await press("Copy the message");
    expect(onAsked).toHaveBeenCalledOnce();
    expect(linkWrites()).toEqual(["POST true"]);
  });
});

it.each([["HAS_REVIEW", "This order has a review."], ["REFUNDED", "The money was returned"]] as const)("offers no message from the customer's page when the order is %s by now", async (cannotAsk, words) => {
  server = makeDetail(linkOf(works(), { cannotAsk }));
  const onAsked = vi.fn();
  await act(async () => root.render(createElement(AskForReviewDialog, { orderId: "order-1", onAsked, onClose() {} })));
  await act(async () => { await new Promise((done) => setTimeout(done)); });
  expect(shownText(dialog()!)).toContain(words);
  expect(document.querySelector("textarea")).toBeNull();
  expect(names(dialog()!)).not.toContain("Copy the message");
  // The list behind it was old.
  expect(onAsked).toHaveBeenCalledOnce();
});

describe("the menu of the link", () => {
  it("opens the page and copies the address, without showing it", async () => {
    await open(makeDetail(linkOf(works())));
    await press(MORE, card());
    expect([...document.querySelectorAll('[role="menuitem"]')].map(nameOf)).toEqual(["Open the page", "Copy the link", "Turn off the link"]);
    await press("Open the page");
    await press(MORE, card());
    await press("Copy the link");
    expect(opened).toEqual([PATH]);
    expect(copied).toEqual([`${window.location.origin}${PATH}`]);
    expect(document.body.textContent).toContain("Link copied");
    expect(document.body.textContent).not.toContain(SECRET);
  });

  it("asks before it turns the link off", async () => {
    await open(makeDetail(linkOf(works({ endsAt: null }), notYet), { status: "CONFIRMED" }));
    await press(MORE, card());
    await press("Turn off the link");
    expect(shownText(dialog()!)).toContain("The address stops working at once.");
    expect(linkWrites()).toEqual([]);
    onLink = () => { server = makeDetail(linkOf(NONE, notYet), { status: "CONFIRMED" }, [entry("order.link_turned_off")]); return Response.json({ data: server.customerLink }); };
    await press("Turn off the link");
    expect(linkWrites()).toEqual(["DELETE"]);
    expect(names(card())).toEqual(["Make a link"]);
  });

  it.each([
    ["the connection is lost", () => { throw new TypeError("Failed to fetch"); }, "It is not known if this was changed."],
    ["the shop fails", () => Response.json({ code: "INTERNAL_ERROR", message: "x", correlationId: "support-1" }, { status: 500 }), "It is not known if this was changed."],
    ["the shop refuses", () => Response.json({ code: "FORBIDDEN", message: "You may not do this", correlationId: "support-1" }, { status: 403 }), "Not changed."],
  ])("says what is known when %s", async (_case, answer: () => Response, title) => {
    await open(makeDetail(linkOf(works())));
    await press(MORE, card());
    await press("Turn off the link");
    onLink = answer;
    await press("Turn off the link");
    expect(shownText(card())).toContain(title);
    if (title === "Not changed.") expect(card().textContent).toContain("support-1");
  });

  it("keeps the link after a review", async () => {
    await open(makeDetail(linkOf(works(), { cannotAsk: "HAS_REVIEW", review: { id: "review-1", rating: 4, status: "APPROVED" } })));
    await press(MORE, card());
    expect([...document.querySelectorAll('[role="menuitem"]')].map(nameOf)).toEqual(["Open the page", "Copy the link"]);
  });
});

describe("adding the customer's answer", () => {
  it("is filled in from the order, asks for the agreement, and saves a review of this order", async () => {
    await open(makeDetail(linkOf(works())));
    await press("Add their answer", card());
    await press("Copy the question");
    expect(copied).toEqual(["Kiitos palautteesta! Saammeko julkaista sen sivullamme nimellä Aino K.? Montako tähteä antaisit, 1–5?"]);
    expect(field("Reviewer").value).toBe("Aino K.");
    expect(field("Came through").value).toBe("WHATSAPP");
    expect(shownText(dialog()!)).toContain("Verified buyer");
    expect(names(dialog()!)).not.toContain("Change");

    await type("Rating", "5");
    await type("What the customer wrote", "Hyvät marjat, kiitos!");
    await type("Note about the agreement", "Agreed in WhatsApp");
    server = makeDetail(linkOf(works(), { cannotAsk: "HAS_REVIEW", review: { id: "review-1", rating: 5, status: "PENDING" } }));
    await press("Add review");
    expect(writes.at(-1)).toMatchObject({ path: "/api/admin/reviews", method: "POST", body: { orderId: "order-1", displayName: "Aino K.", rating: 5, originalText: "Hyvät marjat, kiitos!", acknowledgementSource: "WHATSAPP", publicationConsentNote: "Agreed in WhatsApp" } });
    expect(dialog()).toBeNull();
    expect(names(card())).toEqual(["Open the review", MORE]);
  });
});
