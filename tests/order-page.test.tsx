// @vitest-environment happy-dom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { CLOSED_ORDER_STATUSES } from "@/domain/order-transitions";

const { push, address } = vi.hoisted(() => ({ push: vi.fn(), address: { path: "/admin/orders/order-1" } }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ push, replace: vi.fn(), refresh: vi.fn() }), useSearchParams: () => new URLSearchParams(), usePathname: () => address.path }));

import { describeActivity } from "@/app/admin/orders/detail/order-activity";
import { OrderDetailView } from "@/app/admin/orders/[id]/order-detail-view";
import type { OrderDetailCapabilities } from "@/app/admin/orders/detail/order-detail-capabilities";
import type { OrderDetail } from "@/app/admin/orders/detail/order-detail-query";
import { CustomerMessageRegion } from "@/app/admin/orders/detail/contact-customer";
import { shopToday } from "@/app/admin/shared/shop-location";
import { AdminToastRegion } from "@/app/admin/ui/admin-messages";
import { summarizeOrderPayments } from "@/domain/order-payment-summary";
import { subtractCalendarDays } from "@/lib/format";
import { shownText } from "./shown-text";

const none: OrderDetailCapabilities = { canUpdate: false, canTransition: false, canRecordPayment: false, canRecordRefund: false, canOverrideRefundWindow: false, canDelete: false, canOverrideDeliveryFee: false, canChangeItemPrice: false };
const all = Object.fromEntries(Object.keys(none).map((key) => [key, true])) as OrderDetailCapabilities;
const DELIVERY = { fulfillmentMethod: "DELIVERY", deliveryFeeCents: 500, finalTotalCents: 4500, streetAddress: "Test street 1", postalCode: "28100", city: "Pori" } as const;
const NO_FEE = { ...DELIVERY, deliveryFeeCents: null, finalTotalCents: null };

/** A 40 € pickup for today. The payment summary follows the amounts, as on the server. */
function makeDetail(order: Partial<OrderDetail["order"]> = {}, { paid = 0, returned = 0, ...rest }: { paid?: number; returned?: number } & Partial<OrderDetail> = {}): OrderDetail {
  const full = {
    id: "order-1", publicReference: "R-1001", status: "READY", version: 7, customerId: "customer-1", customerName: "Aino Korhonen", mobile: "+358401234567", email: null, facebookProfile: null,
    productId: "p1", productNameFi: "Mustikka", productNameEn: "Blueberry", packageLabelFi: "5 litraa", packageLabelEn: "5 litres", quantity: 1, volumeMl: 5000,
    itemSubtotalCents: 4000, deliveryFeeCents: 0, finalTotalCents: 4000, fulfillmentDate: shopToday(), fulfillmentMethod: "PICKUP", pickupName: "Pickup point", pickupAddress: "Test street 2", pickupTime: "20:00",
    streetAddress: null, postalCode: null, city: null, orderSource: "WEBSITE", statusReason: null, createdAt: new Date().toISOString(), updatedAt: new Date().toISOString(), ...order,
  } as OrderDetail["order"];
  const payments = [
    ...(returned ? [{ id: "r1", amountCents: returned, method: "CASH", kind: "REFUND" as const, recordedAt: "2026-12-19T10:00:00.000Z" }] : []),
    ...(paid ? [{ id: "p1", amountCents: paid, method: "MOBILEPAY", kind: "PAYMENT" as const, recordedAt: "2026-12-18T10:00:00.000Z" }] : []),
  ];
  const summary = summarizeOrderPayments(full, payments);
  return {
    order: full, notes: [], audit: [], customerLink: { link: { state: "NONE" }, review: null, reviewRejected: false, cannotAsk: "PAGE_OFF" }, paymentMethods: ["CASH", "MOBILEPAY"],
    payments,
    paymentSummary: { ...summary, outstandingCents: summary.outstandingCents ?? 0 },
    ...rest,
  };
}
/** What somebody without payment access gets. */
const withoutPayments = (detail: OrderDetail): OrderDetail => ({ ...detail, payments: undefined, paymentSummary: undefined });

let root: Root;
let server: OrderDetail;
let writes: Array<{ path: string; method: string; body: Record<string, unknown> }>;
let onWrite: () => Response;
/** Holds or breaks the answer when the page loads the order again. */
let onReload: () => Promise<void>;
let onSearch: (path: string) => Response;
/** Who waits for the order's berry and day (#1197). */
let onLink: () => Response;
let waitingReads: string[];
let toContact: number;
const saved = () => Response.json({ data: {} });
const lost = (after: OrderDetail) => () => { server = after; throw new TypeError("Failed to fetch"); };

beforeEach(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  vi.useFakeTimers({ toFake: ["Date"], now: new Date("2026-12-20T10:00:00Z") });
  document.body.innerHTML = '<h1 id="ui-header-heading"></h1><div id="ui-header-actions"></div><div id="page"></div>';
  root = createRoot(document.getElementById("page")!);
  writes = [];
  // happy-dom has no popovers.
  Object.assign(HTMLElement.prototype, { showPopover() {}, hidePopover() {} });
  onWrite = saved;
  onReload = async () => {};
  onLink = () => Response.json({ code: "ORDER_PAGE_OFF", message: "Off" }, { status: 409 });
  onSearch = () => Response.json({ data: { items: [], total: 0 } });
  waitingReads = [];
  toContact = 0;
  push.mockClear();
  vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
    const path = String(input);
    // Not in `writes`: a ready message asks for the link by itself (#1220). More about it is in order-link-card.test.tsx.
    if (path.endsWith("/link")) return onLink();
    if (init?.method && init.method !== "GET") {
      writes.push({ path: path.replace("/api/admin/orders/order-1", ""), method: init.method, body: init.body ? JSON.parse(String(init.body)) : {} });
      return onWrite();
    }
    if (path.startsWith("/api/admin/customers?")) return onSearch(path);
    if (path.startsWith("/api/admin/waiting-list/days?")) {
      waitingReads.push(path);
      return Response.json({ data: { days: toContact ? [{ productId: "p1", date: "2099-08-13", people: toContact, wantedMl: 5000 * toContact, toContact, freeMl: 5000 }] : [] } });
    }
    if (path.endsWith("/order-sources")) return Response.json({ data: [{ key: "WEBSITE", labelEn: "Website" }] });
    // As it was when the request came, however late the answer is.
    const answer = Response.json({ data: server });
    await onReload();
    return answer;
  });
});
afterEach(async () => {
  await act(async () => root.unmount());
  vi.useRealTimers();
  vi.restoreAllMocks();
});

const usePhoneScreen = () => vi.spyOn(window, "matchMedia").mockImplementation((query) => ({ matches: true, media: query, addEventListener() {}, removeEventListener() {} }) as unknown as MediaQueryList);
async function open(detail: OrderDetail, capabilities = all, more: { canChangeCustomers?: boolean; canReadCustomers?: boolean; canReadWaitingList?: boolean } = {}) {
  server = detail;
  await act(async () => root.render(createElement("div", { key: crypto.randomUUID() }, createElement(OrderDetailView, { initial: detail, capabilities, ...more }), createElement(AdminToastRegion), createElement(CustomerMessageRegion))));
}
const clean = (text: string | null | undefined) => (text ?? "").replace(/\s/g, " ");
const nameOf = (element: Element) => clean(element.getAttribute("aria-label") ?? shownText(element));
const controls = (within: ParentNode = document) => [...within.querySelectorAll<HTMLElement>("button, a")];
const control = (name: string, within?: ParentNode) => controls(within).find((element) => nameOf(element) === name);
const click = (name: string) => act(async () => { const target = control(name, dialog() ?? document); if (!target) throw new Error(`No control “${name}”`); target.click(); });
const dialog = () => document.querySelector('[role="dialog"], [role="alertdialog"]');
const shown = (within: Element | null = document.body) => clean(within && shownText(within));
const field = (label: string) => document.getElementById([...document.querySelectorAll("label")].find((element) => clean(element.textContent).startsWith(label))?.htmlFor ?? "") as HTMLInputElement;
const type = (label: string, value: string) => act(async () => {
  const input = field(label);
  Object.getOwnPropertyDescriptor(Object.getPrototypeOf(input), "value")!.set!.call(input, value);
  input.dispatchEvent(new Event(input.tagName === "SELECT" ? "change" : "input", { bubbles: true }));
});
const submit = () => act(async () => { dialog()!.querySelector("form")!.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })); });
/** What the More menu offers. */
async function menu() {
  await click("More actions");
  const items = [...document.querySelectorAll('[role="menuitem"]')].map(nameOf);
  await click("More actions");
  return items;
}
async function choose(item: string) {
  await click("More actions");
  await click(item);
}
const section = (title: string) => [...document.querySelectorAll("section")].find((element) => element.querySelector("h2")?.textContent === title)!;

