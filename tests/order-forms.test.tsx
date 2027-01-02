// @vitest-environment happy-dom
import { act, createElement, type ReactElement } from "react";
import { createRoot, hydrateRoot, type Root } from "react-dom/client";
import { renderToString } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const { replace, refresh } = vi.hoisted(() => ({ replace: vi.fn(), refresh: vi.fn() }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn(), replace, refresh }), useSearchParams: () => new URLSearchParams(), usePathname: () => "/admin/manual-orders" }));

import { OrderEditForm } from "@/app/admin/orders/[id]/edit/order-edit-view";
import { OrderEditQueryLoader } from "@/app/admin/orders/[id]/edit/query-loader";
import { NewOrder } from "@/app/admin/orders/form/new-order-form";
import type { FormProduct } from "@/app/admin/orders/form/order-form-model";
import { PastOrder } from "@/app/admin/orders/form/past-order-form";
import { setShopLocation } from "@/app/admin/shared/shop-location";
import { AdminToastRegion } from "@/app/admin/ui/admin-messages";
import { PORI } from "./shop-location-setup";
import { shownText } from "./shown-text";
import { readInboxDraft, saveInboxDraft } from "@/lib/browser-storage";

const berry = (id: string, nameEn: string, small: number, large: number): FormProduct => ({
  product: { id, nameEn, color: null, active: true },
  packages: [{ id: `${id}-5`, labelEn: "5 litres", volumeMl: 5000, priceCents: small, active: true }, { id: `${id}-10`, labelEn: "10 litres", volumeMl: 10_000, priceCents: large, active: true }],
});
const products = [berry("blue", "Blueberry", 4000, 7500), berry("rasp", "Raspberry", 5500, 10_500)];
const aino = { id: "c1", name: "Aino Laine", mobile: "+358401234567", email: null, facebookProfile: null, version: 4, preferredLanguage: "en", preferredFulfillmentMethod: "DELIVERY", streetAddress: "Testikatu 4", postalCode: "28100", city: "Pori", metrics: { totalOrders: 6 } };
const anna = { ...aino, id: "anna", name: "Anna Laine", mobile: "+358405550111", email: "anna.laine@example.com", preferredLanguage: "fi", preferredFulfillmentMethod: "PICKUP", metrics: { totalOrders: 6, level: "REGULAR", lastFulfillmentDate: "2026-08-03" } };
const everything = { canSearchCustomers: true, canSaveProfile: true, canChangePrice: true, canOverrideClosedDay: true, canConfirm: true, canReadOrders: true };
/** 5 L of blueberries for pickup on 14 August, at the normal 40 €. */
const order = {
  id: "order-1", publicReference: "R-1001", status: "CONFIRMED", version: 3, customerId: "c1", locale: "fi", productId: "blue", packageId: "blue-5", quantity: 1, volumeMl: 5000,
  fulfillmentDate: "2026-08-14", fulfillmentMethod: "PICKUP", orderSource: "PHONE", facebookProfile: null, customerName: "Aino Laine", mobile: "+358401234567", email: null,
  streetAddress: null, postalCode: null, city: null, itemSubtotalCents: 4000, deliveryFeeCents: 0,
} as const;
const DELIVERY = { fulfillmentMethod: "DELIVERY", streetAddress: "Testikatu 4", postalCode: "28100", city: "Pori", deliveryFeeCents: 500 } as const;

type Check = { query: Record<string, string>; answer: (data: object | null) => Promise<void> };
type Sent = { url: string; method: string; body: Record<string, unknown> };
const free = { season: null, status: "ACTIVE", remainingMl: 100_000, refusal: null, overrideRefusal: null };
const closed = { code: "DATE_CLOSED", message: "Date is closed" };

let root: Root;
let sent: Sent[];
let onSave: () => Response;
/** What the server was asked about the customer, and says (#1176). */
let asked: Array<Record<string, unknown>>;
let onAsk: (body: Record<string, unknown>) => { question: object | null; offer: object | null };
let onCheck: ((query: Record<string, string>) => object | null) | null;
/** The questions about a day that wait for `answer`, when `onCheck` is null. */
let checks: Check[];
let onGet: (path: string) => Response | undefined;
const saved = (order: object = {}) => () => Response.json({ data: { id: "new-1", publicReference: "R-2001", customerId: "c1", fulfillmentDate: "2026-08-11", ...order } });
const refusal = (code: string, message: string, fieldErrors?: object) => () => Response.json({ code, message, fieldErrors }, { status: 409 });
const lost = () => { throw new TypeError("Failed to fetch"); };

beforeEach(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  // 13:00 in Helsinki on Tuesday 11 August.
  vi.useFakeTimers({ toFake: ["Date", "setTimeout", "clearTimeout"], now: new Date("2026-08-11T10:00:00Z") });
  document.body.innerHTML = '<span id="ui-header-back"></span><h1 id="ui-header-heading"></h1><div id="ui-header-actions"></div><div id="page"></div>';
  window.scrollTo = vi.fn();
  root = createRoot(document.getElementById("page")!);
  sent = [];
  checks = [];
  onSave = saved();
  asked = [];
  onAsk = () => ({ question: null, offer: null });
  onCheck = () => free;
  onGet = () => undefined;
  replace.mockClear();
  refresh.mockClear();
  vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
    const url = new URL(String(input), "http://localhost");
    const query = Object.fromEntries(url.searchParams);
    if (/\/(external\/customer|customer\/check)$/.test(url.pathname)) { const body = JSON.parse(String(init!.body)); asked.push(body); return Response.json({ data: onAsk(body) }); }
    if (init?.method && init.method !== "GET") { sent.push({ url: url.pathname, method: init.method, body: JSON.parse(String(init.body)) }); return onSave(); }
    const given = onGet(url.pathname + url.search);
    if (given) return given;
    if (url.pathname.endsWith("/external/days")) return Response.json({ data: [
      { productId: "blue", date: "2026-08-11", remainingMl: 100_000, refusal: null }, { productId: "blue", date: "2026-08-12", remainingMl: 0, refusal: { code: "CAPACITY_CHANGED", message: "Full" } },
      { productId: "blue", date: "2026-08-13", remainingMl: null, refusal: { code: "NO_AVAILABILITY", message: "Not planned" } }, { productId: "blue", date: "2026-08-14", remainingMl: 50_000, refusal: closed },
    ] });
    if (url.pathname.endsWith("/external/check")) {
      const respond = (data: object | null) => data ? Response.json({ data }) : Response.json({}, { status: 500 });
      return onCheck ? respond(onCheck(query)) : new Promise<Response>((done) => checks.push({ query, answer: (data) => act(async () => done(respond(data))) }));
    }
    if (url.pathname.endsWith("/customers")) return Response.json({ data: { items: [aino], total: 1 } });
    if (url.pathname.endsWith("/customers/c1")) return Response.json({ data: { customer: aino, metrics: aino.metrics } });
    return Response.json({ data: [] });
  });
});
afterEach(async () => {
  await act(async () => root.unmount());
  setShopLocation(PORI);
  vi.useRealTimers();
  vi.restoreAllMocks();
});

const settle = () => act(async () => { await vi.advanceTimersByTimeAsync(300); });
async function show(element: ReactElement) {
  await act(async () => root.render(createElement("div", { key: crypto.randomUUID() }, element, createElement(AdminToastRegion))));
  await settle();
}
const usePhoneScreen = () => vi.spyOn(window, "matchMedia").mockImplementation((query) => ({ matches: true, media: query, addEventListener() {}, removeEventListener() {} }) as unknown as MediaQueryList);
const openNew = (props: object = everything) => show(createElement(NewOrder, { products, ...props }));
const openEdit = (change: object = {}, props: object = {}) => show(createElement(OrderEditForm, { initial: { ...order, ...change }, products, shopToday: "2026-08-11", canChangeItemPrice: true, ...props }));

const clean = (text: string | null | undefined) => (text ?? "").replace(/\s/g, " ");
const dialog = () => document.querySelector('[role="dialog"], [role="alertdialog"]');
const shown = (within: Element | null = document.body) => clean(within && shownText(within));
const summary = () => shown(document.querySelector("aside"));
const control = (name: string, within: ParentNode = document) => [...within.querySelectorAll<HTMLButtonElement>("button, a")].find((element) => clean(element.getAttribute("aria-label") ?? shownText(element)) === name);
const click = (name: string) => act(async () => { const target = control(name, dialog() ?? document); if (!target) throw new Error(`No control “${name}”`); target.click(); });
/** One of the choices that are all in view: a berry, a package, a day, pickup. */
const choice = (group: string, option: string) => {
  const found = [...document.querySelectorAll(`[role="radiogroup"][aria-label="${group}"] label`)].find((label) => clean(shownText(label)).startsWith(option));
  if (!found) throw new Error(`No “${option}” in “${group}”`);
  return found.querySelector("input")!;
};
const choose = async (group: string, option: string) => { await act(async () => choice(group, option).click()); await settle(); };
const field = (label: string) => document.getElementById([...(dialog() ?? document).querySelectorAll("label")].find((element) => clean(element.textContent).startsWith(label))?.htmlFor ?? "") as HTMLInputElement;
async function type(label: string, value: string) {
  await act(async () => {
    const input = label === "How many" ? document.querySelector<HTMLInputElement>('input[aria-label="How many"]')! : field(label);
    if (!input) throw new Error(`No field “${label}”`);
    Object.getOwnPropertyDescriptor(Object.getPrototypeOf(input), "value")!.set!.call(input, value);
    input.dispatchEvent(new Event(input.tagName === "SELECT" ? "change" : "input", { bubbles: true }));
  });
  await settle();
}
const errorOf = (label: string) => { const input = field(label); return input.getAttribute("aria-invalid") ? shown(input.closest(".ui-field")!.querySelector(".ui-field-error")) : null; };
const box = (label: string) => [...document.querySelectorAll("label")].find((element) => clean(element.textContent).includes(label))?.querySelector("input");
const submit = async () => { await act(async () => { (dialog() ?? document).querySelector("form")!.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })); }); await settle(); };
const customersAre = (items: object[], total = items.length) => (path: string) => path.includes("/customers?") ? Response.json({ data: { items, total } }) : undefined;
const optionRows = () => [...document.querySelectorAll<HTMLElement>('.ui-entry-found:not([hidden]) [role="option"]')];
const options = () => optionRows().map((option) => clean(option.textContent).trim().replace(/ +/g, " "));
const pick = (name: string) => act(async () => { const row = optionRows().find(({ textContent }) => textContent!.startsWith(name)); if (!row) throw new Error(`No customer “${name}”`); row.click(); });
const isGreen = () => document.querySelector(".ui-note-good[role=status]") !== null;
const writeCustomer = async () => { await type("Phone", "040 123 4567"); await type("Name", "Aino Laine"); };