describe("what the order page offers", () => {
  const order = makeDetail({ ...DELIVERY, status: "CONFIRMED" });
  const always = ["Print slip", "Copy order number"];
  it.each([
    ["nothing", none, [], always],
    ["orders.update", { ...none, canUpdate: true }, ["Edit", "Add"], ["Change price", ...always]],
    ["orders.transition", { ...none, canTransition: true }, ["Start picking"], ["Delivery problem", ...always, "Cancel order"]],
    ["orders.payment.write", { ...none, canRecordPayment: true }, ["Take payment"], always],
    ["orders.delete", { ...none, canDelete: true }, [], [...always, "Delete for good"]],
    ["everything", all, ["Edit", "Add", "Start picking", "Take payment"], ["Change price", "Delivery problem", ...always, "Cancel order", "Delete for good"]],
  ] as const)("with %s", async (_name, capabilities, buttons, items) => {
    await open(order, capabilities);
    expect(["Edit", "Add", "Start picking", "Take payment"].filter((name) => control(name))).toEqual(buttons);
    expect(await menu()).toEqual(items);
    expect(shown()).toContain("Aino Korhonen");
  });

  it("marks a test order, keeps it away from customers, and deletes it also when it was paid (#1509)", async () => {
    const paid = { status: "PICKED_UP" } as const;
    await open(makeDetail({ ...paid, isTest: true }, { paid: 4000 }), all, { canReadCustomers: true });
    expect(shown()).toContain("TEST");
    expect(control("Change customer")).toBeUndefined();
    await choose("Delete for good");
    expect(shown()).toContain("This test order cannot be brought back.");
    expect(shown()).not.toContain("go back on sale");

    // Somebody paid a real one, so it stays, also after the money was returned.
    for (const returned of [0, 4000]) {
      await open(makeDetail(paid, { paid: 4000, returned }), all, { canReadCustomers: true });
      expect(shown()).not.toContain("TEST");
      expect(control("Change customer")).toBeDefined();
      await choose("Delete for good");
      expect(shown()).toContain("It was paid, so it stays in the sales, also when the money was returned. Archive it instead.");
    }
    await open(makeDetail(paid), all);
    await choose("Delete for good");
    expect(shown()).toMatch(/L go back on sale/);
  });

  it("says Edit details on an order that is over, and keeps its price and steps closed", async () => {
    for (const status of CLOSED_ORDER_STATUSES) {
      await open(makeDetail({ status }, { paid: 4000 }));
      expect(control("Edit details"), status).toBeDefined();
      expect(await menu(), status).not.toEqual(expect.arrayContaining(["Change price"]));
      expect(await menu(), status).not.toEqual(expect.arrayContaining(["Cancel order"]));
    }
  });

  it("says how long a new order has waited, from 15 minutes on", async () => {
    for (const [minutes, waits] of [[14, false], [18, true]] as const) {
      await open(makeDetail({ status: "NEW", createdAt: new Date(Date.now() - minutes * 60_000).toISOString() }));
      expect(shown().includes("Waiting for 18 minutes."), String(minutes)).toBe(waits);
    }
  });
});

describe("contacting the customer (#925)", () => {
  const pickup = { status: "NEW", locale: "fi", fulfillmentDate: "2099-08-13", createdAt: new Date().toISOString() } as const;
  const ways = () => [...dialog()!.querySelectorAll('[role="radiogroup"] label')].map((label) => shown(label));
  const contact = (way: string) => act(async () => [...dialog()!.querySelectorAll("label")].find((label) => shown(label) === way)!.querySelector("input")!.click());
  const message = "Hei Aino! Varauksesi on vahvistettu: Mustikka 5 l, torstai 13.8. klo 20.00 mennessä, Pickup point. Hinta 40 €.\nTerveisin Metsänilo";
  const opens = (name: string) => decodeURIComponent(control(name, dialog()!)!.getAttribute("href")!);

  it("asks how, and confirms nothing without an answer", async () => {
    await open(makeDetail(pickup));
    await click("Confirm");
    expect(ways()).toEqual(["Phone", "Text message", "WhatsApp", "Facebook"]);
    expect(dialog()!.querySelector("input:checked")).toBeNull();
    await submit();
    expect(shown(dialog())).toContain("Choose how you contacted Aino.");
    expect(writes).toEqual([]);
    await contact("Phone");
    expect(shown(dialog())).not.toContain("Choose how you contacted Aino.");
    // After a call there is nothing to write.
    expect(dialog()!.querySelector("textarea")).toBeNull();
    await submit();
    expect(writes).toEqual([{ path: "/status", method: "POST", body: { status: "CONFIRMED", expectedVersion: 7, contactChannel: "PHONE" } }]);
    expect(dialog()).toBeNull();
  });

  it("gives a message in the customer's language that can be changed, and opens it in the chosen app", async () => {
    await open(makeDetail(pickup));
    await click("Confirm");
    await contact("Text message");
    expect(field("Message").value).toBe(message);
    expect(opens("Open text message")).toBe(`sms:+358401234567?&body=${message}`);
    await type("Message", "Hei Aino & kiitos!");
    await contact("WhatsApp");
    expect(control("Open WhatsApp", dialog()!)!.getAttribute("href")).toBe("https://wa.me/358401234567?text=Hei%20Aino%20%26%20kiitos!");
    // Opening the message is not the confirmation.
    expect(writes).toEqual([]);
  });

  it("offers the same four ways for every order, and never email (#1263)", async () => {
    for (const [details, link] of [
      [{ facebookProfile: "@aino.k" }, "https://facebook.com/aino.k"],
      [{ facebookProfile: null }, null],
      [{ mobile: null, email: "aino@example.com", facebookProfile: "@aino.k" }, "https://facebook.com/aino.k"],
      [{ mobile: null, email: "aino@example.com", facebookProfile: null }, null],
    ] as const) {
      await open(makeDetail({ ...pickup, ...details }));
      await click("Confirm");
      expect(ways()).toEqual(["Phone", "Text message", "WhatsApp", "Facebook"]);
      expect(dialog()!.querySelector("input:checked")).toBeNull();
      await contact("Facebook");
      expect(field("Message").value).toBe(message);
      expect(control("Copy the message", dialog()!)).toBeDefined();
      // Without a profile there is nothing to open, so staff copy the message.
      expect(control("Open Facebook", dialog()!)?.getAttribute("href") ?? null).toBe(link);
    }
    writes.length = 0;
    await submit();
    expect(writes).toEqual([{ path: "/status", method: "POST", body: { status: "CONFIRMED", expectedVersion: 7, contactChannel: "FACEBOOK" } }]);
  });

  it("keeps the window and the answer when the server refuses", async () => {
    await open(makeDetail(pickup));
    await click("Confirm");
    await contact("WhatsApp");
    onWrite = () => { throw new TypeError("Failed to fetch"); };
    await submit();
    expect(shown(dialog()!.querySelector('[role="alert"]'))).toContain("could not reach the shop");
    expect(shown(dialog()!.querySelector("input:checked")!.closest("label"))).toBe("WhatsApp");
  });

  it("follows an order that somebody else changed, but keeps a message that was changed here", async () => {
    await open(makeDetail(pickup));
    await click("Confirm");
    await contact("WhatsApp");
    onWrite = () => { server = makeDetail({ ...pickup, version: 8, fulfillmentDate: "2099-08-14", itemSubtotalCents: 9900, finalTotalCents: 9900 }); return Response.json({ code: "STALE_VERSION", message: "Order changed" }, { status: 409 }); };
    await submit();
    expect(field("Message").value).toBe(message.replace("torstai 13.8.", "perjantai 14.8.").replace("40 €", "99 €"));
    await type("Message", "See you!");
    onWrite = () => { server = makeDetail({ ...pickup, version: 9 }); return Response.json({ code: "STALE_VERSION", message: "Order changed" }, { status: 409 }); };
    await submit();
    expect(field("Message").value).toBe("See you!");
  });

  it("closes the message to the customer when the page changes", async () => {
    const page = makeDetail({ status: "PICKING", locale: "fi" });
    server = page;
    const show = () => act(async () => root.render(createElement("div", null, createElement(OrderDetailView, { initial: page, capabilities: all }), createElement(AdminToastRegion), createElement(CustomerMessageRegion))));
    await show();
    await click("Mark ready");
    await click("Write to Aino");
    expect(dialog()).not.toBeNull();
    address.path = "/admin/customers";
    await show();
    expect(dialog()).toBeNull();
    address.path = "/admin/orders/order-1";
  });

  it.each([
    ["Mark ready", { status: "PICKING", locale: "en" }, /^Hello Aino! Your berries are ready: Blueberry 5 l\. You can pick them up today by 20:00, Pickup point\./],
    ["Send out", { ...DELIVERY, status: "READY", locale: "fi" }, /^Hei Aino! Marjasi ovat matkalla: Mustikka 5 l\./],
  ] as const)("offers a message after %s, and opens nothing by itself", async (step, values, text) => {
    await open(makeDetail(values, { paid: 4500 }));
    await click(step);
    if (dialog()) await submit();
    expect(writes).toHaveLength(1);
    expect(dialog()).toBeNull();
    await click("Write to Aino");
    expect(field("Message").value).toMatch(text);
    expect(["Open text message", "Open WhatsApp", "Copy the message"].filter((name) => control(name, dialog()!))).toHaveLength(3);
    await click("Close");
    expect(dialog()).toBeNull();
    expect(writes).toHaveLength(1);
  });

  it.each([
    ["Mark ready", { status: "PICKING", locale: "fi" }, "Tiedot löydät täältä: [linkki]"],
    ["Send out", { ...DELIVERY, status: "READY", locale: "en" }, "You can find the details here: [link"],
  ] as const)("puts the order's link in the message after %s, and starts in the message (#1220)", async (step, values, line) => {
    const path = `/fi/order/${"0123456789abcdef".repeat(2)}`;
    onLink = () => Response.json({ data: { link: { state: "OPEN", path, endsAt: "2027-03-20T22:00:00.000Z", reviewAskedAt: null, formClosed: false }, review: null, reviewRejected: false, cannotAsk: null } });
    await open(makeDetail(values, { paid: 4500 }));
    await click(step);
    if (dialog()) await submit();
    await click("Write to Aino");
    expect(field("Message").value).toContain(line);
    expect(document.activeElement).toBe(field("Message"));
    expect(opens("Open text message")).toContain(path);
  });

  it("still offers email for that message when the order has no phone number (#1263)", async () => {
    await open(makeDetail({ status: "PICKING", locale: "fi", mobile: null, email: "aino@example.com", facebookProfile: "@aino.k" }));
    await click("Mark ready");
    await click("Write to Aino");
    expect(opens("Open email")).toMatch(/^mailto:aino@example\.com\?body=Hei Aino! Marjasi ovat valmiina:/);
    expect(opens("Open Facebook")).toBe("https://facebook.com/aino.k");
    expect(control("Open text message", dialog()!)).toBeUndefined();
  });
});