describe("a new order (#947, #937)", () => {
  it("asks for the customer first and finds a saved one by the number as people say it", async () => {
    await openNew();
    expect(document.querySelector("form h2")!.textContent).toBe("Customer");
    await type("Phone", "040 123");
    expect(vi.mocked(fetch).mock.calls.some(([url]) => String(url).includes("/customers?q=040+123&"))).toBe(true);
    await act(async () => document.querySelector<HTMLElement>('[role="option"]')!.click());
    await settle();
    expect([field("Name").value, field("Phone").value, field("Street address").value, choice("Handover", "Delivery").checked]).toEqual(["Aino Laine", "40 123 4567", "Testikatu 4", true]);
    await submit();
    expect(sent).toEqual([{ url: "/api/admin/orders/external", method: "POST", body: expect.objectContaining({ status: "NEW", customerId: "c1", expectedCustomerVersion: 4, profileSaveIntent: "SAVE", locale: "en", fulfillmentMethod: "DELIVERY", postalCode: "28100", productId: "blue", packageId: "blue-5", quantity: 1, fulfillmentDate: "2026-08-11" }) }]);
    // The fee is still open, not 0.
    expect(sent[0].body).not.toHaveProperty("deliveryFeeCents");
    expect(replace).toHaveBeenCalledWith("/admin/orders?created=new-1&open=new-1");
  });

  it.each([
    ["winter", "2026-12-28T22:30:00Z", "2026-12-28", "2026-12-29"],
    ["summer", "2026-08-10T21:30:00Z", "2026-08-10", "2026-08-11"],
  ])("warns about yesterday, not today, at 00:30 in Finland in %s (#1014)", async (_season, now, yesterday, today) => {
    vi.setSystemTime(new Date(now));
    await openNew();
    await click("Other day");
    expect(field("Day").value).toBe(today);
    expect(shown()).not.toContain("This day has passed.");
    await type("Day", yesterday);
    expect(shown()).toContain("This day has passed.");
    expect(control("Record a past order", document.querySelector("form")!)?.getAttribute("href")).toBe("/admin/manual-orders/past");
  });

  describe("from a conversation (#1204)", () => {
    const fromConversation = { id: "talk", userId: "laura", title: "Aino", customerId: null, name: "Aino Laine", phone: "+358401234567", greeting: "Aino", canAnswer: true };
    const whole = { locale: "fi", productNameFi: "Mustikka", productNameEn: "Blueberry", volumeMl: 5000, fulfillmentMethod: "PICKUP", customerName: "Aino Laine", pickupName: "Kauppatori", pickupTime: "20:00", itemSubtotalCents: 4000, finalTotalCents: 4000 };
    const REPLY = "Hei Aino! Varauksesi on kirjattu: Mustikka 5 l, tiistai 11.8. klo 20.00 mennessä, Kauppatori. Hinta 40 €. Vahvistamme sen vielä erikseen.";
    beforeEach(() => { window.sessionStorage.clear(); onSave = saved(whole); });

    it("sends the conversation with the order, and goes back to it with a reply that nobody has sent", async () => {
      await openNew({ ...everything, fromConversation });
      await submit();
      expect(sent).toHaveLength(1);
      expect(sent[0]).toMatchObject({ url: "/api/admin/orders/external", body: { conversationId: "talk", source: "WEBSITE", customerName: "Aino Laine", mobile: "+358401234567" } });
      expect(replace).toHaveBeenCalledWith("/admin/inbox?open=talk");
      expect(readInboxDraft("laura", "talk")).toEqual({ text: REPLY, kind: "REPLY" });
    });

    it("says that the order is confirmed after Create and confirm", async () => {
      await openNew({ ...everything, fromConversation });
      await click("Create and confirm");
      expect(readInboxDraft("laura", "talk").text).toBe("Hei Aino! Varauksesi on vahvistettu: Mustikka 5 l, tiistai 11.8. klo 20.00 mennessä, Kauppatori. Hinta 40 €.");
    });

    it.each(["REPLY", "NOTE"] as const)("leaves a %s that was begun above it, and what kind it is", async (kind) => {
      saveInboxDraft("laura", "talk", "Kiitos!", kind);
      await openNew({ ...everything, fromConversation });
      await submit();
      expect(readInboxDraft("laura", "talk")).toEqual({ text: `Kiitos!\n\n${REPLY}`, kind });
    });

    it("leaves no reply where nobody can answer, or for somebody who may not read orders", async () => {
      await openNew({ ...everything, fromConversation: { ...fromConversation, canAnswer: false } });
      await submit();
      onSave = () => Response.json({ data: { id: "new-1", publicReference: "R-2001" } });
      await openNew({ ...everything, canReadOrders: false, fromConversation });
      await submit();
      expect(replace.mock.calls).toEqual([["/admin/inbox?open=talk"], ["/admin/inbox?open=talk"]]);
      expect(readInboxDraft("laura", "talk").text).toBe("");
    });

    it("stays, and says why, when the conversation was deleted meanwhile", async () => {
      onSave = () => Response.json({ code: "NOT_FOUND", message: "Conversation not found" }, { status: 404 });
      await openNew({ ...everything, fromConversation });
      await submit();
      expect(shown()).toContain("Order not created. The conversation was deleted meanwhile.");
      expect(replace).not.toHaveBeenCalled();
    });
  });

  it("closes the place and links the conversation with one order, for the person in line (#1207)", async () => {
    window.sessionStorage.clear();
    const fromWaiting = { id: "place", version: 3, productId: "blue", packageId: "five", quantity: 1, fulfillmentDate: "2026-08-11", name: "Pekka Laine", phone: "+358405550133", language: "en" as const, source: "WEBSITE" };
    const fromConversation = { id: "talk", userId: "laura", title: "Aino", customerId: null, name: "Aino Laine", phone: "+358401234567", greeting: "Aino", canAnswer: false };
    await openNew({ ...everything, fromWaiting, fromConversation, cancelHref: "/admin/waiting-list?open=place" });
    expect(shown()).toContain("From the waiting list and the conversation. Saving the order closes Pekka Laine's place in line, also on another day, and links the order to the conversation.");
    // No reply can wait where nobody can answer.
    expect(shown()).not.toContain("A reply waits there");
    expect(control("Cancel")!.getAttribute("href")).toBe("/admin/waiting-list?open=place");
    await submit();
    expect(sent[0].body).toMatchObject({ waitingEntry: { id: "place", expectedVersion: 3 }, conversationId: "talk", customerName: "Pekka Laine", mobile: "+358405550133", locale: "en" });
    expect(replace).toHaveBeenCalledWith("/admin/inbox?open=talk");
  });

  it("starts with the customer it was opened for, who can still be changed (#951)", async () => {
    await openNew({ ...everything, forCustomer: aino });
    expect([field("Name").value, field("Street address").value, choice("Handover", "Delivery").checked]).toEqual(["Aino Laine", "Testikatu 4", true]);
    await submit();
    expect(sent[0].body).toMatchObject({ customerId: "c1", expectedCustomerVersion: 4, locale: "en", fulfillmentMethod: "DELIVERY" });
    await click("Not this customer");
    expect([field("Name").value, field("Phone").value, field("Street address"), choice("Handover", "Pickup").checked]).toEqual(["", "", null, true]);
  });

  describe("the city (#1157)", () => {
    it("is the usual one for a new delivery, and is not saved for a pickup", async () => {
      setShopLocation({ ...PORI, usualCity: "Ulvila" });
      await openNew();
      await writeCustomer();
      await choose("Handover", "Delivery");
      expect(field("City").value).toBe("Ulvila");
      await type("Street address", "Testikatu 4");
      await submit();
      expect(sent[0].body).toMatchObject({ fulfillmentMethod: "DELIVERY", city: "Ulvila" });
      await choose("Handover", "Pickup");
      await submit();
      expect(sent[1].body).not.toHaveProperty("city");
    });

    it("is selected in its field, so that typing replaces it", async () => {
      await openNew();
      await choose("Handover", "Delivery");
      await act(async () => field("City").focus());
      expect([field("City").selectionStart, field("City").selectionEnd]).toEqual([0, 4]);
    });

    it.each([["Rauma", "Rauma"], [null, "Ulvila"], ["", "Ulvila"]])("of a customer with %j is %s", async (city, shownCity) => {
      setShopLocation({ ...PORI, usualCity: "Ulvila" });
      await openNew({ ...everything, forCustomer: { ...aino, city } });
      expect(field("City").value).toBe(shownCity);
    });

    it("is empty without a usual one", async () => {
      setShopLocation({ ...PORI, usualCity: "" });
      await openNew();
      await choose("Handover", "Delivery");
      expect(field("City").value).toBe("");
    });
  });

  it("reads the number with the shop's country (#1157)", async () => {
    setShopLocation({ country: "SE", usualCity: "", timezone: "Europe/Stockholm" });
    await openNew();
    expect(control("Country code: Sweden, +46")).toBeDefined();
    await type("Phone", "070 123 45 67");
    await type("Name", "Aino Laine");
    await submit();
    expect(sent[0].body).toMatchObject({ mobile: "+46701234567" });
  });

  describe("the postcode (#1172)", () => {
    it.each([["FI", "2810", "28100", "Write five digits.", "numeric"], ["NO", "01", "0155", "Check the postcode.", ""], ["GB", "SW1A 1A!", "SW1A 1AA", "Check the postcode.", ""]] as const)("follows the rule of a shop in %s", async (country, bad, good, message, keyboard) => {
      setShopLocation({ ...PORI, country });
      await openNew();
      await type("Phone", "+358 40 123 4567");
      await type("Name", "Aino Laine");
      await choose("Handover", "Delivery");
      await type("Street address", "Testikatu 4");
      expect(field("Postcode").inputMode).toBe(keyboard);
      await type("Postcode", bad);
      await submit();
      expect([errorOf("Postcode"), sent]).toEqual([message, []]);
      await type("Postcode", good);
      onSave = refusal("VALIDATION_ERROR", "Invalid postcode", { postalCode: "INVALID_POSTAL_CODE" });
      await submit();
      expect(sent[0].body).toMatchObject({ postalCode: good });
      expect(errorOf("Postcode")).toBe(message);
    });

    it("is not checked in an older order that keeps it", async () => {
      await openEdit({ ...DELIVERY, postalCode: "SW1A 1AA" });
      await type("City", "Ulvila");
      await submit();
      expect(sent[0].body).toMatchObject({ city: "Ulvila" });
      expect(sent[0].body).not.toHaveProperty("postalCode");
      await openEdit({ ...DELIVERY, postalCode: "SW1A 1AA" });
      await type("Postcode", "2810");
      await submit();
      expect([errorOf("Postcode"), sent.length]).toEqual(["Write five digits.", 1]);
    });
  });

  it("reads a changed number of an order with the shop's country (#1172)", async () => {
    setShopLocation({ country: "SE", usualCity: "", timezone: "Europe/Stockholm" });
    await openEdit({ mobile: null });
    await type("Phone", "070 123 45 67");
    await submit();
    expect(sent[0].body).toMatchObject({ mobile: "+46701234567" });
  });

  it("does not search or save customers without those rights", async () => {
    await openNew({ canReadOrders: true });
    await writeCustomer();
    expect(vi.mocked(fetch).mock.calls.some(([url]) => String(url).includes("/customers"))).toBe(false);
    expect([box("Save to customer profile"), control("Change price"), control("Create and confirm")]).toEqual([undefined, undefined, undefined]);
    await submit();
    expect(sent[0].body).toMatchObject({ profileSaveIntent: "ORDER_ONLY", mobile: "+358401234567" });
  });

  describe("a second name (#1175)", () => {
    const matti = { ...anna, id: "matti", name: "Matti Virtanen", mobile: "+358405550121", email: null, secondNames: ["Sari Virtanen"] };
    beforeEach(() => { onGet = customersAre([matti]); });
    const nameAfter = async (label: string, text: string) => { await openNew(); await type(label, text); expect(options()[0]).toContain("Also orders: Sari Virtanen"); await pick("Matti"); await settle(); return field("Name").value; };

    it("puts the person who orders on the order", async () => {
      expect([await nameAfter("Name", "sari"), await nameAfter("Name", "Sari vir"), await nameAfter("Phone", "sari"), await nameAfter("Name", "virtanen"), await nameAfter("Phone", "040 555")])
        .toEqual(["Sari Virtanen", "Sari Virtanen", "Sari Virtanen", "Matti Virtanen", "Matti Virtanen"]);
    });

    it("completes a name that was written before the number", async () => {
      await openNew();
      await type("Name", "Sari");
      await type("Phone", "040 555");
      await pick("Matti");
      await settle();
      expect([field("Name").value, field("Phone").value]).toEqual(["Sari Virtanen", "40 555 0121"]);
    });
  });

  describe("suggestions of saved customers (#1174)", () => {
    const hanna = { ...anna, id: "hanna", name: "Hanna Koski", mobile: "+358405550112", email: null, city: "Ulvila", metrics: { totalOrders: 1, level: null, lastFulfillmentDate: "2025-08-08" } };
    const liisa = { ...hanna, id: "liisa", name: "Liisa Korhonen", mobile: null, facebookProfile: "Lissu Marjanen" };
    const searches = () => vi.mocked(fetch).mock.calls.map(([url]) => String(url)).filter((url) => url.includes("/customers?"));
    /** Going to a field leaves the one before. */
    const write = async (label: string, text: string) => { await act(async () => field(label).focus()); await type(label, text); };
    const key = async (label: string, name: string) => { const event = new KeyboardEvent("keydown", { key: name, bubbles: true, cancelable: true }); await act(async () => { field(label).dispatchEvent(event); }); return event.defaultPrevented; };

    it("shows who it is, marks what was typed, and says how many more there are", async () => {
      onGet = customersAre([anna, hanna], 8);
      await openNew();
      await type("Name", "anna");
      expect(options()).toEqual(["Anna Laine Regular 6 orders +358 40 555 0111, Pori. Last order 3 Aug", "Hanna Koski 1 order +358 40 555 0112, Ulvila. Last order 8 Aug 2025"]);
      expect([...document.querySelectorAll("mark")].map(({ textContent }) => textContent)).toEqual(["Anna", "anna"]);
      expect(shown()).toContain("6 more. Write more to narrow the search.");
      await type("Name", "");
      await type("Phone", "040 555 01");
      expect([...document.querySelectorAll("mark")].map(({ textContent }) => textContent)).toEqual(["+358 40 555 01", "+358 40 555 01"]);
    });

    it("searches from all four fields, from two letters or three digits", async () => {
      onGet = customersAre([anna, liisa]);
      await openNew();
      await click("Email, Facebook, language");
      await write("Name", "a");
      await write("Phone", "04");
      expect(searches()).toEqual([]);
      await write("Phone", "040");
      await write("Name", "an");
      await write("Email", "anna.l");
      expect(options()[0]).toContain("Email: anna.laine@example.com");
      await write("Facebook name", "lissu");
      expect(options()).toEqual(["Liisa Korhonen 1 order No phone saved, Ulvila. Last order 8 Aug 2025 Facebook: Lissu Marjanen"]);
      expect(searches().map((url) => Object.fromEntries(new URL(url, "http://localhost").searchParams))).toEqual([["040", "mobile"], ["an", "name"], ["anna.l", "email"], ["lissu", "facebookProfile"]].map(([q, name]) => ({ q, field: name, limit: "6" })));
    });

    it("never lets an older answer replace a newer one", async () => {
      const answers: Array<(customers: object[]) => void> = [];
      const answer = vi.mocked(fetch).getMockImplementation()!;
      vi.mocked(fetch).mockImplementation((input, init) => String(input).includes("/customers?") ? new Promise((done) => answers.push((items) => done(Response.json({ data: { items, total: items.length } })))) : answer(input, init));
      await openNew();
      await type("Name", "an");
      await type("Name", "anna l");
      await act(async () => answers[1]([anna]));
      await act(async () => answers[0]([hanna, { ...hanna, id: "older", name: "Anna Lehto" }]));
      expect(options().map((option) => option.slice(0, 10))).toEqual(["Anna Laine"]);
    });

    it("is chosen with the keyboard, and Enter without a choice only closes the list", async () => {
      onGet = customersAre([anna, hanna]);
      await openNew();
      await type("Name", "anna");
      expect(await key("Name", "Enter")).toBe(true);
      expect([options(), sent, field("Name").value]).toEqual([[], [], "anna"]);
      expect(await key("Name", "Enter")).toBe(false);
      await type("Name", "ann");
      await key("Name", "Escape");
      expect(options()).toEqual([]);
      await type("Name", "anna");
      expect([field("Name").getAttribute("role"), field("Name").getAttribute("aria-expanded"), shown(document.querySelector('.ui-entry-search [role="status"].sr-only'))]).toEqual(["combobox", "true", "2 saved customers match."]);
      const marked = () => document.getElementById(field("Name").getAttribute("aria-activedescendant")!)?.textContent;
      await key("Name", "ArrowUp");
      expect(marked()).toContain("Hanna Koski");
      await key("Name", "ArrowDown");
      expect(marked()).toContain("Anna Laine");
      await key("Name", "ArrowUp");
      await key("Name", "Enter");
      expect([field("Name").value, field("Phone").value, options()]).toEqual(["Hanna Koski", "40 555 0112", []]);
      expect(shown()).toContain("Known customer, 1 order");
    });

    it("closes when somebody goes on without choosing", async () => {
      onGet = customersAre([anna]);
      await openNew();
      await type("Name", "anna");
      await act(async () => { field("Name").focus(); field("Phone").focus(); });
      // The press that left the field still finds the page as it was.
      expect(options()).toHaveLength(1);
      await settle();
      expect([options(), field("Name").value]).toEqual([[], "anna"]);
    });

    it("keeps what somebody wrote when a customer is chosen, and when it was not this customer", async () => {
      onGet = customersAre([anna]);
      await openNew();
      await choose("Handover", "Delivery");
      await type("Street address", "Toinen tie 9");
      await type("Phone", "044 555 0177");
      await type("Name", "anna l");
      await pick("Anna Laine");
      expect([field("Name").value, field("Phone").value, field("Street address").value, field("Postcode").value, field("Email").value]).toEqual(["Anna Laine", "044 555 0177", "Toinen tie 9", "", "anna.laine@example.com"]);
      await click("Not this customer");
      expect([field("Name").value, field("Phone").value, field("Street address").value, choice("Handover", "Delivery").checked]).toEqual(["", "044 555 0177", "Toinen tie 9", true]);
      await type("Name", "Uusi Asiakas");
      await submit();
      expect(sent[0].body).toMatchObject({ customerName: "Uusi Asiakas", mobile: "+358445550177" });
      expect(sent[0].body.customerId).toBeUndefined();
    });

    it("takes away what a customer filled in, but not a number that was written in full or a field that was written over", async () => {
      onGet = customersAre([{ ...anna, preferredLanguage: "en", preferredFulfillmentMethod: "DELIVERY" }]);
      await openNew();
      await type("Phone", "040 555 0111");
      await pick("Anna Laine");
      expect([field("Name").value, field("Email").value, field("Order language").value, field("Street address").value]).toEqual(["Anna Laine", "anna.laine@example.com", "en", "Testikatu 4"]);
      await type("Name", "Sari");
      await click("Not this customer");
      expect([field("Name").value, field("Phone").value.replace(/^0/, ""), field("Email"), field("Street address"), choice("Handover", "Pickup").checked]).toEqual(["Sari", "40 555 0111", null, null, true]);
    });

    it("puts back the start of a name and of a number that the customer completed", async () => {
      onGet = customersAre([anna]);
      await openNew();
      await write("Name", "Anna");
      await write("Phone", "040 55");
      await click("Email, Facebook, language");
      await write("Email", "anna.l");
      await pick("Anna Laine");
      expect([field("Name").value, field("Phone").value, field("Email").value]).toEqual(["Anna Laine", "40 555 0111", "anna.laine@example.com"]);
      await click("Not this customer");
      expect([field("Name").value, field("Phone").value.replace(/^0/, ""), field("Email")?.value ?? ""]).toEqual(["Anna", "40 55", ""]);
    });

    it("never leaves the text of a search in the order", async () => {
      onGet = customersAre([liisa, hanna, anna]);
      await openNew();
      await click("Email, Facebook, language");
      // Hanna has no Facebook name, and the number is not Liisa's.
      await type("Facebook name", "koski");
      await pick("Hanna Koski");
      expect(field("Facebook name")?.value ?? "").toBe("");
      await click("Not this customer");
      await type("Phone", "044 555 0177");
      if (control("Email, Facebook, language")) await click("Email, Facebook, language");
      await type("Email", "anna.l");
      await pick("Anna Laine");
      expect([field("Phone").value.replace(/^0/, ""), field("Email").value]).toEqual(["44 555 0177", "anna.laine@example.com"]);
      await submit();
      expect(sent[0].body).toMatchObject({ customerId: "anna", mobile: "+358445550177", email: "anna.laine@example.com" });
      expect(sent[0].body.facebookProfile).toBeUndefined();
    });

    it("leaves nothing of one customer when another is chosen, whom it then no longer offers or counts", async () => {
      onGet = customersAre([anna, hanna], 7);
      await openNew();
      await type("Name", "anna");
      await pick("Anna Laine");
      await act(async () => box("Save to customer profile")!.click());
      await type("Name", "anna");
      expect(options().map((option) => option.slice(0, 11))).toEqual(["Hanna Koski"]);
      expect(shown()).toContain("5 more.");
      await pick("Hanna Koski");
      expect([field("Name").value, field("Phone").value, field("Email")?.value ?? "", box("Save to customer profile")!.checked]).toEqual(["Hanna Koski", "40 555 0112", "", true]);
    });

    it("keeps another person's name when a number is chosen", async () => {
      onGet = customersAre([anna]);
      await openNew();
      await type("Name", "Sari Laine");
      await type("Phone", "040 555 01");
      await pick("Anna Laine");
      expect([field("Name").value, field("Phone").value]).toEqual(["Sari Laine", "40 555 0111"]);
    });

    it("says that the search failed, tries again, and never holds the order back", async () => {
      onGet = (path) => path.includes("/customers?") ? Response.json({}, { status: 500 }) : undefined;
      await openNew();
      await write("Phone", "040 123 4567");
      await write("Name", "Aino Laine");
      expect(shown()).toContain("Saved customers could not be searched. You can write the customer yourself.");
      onGet = customersAre([aino]);
      // Safari takes the focus from the field and gives the button none, unless the press is stopped.
      await act(async () => { if (control("Try again")!.dispatchEvent(new MouseEvent("mousedown", { bubbles: true, cancelable: true }))) field("Name").blur(); });
      await click("Try again");
      expect(document.activeElement).toBe(field("Name"));
      await settle();
      expect(options()).toHaveLength(1);
      onGet = (path) => path.includes("/customers?") ? Response.json({}, { status: 500 }) : undefined;
      await write("Name", "Aino Lahti");
      await submit();
      expect(sent[0].body).toMatchObject({ customerName: "Aino Lahti" });
    });

    it("says that nobody matches", async () => {
      onGet = customersAre([]);
      await openNew();
      await type("Name", "Teemu");
      expect([shown(document.querySelector("form")).includes("No saved customer matches."), options()]).toEqual([true, []]);
    });
  });

  it("creates and confirms in one step", async () => {
    await openNew();
    await writeCustomer();
    await click("Create and confirm");
    expect(sent[0].body.status).toBe("CONFIRMED");
    expect(replace).toHaveBeenCalledWith("/admin/orders?created=new-1&open=new-1");
  });

  it("stays on an empty form with a new key when the person cannot open orders (#604)", async () => {
    await openNew({ ...everything, canReadOrders: false });
    expect(document.querySelector('a[href="/admin/orders"]')).toBeNull();
    await writeCustomer();
    await submit();
    expect(shown()).toContain("Order R-2001 created");
    expect(field("Name").value).toBe("");
    expect(replace).not.toHaveBeenCalled();
    await writeCustomer();
    await submit();
    expect(sent[1].body.idempotencyKey).not.toBe(sent[0].body.idempotencyKey);
  });

  it("shows the litres of every day, or why it takes no order", async () => {
    await openNew();
    expect([...document.querySelectorAll('[aria-label="Day"] label')].map((label) => clean(shownText(label)))).toEqual(["Today100 L", "Wed 12Full", "Thu 13Not planned", "Fri 14Closed", "Sat 15Not on sale", "Sun 16Not on sale", "Mon 17Not on sale"]);
  });

  describe("the berry it starts on (#1151)", () => {
    const today = (productId: string, remainingMl: number | null, refusal: object | null = null) => ({ productId, date: "2026-08-11", remainingMl, refusal });
    const unplanned = today("blue", null, { code: "NO_AVAILABILITY", message: "Date is not orderable." });
    const answerDays = (...data: object[]) => { onGet = (path) => path.includes("/external/days") ? Response.json({ data }) : undefined; };
    const started = () => [...document.querySelectorAll<HTMLInputElement>('[aria-label="Berries"] input:checked, [aria-label="Package"] input:checked')].map(({ value }) => value);

    it.each([
      ["the first one that can be ordered today", [unplanned, today("rasp", 50_000)], ["rasp", "rasp-5"]],
      ["the first one of the shop when several can", [today("rasp", 50_000), today("blue", 50_000)], ["blue", "blue-5"]],
      ["a day without a limit counts too", [unplanned, today("rasp", null)], ["rasp", "rasp-5"]],
      ["the first one when none can", [unplanned, today("rasp", 0, closed)], ["blue", "blue-5"]],
      ["a berry that opens only tomorrow does not count", [unplanned, { ...today("rasp", 50_000), date: "2026-08-12" }], ["blue", "blue-5"]],
    ])("%s", async (_name, days, expected) => {
      answerDays(...days);
      await openNew();
      expect(started()).toEqual(expected);
      // Nobody entered anything yet, so leaving does not ask.
      const closing = new Event("beforeunload", { cancelable: true });
      window.dispatchEvent(closing);
      expect(closing.defaultPrevented).toBe(false);
    });

    it("starts with a package that fits what is left", async () => {
      const large = { ...products[1], packages: [...products[1].packages].reverse() };
      answerDays(unplanned, today("rasp", 5000));
      await openNew({ ...everything, products: [products[0], large] });
      expect(started()).toEqual(["rasp", "rasp-5"]);
    });

    it("is never changed once somebody chose, also back to the first berry, and keeps the customer", async () => {
      const waiting: Array<() => void> = [];
      const slowly = () => { vi.mocked(fetch).mockImplementation((input) => new Promise((done) => { if (String(input).includes("/external/days")) waiting.push(() => done(Response.json({ data: [unplanned, today("rasp", 50_000)] }))); })); };
      const arrive = async () => { await act(async () => waiting.splice(0).forEach((answer) => answer())); await settle(); };
      slowly();
      await openNew();
      await choose("Berries", "Raspberry");
      await choose("Berries", "Blueberry");
      await arrive();
      expect(started()).toEqual(["blue", "blue-5"]);

      await openNew();
      await choose("Package", "10 litres");
      await arrive();
      expect(started()).toEqual(["blue", "blue-10"]);

      await openNew();
      await choose("Day", "Fri 14");
      await arrive();
      expect(started()).toEqual(["blue", "blue-5"]);

      // Pressing the berry that is already chosen is a choice too.
      await openNew();
      await choose("Berries", "Blueberry");
      await arrive();
      expect(started()).toEqual(["blue", "blue-5"]);

      await openNew();
      await type("Name", "Aino Laine");
      await arrive();
      expect(started()).toEqual(["rasp", "rasp-5"]);
      expect(field("Name").value).toBe("Aino Laine");
    });

    describe("when the litres come late", () => {
      /** The first request for litres fails; they come when somebody comes back to the page. */
      const comeLate = async () => { answerDays(unplanned, today("rasp", 50_000)); await act(async () => { window.dispatchEvent(new Event("focus")); }); await settle(); };
      beforeEach(() => { onGet = (path) => path.includes("/external/days") ? Response.json({}, { status: 500 }) : undefined; });

      it("changes the berry while nobody decided anything", async () => {
        await openNew();
        await comeLate();
        expect(started()).toEqual(["rasp", "rasp-5"]);
      });

      it("keeps the berry whose price is being changed", async () => {
        await openNew();
        await click("Change price");
        await comeLate();
        expect(started()).toEqual(["blue", "blue-5"]);
      });

      it("keeps the berry of an exception", async () => {
        onCheck = () => ({ ...free, refusal: closed });
        await openNew();
        await act(async () => box("Take this order anyway")!.click());
        await comeLate();
        expect(started()).toEqual(["blue", "blue-5"]);
        expect(box("Take this order anyway")!.checked).toBe(true);
      });

      it("sends the same berry again after a failed save", async () => {
        await openNew();
        await writeCustomer();
        onSave = () => { throw new TypeError("Failed to fetch"); };
        await submit();
        await comeLate();
        await submit();
        expect(sent.map(({ body }) => body.productId)).toEqual(["blue", "blue"]);
      });

      it("keeps the berry of a finished step on a phone", async () => {
        usePhoneScreen();
        await openNew();
        await writeCustomer();
        await submit();
        await submit();
        expect(shown()).toContain("Check the order");
        await comeLate();
        await submit();
        expect(sent[0].body.productId).toBe("blue");
      });
    });

    it("stays when the litres are loaded again", async () => {
      answerDays(today("blue", 50_000), today("rasp", 50_000));
      await openNew();
      answerDays(unplanned, today("rasp", 50_000));
      await act(async () => { window.dispatchEvent(new Event("focus")); });
      await settle();
      expect(started()).toEqual(["blue", "blue-5"]);
    });

    it("is the same on a phone", async () => {
      usePhoneScreen();
      answerDays(unplanned, today("rasp", 50_000));
      await openNew();
      await writeCustomer();
      await submit();
      expect(started()).toEqual(["rasp", "rasp-5"]);
    });
  });

  it("asks about exactly the chosen berries, and never shows an older answer", async () => {
    onCheck = null;
    await openNew();
    await choose("Package", "10 litres");
    await type("How many", "2");
    expect(checks.at(-1)!.query).toEqual({ productId: "blue", packageId: "blue-10", quantity: "2", fulfillmentDate: "2026-08-11" });
    await checks.at(-1)!.answer({ ...free, remainingMl: 25_000 });
    await checks[0].answer({ ...free, remainingMl: 99_000 });
    expect(summary()).toContain("5 L left after this order");
    expect(summary()).toContain("150 €");
    // The answer for two packages says nothing about three.
    await type("How many", "3");
    expect(summary()).toContain("Checking this day…");
    expect(isGreen()).toBe(false);
  });

  it("asks again when somebody comes back to the page", async () => {
    await openNew();
    expect(isGreen()).toBe(true);
    onCheck = () => ({ ...free, remainingMl: 3000, refusal: { code: "CAPACITY_CHANGED", message: "Not enough" } });
    await act(async () => { window.dispatchEvent(new Event("focus")); });
    await settle();
    expect(summary()).toContain("Only 3 L left that day");
    expect(control("Create order")!.disabled).toBe(true);
  });

  it("takes a closed day only as an exception, for that berry and day (#712)", async () => {
    onCheck = () => ({ ...free, refusal: closed });
    await openNew({ ...everything, canOverrideClosedDay: false });
    expect(box("Take this order anyway")).toBeUndefined();
    expect(control("Create order")!.disabled).toBe(true);

    await openNew();
    await writeCustomer();
    expect(box("Take this order anyway")!.checked).toBe(false);
    await act(async () => box("Take this order anyway")!.click());
    expect(summary()).toContain("This order is an exception: Date is closed");
    expect(isGreen()).toBe(false);
    await choose("Day", "Fri 14");
    expect(box("Take this order anyway")!.checked).toBe(false);
    await act(async () => box("Take this order anyway")!.click());
    await submit();
    expect(sent[0].body).toMatchObject({ fulfillmentDate: "2026-08-14", allowDateOverride: true });

    onCheck = () => ({ ...free, refusal: closed, overrideRefusal: { code: "SOLD_OUT", message: "Product is sold out" } });
    await openNew();
    // Even the exception would be refused, so it is not offered.
    expect(summary()).toContain("Date is closed.");
    expect(box("Take this order anyway")).toBeUndefined();
  });

  it("lets staff save when the day could not be checked, and says so", async () => {
    onCheck = () => null;
    await openNew();
    expect(summary()).toContain("could not be checked");
    expect(isGreen()).toBe(false);
    expect(control("Create order")!.disabled).toBe(false);
  });

  it("sends an agreed price with its reason, and asks again when the berries change", async () => {
    await openNew();
    await writeCustomer();
    await click("Change price");
    await type("Berries €", "35,50");
    await submit();
    expect(errorOf("Reason")).toMatch(/Write a short reason/);
    await type("Reason", "Regular customer");
    await submit();
    expect(dialog()).toBeNull();
    expect(summary()).toContain("35,50 €");
    await choose("Package", "10 litres");
    expect(control("Create order")!.disabled).toBe(true);
    await click("Use 75 €");
    await submit();
    expect(sent[0].body).not.toHaveProperty("agreedItemSubtotalCents");
    await choose("Package", "5 litres");
    await click("Change price");
    await type("Berries €", "35,50");
    await type("Reason", "Regular customer");
    await submit();
    await submit();
    expect(sent[1].body).toMatchObject({ agreedItemSubtotalCents: 3550, adjustmentReason: "Regular customer" });
  });

  it("never makes a second order after a lost answer", async () => {
    onSave = lost;
    await openNew();
    await writeCustomer();
    await submit();
    expect(shown()).toContain("we do not know if the order was saved");
    onSave = () => new Response("<html>Bad gateway</html>", { status: 502 });
    await click("Try again");
    await settle();
    expect(shown()).toContain("we do not know if the order was saved");
    expect(sent[1].body).toEqual(sent[0].body);
    // Changed details cannot slip in as another order either.
    onSave = refusal("IDEMPOTENCY_CONFLICT", "Conflict");
    await type("Name", "Aino Korhonen");
    await submit();
    expect(sent[2].body.idempotencyKey).toBe(sent[0].body.idempotencyKey);
    expect(shown()).toContain("Your first try did save an order");
  });

  it("keeps everything when somebody else took the litres", async () => {
    onSave = refusal("CAPACITY_CHANGED", "Capacity changed");
    await openNew();
    await writeCustomer();
    await submit();
    expect(shown()).toContain("Another order just took blueberry for that day.");
    expect(field("Name").value).toBe("Aino Laine");
  });

  it("asks for another way the order came in when the chosen one was switched off meanwhile (#1430)", async () => {
    onSave = refusal("VALIDATION_ERROR", "Not in use", { source: "NOT_IN_USE" });
    await openNew();
    await writeCustomer();
    await submit();
    expect(errorOf("Came in by")).toContain("not in use any more");

    usePhoneScreen();
    await openNew();
    await writeCustomer();
    for (let step = 0; step < 3; step += 1) await submit();
    expect(shown()).toContain("Step 1 of 3");
    expect(shown()).toContain("not in use any more");
  });

  it("marks what is missing and focuses the first wrong field", async () => {
    await openNew();
    await submit();
    expect(shown()).toContain("Fix 2 fields.");
    expect(document.activeElement).toBe(field("Phone"));
    await type("Phone", "12");
    await type("Name", "Aino");
    await submit();
    expect(shown()).toContain("Fix 1 field.");
    expect(errorOf("Phone")).toMatch(/too short/);
    expect(sent).toEqual([]);
  });

  it("says that the web shop is paused, and still creates the order (#928)", async () => {
    await openNew();
    expect(shown()).not.toContain("The web shop is paused.");
    await openNew({ ...everything, webShopPause: { id: "pause-1" } });
    expect(shown()).toContain("The web shop is paused.");
    await writeCustomer();
    await submit();
    expect(sent).toHaveLength(1);
  });

  it("shows a closed note about the pause again after the next pause (#928)", async () => {
    const paused = (id: string) => openNew({ ...everything, webShopPause: { id } });
    await paused("pause-1");
    await click("Close message");
    await paused("pause-1");
    expect(shown()).not.toContain("The web shop is paused.");
    await paused("pause-2");
    expect(shown()).toContain("The web shop is paused.");
  });

  it("says when there is nothing to sell, and links products only for those who may open them", async () => {
    await openNew({ ...everything, products: [] });
    expect(shown()).toContain("There is nothing to sell.");
    expect(document.querySelector('a[href="/admin/products"]')).toBeNull();
    await openNew({ ...everything, products: [], canReadProducts: true });
    expect(document.querySelector('a[href="/admin/products"]')).not.toBeNull();
  });

  describe("a test order (#1509)", () => {
    const TICK = "This is a test order";
    const tick = () => act(async () => box(TICK)!.click());

    it("is offered only to an admin, and not for somebody who waits for berries", async () => {
      await openNew();
      expect(box(TICK)).toBeUndefined();
      await openNew({ ...everything, canMakeTest: true, fromWaiting: { id: "place", version: 3, productId: "blue", packageId: "blue-5", quantity: 1, fulfillmentDate: "2026-08-11", name: "Pekka Laine", phone: "+358405550133", language: "en", source: "WEBSITE" } });
      expect(box(TICK)).toBeUndefined();
      await openNew({ ...everything, canMakeTest: true });
      expect(box(TICK)!.checked).toBe(false);
      await writeCustomer();
      await submit();
      expect(sent[0].body).not.toHaveProperty("isTest");
    });

    it("says what it does, asks nothing about the customer, and goes to a day that is full", async () => {
      onAsk = () => ({ question: { kind: "SAME_NAME", customers: [{ id: "c2", name: "Testi Tilaus", version: 1, saved: "+358405550122" }] }, offer: null });
      onCheck = () => ({ ...free, refusal: closed, overrideRefusal: closed });
      await openNew({ ...everything, canMakeTest: true });
      await type("Phone", "040 123 4567");
      await type("Name", "Testi Tilaus");
      expect(control("Create order")!.disabled).toBe(true);
      await tick();
      expect(shown()).toContain("It takes no litres, counts nowhere and saves no customer.");
      expect(summary()).not.toContain("Date is closed");
      await submit();
      expect(sent).toHaveLength(1);
      expect(sent[0].body).toMatchObject({ isTest: true, customerName: "Testi Tilaus" });
      for (const field of ["customerId", "customerAnswers", "profileSaveIntent", "allowDateOverride"]) expect(sent[0].body).not.toHaveProperty(field);
    });
  });

  it("goes step by step on a phone, and opens the new order", async () => {
    usePhoneScreen();
    await openNew();
    expect(shown()).toContain("Step 1 of 3");
    await submit();
    expect(shown()).toContain("Step 1 of 3");
    await writeCustomer();
    await submit();
    expect(shown()).toContain("Which berries, which day?");
    await click("Previous step");
    expect(field("Name").value).toBe("Aino Laine");
    await submit();
    onCheck = () => ({ ...free, refusal: closed });
    await choose("Day", "Fri 14");
    expect(control("Next")!.disabled).toBe(true);
    onCheck = () => free;
    await choose("Day", "Today");
    await submit();
    expect(shown()).toContain("Check the order");
    expect(sent).toEqual([]);
    await submit();
    expect(sent).toHaveLength(1);
    expect(replace).toHaveBeenCalledWith("/admin/orders/new-1");
  });
});