describe("the payment card", () => {
  it("shows no payment status or balance without payment access, but keeps the total (#455)", async () => {
    await open(withoutPayments(makeDetail()), { ...all, canRecordPayment: false });
    expect(shown(section("Payment"))).toMatch(/Total40 €Payments are hidden.*See payments/);
    expect(shown(section("Payment"))).not.toMatch(/Unpaid|To collect/);
  });

  it("offers a payment only while something is owed (#653)", async () => {
    await open(makeDetail({ status: "PICKED_UP" }, { paid: 1000 }));
    expect(control("Take payment")).toBeDefined();
    expect(shown(section("Payment"))).toContain("To collect30 €");
    for (const detail of [makeDetail({ status: "PICKED_UP" }, { paid: 4000 }), makeDetail({ status: "CANCELLED" }), makeDetail(NO_FEE)]) {
      await open(detail);
      expect(control("Take payment")).toBeUndefined();
    }
  });

  it("calls a missing delivery fee missing, never paid or 0 €, with the button that sets it (#923)", async () => {
    await open(makeDetail({ ...NO_FEE, status: "READY" }));
    expect(shown(section("Payment"))).toMatch(/Fee missing.*DeliveryNot setTo collectNot known yet/);
    expect(section("Payment").querySelector(".ui-badge-good")).toBeNull();
    expect(control("Send out")).toBeUndefined();
    onWrite = () => { server = makeDetail(DELIVERY); return saved(); };
    await click("Set delivery fee");
    await submit();
    expect(writes).toEqual([]);
    await type("Fee", "5,50");
    expect(shown(dialog())).toContain("New total45,50 €");
    await submit();
    expect(writes).toEqual([{ path: "/delivery-fee", method: "PUT", body: { expectedVersion: 7, deliveryFeeCents: 550 } }]);
    expect(control("Send out")).toBeDefined();
  });

  it("sets a missing fee on a delivered order once, and only with orders.update (#717)", async () => {
    await open(makeDetail({ ...NO_FEE, status: "DELIVERED" }));
    expect(control("Set delivery fee")).toBeDefined();
    for (const [detail, capabilities] of [[makeDetail({ ...DELIVERY, status: "DELIVERED" }), all], [makeDetail({ ...NO_FEE, status: "CANCELLED" }), all], [makeDetail({ ...NO_FEE, status: "DELIVERED" }), { ...all, canUpdate: false }]] as const) {
      await open(detail, capabilities);
      expect(control("Set delivery fee")).toBeUndefined();
    }
  });

  it("offers a return only with orders.refund, while the shop holds money, on an order that is over (#523)", async () => {
    const refunder = { ...none, canRecordRefund: true };
    const offered = async (detail: OrderDetail, capabilities = refunder) => { await open(detail, capabilities); return (await menu()).includes("Return money"); };
    expect(await offered(makeDetail({ status: "PICKED_UP" }, { paid: 4000 }))).toBe(true);
    expect(await offered(makeDetail({ status: "PICKED_UP" }, { paid: 4000, returned: 1000 }))).toBe(true);
    expect(await offered(makeDetail({ status: "PICKED_UP" }, { paid: 4000, returned: 4000 }))).toBe(false);
    expect(await offered(makeDetail({ status: "READY" }, { paid: 4000 }))).toBe(false);
    expect(await offered(makeDetail({ status: "PICKED_UP" }, { paid: 4000 }), { ...all, canRecordRefund: false })).toBe(false);
  });

  it("says when the time for returns ends, and offers a late return only with the override (#654)", async () => {
    const refunder = { ...none, canRecordRefund: true };
    const handedOver = (completedAt: string | null, refundWindowDays = 3) => makeDetail({ status: "PICKED_UP", completedAt }, { paid: 4000, refundWindowDays });
    await open(handedOver(new Date(Date.now() - 60_000).toISOString()), refunder);
    expect(await menu()).toContain("Return money");
    expect(shown()).toMatch(/Money can be returned until .*, 23\.59\./);

    // Handed over 21 Sep 14.00 in Helsinki, so three days end on 24 Sep.
    await open(handedOver("2026-09-21T11:00:00.000Z"), refunder);
    expect((await menu()).join()).not.toMatch(/Return/);
    expect(shown()).toMatch(/The time for returns ended 24 Sept?.*, 23\.59\./);
    await open(handedOver("2026-09-21T11:00:00.000Z"), { ...refunder, canOverrideRefundWindow: true });
    await choose("Return money late");
    expect(shown(dialog())).toContain("recorded as a late return");

    await open(handedOver(null), { ...refunder, canOverrideRefundWindow: true });
    expect(shown()).toContain("The time for returns has passed");
    await open(handedOver("2026-09-21T11:00:00.000Z", 0), refunder);
    expect(await menu()).toContain("Return money");
    expect(shown()).not.toMatch(/time for returns|can be returned/);
  });

  it("asks for nothing on a no-show, and returns what it holds whatever the refund window (#716, #718)", async () => {
    await open(makeDetail({ status: "NO_SHOW", completedAt: null }, { paid: 1000, refundWindowDays: 1 }));
    expect(shown(section("Payment"))).toContain("10 € to return");
    expect(shown(section("Payment"))).not.toMatch(/Unpaid|30 €|time for returns/);
    expect(control("Return 10 €")).toBeDefined();
    await open(makeDetail({ status: "NO_SHOW" }));
    expect(shown(section("Payment"))).toContain("Nothing owed");
  });

  it("makes the return the main button when it is the next step (#1114)", async () => {
    const isMain = (name: string) => control(name)!.classList.contains("ui-button-main");
    const cancelled = (more: Parameters<typeof makeDetail>[1]) => makeDetail({ status: "CANCELLED" }, more);
    await open(cancelled({ paid: 4000 }));
    expect(isMain("Return 40 €")).toBe(true);
    expect(document.querySelectorAll(".ui-button-main")).toHaveLength(1);
    await open(cancelled({ paid: 4000 }), { ...all, canRecordRefund: false });
    expect(control("Return 40 €")).toBeUndefined();
    await open(cancelled({ paid: 4000, returned: 4000 }));
    expect(document.querySelector(".ui-button-main")).toBeNull();
    // Without payment access nobody knows whether there is money to return.
    await open(withoutPayments(cancelled({ paid: 4000 })));
    expect(isMain("Return money")).toBe(false);
  });

  it("records a return with the method of the last payment (#523)", async () => {
    await open(makeDetail({ status: "PICKED_UP" }, { paid: 4000 }));
    await choose("Return money");
    expect(field("Amount").value).toBe("40");
    await type("Amount", "12,35");
    await submit();
    expect(writes).toEqual([]);
    await type("Reason", " Crushed berries ");
    await submit();
    expect(writes).toEqual([{ path: "/refund", method: "POST", body: { amountCents: 1235, method: "MOBILEPAY", reason: "Crushed berries", idempotencyKey: expect.any(String) } }]);
  });
});

describe("extra money after the order got smaller (#600)", () => {
  // Paid 70 €, and the order now costs 40 €.
  const smaller = (more: Partial<OrderDetail["order"]> = {}, returned = 0) => makeDetail(more, { paid: 7000, returned });

  it("shows what to return, and returns no more than that before the handover", async () => {
    await open(smaller());
    expect(shown(section("Payment"))).toContain("30 € to return");
    expect(await menu()).not.toContain("Return money");
    await click("Return 30 €");
    expect([field("Amount").value, field("Reason").value]).toEqual(["30", "Order changed after the payment"]);
    expect(shown(dialog())).toContain("The order stays as it is.");
    await type("Amount", "31");
    await submit();
    expect(shown(dialog())).toContain("Only 30 € was paid too much.");
    expect(writes).toEqual([]);
    await type("Amount", "30");
    await submit();
    expect(writes).toEqual([{ path: "/refund", method: "POST", body: { amountCents: 3000, method: "MOBILEPAY", reason: "Order changed after the payment", idempotencyKey: expect.any(String) } }]);
  });

  it("then shows an ordinary paid order", async () => {
    await open(smaller({}, 3000));
    expect(shown(section("Payment"))).toMatch(/Paid.*Returned.*30 €.*Paid.*40 €/);
    expect(shown(section("Payment"))).not.toMatch(/to return|Partly/);
    expect(control("Hand over")).toBeDefined();
  });

  it("only tells somebody who may not return money, and nothing to somebody without payment access", async () => {
    await open(smaller(), { ...all, canRecordRefund: false });
    expect(shown(section("Payment"))).toContain("30 € to return");
    expect(control("Return 30 €")).toBeUndefined();
    await open(withoutPayments(smaller()));
    expect(shown()).not.toContain("to return");
  });

  it("offers the extra money first after the handover", async () => {
    await open(smaller({ status: "PICKED_UP", completedAt: new Date().toISOString() }));
    await click("Return 30 €");
    expect(field("Amount").value).toBe("30");
  });

  it("says what must go back when the price changes", async () => {
    await open(makeDetail({ status: "CONFIRMED" }, { paid: 4000 }));
    await choose("Change price");
    expect(shown(dialog())).not.toContain("after this");
    await type("Berries", "25");
    expect(shown(dialog())).toContain("already paid 40 €. Return 15 € after this.");
  });
});

describe("taking a payment", () => {
  const methods = () => [...dialog()!.querySelectorAll<HTMLInputElement>("input[type=radio]")].map(({ value }) => value);

  it("offers only the methods that are turned on, also for a return (#926)", async () => {
    await open(makeDetail({}, { paymentMethods: ["CARD", "CASH"] }));
    await click("Take payment");
    expect(methods()).toEqual(["CASH", "CARD"]);
    // The payment's own method is off now.
    await open(makeDetail({ status: "PICKED_UP" }, { paid: 4000, paymentMethods: ["CARD"] }));
    await choose("Return money");
    expect(methods()).toEqual(["CARD"]);
    await open(makeDetail({}, { paymentMethods: [] }));
    await click("Take payment");
    await submit();
    expect(shown(dialog())).toContain("No payment method is turned on");
    expect(writes).toEqual([]);
  });

  it("refuses an amount that is wrong or more than is owed", async () => {
    await open(makeDetail());
    await click("Take payment");
    for (const amount of ["", "0", "abc", "40,01", "12,345"]) { await type("Amount", amount); await submit(); }
    expect(writes).toEqual([]);
    expect(dialog()!.querySelector("[aria-invalid]")).not.toBeNull();
  });

  it("sends the same key and amount after a lost answer, and a new key from the next dialog (#791)", async () => {
    await open(makeDetail());
    await click("Take payment");
    await type("Amount", "30");
    // It was saved, so less is left now than the amount that is sent again.
    onWrite = lost(makeDetail({}, { paid: 3000 }));
    await submit();
    expect(shown(dialog())).toMatch(/will not be recorded twice.*Left to pay10 €/);
    onWrite = saved;
    await submit();
    expect(dialog()).toBeNull();
    await click("Take payment");
    await submit();
    const bodies = writes.map(({ body }) => body);
    expect(bodies.map(({ amountCents }) => amountCents)).toEqual([3000, 3000, 1000]);
    expect(bodies[0].idempotencyKey).toMatch(/^[0-9a-f-]{36}$/);
    expect(bodies[1].idempotencyKey).toBe(bodies[0].idempotencyKey);
    expect(bodies[2].idempotencyKey).not.toBe(bodies[0].idempotencyKey);
  });

  it("closes with an explanation when nothing is left to pay after a lost answer (#791)", async () => {
    await open(makeDetail());
    await click("Take payment");
    onWrite = lost(makeDetail({}, { paid: 4000 }));
    await submit();
    expect(dialog()).toBeNull();
    expect(shown()).toMatch(/could not reach the shop.*already done/i);
  });

  it("keeps the key after a refusal, and treats a server failure like a lost answer (#791)", async () => {
    await open(makeDetail());
    await click("Take payment");
    onWrite = () => Response.json({ code: "PAYMENT_EXCEEDS_TOTAL", message: "Payment exceeds order total" }, { status: 409 });
    await submit();
    expect(shown(dialog())).toContain("Payment exceeds order total");
    onWrite = () => new Response("<html>Bad gateway</html>", { status: 502 });
    await submit();
    expect(shown(dialog())).toContain("will not be recorded twice");
    expect(new Set(writes.map(({ body }) => body.idempotencyKey)).size).toBe(1);
  });
});

describe("handing over (#924)", () => {
  const tomorrow = () => subtractCalendarDays(shopToday(), -1);

  it("takes one click for a paid order for today", async () => {
    for (const [order, button, status] of [[{}, "Hand over", "PICKED_UP"], [{ ...DELIVERY, status: "OUT_FOR_DELIVERY" }, "Mark delivered", "DELIVERED"]] as const) {
      writes = [];
      await open(makeDetail(order, { paid: 4500 }));
      await click(button);
      expect(dialog()).toBeNull();
      expect(writes).toEqual([{ path: "/status", method: "POST", body: { status, expectedVersion: 7 } }]);
    }
  });

  it("takes the money and hands over in one request, or leaves it for later", async () => {
    for (const [button, payment] of [["Take 40 € and hand over", { payment: { amountCents: 4000, method: "MOBILEPAY" } }], ["Hand over, pay later", {}]] as const) {
      writes = [];
      await open(makeDetail());
      await click("Hand over");
      expect(writes).toEqual([]);
      expect(shown(dialog())).toContain("To collect40 €");
      if (button.startsWith("Take")) await submit(); else await click(button);
      expect(writes).toEqual([{ path: "/handover", method: "POST", body: { expectedVersion: 7, idempotencyKey: expect.any(String), ...payment } }]);
    }
  });

  it("asks somebody who may not take payments, without offering it", async () => {
    await open(makeDetail({ ...DELIVERY, status: "OUT_FOR_DELIVERY" }), { ...none, canTransition: true });
    await click("Mark delivered");
    expect(shown(dialog())).toContain("45 €");
    expect(dialog()!.querySelector("input")).toBeNull();
    await submit();
    expect(writes[0].body).not.toHaveProperty("payment");
  });

  it("warns somebody without payment access about an unpaid order, without the amount", async () => {
    for (const [order, button, done] of [[{}, "Hand over", "Handed over"], [{ ...DELIVERY, status: "OUT_FOR_DELIVERY" }, "Mark delivered", "Delivered"]] as const) {
      writes = [];
      await open({ ...withoutPayments(makeDetail(order)), handoverUnpaid: true }, { ...none, canTransition: true });
      await click(button);
      expect(writes).toEqual([]);
      expect(shown(dialog())).toContain("The order is not paid.");
      expect(shown(dialog())).not.toContain("€");
      expect(control(`${button}, pay later`, dialog()!)).toBeDefined();
      await submit();
      expect(writes).toEqual([{ path: "/handover", method: "POST", body: { expectedVersion: 7, idempotencyKey: expect.any(String) } }]);
      expect(shown()).toContain(`${done}. The order is still unpaid.`);
    }
    // Sending out asks nobody about money: it is collected at the door.
    writes = [];
    await open({ ...withoutPayments(makeDetail(DELIVERY)), handoverUnpaid: true }, { ...none, canTransition: true });
    await click("Send out");
    expect(writes[0].path).toBe("/status");
    // The server says nothing about a paid order.
    writes = [];
    await open(withoutPayments(makeDetail({}, { paid: 4000 })), { ...none, canTransition: true });
    await click("Hand over");
    expect(writes[0].path).toBe("/status");
  });

  it("asks before the planned day and names it, without an amount when payments are hidden", async () => {
    await open(withoutPayments(makeDetail({ fulfillmentDate: tomorrow() })), { ...none, canTransition: true });
    await click("Hand over");
    expect(shown(dialog())).toContain("This order is for tomorrow.");
    expect(shown(dialog())).not.toContain("€");
    await submit();
    expect(writes[0].path).toBe("/handover");

    await open(makeDetail({ ...DELIVERY, fulfillmentDate: tomorrow() }, { paid: 4500 }));
    await click("Send out");
    await submit();
    expect(writes[1]).toEqual({ path: "/status", method: "POST", body: { status: "OUT_FOR_DELIVERY", expectedVersion: 7 } });
  });
});

describe("nobody home (#1114)", () => {
  const onItsWay = makeDetail({ ...DELIVERY, status: "OUT_FOR_DELIVERY" });
  const request = { path: "/delivery-exception", method: "POST", body: { type: "CUSTOMER_UNAVAILABLE", nextAction: "Try again or call the customer" } };

  it("is recorded in one click, and the order stays on its way", async () => {
    await open(onItsWay);
    expect(control("Mark delivered")).toBeDefined();
    await click("Nobody home");
    expect(writes).toEqual([request]);
    expect(dialog()).toBeNull();
    expect(shown()).toContain("Nobody home is recorded. The order is still on its way.");
    expect(control("Mark delivered")).toBeDefined();
  });

  it("is offered only on the way, with orders.transition", async () => {
    await open(onItsWay, { ...all, canTransition: false });
    expect(control("Nobody home")).toBeUndefined();
    for (const status of ["READY", "DELIVERED"] as const) {
      await open(makeDetail({ ...DELIVERY, status }));
      expect(control("Nobody home"), status).toBeUndefined();
    }
  });

  it("does not promise that a repeat is safe after a lost answer", async () => {
    await open(onItsWay);
    onWrite = lost(onItsWay);
    await click("Nobody home");
    expect(shown()).toContain("Check the order before you try again.");
    expect(writes).toEqual([request]);
  });
});