describe("changing an order", () => {
  it("says before saving whether the change fits, as saving would (#920)", async () => {
    onCheck = null;
    await openEdit();
    // Nothing moved, so the day it already has needs no answer.
    expect(isGreen()).toBe(false);
    await choose("Day", "Today");
    expect(checks.at(-1)!.query).toEqual({ productId: "blue", packageId: "blue-5", quantity: "1", fulfillmentDate: "2026-08-11", orderId: "order-1" });
    expect(summary()).toContain("Checking this day…");
    expect(isGreen()).toBe(false);
    await checks.at(-1)!.answer({ ...free, refusal: closed });
    expect(summary()).toContain("Date is closed.");
    expect(isGreen()).toBe(false);
    expect(control("Save changes")!.disabled).toBe(true);
    // An edit has no exception.
    expect(box("Take this order anyway")).toBeUndefined();

    await choose("Day", "Wed 12");
    expect(isGreen()).toBe(false);
    await checks.at(-1)!.answer(null);
    expect(summary()).toContain("could not be checked");
    expect(isGreen()).toBe(false);
    await click("Check again");
    await settle();
    await checks.at(-1)!.answer(free);
    expect(summary()).toContain("95 L left after this order");
    expect(isGreen()).toBe(true);
    expect(control("Save changes")!.disabled).toBe(false);
  });

  it("shows old and new, and sends only what changed", async () => {
    await openEdit();
    expect(control("Save changes")!.disabled).toBe(true);
    await choose("Package", "10 litres");
    await type("Name", "Aino Korhonen");
    expect(summary()).toContain("Before: Aino Laine Aino Korhonen");
    expect(summary()).toContain("Before: 1 × 5 L 1 × 10 L");
    expect(summary()).toContain("Before: 40 € 75 €");
    await submit();
    expect(sent).toEqual([{ url: "/api/admin/orders/order-1", method: "PATCH", body: { expectedVersion: 3, customerName: "Aino Korhonen", packageId: "blue-10", shownSubtotalCents: 7500, shownVolumeMl: 10_000 } }]);
    expect(replace).toHaveBeenCalledWith("/admin/orders/order-1?updated=1");
  });

  describe("with an agreed price (#933)", () => {
    const special = { packageId: "blue-10", quantity: 2, volumeMl: 20_000, itemSubtotalCents: 13_000 };

    it("cannot be saved after a change until somebody keeps or drops the price", async () => {
      await openEdit(special);
      await type("Name", "Aino Korhonen");
      expect(control("Save changes")!.disabled).toBe(false);
      await click("One fewer");
      await settle();
      expect(summary()).toContain("130 € was agreed before this change. The normal price is now 75 €.");
      expect(control("Save changes")!.disabled).toBe(true);
      await submit();
      expect(sent).toEqual([]);
      await click("Use 75 €");
      await submit();
      expect(sent[0].body).toEqual({ expectedVersion: 3, customerName: "Aino Korhonen", quantity: 1, shownSubtotalCents: 7500, shownVolumeMl: 10_000 });
    });

    it("keeps the price only with a reason", async () => {
      await openEdit(special);
      await click("One fewer");
      await click("Keep 130 €");
      await submit();
      expect(errorOf("Reason")).toMatch(/Write a short reason/);
      await type("Reason", "Both buckets were paid");
      await submit();
      await submit();
      expect(sent[0].body).toEqual({ expectedVersion: 3, quantity: 1, agreedItemSubtotalCents: 13_000, adjustmentReason: "Both buckets were paid", shownVolumeMl: 10_000 });
    });

    it("lets somebody without orders.pricing only drop it (#603)", async () => {
      await openEdit(special, { canChangeItemPrice: false });
      expect(control("Change price")).toBeUndefined();
      await click("One fewer");
      expect(control("Keep 130 €")).toBeUndefined();
      expect(control("Use 75 €")).toBeDefined();
    });
  });

  it("offers the order's own package that is no longer sold, and keeps its litres (#713)", async () => {
    const data = { detail: { order }, products: [{ product: { ...products[0].product, active: false }, packages: products[0].packages.map((item) => ({ ...item, volumeMl: item.volumeMl * 2, active: false })) }], shopToday: "2026-08-11" };
    onGet = (path) => path.includes("view=edit") ? Response.json({ data }) : undefined;
    await show(createElement(OrderEditQueryLoader, { orderId: "order-1", canChangeItemPrice: true }));
    expect(document.querySelectorAll('[aria-label="Package"] input')).toHaveLength(1);
    expect(summary()).toContain("Nothing changed yet");
    await choose("Day", "Today");
    expect(summary()).toContain("95 L left after this order");
  });

  it("lets an order move only inside its harvest and keep its berry", async () => {
    await openEdit({}, { moveScope: { kind: "WINDOW", nameFi: "Elo", startDate: "2026-08-10", endDate: "2026-08-20" } });
    expect([choice("Berries", "Blueberry").disabled, choice("Berries", "Raspberry").disabled]).toEqual([false, true]);
    await click("Other day");
    expect(shown(field("Day").closest(".ui-field"))).toContain("between 10 Aug and 20 Aug");
  });

  it("shows the litres of a berry that the order cannot change to, not that its day is closed", async () => {
    const days = (remainingMl: number | null) => () => Response.json({ data: [{ productId: "blue", date: "2026-08-14", remainingMl: 50_000, refusal: null }, { productId: "rasp", date: "2026-08-14", remainingMl, refusal: closed }] });
    for (const [remainingMl, words] of [[40_000, "40 L left"], [0, "Full"], [null, "Not planned"]] as const) {
      onGet = (path) => path.includes("/external/days") ? days(remainingMl)() : undefined;
      await openEdit({}, { moveScope: { kind: "WINDOW", nameFi: "Elo", startDate: "2026-08-10", endDate: "2026-08-20" } });
      expect(choice("Berries", "Raspberry").disabled).toBe(true);
      expect(shown(choice("Berries", "Raspberry").closest("label"))).toContain(words);
    }
    // A berry that can be chosen still says that the day refuses it.
    onGet = (path) => path.includes("/external/days") ? days(40_000)() : undefined;
    await openEdit();
    expect(shown(choice("Berries", "Raspberry").closest("label"))).toContain("Closed");
  });

  it("names the day once on a phone, also with the field for another day open", async () => {
    usePhoneScreen();
    const dayLabels = () => [...document.querySelectorAll(".ui-field-label")].filter((element) => clean(element.textContent) === "Day").length;
    await openEdit({ fulfillmentDate: "2026-08-25" });
    await submit();
    expect([field("Day").value, dayLabels()]).toEqual(["2026-08-25", 1]);
    await openNew();
    await writeCustomer();
    await submit();
    expect(dayLabels()).toBe(1);
    await click("Other day");
    expect(dayLabels()).toBe(1);
  });

  it("offers Pickup only when the server would accept it, and says why not (#767, #794)", async () => {
    for (const [props, status, disabled, text] of [
      [{}, "CONFIRMED", false, null], [{ hasRecordedPayment: true, canOverrideDeliveryFee: true }, "CONFIRMED", false, null],
      [{ hasRecordedPayment: true }, "CONFIRMED", true, /would remove the agreed delivery fee/], [{ canOverrideDeliveryFee: true }, "OUT_FOR_DELIVERY", true, /out for delivery can't become a pickup/],
    ] as const) {
      await openEdit({ ...DELIVERY, status }, props);
      expect(choice("Handover", "Pickup").disabled, `${status} ${JSON.stringify(props)}`).toBe(disabled);
      if (text) expect(shown()).toMatch(text);
    }
  });

  it("says what must go back before a paid order gets cheaper is saved (#600)", async () => {
    const box = () => shown(document.querySelector("aside")!);
    await openEdit({}, { heldCents: order.itemSubtotalCents });
    expect(box()).not.toContain("Return");
    await openEdit({}, { heldCents: order.itemSubtotalCents + 3000 });
    expect(box()).toMatch(/has paid .*\. Return 30 €\./);
    await openEdit({ status: "PICKED_UP" }, { heldCents: order.itemSubtotalCents + 3000 });
    expect(shown()).not.toContain("Return 30 €");
  });

  it("says that the address goes when a delivery becomes a pickup, and only then (#1282)", async () => {
    const listed = () => shown(document.querySelector("aside")!);
    await openEdit(DELIVERY);
    await choose("Handover", "Pickup");
    expect(listed()).toMatch(/Address.*Testikatu 4, 28100 Pori.*None/);
    await choose("Handover", "Delivery");
    expect(listed()).toContain("Nothing changed yet");
    await openEdit({ ...DELIVERY, streetAddress: null, postalCode: null, city: null });
    await choose("Handover", "Pickup");
    expect(listed()).toContain("Handover");
    expect(listed()).not.toContain("Address");
  });

  it("offers only the contact details of an order that has ended", async () => {
    await openEdit({ ...DELIVERY, status: "DELIVERED" });
    expect([document.querySelector('[aria-label="Berries"]'), document.querySelector('[aria-label="Day"]'), control("Change price"), field("Fee")]).toEqual([null, null, undefined, null]);
    await type("Street address", "Testikatu 5");
    await submit();
    expect(sent[0].body).toEqual({ expectedVersion: 3, streetAddress: "Testikatu 5" });
  });

  it("does not hold an old order without a phone number back", async () => {
    await openEdit({ mobile: null });
    await type("Name", "Aino Korhonen");
    await submit();
    expect(sent[0].body).toEqual({ expectedVersion: 3, customerName: "Aino Korhonen" });
  });

  it("saves another detail of an order whose saved number is wrong, and corrects the number when it is typed again (#1157)", async () => {
    await openEdit({ mobile: "+35840555" });
    await type("Name", "Aino Virta");
    await submit();
    expect(sent.at(-1)?.body).toEqual({ expectedVersion: 3, customerName: "Aino Virta" });

    await openEdit({ mobile: "+35840555" });
    await type("Phone", "040 55");
    await submit();
    expect(errorOf("Phone")).toMatch(/too short/);
    expect(sent).toHaveLength(1);
    await type("Phone", "40 555 1234");
    await submit();
    expect(sent.at(-1)?.body).toEqual({ expectedVersion: 3, mobile: "+358405551234" });
  });

  it("saves to the profile only when asked", async () => {
    await openEdit({}, { canReadCustomers: true, canSaveProfile: true });
    expect(box("Save to customer profile")!.checked).toBe(false);
    await act(async () => box("Save to customer profile")!.click());
    await submit();
    expect(sent[0].body).toEqual({ expectedVersion: 3, profileSaveIntent: "SAVE", expectedCustomerVersion: 4 });
  });

  it("brings the server's reason into view each time, and keeps what was entered (#884)", async () => {
    onSave = refusal("DATE_CLOSED", "The harvest is paused");
    await openEdit();
    await choose("Package", "10 litres");
    for (let attempt = 0; attempt < 2; attempt++) {
      control("Save changes")!.focus();
      await submit();
      expect(document.activeElement!.textContent).toContain("The harvest is paused");
    }
    expect(choice("Package", "10 litres").checked).toBe(true);
  });

  it("lists the changes when somebody else was first, and keeps them until the newest version has loaded (#936)", async () => {
    let load = () => Response.json({ data: { detail: { order }, products, shopToday: "2026-08-11" } });
    onGet = (path) => path.includes("view=edit") ? load() : undefined;
    onSave = refusal("STALE_VERSION", "Order changed");
    await show(createElement(OrderEditQueryLoader, { orderId: "order-1" }));
    await type("Name", "Aino Korhonen");
    await submit();
    expect(shown(dialog())).toContain("NameAino Korhonen");
    load = lost;
    await submit();
    expect(shown(dialog())).toContain("Your changes are still here.");
    load = () => Response.json({ data: { detail: { order: { ...order, version: 4, customerName: "Aino Virtanen" } }, products, shopToday: "2026-08-11" } });
    await submit();
    expect(dialog()).toBeNull();
    expect(field("Name").value).toBe("Aino Virtanen");
    onSave = saved();
    await type("Name", "Aino Korhonen");
    await submit();
    expect(sent[1].body.expectedVersion).toBe(4);
  });
});

describe("a past order", () => {
  /** A 5 L pickup at 40 €, ready to record. */
  async function openPast(props: object = {}) {
    sent = [];
    await show(createElement(PastOrder, { products, paymentMethods: ["CASH", "MOBILEPAY"], canRecordPayment: true, canReadOrders: true, ...props }));
    await writeCustomer();
    await type("Day", "2026-07-01");
    await type("Why is it recorded now?", "Paper record");
  }

  it("records the total only while the amount is untouched, and exactly what was typed otherwise (#815)", async () => {
    for (const [typed, cents] of [[null, 4000], ["12.5", 1250], ["12,50", 1250], ["0,01", 1], ["40", 4000]] as const) {
      await openPast();
      if (typed !== null) await type("Amount", typed);
      await submit();
      expect(sent, String(typed)).toEqual([{ url: "/api/admin/orders/historical", method: "POST", body: expect.objectContaining({ itemSubtotalCents: 4000, paymentAmountCents: cents, paymentMethod: "CASH", completedStatus: "PICKED_UP", reason: "Paper record" }) }]);
    }
    expect(replace).toHaveBeenLastCalledWith("/admin/orders/new-1");
  });

  it("refuses an amount that is not above zero or is above the total, on its field", async () => {
    for (const typed of ["0", "", "-5", "abc", "1,234", "40,01"]) {
      await openPast();
      await type("Amount", typed);
      await submit();
      expect(sent, typed).toEqual([]);
      expect(errorOf("Amount"), typed).toMatch(typed === "40,01" ? /The total is only 40 €/ : /above 0/);
      expect(field("Amount").value).toBe(typed);
    }
  });

  it("sends an address for a delivery only (#741)", async () => {
    await openPast();
    await submit();
    for (const part of ["streetAddress", "postalCode", "city"]) expect(sent[0].body).not.toHaveProperty(part);

    await openPast();
    await choose("Handover", "Delivery");
    await type("City", "Ulvila");
    await type("Fee €", "0");
    await submit();
    expect(sent[0].body).toMatchObject({ fulfillmentMethod: "DELIVERY", city: "Ulvila" });
  });

  it("sends no payment for an unpaid order, whatever was typed before", async () => {
    await openPast();
    await type("Amount", "0");
    await choose("Payment", "Not paid");
    await submit();
    expect(sent[0].body).not.toHaveProperty("paymentAmountCents");
    expect(sent[0].body).not.toHaveProperty("paymentMethod");
  });

  it("offers only the methods that are turned on, and no payment without the right (#754, #926)", async () => {
    await openPast({ paymentMethods: ["MOBILEPAY"] });
    expect(document.querySelectorAll('[aria-label="Paid with"] input')).toHaveLength(1);
    await submit();
    expect(sent[0].body.paymentMethod).toBe("MOBILEPAY");
    for (const props of [{ canRecordPayment: false }, { paymentMethods: [] }]) {
      await openPast(props);
      expect(choice("Payment", "Paid").disabled).toBe(true);
      await submit();
      expect(sent[0].body).not.toHaveProperty("paymentAmountCents");
    }
  });

  it("needs the fee of a delivery, and takes 0", async () => {
    await openPast();
    await choose("Handover", "Delivery");
    await submit();
    expect(sent).toEqual([]);
    expect(errorOf("Fee")).toMatch(/0 if it was free/);
    await type("Fee", "0");
    await submit();
    expect(sent[0].body).toMatchObject({ deliveryFeeCents: 0, paymentAmountCents: 4000, completedStatus: "DELIVERED" });
  });

  it("sends the handover in Helsinki time, also on the days the clocks change (#765)", async () => {
    for (const [day, time, instant] of [["2026-07-01", "14:30", "2026-07-01T11:30:00.000Z"], ["2026-01-15", "14:30", "2026-01-15T12:30:00.000Z"], ["2026-07-02", "00:15", "2026-07-01T21:15:00.000Z"], ["2025-10-26", "12:00", "2025-10-26T10:00:00.000Z"], ["2026-03-29", "12:00", "2026-03-29T09:00:00.000Z"]]) {
      await openPast();
      await type("Day", day);
      await type("Time", time);
      await submit();
      expect(sent[0].body).toMatchObject({ fulfillmentDate: day, completedAt: instant });
    }
  });

  it("fills in noon for a past day and the time now for today, until somebody changes it (#813)", async () => {
    vi.setSystemTime(new Date("2026-08-10T21:05:00Z")); // 00:05 on 11 August in Helsinki
    await openPast();
    expect(field("Time").value).toBe("12:00");
    await type("Day", "2026-08-11");
    expect(field("Time").value).toBe("00:05");
    await type("Time", "00:01");
    await type("Day", "2026-08-10");
    expect(field("Time").value).toBe("00:01");
  });

  it("refuses a day or time that has not come, on its field", async () => {
    await openPast();
    await type("Day", "2026-08-12");
    await submit();
    expect(errorOf("Day")).toBe("Choose today or earlier.");
    await type("Day", "2026-08-11");
    await type("Time", "13:01");
    await submit();
    expect(errorOf("Time")).toMatch(/future/);
    await type("Time", "");
    await submit();
    expect(errorOf("Time")).toBe("Enter the time.");
    expect(sent).toEqual([]);
    await type("Time", "13:00");
    await submit();
    expect(sent).toHaveLength(1);
  });

  it("fills only empty fields from a saved customer, and links the order (#1174)", async () => {
    onGet = customersAre([{ ...anna, preferredFulfillmentMethod: "DELIVERY" }]);
    await show(createElement(PastOrder, { products, paymentMethods: ["CASH"], canRecordPayment: true, canReadOrders: true, canSearchCustomers: true }));
    await type("Name", "Anna L.");
    await type("Phone", "040 555 01");
    await pick("Anna Laine");
    expect([field("Name").value, field("Phone").value, field("Email").value, choice("Handover", "Pickup").checked]).toEqual(["Anna L.", "40 555 0111", "anna.laine@example.com", true]);
    expect(shown()).toContain("Linked to Anna Laine, 6 orders");
    expect(shown()).toContain("Only empty fields were filled in.");
    await type("Day", "2026-07-01");
    await type("Why is it recorded now?", "Paper record");
    await submit();
    expect(sent[0].body).toMatchObject({ customerId: "anna", customerName: "Anna L.", mobile: "+358405550111", email: "anna.laine@example.com" });
  });

  it("keeps the start of a number from the record, and searches only with that right (#1174)", async () => {
    onGet = customersAre([anna]);
    await openPast();
    await type("Name", "anna");
    expect(vi.mocked(fetch).mock.calls.some(([url]) => String(url).includes("/customers"))).toBe(false);
    await openPast({ canSearchCustomers: true });
    await type("Phone", "04");
    await type("Name", "anna");
    await pick("Anna Laine");
    expect(field("Phone").value).toBe("04");
  });

  it("keeps a number of the record that is not the saved one (#1174)", async () => {
    onGet = customersAre([anna]);
    await openPast({ canSearchCustomers: true });
    await type("Name", "Anna");
    await pick("Anna Laine");
    expect([field("Name").value, field("Phone").value]).toEqual(["Anna Laine", "040 123 4567"]);
    await submit();
    expect(sent[0].body).toMatchObject({ customerId: "anna", mobile: "+358401234567", email: "anna.laine@example.com" });
  });

  it("needs a reason", async () => {
    await openPast();
    await type("Why is it recorded now?", " ");
    await submit();
    expect(errorOf("Why is it recorded now?")).toMatch(/Write a short reason/);
    expect(sent).toEqual([]);
  });

  it("sends the same key and the same time again after a lost answer (#766)", async () => {
    onSave = lost;
    await openPast();
    await type("Day", "2026-08-11");
    await submit();
    expect(shown()).toContain("we do not know if the order was saved");
    vi.setSystemTime(new Date("2026-08-11T10:07:00Z"));
    onSave = saved();
    expect(control("Try again")).toBeDefined();
    await submit();
    expect(sent[0].body.completedAt).toBe("2026-08-11T10:00:00.000Z");
    expect(sent[1].body).toEqual(sent[0].body);
  });

  it("puts what the server refuses on its field", async () => {
    onSave = refusal("PAYMENT_EXCEEDS_TOTAL", "Payment exceeds order total", { paymentAmountCents: "EXCEEDS_TOTAL" });
    await openPast();
    await submit();
    expect(errorOf("Amount")).toBe("Check the amount.");
  });
});

describe("leaving a form", () => {
  const forms: Array<[string, () => Promise<void>, string]> = [
    ["a new order", () => openNew(), "Cancel"],
    ["an edit", () => openEdit(), "Discard"],
    ["a past order", () => show(createElement(PastOrder, { products, paymentMethods: ["CASH"], canReadOrders: true })), "Cancel"],
  ];
  /** Clicks a link, and says whether the page may follow it. */
  const follow = async (name: string) => {
    let open = false;
    window.addEventListener("click", (event) => { open = !event.defaultPrevented; event.preventDefault(); }, { once: true });
    await click(name);
    await settle();
    return open;
  };
  const back = () => act(async () => { window.dispatchEvent(new PopStateEvent("popstate", { state: null })); });
  const closesTab = () => { const event = new Event("beforeunload", { cancelable: true }); window.dispatchEvent(event); return !event.defaultPrevented; };
  let goBack: ReturnType<typeof vi.spyOn>;
  let go: ReturnType<typeof vi.spyOn>;
  let addEntry: ReturnType<typeof vi.spyOn>;
  beforeEach(() => {
    goBack = vi.spyOn(window.history, "back").mockImplementation(() => undefined);
    go = vi.spyOn(window.history, "go").mockImplementation(() => undefined);
    // The page before, the form, and the entry that the form adds.
    vi.spyOn(window.history, "length", "get").mockReturnValue(3);
    addEntry = vi.spyOn(window.history, "pushState").mockImplementation(() => undefined);
  });

  it.each(forms)("asks before a link drops %s, and keeps everything or goes on", async (_name, open, link) => {
    await open();
    await type("Name", "Somebody Else");
    expect(closesTab()).toBe(false);
    const href = control(link)!.getAttribute("href");
    expect(await follow(link)).toBe(false);
    expect(shown(dialog())).toContain("Leave without saving?");
    await click("Keep editing");
    expect(dialog()).toBeNull();
    expect(field("Name").value).toBe("Somebody Else");
    expect(replace).not.toHaveBeenCalled();
    await follow(link);
    await click("Leave");
    expect(replace).toHaveBeenCalledWith(href);
  });

  it.each(forms)("asks before Back drops %s", async (_name, open) => {
    await open();
    await type("Name", "Somebody Else");
    expect(addEntry).toHaveBeenCalledTimes(1);
    await back();
    expect(shown(dialog())).toContain("Leave without saving?");
    // A second Back must not get past the question.
    expect(addEntry).toHaveBeenCalledTimes(2);
    await back();
    expect(shown(dialog())).toContain("Leave without saving?");
    expect(go).not.toHaveBeenCalled();
    await click("Keep editing");
    expect(dialog()).toBeNull();
    expect(field("Name").value).toBe("Somebody Else");
    await back();
    let asksAgain = false;
    go.mockImplementation(() => { setTimeout(() => { asksAgain = !closesTab(); }); });
    await click("Leave");
    await settle();
    expect(go).toHaveBeenCalledExactlyOnceWith(-2);
    expect(asksAgain).toBe(false);
    expect(replace).not.toHaveBeenCalled();
  });

  it.each(forms)("leaves to the page of the cancel link when there is no page before %s", async (_name, open, link) => {
    vi.spyOn(window.history, "length", "get").mockReturnValue(2);
    await open();
    await type("Name", "Somebody Else");
    const href = control(link)!.getAttribute("href");
    await back();
    await click("Leave");
    expect(go).not.toHaveBeenCalled();
    expect(replace).toHaveBeenCalledExactlyOnceWith(href);
  });

  it("leaves also when the page before is this form again, such as after a reload", async () => {
    await openNew();
    await type("Name", "Somebody Else");
    await back();
    await click("Leave");
    await back();
    // Next handles the same event after the page, and a change made before that is lost.
    expect(replace).not.toHaveBeenCalled();
    await settle();
    expect(replace).toHaveBeenCalledExactlyOnceWith("/admin/orders");
  });

  it.each(forms)("does not ask when nothing was entered in %s", async (_name, open, link) => {
    await open();
    expect(closesTab()).toBe(true);
    expect(await follow(link)).toBe(true);
    await back();
    expect(dialog()).toBeNull();
    expect(addEntry).not.toHaveBeenCalled();
  });

  it("does not ask when the text is as it was again, and Back then leaves at once", async () => {
    await openEdit();
    await type("Name", "Somebody Else");
    await type("Name", "Aino Laine");
    await back();
    expect(dialog()).toBeNull();
    expect(goBack).toHaveBeenCalledTimes(1);
  });

  it("goes one step back on a phone, and starts each step at its heading", async () => {
    usePhoneScreen();
    await openNew();
    await writeCustomer();
    await submit();
    expect(shown(document.activeElement)).toBe("Which berries, which day?");
    await submit();
    expect(shown(document.activeElement)).toBe("How do they get it?");
    await back();
    expect(shown()).toContain("Step 2 of 3");
    await back();
    expect(field("Name").value).toBe("Aino Laine");
    expect(dialog()).toBeNull();
    await back();
    expect(shown(dialog())).toContain("Leave without saving?");
  });

  it("goes to the wrong field, not to the heading, when saving sends the person to another step", async () => {
    usePhoneScreen();
    await openNew();
    await writeCustomer();
    await submit();
    await submit();
    onSave = refusal("VALIDATION_ERROR", "Check the phone", { mobile: ["Wrong"] });
    await submit();
    expect(shown()).toContain("Step 1 of 3");
    expect(document.activeElement).toBe(field("Phone"));
  });

  it("says what is wrong with a number that only the server refused (#1157)", async () => {
    await openNew();
    await writeCustomer();
    onSave = refusal("VALIDATION_ERROR", "Invalid phone number", { mobile: "PHONE_TOO_LONG" });
    await submit();
    expect(errorOf("Phone")).toMatch(/too long/);
  });
});

// The server draws these forms with empty fields. Typing into them before React took over was erased (#1489).
describe("before the page has loaded", () => {
  it.each([
    ["a new order", createElement(NewOrder, { products, ...everything })],
    ["a past order", createElement(PastOrder, { products, paymentMethods: ["CASH"], canReadOrders: true })],
  ])("%s takes no typing until the page works", async (_, form) => {
    const page = document.getElementById("page")!;
    await act(async () => root.unmount());
    page.innerHTML = renderToString(form);
    expect(page.querySelector("form")!.hasAttribute("inert")).toBe(true);
    await act(async () => { root = hydrateRoot(page, form); });
    await settle();
    expect(page.querySelector("form")!.hasAttribute("inert")).toBe(false);
  });
});

describe("a price or litres that changed while the form was open (#1367)", () => {
  /** Blueberry 5 l as a colleague has just changed it. */
  const changed = (values: Partial<FormProduct["packages"][number]>) => [{ ...products[0], packages: [{ ...products[0].packages[0], ...values }, products[0].packages[1]] }, products[1]];
  const refused = refusal("PACKAGE_CHANGED", "The price or the litres of this size have changed");
  const banner = () => shown(document.querySelector(".ui-entry-banner"));
  /** The server page as it is drawn again, in the same form. */
  const draw = async (element: ReactElement) => { await act(async () => root.render(element)); await settle(); };

  it("keeps what was written on a new order, says the old and the new, and saves them next time", async () => {
    const element = (list: FormProduct[]) => createElement("div", null, createElement(NewOrder, { products: list, ...everything }));
    await draw(element(products));
    await writeCustomer();
    onSave = refused;
    await submit();
    expect(sent[0].body).toMatchObject({ shownSubtotalCents: 4000, shownVolumeMl: 5000 });
    expect(refresh).toHaveBeenCalledTimes(1);
    await draw(element(changed({ priceCents: 4500, volumeMl: 4000 })));
    expect(banner()).toContain("Order not created. The price was 40 € and is now 45 €. The litres were 5 L and are now 4 L. Everything you wrote is still here.");
    expect([field("Name").value, field("Phone").value]).toEqual(["Aino Laine", "040 123 4567"]);
    onSave = saved();
    await submit();
    expect(sent[1].body).toMatchObject({ customerName: "Aino Laine", shownSubtotalCents: 4500, shownVolumeMl: 4000 });
    expect(sent[1].body.idempotencyKey).toBe(sent[0].body.idempotencyKey);
  });

  it("still answers the place and the conversation it was opened with, whatever the reloaded page says", async () => {
    window.sessionStorage.clear();
    const fromWaiting = { id: "place", version: 3, productId: "blue", packageId: "blue-5", quantity: 1, fulfillmentDate: "2026-08-11", name: "Pekka Laine", phone: "+358405550133", language: "fi" as const, source: "WEBSITE" };
    const fromConversation = { id: "talk", userId: "laura", title: "Pekka", customerId: null, name: "Pekka Laine", phone: "+358405550133", greeting: "Pekka", canAnswer: false };
    const element = (list: FormProduct[], from: object) => createElement("div", null, createElement(NewOrder, { products: list, ...everything, ...from }));
    await draw(element(products, { fromWaiting, fromConversation }));
    onSave = refused;
    await submit();
    // A colleague has closed the place meanwhile, and the conversation cannot be started from any more.
    await draw(element(changed({ priceCents: 4500 }), {}));
    onSave = saved();
    await submit();
    expect(sent[1].body).toMatchObject({ waitingEntry: { id: "place", expectedVersion: 3 }, conversationId: "talk", shownSubtotalCents: 4500 });
  });

  it("sends what the form shows now when Try again is pressed after a lost answer", async () => {
    await openNew();
    await writeCustomer();
    onSave = lost;
    await submit();
    await choose("Package", "10 litres");
    onSave = saved();
    await click("Try again");
    await settle();
    expect(sent[1].body).toMatchObject({ packageId: "blue-10", shownSubtotalCents: 7500, shownVolumeMl: 10_000, status: "NEW" });
    expect(sent[1].body.idempotencyKey).toBe(sent[0].body.idempotencyKey);
  });

  it("does the same on a changed order, whose own berries keep their price", async () => {
    let list = products;
    onGet = (path) => path.startsWith("/api/admin/orders/order-1?view=edit") ? Response.json({ data: { detail: { order }, products: list, shopToday: "2026-08-11" } }) : undefined;
    await show(createElement(OrderEditQueryLoader, { orderId: "order-1", canChangeItemPrice: true }));
    await choose("Package", "10 litres");
    onSave = refused;
    list = changed({ priceCents: 4500 });
    list[0].packages[1] = { ...list[0].packages[1], priceCents: 8000 };
    await submit();
    expect(sent[0].body).toMatchObject({ shownSubtotalCents: 7500, shownVolumeMl: 10_000 });
    expect(banner()).toContain("Not saved. The price was 75 € and is now 80 €.");
    expect(choice("Package", "10 litres").checked).toBe(true);
    // Back to the berries it was sold with: 40 € as agreed then, although the size now costs 45 €.
    await choose("Package", "5 litres");
    await type("Name", "Aino Virtanen");
    onSave = saved();
    await submit();
    expect(sent[1].body).not.toHaveProperty("agreedItemSubtotalCents");
    expect(sent[1].body).not.toHaveProperty("shownSubtotalCents");
  });

  it("does the same on a past order when the litres changed", async () => {
    const element = (list: FormProduct[]) => createElement("div", null, createElement(PastOrder, { products: list, paymentMethods: ["CASH"] }));
    await draw(element(products));
    await writeCustomer();
    await type("Day", "2026-08-10");
    await type("Why is it recorded now?", "Written on paper");
    onSave = refused;
    await submit();
    expect(sent[0].body).toMatchObject({ itemSubtotalCents: 4000, shownVolumeMl: 5000 });
    await draw(element(changed({ volumeMl: 4000 })));
    expect(banner()).toContain("Not recorded. The litres were 5 L and are now 4 L.");
    onSave = saved();
    await submit();
    expect(sent[1].body).toMatchObject({ itemSubtotalCents: 4000, shownVolumeMl: 4000 });
  });

  it("asks for one package when the size is no longer the one that can be ordered twice", async () => {
    const element = (list: FormProduct[]) => createElement("div", null, createElement(NewOrder, { products: list, ...everything }));
    await draw(element(products));
    await writeCustomer();
    await choose("Package", "10 litres");
    await type("How many", "2");
    onSave = refusal("INVALID_QUANTITY", "Only the 10 litre package supports multiple quantity");
    await submit();
    const smaller = [{ ...products[0], packages: [products[0].packages[0], { ...products[0].packages[1], volumeMl: 8000 }] }, products[1]];
    await draw(element(smaller));
    expect(banner()).toContain("The litres were 20 L and are now 16 L. Only the 10 litre package can be ordered more than once, so choose one.");
    await click("One fewer");
    onSave = saved();
    await submit();
    expect(sent[1].body).toMatchObject({ quantity: 1, shownVolumeMl: 8000 });
  });
});