describe("cancelling", () => {
  const outcomes = () => [...(field("What happened") as unknown as HTMLSelectElement).options].map(({ value }) => value);

  it("offers only what the order's status allows, and needs a reason", async () => {
    for (const [order, expected] of [
      [{ status: "NEW" }, ["CUSTOMER_DECLINED", "CANCELLED"]],
      [{ status: "CONFIRMED" }, ["CANCELLED_BY_CUSTOMER", "CANCELLED"]],
      [{ ...DELIVERY, status: "OUT_FOR_DELIVERY" }, ["CANCELLED_BY_CUSTOMER", "NO_SHOW", "REJECTED"]],
    ] as const) {
      await open(makeDetail(order));
      await choose("Cancel order");
      expect(outcomes()).toEqual(expected);
    }
    await submit();
    expect(writes).toEqual([]);
    await type("What happened", "NO_SHOW");
    await type("Reason", "Nobody home");
    await submit();
    expect(writes).toEqual([{ path: "/status", method: "POST", body: { status: "NO_SHOW", reason: "Nobody home", expectedVersion: 7 } }]);
  });

  describe("when the customer asked (#1221)", () => {
    const asked = { cancelAskedAt: "2026-12-20T07:50:00.000Z" };
    const note = () => [...document.querySelectorAll(".ui-note")].map((element) => shown(element)).find((text) => text.includes("Asked on the order’s page")) ?? null;

    it("says so above the order until the berries leave the shop, and offers the decision only with orders.transition", async () => {
      await open(makeDetail({ ...asked, status: "CONFIRMED" }));
      expect(note()).toBe("Aino can’t come. Asked on the order’s page to cancel, 20 Dec, 09.50. The berries stay reserved until you decide.Cancel orderKeep the order");
      await open(makeDetail({ ...DELIVERY, ...asked, status: "READY" }), { ...all, canTransition: false });
      expect(note()).toBe("Aino can’t take the delivery. Asked on the order’s page to cancel, 20 Dec, 09.50. The berries stay reserved until you decide.");
      for (const status of ["OUT_FOR_DELIVERY", ...CLOSED_ORDER_STATUSES] as const) {
        await open(makeDetail({ ...DELIVERY, ...asked, status }));
        expect(note()).toBeNull();
      }
    });

    it.each([[{}, "Aino can’t come."], [DELIVERY, "Aino can’t take the delivery."]] as const)("warns before the order is confirmed, and only then (#1401): %#", async (way, title) => {
      await open(makeDetail({ ...way, ...asked, status: "NEW" }));
      await click("Confirm");
      expect(shown(dialog())).toContain(`${title} Asked on the order’s page to cancel.`);
      await open(makeDetail({ ...way, status: "NEW" }));
      await click("Confirm");
      expect(shown(dialog())).not.toContain("to cancel");
    });

    it.each([["NEW", "CUSTOMER_DECLINED", {}, "Can’t come."], ["CONFIRMED", "CANCELLED_BY_CUSTOMER", DELIVERY, "Can’t take the delivery."]] as const)("cancels as the customer's wish, with the reason filled in: %s", async (status, to, way, why) => {
      await open(makeDetail({ ...way, ...asked, status }));
      await click("Cancel order");
      expect(control("Keep order", dialog()!)).toBeUndefined();
      await submit();
      expect(writes).toEqual([{ path: "/status", method: "POST", body: { status: to, reason: `${why} Asked on the order’s page.`, expectedVersion: 7 } }]);
    });

    it("keeps the order only after staff say how they contacted the customer", async () => {
      await open(makeDetail({ ...asked, status: "CONFIRMED" }));
      await click("Keep the order");
      await submit();
      expect(shown(dialog())).toContain("Choose how you contacted Aino.");
      expect(writes).toEqual([]);
      await act(async () => [...dialog()!.querySelectorAll("label")].find((label) => shown(label) === "Phone")!.querySelector("input")!.click());
      server = makeDetail({ status: "CONFIRMED", version: 8 });
      await submit();
      expect(writes).toEqual([{ path: "/keep", method: "POST", body: { expectedVersion: 7, contactChannel: "PHONE" } }]);
      expect(note()).toBeNull();
      expect(shown()).toContain("The order is kept");
    });

    it("tells in the activity who asked and who kept it", () => {
      const describe = (action: string, details: object) => describeActivity({ action, actor: "public", detailsJson: JSON.stringify(details) });
      expect(describe("order.cancel_asked", { fulfillmentMethod: "PICKUP" }).title).toBe("Asked to cancel: can’t come");
      expect(describe("order.cancel_asked", { fulfillmentMethod: "DELIVERY" }).title).toBe("Asked to cancel: can’t take the delivery");
      expect(describe("order.cancel_request_kept", { contactChannel: "SMS" })).toEqual({ title: "Kept the order", lines: ["How the customer was contacted: Text message"] });
    });
  });

  it("says who on the waiting list can get the litres that came free, only to a reader of the list (#1197)", async () => {
    const cancel = async (more: { canReadWaitingList?: boolean }) => {
      await open(makeDetail({ status: "CONFIRMED", fulfillmentDate: "2099-08-13" }), all, more);
      await choose("Cancel order");
      await type("What happened", "CANCELLED");
      await type("Reason", "Rain");
      await submit();
      await act(async () => {});
    };
    toContact = 1;
    await cancel({});
    expect(waitingReads).toEqual([]);
    expect(shown()).toContain("R-1001 cancelled");

    await cancel({ canReadWaitingList: true });
    expect(waitingReads).toEqual(["/api/admin/waiting-list/days?from=2099-08-13&to=2099-08-13&productId=p1"]);
    expect(shown()).toContain("R-1001 cancelled. 5 L free for 13 Aug 2099. 1 person who waits can get them");
    expect(control("See who")!.getAttribute("href")).toBe("/admin/waiting-list?view=to_contact&productId=p1");

    toContact = 0;
    await cancel({ canReadWaitingList: true });
    expect(shown()).not.toContain("can get them");
  });

  it("shows how the order ended instead of its progress", async () => {
    await open(makeDetail({ status: "CANCELLED_BY_CUSTOMER", statusReason: "Found berries elsewhere" }));
    expect(document.querySelector('[aria-label="Order progress"]')).toBeNull();
    expect(shown()).toMatch(/Cancelled by the customer at \d\d\.\d\d.*Reason: Found berries elsewhere\. 5 L went back on sale\./);
  });

  it("keeps an order that holds money from being deleted", async () => {
    await open(makeDetail({}, { paid: 1000 }));
    await choose("Delete for good");
    expect(shown(dialog())).toContain("cannot be deleted");
    expect(control("Delete for good", dialog()!)).toBeUndefined();
  });

  it("deletes for good only with a reason and the order's number (#1120)", async () => {
    await open(makeDetail());
    await choose("Delete for good");
    expect(shown(dialog())).toContain("Do not write names, phone numbers or other customer details.");
    await submit();
    await type("Reason", "Test order");
    await type("Order number", "R-1002");
    await submit();
    expect(writes).toEqual([]);
    expect(field("Order number").getAttribute("aria-invalid")).toBe("true");
    expect(field("Reason").getAttribute("aria-invalid")).toBeNull();
    await type("Order number", "r-1001 ");
    await submit();
    expect(writes).toEqual([{ path: "", method: "DELETE", body: { publicReference: "r-1001", reason: "Test order" } }]);
  });
});

describe("changing the price", () => {
  it("locks the item price without orders.pricing and always needs a reason (#603)", async () => {
    for (const canChangeItemPrice of [false, true]) {
      await open(makeDetail({ ...NO_FEE, status: "CONFIRMED" }), { ...none, canUpdate: true, canChangeItemPrice });
      await choose("Change price");
      expect(field("Berries").readOnly).toBe(!canChangeItemPrice);
      expect(field("Delivery fee").readOnly).toBe(false);
    }
    await type("Berries", "35");
    await submit();
    expect(writes).toEqual([]);
    await type("Reason", "Regular customer");
    await submit();
    expect(writes).toEqual([{ path: "/pricing", method: "PUT", body: { expectedVersion: 7, itemSubtotalCents: 3500, deliveryFeeCents: null, reason: "Regular customer" } }]);
  });

  it("is not offered to somebody who can change neither amount (#963)", async () => {
    const staff = { ...none, canUpdate: true };
    const offered = async (detail: OrderDetail, capabilities = staff) => { await open(detail, capabilities); return (await menu()).includes("Change price"); };
    expect(await offered(makeDetail())).toBe(false);
    expect(await offered(makeDetail({ ...DELIVERY, status: "OUT_FOR_DELIVERY" }))).toBe(false);
    expect(await offered(makeDetail(DELIVERY, { paid: 1000 }))).toBe(false);
    expect(await offered(makeDetail(DELIVERY))).toBe(true);
    expect(await offered(makeDetail(), { ...staff, canChangeItemPrice: true })).toBe(true);
    expect(await offered(makeDetail({ ...DELIVERY, status: "OUT_FOR_DELIVERY" }), { ...staff, canOverrideDeliveryFee: true })).toBe(true);
  });

  it("cannot leave the fee open once the order is on its way (#794)", async () => {
    for (const [status, sent] of [["OUT_FOR_DELIVERY", 0], ["READY", 1]] as const) {
      await open(makeDetail({ ...DELIVERY, status }));
      await choose("Change price");
      await type("Delivery fee", "");
      await type("Reason", "Not agreed");
      await submit();
      expect(writes, status).toHaveLength(sent);
    }
  });
});

describe("who is ordering (#1177)", () => {
  const matti = { id: "c1", name: "Matti Virtanen", version: 3, orders: 14 };
  const OWNER: NonNullable<OrderDetail["whoOrders"]> & { kind: "OWNER" } = { kind: "OWNER", customer: matti, fields: ["mobile"], emptied: ["mobile"] };
  const waiting = (whoOrders: OrderDetail["whoOrders"] = OWNER, order = {}) => makeDetail({ status: "NEW", customerId: null, customerName: "Sari Virtanen", ...order }, { identityReview: { reason: "ANOTHER_NAME", candidateIdsJson: "[]" }, whoOrders });
  const question = () => document.querySelector<HTMLElement>(".ui-entry-ask")!;
  const answers = () => controls(question()).map(nameOf);
  const mayAll = { canChangeCustomers: true, canReadCustomers: true };
  const sent = (answer: unknown) => [{ path: "/customer-identity", method: "POST", body: { expectedVersion: 7, answer } }];

  it("asks above the order, and offers no profile yet", async () => {
    await open(waiting(), all, mayAll);
    expect(shown(question())).toContain("Who is ordering? This number belongs to Matti Virtanen, 14 orders, but the name on the order is “Sari Virtanen”. If you are not sure, call and ask.");
    expect(answers()).toEqual(["Matti Virtanen", "Sari, they share the number", "Sari, new owner of the number"]);
    expect(control("Profile")).toBeUndefined();
  });

  it.each([
    ["Matti Virtanen", "CUSTOMER", "Saved under Matti Virtanen"],
    ["Sari, they share the number", "SHARED", "Saved under Matti Virtanen. “Sari Virtanen” is now on the profile too"],
  ])("“%s” is saved at once, with the versions it was asked for", async (name, answer, toast) => {
    await open(waiting(), all, mayAll);
    onWrite = () => { server = makeDetail({ status: "NEW", customerName: "Sari Virtanen", version: 8 }, { savedUnder: "Matti Virtanen", customerHistory: { ordersBefore: 14, usually: "PICKUP" } }); return saved(); };
    await click(name);
    expect(writes).toEqual(sent({ answer, customerId: "c1", version: 3 }));
    expect(shown(document.querySelector(".ui-toast"))).toContain(toast);
    expect(answers()).toEqual([]);
    expect(shown(section("Customer"))).toContain("Saved underMatti Virtanen");
    expect(shown(section("Customer"))).toContain("+358 40 123 4567");
    // Now it can be confirmed.
    await click("Confirm");
    expect(dialog()).not.toBeNull();
  });

  it("asks once more about a new owner", async () => {
    await open(waiting(), all, mayAll);
    await click("Sari, new owner of the number");
    expect(writes).toEqual([]);
    expect(shown(dialog())).toContain("Is Sari the new owner of the number?");
    expect(shown(dialog())).toContain("Sari Virtanen becomes a new customer with this order. The number leaves the profile of Matti Virtanen. Matti then has no phone number saved. The old orders of Matti stay.");
    await submit();
    expect(writes).toEqual(sent({ answer: "NEW_OWNER", customerId: "c1", version: 3 }));
    expect(shown(document.querySelector(".ui-toast"))).toContain("Sari Virtanen is a new customer");
  });

  it("does not say that Matti loses a number he does not show", async () => {
    await open(waiting({ ...OWNER, fields: ["mobile", "email"], emptied: [] }, { email: "sari@example.com" }), all, mayAll);
    expect(shown(question())).toContain("This number and email belong to Matti Virtanen");
    await click("Sari, new owner of the number and email");
    expect(shown(dialog())).toContain("The number and email leave the profile of Matti Virtanen. The old orders");
  });

  it.each([[false], [true]])("leads Confirm to the question (phone: %s)", async (phone) => {
    if (phone) usePhoneScreen();
    await open(waiting(), all, mayAll);
    await click("Confirm");
    expect(dialog()).toBeNull();
    expect(writes).toEqual([]);
    expect(shown()).toContain("Not confirmed. Answer the question about the customer first.");
    expect(document.activeElement).toBe(question());
    if (phone) expect(shown()).toContain("Next: confirm");
    else expect(await menu()).toContain("Cancel order");
  });

  it("offers only what the person may do", async () => {
    await open(waiting(), all, { canReadCustomers: true });
    expect(answers()).toEqual(["Matti Virtanen"]);
    expect(shown(question())).toContain("Another answer needs the permission");
    await open({ ...waiting(), whoOrders: undefined }, none);
    expect(shown()).toMatch(/Who is ordering\? Somebody with the permission .* must answer/);
    expect(control("Confirm")).toBeUndefined();
  });

  it("asks which of two customers, and each other question", async () => {
    const anna = { id: "c2", name: "Anna Laine", version: 1, orders: 1 };
    await open(waiting({ kind: "CHOOSE", field: null, customers: [matti, anna] }), all, mayAll);
    expect(shown(question())).toContain("The contact details belong to Matti Virtanen and Anna Laine. The name on the order is “Sari Virtanen”.");
    await click("Anna Laine, 1 order");
    expect(writes).toEqual(sent({ answer: "CUSTOMER", customerId: "c2", version: 1 }));
    await open(waiting({ kind: "CHOOSE", field: "mobile", customers: [matti, anna] }), all, mayAll);
    expect(shown(question())).toContain("2 profiles have this number.");
    writes = [];
    await open(waiting({ kind: "SAME_NAME", customers: [{ ...matti, saved: null }] }), all, mayAll);
    await click("No, a new customer");
    expect(writes).toEqual(sent({ answer: "NEW_CUSTOMER", customerIds: ["c1"] }));
    writes = [];
    await open(waiting({ kind: "FITS", customer: matti }), all, mayAll);
    await click("Save under Matti Virtanen");
    expect(writes).toEqual(sent({ answer: "CUSTOMER", customerId: "c1", version: 3 }));
    writes = [];
    await open(waiting({ kind: "NEW" }), all, mayAll);
    await click("Save as a new customer");
    expect(writes).toEqual(sent({ answer: "NEW_CUSTOMER", customerIds: [] }));
  });

  it("shows the order as it is now when somebody else was faster", async () => {
    await open(waiting(), all, mayAll);
    onWrite = () => { server = makeDetail({ status: "NEW", version: 8 }); return Response.json({ code: "IDENTITY_REVIEW_NOT_PENDING", message: "x" }, { status: 409 }); };
    await click("Sari, new owner of the number");
    await submit();
    expect(dialog()).toBeNull();
    expect(shown()).toContain("Somebody already answered who is ordering. The newest version is shown now.");
    expect(answers()).toEqual([]);
  });

  it("asks the new question when the customer changed", async () => {
    await open(waiting(), all, mayAll);
    onWrite = () => { server = waiting({ ...OWNER, customer: { ...matti, version: 4 } }); return Response.json({ code: "CUSTOMER_QUESTION_OPEN", message: "x" }, { status: 409 }); };
    await click("Matti Virtanen");
    expect(shown()).toContain("Something changed since the question was asked.");
    writes = [];
    onWrite = saved;
    await click("Matti Virtanen");
    expect(writes).toEqual(sent({ answer: "CUSTOMER", customerId: "c1", version: 4 }));
  });

  it("says on a phone who the order is saved under", async () => {
    usePhoneScreen();
    await open(makeDetail({ customerName: "Sari Virtanen" }, { savedUnder: "Matti Virtanen" }), all, mayAll);
    expect(shown()).toContain("Saved under Matti Virtanen");
  });

  it.each([[false], [true]])("says that the customer ticked the box for offers, until somebody closes it (phone: %s) (#1499)", async (phone) => {
    if (phone) usePhoneScreen();
    const text = "Ticked “I want offers”. Not on the offers list yet. Ask the customer. A manager can then add it on the profile.";
    await open(makeDetail({ id: `offers-${phone}` }), all, mayAll);
    expect(shown()).not.toContain("I want offers");
    await open(makeDetail({ id: `offers-${phone}` }, { wantsOffers: true }), all, mayAll);
    expect(shown()).toContain(text);
    await click("Close message");
    expect(shown()).not.toContain("I want offers");
  });

  it("tells in the activity what was answered, also for older entries", async () => {
    const entry = (id: string, details: unknown) => ({ id, action: "order.customer_identity_resolved", actor: "a", createdAt: new Date().toISOString(), detailsJson: JSON.stringify(details) });
    await open(makeDetail({}, { audit: [entry("1", { customerId: "c1", answer: "NEW_OWNER" }), entry("2", { customerId: "c1", reason: "Same phone" })] }));
    await click("Activity 2");
    expect(shown()).toContain("Answered who is ordering");
    expect(shown()).toContain("A new customer, who took over the contact details");
    expect(shown()).toContain("Chose who the customer is");
    expect(shown()).toContain("Same phone");
  });
});

describe("the customer's message (#1156)", () => {
  const TITLE = "Message from the customer";
  const texts = () => [...document.querySelectorAll("h2")].map((heading) => heading.textContent);

  it("stands whole above the berries, as plain text and apart from the staff notes", async () => {
    const message = "I will come at 17.30.\n<b>Call</b> first.";
    await open(makeDetail({ notes: ` ${message}\n` }));
    expect(section(TITLE).querySelector("p")!.textContent).toBe(message);
    expect(section(TITLE).querySelector("b")).toBeNull();
    expect(texts().indexOf(TITLE)).toBeLessThan(texts().indexOf("Berries"));
    expect(shown(document.querySelector('[aria-label="Notes and activity"]'))).toContain("No notes yet.");
  });

  it("comes after the customer and before the berries on a phone", async () => {
    usePhoneScreen();
    await open(makeDetail({ notes: "I will come at 17.30." }));
    const page = shown(document.querySelector("main"));
    expect(page.indexOf("Aino Korhonen")).toBeLessThan(page.indexOf(TITLE));
    expect(page.indexOf(TITLE)).toBeLessThan(page.indexOf("Berries"));
  });

  it.each([
    ["no message", { notes: null }],
    ["only spaces", { notes: " \n " }],
    ["a past order, where staff wrote the reason", { notes: "Sold at the market", historicalEntry: true }],
  ])("has no card with %s", async (_, order) => {
    await open(makeDetail(order));
    expect(shown()).not.toContain(TITLE);
    expect(shown()).not.toContain("Sold at the market");
  });
});

describe("notes and activity (#936)", () => {
  const at = "2026-12-18T10:00:00.000Z";
  const entry = (id: string, action: string, details: object, actorName: string | null = "Shop Admin") => ({ id, action, actor: actorName ? "admin@example.com" : "public", actorName, createdAt: at, detailsJson: JSON.stringify(details) });

  it("says who did what and when, with old and new values, for every entry", async () => {
    const audit = [
      entry("1", "order.updated", { before: { quantity: 1, volumeMl: 5000, fulfillmentDate: "2026-12-18", itemSubtotalCents: 4000, locale: "fi" }, after: { quantity: 2, volumeMl: 10000, fulfillmentDate: "2026-12-20", itemSubtotalCents: 7500, locale: "en" }, adjustmentReason: "Bigger order" }),
      entry("2", "order.status_changed", { from: "NEW", to: "CONFIRMED", contactChannel: "SMS" }),
      ...Array.from({ length: 10 }, (_, index) => entry(`n${index}`, "order.note_added", {})),
      entry("3", "order.created", { wantsOffers: true }, null),
    ];
    await open(makeDetail({}, { audit }));
    await click(`Activity ${audit.length}`);
    const items = [...document.querySelectorAll(".ui-order-entries li")].map((item) => shown(item));
    expect(items).toHaveLength(audit.length);
    for (const text of ["Quantity: from 1 to 2", "Volume: from 5 L to 10 L", "Day: from 18 Dec to 20 Dec", "Price of the berries: from 40 € to 75 €", "Language: from Finnish to English", "Reason: Bigger order", "Shop Admin, 18 Dec, 12.00"]) expect(items[0]).toContain(text);
    expect(items[1]).toContain("Status: from New to Confirmed");
    expect(items[1]).toContain("How the customer was contacted: Text message");
    expect(items.at(-1)).toMatch(/Ordered in the web shop.*Ticked the box for offers.*Customer, 18 Dec/);
  });

  it("still says email for an order that was confirmed by email before #1263", async () => {
    await open(makeDetail({ contactChannel: "EMAIL" }, { audit: [entry("1", "order.status_changed", { from: "NEW", to: "CONFIRMED", contactChannel: "EMAIL" })] }));
    await click("Activity 1");
    expect(shown(document.querySelector(".ui-order-entries"))).toContain("How the customer was contacted: Email");
  });

  it("shows no amounts when the server left them out", async () => {
    await open(withoutPayments(makeDetail({}, { audit: [entry("1", "order.payment_recorded", {}), entry("2", "order.pricing_updated", { reason: "Discount" })] })));
    await click("Activity 2");
    const text = shown(document.querySelector(".ui-order-entries"));
    expect(text).toMatch(/Took a payment.*Changed the price.*Discount/);
    expect(text).not.toMatch(/€|undefined|NaN/);
  });

  it("keeps the typed note when it was not saved", async () => {
    await open(makeDetail());
    const note = () => document.querySelector<HTMLInputElement>('[aria-label="Add a note"]')!;
    const write = async () => {
      await act(async () => { Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(note(), "Call first"); note().dispatchEvent(new Event("input", { bubbles: true })); });
      await act(async () => { note().form!.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })); });
    };
    onWrite = () => { throw new TypeError("Failed to fetch"); };
    await write();
    expect(note().value).toBe("Call first");
    expect(shown()).toContain("could not reach the shop");
    onWrite = saved;
    await write();
    expect(note().value).toBe("");
  });
});

it("shows the newest version after somebody else changed the order", async () => {
  await open(makeDetail({ status: "CONFIRMED" }));
  onWrite = () => { server = makeDetail({ status: "PICKING", version: 8 }); return Response.json({ code: "STALE_VERSION", message: "Order changed" }, { status: 409 }); };
  await click("Start picking");
  expect(shown()).toContain("Someone else changed this order.");
  onWrite = saved;
  await click("Mark ready");
  expect(writes.at(-1)!.body).toEqual({ status: "READY", expectedVersion: 8 });
});

describe("between a saved step and the newest version", () => {
  /** The server saves every write as the next version, and the page's next load waits. */
  function slowly(after: OrderDetail) {
    const waiting: Array<() => void> = [];
    onWrite = () => { server = after; return Response.json({ data: {} }); };
    onReload = () => new Promise((resolve) => waiting.push(resolve));
    return { loads: waiting, loaded: () => act(async () => { onReload = async () => {}; waiting.splice(0).forEach((answer) => answer()); }) };
  }
  const offline = async () => { throw new TypeError("Failed to fetch"); };
  async function addNote() {
    const note = document.querySelector<HTMLInputElement>('[aria-label="Add a note"]')!;
    await act(async () => { Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(note, "Call first"); note.dispatchEvent(new Event("input", { bubbles: true })); });
    await act(async () => { note.form!.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })); });
    return note;
  }
  const pressSubmit = () => act(async () => { dialog()!.querySelector<HTMLElement>('[type="submit"]')!.click(); });
  /** Every version that was sent is the one the server had. */
  const versions = () => writes.map(({ body }) => body.expectedVersion);

  it("says at once that the step is saved, and sends the next one only with the new version", async () => {
    await open(makeDetail({ status: "PICKING" }, { paid: 4000 }));
    const { loaded } = slowly(makeDetail({ version: 8 }, { paid: 4000 }));
    const button = control("Mark ready")!;
    button.focus();
    await click("Mark ready");
    expect(shown()).toContain("Order ready");
    expect(button.getAttribute("aria-disabled")).toBe("true");
    await act(async () => button.click());
    expect(writes).toHaveLength(1);
    await loaded();
    expect(document.activeElement).toBe(button);
    expect(nameOf(button)).toBe("Hand over");
    await click("Hand over");
    expect(versions()).toEqual([7, 8]);
  });

  it("opens the delivery fee when the newest version is there, and sends that version", async () => {
    await open(makeDetail({ ...NO_FEE, status: "PICKING" }));
    const { loaded } = slowly(makeDetail({ ...NO_FEE, version: 8 }));
    await click("Mark ready");
    control("Set delivery fee")!.focus();
    await click("Set delivery fee");
    expect(dialog()).toBeNull();
    await loaded();
    // The pressed button is now the main button, in another place.
    await click("Cancel");
    expect(document.activeElement).toBe(control("Set delivery fee"));
    await click("Set delivery fee");
    await type("Fee", "9");
    await submit();
    expect(writes.at(-1)).toEqual({ path: "/delivery-fee", method: "PUT", body: { expectedVersion: 8, deliveryFeeCents: 900 } });
  });

  it("fills the next window in from the newest version", async () => {
    await open(makeDetail());
    const { loaded } = slowly(makeDetail({ version: 8, itemSubtotalCents: 3000, finalTotalCents: 3000 }));
    await choose("Change price");
    await type("Berries", "30");
    await type("Reason", "Regular customer");
    await submit();
    await choose("Change price");
    await loaded();
    expect(field("Berries").value).toBe("30");
  });

  it("drops a window that the newest version no longer allows", async () => {
    await open(makeDetail({ status: "PICKING" }));
    const { loaded } = slowly(makeDetail({ version: 8, status: "CANCELLED" }));
    await click("Mark ready");
    await choose("Change price");
    expect(dialog()).toBeNull();
    await loaded();
    expect(dialog()).toBeNull();
  });

  it("records Nobody home once", async () => {
    await open(makeDetail({ ...DELIVERY, status: "OUT_FOR_DELIVERY" }, { paid: 4500 }));
    const { loaded } = slowly(makeDetail({ ...DELIVERY, status: "OUT_FOR_DELIVERY" }, { paid: 4500 }));
    await click("Nobody home");
    await act(async () => control("Saving…")!.click());
    await loaded();
    expect(writes).toHaveLength(1);
  });

  it("still takes a note, which has no version", async () => {
    await open(makeDetail({ status: "PICKING" }));
    const { loaded } = slowly(makeDetail({ version: 8 }));
    await click("Mark ready");
    const note = await addNote();
    await choose("Change price");
    await loaded();
    expect(writes.map(({ path }) => path)).toEqual(["/status", "/notes"]);
    expect(note.value).toBe("");
    // The note is saved behind the window.
    expect(shown(dialog())).toContain("Change price");
  });

  it("keeps saying that the page is old after a note that waited", async () => {
    await open(makeDetail({ status: "PICKING" }));
    onWrite = () => { server = makeDetail({ version: 8 }); return saved(); };
    let fail = () => {};
    onReload = () => new Promise((_, reject) => { fail = () => reject(new TypeError("Failed to fetch")); });
    await click("Mark ready");
    await addNote();
    await act(async () => { onReload = () => new Promise(() => {}); fail(); });
    expect(writes.map(({ path }) => path)).toEqual(["/status", "/notes"]);
    expect(shown()).toContain("Saved, but this page is old.");
  });

  it("keeps the newest version when an older answer comes last", async () => {
    await open(makeDetail({ status: "PICKING" }, { customerLink: { link: { state: "OPEN", path: "/fi/order/abc", endsAt: null, reviewAskedAt: null, formClosed: false } as never, review: null, reviewRejected: false, cannotAsk: "NOT_HANDED_OVER" } }));
    const { loads } = slowly(makeDetail({ version: 8 }));
    // Closing the message to the customer loads the order too.
    await click("Write to Aino");
    await click("Close");
    await click("Mark ready");
    expect(loads).toHaveLength(2);
    await act(async () => loads[1]());
    await act(async () => loads[0]());
    expect(control("Mark ready")).toBeUndefined();
    await click("Hand over");
    expect(dialog()).not.toBeNull();
    await pressSubmit();
    expect(versions()).toEqual([7, 8]);
  });

  it("loads the order before any next step when that did not work the first time", async () => {
    await open(makeDetail({ status: "PICKING" }, { paid: 4000 }));
    onWrite = () => { server = makeDetail({ version: 8 }, { paid: 4000 }); return saved(); };
    onReload = offline;
    await click("Mark ready");
    expect(shown()).toContain("Saved, but this page is old.");
    await click("Mark ready");
    expect(shown()).toContain("The newest version did not load.");
    expect(writes).toHaveLength(1);
    onReload = async () => {};
    await click("Mark ready");
    expect(writes).toHaveLength(1);
    expect(shown()).toContain("The newest version is shown now.");
    await click("Hand over");
    expect(versions()).toEqual([7, 8]);
  });

  it("opens a window after such a failure only with the newest version", async () => {
    await open(makeDetail({ status: "PICKING" }));
    onWrite = () => { server = makeDetail({ version: 8 }); return saved(); };
    onReload = offline;
    await click("Mark ready");
    onReload = async () => {};
    await choose("Change price");
    expect(shown()).not.toContain("this page is old");
    await type("Berries", "30");
    await type("Reason", "Regular customer");
    await submit();
    expect(versions()).toEqual([7, 8]);
  });

  it("does not send a refused version again when the newest one did not load", async () => {
    await open(makeDetail({ ...NO_FEE }));
    onWrite = () => { server = makeDetail({ ...NO_FEE, version: 8 }); return Response.json({ code: "STALE_VERSION", message: "Order changed" }, { status: 409 }); };
    onReload = offline;
    await click("Set delivery fee");
    await type("Fee", "9");
    await submit();
    expect(shown(dialog())).toContain("The newest version did not load.");
    onReload = async () => {};
    onWrite = saved;
    await submit();
    expect(writes).toHaveLength(1);
    expect(shown(dialog())).toContain("The newest version is shown now.");
    expect(field("Fee").value).toBe("9");
    await submit();
    expect(versions()).toEqual([7, 8]);
  });
});

describe("on a phone", () => {
  it("has the next step in a bar and the rest in a panel", async () => {
    usePhoneScreen();
    await open(makeDetail({ status: "CONFIRMED" }), all, { canReadCustomers: true });
    expect(control("Start picking", document.querySelector(".ui-order-bar")!)).toBeDefined();
    expect(document.querySelector('[role="img"]')!.getAttribute("aria-label")).toBe("Step 2 of 5");
    await click("More actions");
    expect(controls(dialog()!).map(nameOf)).toEqual(["Take payment", "Change price", "Print slip", "Copy order number", "Open customer", "Change customer", "Cancel order", "Delete for good", "Close"]);
    await click("Take payment");
    expect(shown(dialog())).toContain("Left to pay40 €");
  });

  it("has the return and Nobody home in the bar (#1114)", async () => {
    usePhoneScreen();
    const bar = () => controls(document.querySelector(".ui-order-bar") ?? document.createElement("div")).map(nameOf);
    await open(makeDetail({ status: "CANCELLED" }, { paid: 4000 }));
    expect(bar()).toEqual(["Return 40 €"]);
    expect(controls().filter((element) => nameOf(element) === "Return 40 €")).toHaveLength(1);
    await open(makeDetail({ ...DELIVERY, status: "OUT_FOR_DELIVERY" }));
    expect(bar()).toEqual(["Nobody home", "Mark delivered"]);
  });

  it("goes back to the list after a cancel, unless money must go back", async () => {
    usePhoneScreen();
    for (const [paid, target] of [[0, ["/admin/orders"]], [4000, undefined]] as const) {
      push.mockClear();
      await open(makeDetail({ status: "CONFIRMED" }, { paid }));
      await choose("Cancel order");
      await type("Reason", "Changed plans");
      await submit();
      expect(push.mock.calls[0]).toEqual(target);
    }
  });
});

describe("Change customer (#1178)", () => {
  const salo = { id: "salo", name: "Hanna Salo", mobile: "+358445550113", email: null, metrics: { totalOrders: 1, lastFulfillmentDate: "2026-08-09" }, secondNames: ["Otto Salo"] };
  const niemi = { id: "niemi", name: "Johanna Niemi", mobile: null, email: "niemi@example.com" };
  const koski = { id: "koski", name: "Hanna Koski", mobile: "+358405550112" };
  const order = { customerId: "koski", customerName: "Hanna Koski", mobile: "+358405550112", status: "CONFIRMED" } as const;
  const canRead = { canReadCustomers: true };
  const find = async (query: string) => { await type("Find the right customer", query); await act(async () => { await new Promise((done) => setTimeout(done, 300)); }); };
  const rows = () => [...dialog()!.querySelectorAll("li")].map(shown);
  const box = () => dialog()!.querySelector<HTMLInputElement>('input[type="checkbox"]');
  const start = async (change: object = {}, more: object = {}) => {
    onSearch = () => Response.json({ data: { items: [koski, salo, niemi], total: 3 } });
    await open(makeDetail({ ...order, ...change }, more), all, canRead);
    await click("Change customer");
  };

  it("finds the others, and says what will happen before it does", async () => {
    await start();
    expect(shown(dialog())).toContain("Hanna Koski, +358 40 555 0112");
    await find("h");
    expect(shown(dialog())).toContain("Write at least 2 letters or 3 numbers.");
    await find("hanna");
    expect(rows()).toEqual([expect.stringContaining("Hanna Salo"), expect.stringContaining("Johanna Niemi")]);
    expect(rows()[0]).toMatch(/\+358 44 555 0113, 1 order\. Last order .*Also orders: Otto Salo/);
    expect(box()).toBeNull();
    await click("Choose: Hanna Salo");
    expect(shown(dialog())).toContain("The order moves from Hanna Koski to Hanna Salo.");
    expect(box()!.checked).toBe(true);
    expect(shown(box()!.closest("label"))).toBe("Write Hanna Salo’s name and contact details on the order too");
    onWrite = () => { server = makeDetail({ ...order, customerId: "salo", customerName: "Hanna Salo", version: 8 }); return saved(); };
    await submit();
    expect(writes).toEqual([{ path: "/customer", method: "PUT", body: { expectedVersion: 7, customerId: "salo", writeDetails: true } }]);
    expect(dialog()).toBeNull();
    expect(shown(document.querySelector(".ui-toast"))).toContain("The order is now Hanna Salo's");
    expect(shown(section("Customer"))).toContain("Hanna Salo");
  });

  it("can leave the name and number on the order as they are", async () => {
    await start({}, { savedUnder: "Hanna Koskinen" });
    await find("hanna");
    await click("Choose: Hanna Salo");
    expect(shown(dialog())).toContain("The order moves from Hanna Koskinen to Hanna Salo.");
    await act(async () => box()!.click());
    await submit();
    expect(writes[0].body).toMatchObject({ writeDetails: false });
  });

  it("asks for a customer first, and says where a new one is made", async () => {
    await start();
    await submit();
    expect(shown(dialog())).toContain("Find a customer and choose one.");
    expect(writes).toEqual([]);
    onSearch = () => Response.json({ data: { items: [], total: 0 } });
  waitingReads = [];
  toContact = 0;
    await find("nobody");
    expect(shown(dialog())).toContain("No saved customer matches. For a new customer, correct the name and number under Edit.");
    onSearch = () => new Response(null, { status: 500 });
    await find("hanna");
    expect(shown(dialog())).toContain("The customers did not load.");
    expect(control("Try again", dialog()!)).toBeDefined();
  });

  it("answers a website order that waits", async () => {
    await start({ customerId: null, status: "NEW" }, { identityReview: { reason: "ANOTHER_NAME", candidateIdsJson: "[]" } });
    await find("hanna");
    await click("Choose: Hanna Salo");
    expect(shown(dialog())).toContain("The order is saved under Hanna Salo.");
  });

  it("shows the newest version when somebody else was first, and stays open", async () => {
    await start();
    await find("hanna");
    await click("Choose: Hanna Salo");
    onWrite = () => { server = makeDetail({ ...order, version: 8 }); return Response.json({ code: "STALE_VERSION", message: "Order changed" }, { status: 409 }); };
    await submit();
    expect(shown(dialog())).toContain("Someone else changed this order.");
    onWrite = saved;
    await submit();
    expect(writes[1].body).toMatchObject({ expectedVersion: 8 });
  });

  it.each([["orders.update", { ...all, canUpdate: false }, canRead], ["customers.read", all, {}]])("needs %s", async (_name, capabilities, more) => {
    await open(makeDetail(order), capabilities, more);
    expect(control("Change customer")).toBeUndefined();
  });

  it("says in the activity from whom to whom", () => {
    const entry = { action: "order.customer_changed", actor: "a", detailsJson: JSON.stringify({ previousCustomerId: "koski", customerId: "salo" }) };
    expect(describeActivity(entry, { koski: "Hanna Koski", salo: "Hanna Salo" })).toEqual({ title: "Changed the customer", lines: ["From Hanna Koski to Hanna Salo"] });
    expect(describeActivity({ ...entry, detailsJson: JSON.stringify({ previousCustomerId: null, customerId: "salo" }) }, { salo: "Hanna Salo" }).lines).toEqual(["To Hanna Salo"]);
    expect(describeActivity(entry).lines).toEqual([]);
  });

  it("names what happened to the private link (#1217)", () => {
    const titles = ["order.link_created", "order.link_turned_off", "order.review_asked"].map((action) => describeActivity({ action, actor: "boss", detailsJson: '{"publicReference":"R-1"}' }));
    expect(titles).toEqual(["Made the customer's private link", "Turned off the customer's private link", "Asked the customer for a review"].map((title) => ({ title, lines: [] })));
  });
});
