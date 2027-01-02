// @vitest-environment happy-dom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const { replace } = vi.hoisted(() => ({ replace: vi.fn() }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn(), replace, refresh: vi.fn() }), useSearchParams: () => new URLSearchParams(), usePathname: () => "/admin/manual-orders" }));

import { OrderEditForm, type Order } from "@/app/admin/orders/[id]/edit/order-edit-view";
import { NewOrder } from "@/app/admin/orders/form/new-order-form";
import { PastOrder } from "@/app/admin/orders/form/past-order-form";
import type { CustomerAnswer } from "@/domain/order-customer";
import { shownText } from "./shown-text";

/** The question about who orders, on the forms for a new and a past order (#1176), and in Edit order (#1178). The server's side is in order-customer-question.test.ts. */

const products = [{ product: { id: "blue", nameEn: "Blueberry", color: null, active: true }, packages: [{ id: "blue-5", labelEn: "5 litres", volumeMl: 5000, priceCents: 4000, active: true }] }];
const matti = { id: "matti", name: "Matti Virtanen", mobile: "+358401234567", email: "matti@example.com", facebookProfile: null, version: 3, secondNames: [] as string[], preferredLanguage: "fi", preferredFulfillmentMethod: "PICKUP", streetAddress: null, postalCode: null, city: "Pori" };
const asked = { id: "matti", name: "Matti Virtanen", version: 3, orders: 14 };
const OWNER = { kind: "OWNER", field: "mobile", customer: asked, isSaved: true };
type Body = { name: string; mobile?: string; customerId?: string; answers: CustomerAnswer[]; past: boolean };
type Reply = { question: object | null; offer: object | null };
const none: Reply = { question: null, offer: null };

let root: Root;
let checks: Body[];
let saves: Array<Record<string, unknown>>;
let onCheck: (body: Body) => Reply | null;
let onSave: () => Response;
let loaded: () => Response;
/** What the search finds. */
let found: object[];
beforeEach(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  vi.useFakeTimers({ toFake: ["Date", "setTimeout", "clearTimeout"], now: new Date("2026-08-11T10:00:00Z") });
  document.body.innerHTML = '<span id="ui-header-back"></span><h1 id="ui-header-heading"></h1><div id="ui-header-actions"></div><div id="page"></div>';
  window.scrollTo = vi.fn();
  root = createRoot(document.getElementById("page")!);
  [checks, saves, found] = [[], [], []];
  onCheck = () => none;
  onSave = () => Response.json({ data: { id: "new-1", publicReference: "R-1" } });
  loaded = () => Response.json({ data: { customer: matti, metrics: { totalOrders: 14 } } });
  replace.mockClear();
  vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
    const { pathname } = new URL(String(input), "http://localhost");
    if (/\/(external\/customer|customer\/check)$/.test(pathname)) { const body = JSON.parse(String(init!.body)); checks.push(body); const reply = onCheck(body); return reply ? Response.json({ data: reply }) : Response.json({}, { status: 500 }); }
    if (init?.method === "POST" || init?.method === "PATCH") { saves.push(JSON.parse(String(init.body))); return onSave(); }
    if (pathname.endsWith("/external/days")) return Response.json({ data: [{ productId: "blue", date: "2026-08-11", remainingMl: 100_000, refusal: null }] });
    if (pathname.endsWith("/external/check")) return Response.json({ data: { season: null, status: "ACTIVE", remainingMl: 100_000, refusal: null, overrideRefusal: null } });
    if (pathname.endsWith("/customers")) return Response.json({ data: { items: found, total: found.length } });
    if (pathname.endsWith("/customers/matti")) return loaded();
    return Response.json({ data: [] });
  });
});
afterEach(async () => { await act(async () => root.unmount()); vi.useRealTimers(); vi.restoreAllMocks(); });

const settle = () => act(async () => { await vi.advanceTimersByTimeAsync(400); });
const everything = { canSearchCustomers: true, canSaveProfile: true, canConfirm: true, canReadOrders: true };
const openNew = async (props: object = everything) => { await act(async () => root.render(createElement(NewOrder, { products, ...props } as never))); await settle(); };
const openPast = async (props: object = { canSearchCustomers: true, canChangeCustomers: true, canReadOrders: true }) => { await act(async () => root.render(createElement(PastOrder, { products, paymentMethods: ["CASH"], ...props } as never))); await settle(); };
const onAPhone = () => vi.spyOn(window, "matchMedia").mockImplementation((query) => ({ matches: true, media: query, addEventListener() {}, removeEventListener() {} }) as unknown as MediaQueryList);
const clean = (text: string | null | undefined) => (text ?? "").replace(/\s/g, " ");
const ask = () => document.querySelector<HTMLElement>(".ui-entry-ask")!;
const question = () => clean(ask().querySelector("p")?.textContent);
const answers = () => [...ask().querySelectorAll("button")].map((button) => clean(button.textContent));
const button = (name: string) => { const found = [...document.querySelectorAll<HTMLButtonElement>("button")].find((item) => clean(shownText(item)) === name); if (!found) throw new Error(`No button “${name}”`); return found; };
const click = async (name: string) => { await act(async () => button(name).click()); await settle(); };
const field = (label: string) => document.getElementById([...document.querySelectorAll("label")].find((item) => clean(item.textContent).startsWith(label))?.htmlFor ?? "") as HTMLInputElement;
async function type(label: string, value: string) {
  await act(async () => { const input = field(label); Object.getOwnPropertyDescriptor(Object.getPrototypeOf(input), "value")!.set!.call(input, value); input.dispatchEvent(new Event("input", { bubbles: true })); });
  await settle();
}
const group = (label: string) => [...document.querySelectorAll<HTMLElement>(`[role="radiogroup"][aria-label="${label}"] label`)];
const names = (label: string) => group(label).map((item) => `${clean(item.textContent)}${item.querySelector("input")!.checked ? ", chosen" : ""}`);
const choose = async (label: string, name: string) => { await act(async () => group(label).find((item) => clean(item.textContent) === name)!.querySelector("input")!.click()); await settle(); };
const submit = async () => { await act(async () => { document.querySelector("form")!.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })); }); await settle(); };
const banner = () => clean(document.querySelector(".ui-entry-banner")?.textContent);
const sariWithHisNumber = async () => { await type("Phone", "040 123 4567"); await type("Name", "Sari"); };
/** Asks who owns the number until one of these answers comes, as the server does. */
const asksUntil = (...kinds: string[]) => ({ answers: given }: Body) => given.some(({ answer }) => kinds.includes(answer)) ? none : { question: OWNER, offer: null };

describe("somebody else's number", () => {
  it("asks nothing for half a number, and then who is ordering", async () => {
    onCheck = asksUntil();
    await openNew();
    await type("Phone", "040 12");
    expect(checks).toEqual([]);
    await sariWithHisNumber();
    expect(checks.at(-1)).toEqual({ name: "Sari", mobile: "+358401234567", answers: [], past: false });
    expect(question()).toBe("This number belongs to Matti Virtanen, 14 orders. Who is ordering?");
    expect(answers()).toEqual(["Matti Virtanen", "Sari, they share the number", "Sari, new owner of the number"]);
    expect(ask().getAttribute("role")).toBe("status");
  });

  it.each(["Create order", "Create and confirm"])("does not go on with %s, and puts the focus on the question", async (name) => {
    onCheck = asksUntil();
    await openNew();
    await sariWithHisNumber();
    if (name === "Create order") await submit(); else await click(name);
    expect(saves).toEqual([]);
    expect(banner()).toBe("Order not created. Answer the question about the customer first.");
    expect(document.activeElement).toBe(ask());
  });

  it("takes Matti with his own name and details", async () => {
    onCheck = ({ name }) => name === "Sari" ? { question: OWNER, offer: null } : none;
    await openNew();
    await sariWithHisNumber();
    await click("Matti Virtanen");
    expect([field("Name").value, field("Email").value, question()]).toEqual(["Matti Virtanen", "matti@example.com", ""]);
    await submit();
    expect(saves[0]).toMatchObject({ customerId: "matti", customerName: "Matti Virtanen", expectedCustomerVersion: 3 });
    expect(saves[0]).not.toHaveProperty("customerAnswers");
  });

  it("keeps Sari on the order when they share the number, and fills in the rest", async () => {
    onCheck = asksUntil("SHARED");
    await openNew();
    await sariWithHisNumber();
    button("Sari, they share the number").focus();
    await click("Sari, they share the number");
    expect([field("Name").value, field("Email").value]).toEqual(["Sari", "matti@example.com"]);
    // The button is gone, and the focus is where the next question would be.
    expect(document.activeElement).toBe(ask());
    await submit();
    expect(saves[0]).toMatchObject({ customerId: "matti", customerName: "Sari", customerAnswers: [{ answer: "SHARED", customerId: "matti", version: 3 }] });
  });

  it.each([["a new order", openNew, "Who is ordering?", false], ["a new order on a phone", openNew, "Who is ordering?", true], ["a past order", openPast, "Who got them?", false]] as const)("shows both people after they share the number, and lets staff switch: %s (#1308)", async (_form, open, label, phone) => {
    if (phone) onAPhone();
    onCheck = ({ name, customerId, answers: given }) => customerId && (name === matti.name || given.length > 0) ? none : { question: OWNER, offer: null };
    await open();
    await sariWithHisNumber();
    expect(names(label)).toEqual([]);
    await click("Sari, they share the number");
    expect(names(label)).toEqual(["Matti Virtanen", "Sari, chosen"]);
    await choose(label, "Matti Virtanen");
    expect([field("Name").value, question(), names(label)]).toEqual(["Matti Virtanen", "", ["Matti Virtanen, chosen", "Sari"]]);
    // Sari did not order, so the profile must not get that name.
    expect(checks.at(-1)!.answers).toEqual([]);
    await choose(label, "Sari");
    expect([field("Name").value, question(), names(label)]).toEqual(["Sari", "", ["Matti Virtanen", "Sari, chosen"]]);
    await click("Not this customer");
    expect(names(label)).toEqual([]);
  });

  it("says what a new owner changes, and takes it back", async () => {
    onCheck = asksUntil("NEW_OWNER");
    await openNew();
    await sariWithHisNumber();
    await click("Sari, new owner of the number");
    expect(question()).toBe("When you save, the number moves from Matti Virtanen to Sari. Matti Virtanen then has no phone number saved.");
    await click("Undo");
    expect(question()).toContain("Who is ordering?");
    await click("Sari, new owner of the number");
    await submit();
    expect(saves[0]).toMatchObject({ customerName: "Sari", customerAnswers: [{ answer: "NEW_OWNER", field: "mobile", customerId: "matti", version: 3 }] });
    expect(saves[0].customerId).toBeUndefined();
  });

  it.each([["Name", "Liisa"], ["Phone", "040 123 4568"]])("asks again after another %s", async (label, value) => {
    onCheck = asksUntil("NEW_OWNER");
    await openNew();
    await sariWithHisNumber();
    await click("Sari, new owner of the number");
    await type(label, value);
    expect(checks.at(-1)!.answers).toEqual([]);
    expect(question()).toContain("Who is ordering?");
  });

  it.each(["Not this customer", "Sari, new owner of the number"])("forgets an answer when somebody is chosen or taken off after it: %s", async (last) => {
    onCheck = ({ answers: given, customerId }) => given.length > 0 ? none : { question: customerId ? null : OWNER, offer: null };
    await openNew();
    await sariWithHisNumber();
    if (last === "Not this customer") {
      await click("Sari, they share the number");
      await click(last);
      // Otherwise the order would go to him after all.
      expect(checks.at(-1)!.answers).toEqual([]);
      expect(question()).toContain("Who is ordering?");
      return;
    }
    await click(last);
    onCheck = ({ answers: given }) => given.some((item) => item.answer === "SHARED") ? none : { question: { ...OWNER, customer: { ...asked, version: 4 } }, offer: null };
    onSave = () => Response.json({ code: "CUSTOMER_QUESTION_OPEN", message: "Answer", detail: { question: { ...OWNER, customer: { ...asked, version: 4 } } } }, { status: 409 });
    await submit();
    await click("Sari, they share the number");
    expect(checks.at(-1)!.answers).toEqual([{ answer: "SHARED", customerId: "matti", version: 4 }]);
    expect(question()).toBe("");
  });

  it("offers only what the person may do", async () => {
    onCheck = asksUntil();
    await openNew({ ...everything, canSaveProfile: false });
    await sariWithHisNumber();
    expect(answers()).toEqual(["Matti Virtanen"]);
  });

  it("chooses a customer also for somebody who may not open customers", async () => {
    onCheck = ({ customerId }) => customerId ? none : { question: OWNER, offer: null };
    await openNew({ canReadOrders: true });
    await sariWithHisNumber();
    await click("Matti Virtanen");
    await submit();
    expect(saves[0]).toMatchObject({ customerId: "matti", customerName: "Matti Virtanen", mobile: "+358401234567" });
  });

  it("says when the customer does not load, and changes nothing", async () => {
    onCheck = asksUntil("SHARED");
    loaded = () => Response.json({}, { status: 500 });
    await openNew();
    await sariWithHisNumber();
    await click("Sari, they share the number");
    expect(question()).toContain("The customer could not be loaded. Try again.");
    expect(field("Name").value).toBe("Sari");
    loaded = () => Response.json({ data: { customer: matti, metrics: { totalOrders: 14 } } });
    await click("Sari, they share the number");
    expect(field("Email").value).toBe("matti@example.com");
  });
});

it("only offers the customer when the name fits, and saves without an answer", async () => {
  onCheck = ({ customerId, name }) => customerId ? none : { question: null, offer: { field: "mobile", customer: asked, secondName: name === "Sari" ? "Sari" : null } };
  await openNew();
  await type("Phone", "040 123 4567");
  expect([question(), answers()]).toEqual(["This number belongs to Matti Virtanen, 14 orders.", ["Use Matti Virtanen"]]);
  await type("Name", "Sari");
  expect([question(), answers()]).toEqual(["Sari orders with the same number as Matti Virtanen.", ["Fill in the rest"]]);
  await submit();
  expect(saves[0]).toMatchObject({ customerName: "Sari" });
});

it("shows the question that only the server had, also from the last step on a phone", async () => {
  onAPhone();
  onCheck = () => null;
  onSave = () => Response.json({ code: "CUSTOMER_QUESTION_OPEN", message: "Answer", detail: { question: OWNER } }, { status: 409 });
  await openNew();
  await sariWithHisNumber();
  await submit(); await submit(); await submit();
  expect(saves).toHaveLength(1);
  expect(clean(document.querySelector(".ui-entry-steps")?.textContent)).toBe("Step 1 of 3");
  expect(question()).toContain("Who is ordering?");
  expect(document.activeElement).toBe(ask());
});

it("does not go to the next step on a phone before the answer, also when nobody has asked yet", async () => {
  onAPhone();
  onCheck = asksUntil();
  await openNew();
  await type("Name", "Sari");
  await act(async () => { const input = field("Phone"); Object.getOwnPropertyDescriptor(Object.getPrototypeOf(input), "value")!.set!.call(input, "040 123 4567"); input.dispatchEvent(new Event("input", { bubbles: true })); });
  expect(checks).toEqual([]);
  await submit();
  expect(clean(document.querySelector(".ui-entry-steps")?.textContent)).toBe("Step 1 of 3");
  expect(banner()).toBe("Check the customer. Answer the question about the customer first.");
  expect(document.activeElement).toBe(ask());
});

describe("the other questions", () => {
  const start = async (reply: (body: Body) => object | null, props?: object) => {
    onCheck = (body) => ({ question: reply(body), offer: null });
    await openNew(props ?? { ...everything, forCustomer: { ...matti, metrics: { totalOrders: 14 } } });
  };
  const DETAIL = { kind: "DETAIL", field: "mobile", customer: asked, saved: "+358401234567" };
  const otherNumber = ({ mobile, answers: given }: Body) => mobile === "+358407654321" && given.length === 0 ? DETAIL : null;

  it.each([["Save the new number", "SAVE"], ["Only for this order", "ONCE"]])("another number than the saved one: %s", async (label, answer) => {
    await start(otherNumber);
    await type("Phone", "040 765 4321");
    expect(question()).toBe("Matti Virtanen has another number saved: +358 40 123 4567.");
    expect(answers()).toEqual(["Save the new number", "Only for this order", "Put the saved one back"]);
    await click(label);
    await submit();
    expect(saves[0]).toMatchObject({ mobile: "+358407654321", customerAnswers: [{ answer, field: "mobile", customerId: "matti", version: 3 }] });
  });

  it("puts the saved number back", async () => {
    await start(otherNumber);
    await type("Phone", "040 765 4321");
    await click("Put the saved one back");
    await submit();
    expect(saves[0]).toMatchObject({ mobile: "+358401234567" });
  });

  it("another name than the chosen customer's", async () => {
    await start(({ name, answers: given }) => name === "Sari" && given.length === 0 ? { kind: "NAME", customer: asked, sharesNumber: true } : null);
    await type("Name", "Sari");
    expect(question()).toBe("You chose Matti Virtanen, but the name is “Sari”. Who is ordering?");
    expect(answers()).toEqual(["Matti Virtanen", "Sari, they share the number", "Somebody else"]);
    await click("Matti Virtanen");
    expect(field("Name").value).toBe("Matti Virtanen");
    await type("Name", "Sari");
    await click("Somebody else");
    expect([field("Name").value, field("Phone").value]).toEqual(["Sari", ""]);
  });

  it.each([["+358405550111", "Put back +358 40 555 0111", "+358405550111"], [null, "Remove the number", undefined]])("the number of another customer, with %s saved", async (saved, label, mobile) => {
    await start(({ mobile: number }) => number === "+358407654321" ? { kind: "OTHER_OWNER", field: "mobile", customer: asked, owner: { ...asked, id: "anna", name: "Anna Laine" }, saved } : null);
    await type("Phone", "040 765 4321");
    expect(question()).toBe("This number belongs to Anna Laine, not to Matti Virtanen.");
    expect(answers()).toEqual(["Use Anna Laine", label]);
    await click(label);
    await submit();
    expect(saves[0].mobile).toBe(mobile);
  });

  it("two customers with one number", async () => {
    await start(({ customerId }) => customerId ? null : { kind: "CHOOSE", field: "mobile", customers: [asked, { id: "anna", name: "Anna Laine", version: 1, orders: 1 }] }, everything);
    await type("Phone", "040 123 4567");
    expect(question()).toBe("2 profiles have this number. Which one is it?");
    expect(answers()).toEqual(["Matti Virtanen, 14 orders", "Anna Laine, 1 order"]);
    await click("Matti Virtanen, 14 orders");
    expect(field("Name").value).toBe("Matti Virtanen");
  });

  it("says a day on two buttons that would read the same (#921)", async () => {
    const twin = { ...asked, id: "twin", lastDay: null, savedAt: "2026-05-02T22:30:00.000Z" };
    await start(({ customerId }) => customerId ? null : { kind: "CHOOSE", field: "mobile", customers: [{ ...asked, lastDay: "2026-07-12", savedAt: "2025-01-01T00:00:00.000Z" }, twin, { id: "anna", name: "Anna Laine", version: 1, orders: 1 }] }, everything);
    await type("Phone", "040 123 4567");
    // 22.30 UTC is the next day in the shop.
    expect(answers()).toEqual(["Matti Virtanen, 14 orders, last 12 Jul", "Matti Virtanen, 14 orders, saved 3 May", "Anna Laine, 1 order"]);
  });

  it("two customers who have the same name and the same saved number", async () => {
    await start(({ customerId, answers: given }) => customerId || given.length > 0 ? null : { kind: "SAME_NAME", customers: [{ ...asked, saved: "+358401234567", lastDay: "2026-07-12", savedAt: "2025-01-01T00:00:00.000Z" }, { ...asked, id: "twin", saved: "+358401234567", lastDay: "2025-08-03", savedAt: "2025-01-01T00:00:00.000Z" }] }, everything);
    await type("Phone", "040 765 4321");
    await type("Name", "Matti Virtanen");
    expect(answers()).toEqual(["Matti Virtanen, +358 40 123 4567, last 12 Jul", "Matti Virtanen, +358 40 123 4567, last 3 Aug 2025", "No, a new customer"]);
  });

  it("the same name with another number", async () => {
    await start(({ customerId, answers: given }) => customerId || given.length > 0 ? null : { kind: "SAME_NAME", customers: [{ ...asked, saved: "+358401234567" }] }, everything);
    await type("Phone", "040 765 4321");
    await type("Name", "Virtanen Matti");
    expect(question()).toBe("Virtanen Matti is already a customer, with +358 40 123 4567. Is it the same person?");
    expect(answers()).toEqual(["Yes, same person", "No, a new customer"]);
    await click("No, a new customer");
    await submit();
    expect(saves[0]).toMatchObject({ customerAnswers: [{ answer: "NEW_CUSTOMER", customerIds: ["matti"] }] });
  });
});

describe("a customer with several names", () => {
  const family = { ...matti, secondNames: ["Sari Virtanen"], metrics: { totalOrders: 14 } };

  it.each([false, true])("sets who orders, and shows whose profile it is before saving (phone: %s)", async (phone) => {
    if (phone) onAPhone();
    await openNew({ ...everything, forCustomer: family });
    expect(group("Who is ordering?").map((label) => clean(label.textContent))).toEqual(["Matti Virtanen", "Sari Virtanen"]);
    await act(async () => group("Who is ordering?")[1].querySelector("input")!.click());
    expect(field("Name").value).toBe("Sari Virtanen");
    if (phone) { await submit(); await submit(); expect(clean(document.querySelector(".ui-entry-box")?.textContent)).toContain("Saved underMatti Virtanen"); }
    await submit();
    expect(saves[0]).toMatchObject({ customerId: "matti", customerName: "Sari Virtanen" });
  });
});

describe("a past order", () => {
  it("never offers a new owner, and changes nothing before the answer", async () => {
    onCheck = asksUntil("SHARED");
    await openPast();
    await sariWithHisNumber();
    expect(checks.at(-1)!.past).toBe(true);
    expect(answers()).toEqual(["Matti Virtanen", "Sari, they share the number"]);
    await type("Day", "2026-08-10");
    await type("Why is it recorded now?", "Paper list");
    await submit();
    expect(saves).toEqual([]);
    expect(banner()).toBe("Not recorded. Answer the question about the customer first.");
    await click("Sari, they share the number");
    expect(banner()).toBe("");
    await submit();
    expect(saves[0]).toMatchObject({ customerId: "matti", customerName: "Sari", customerAnswers: [{ answer: "SHARED" }] });
  });

  it("asks on a phone before the next step, and again when only the server had the question", async () => {
    onAPhone();
    onCheck = asksUntil();
    await openPast();
    await sariWithHisNumber();
    await submit();
    expect(clean(document.querySelector(".ui-entry-steps")?.textContent)).toBe("Step 1 of 3");
    expect(banner()).toBe("Check the customer. Answer the question about the customer first.");
    expect(document.activeElement).toBe(ask());

    onCheck = () => null;
    onSave = () => Response.json({ code: "CUSTOMER_QUESTION_OPEN", message: "Answer", detail: { question: OWNER } }, { status: 409 });
    await type("Name", "Sari M");
    await submit();
    await type("Day", "2026-08-10");
    await submit();
    await type("Why is it recorded now?", "Paper list");
    await submit();
    expect(saves).toHaveLength(1);
    expect(clean(document.querySelector(".ui-entry-steps")?.textContent)).toBe("Step 1 of 3");
    expect(document.activeElement).toBe(ask());
  });
});

describe("in Edit order (#1178)", () => {
  const saved: Order = {
    id: "order-1", publicReference: "R-1040", status: "CONFIRMED", version: 3, customerId: "matti", locale: "fi", productId: "blue", packageId: "blue-5", quantity: 1, volumeMl: 5000, fulfillmentDate: "2026-08-11", fulfillmentMethod: "PICKUP",
    orderSource: "PHONE", facebookProfile: null, customerName: "Matti Virtanen", mobile: "+358401234567", email: "matti@example.com", streetAddress: null, postalCode: null, city: null, itemSubtotalCents: 4000, deliveryFeeCents: 0,
  };
  const anna = { ...matti, id: "anna", name: "Anna Laine", mobile: "+358407654321", email: null, facebookProfile: "anna.laine", version: 8, city: "Rauma", streetAddress: "Street 1", postalCode: "26100", preferredLanguage: "en", preferredFulfillmentMethod: "DELIVERY", metrics: { totalOrders: 2 } };
  const may = { canReadCustomers: true, canSaveProfile: true, canChangeItemPrice: true };
  const openEdit = async (change: Partial<Order> = {}, props: object = may) => { await act(async () => root.render(createElement(OrderEditForm, { initial: { ...saved, ...change }, products, shopToday: "2026-08-11", ...props } as never))); await settle(); };
  const NAME = { kind: "NAME", customer: asked, sharesNumber: true };
  const asksName = ({ answers: given, customerId }: Body): Reply => given.length > 0 || customerId === null ? none : { question: NAME, offer: null };
  const changes = () => clean(shownText(document.querySelector("aside")!));

  it("asks nothing before somebody changes the customer, and never about the rest", async () => {
    await openEdit();
    expect([question(), checks]).toEqual(["", []]);
    await type("Phone", "040 12");
    expect(checks).toEqual([]);
    await type("Phone", "+358401234567");
    await act(async () => document.querySelector<HTMLElement>('input[value="DELIVERY"]')!.click());
    await settle();
    expect(changes()).toContain("Handover");
    expect(checks).toEqual([]);
  });

  it("asks who is ordering for another name, and waits for the answer", async () => {
    onCheck = asksName;
    await openEdit();
    await type("Name", "Sari Virtanen");
    expect(checks).toEqual([{ customerName: "Sari Virtanen", answers: [] }]);
    expect(question()).toBe("This order is saved under Matti Virtanen, but the name is now “Sari Virtanen”. Who is ordering?");
    expect(answers()).toEqual(["Matti Virtanen", "Sari, they share the number", "Somebody else"]);
    await submit();
    expect([saves, banner()]).toEqual([[], "Not saved. Answer the question about the customer first."]);
    expect(document.activeElement).toBe(ask());
    await click("Sari, they share the number");
    expect(banner()).toBe("");
    expect(names("Who is ordering?")).toEqual(["Matti Virtanen", "Sari Virtanen, chosen"]);
    await submit();
    expect(saves).toEqual([{ expectedVersion: 3, customerName: "Sari Virtanen", customerAnswers: [{ answer: "SHARED", customerId: "matti", version: 3 }] }]);
  });

  it("writes the old and the new number the same way (#1308)", async () => {
    await openEdit();
    await type("Phone", "040 765 4321");
    expect(changes()).toContain("+358 40 123 4567");
    expect(changes()).toContain("+358 40 765 4321");
  });

  it("puts the saved name back, so nothing changes", async () => {
    onCheck = asksName;
    await openEdit();
    await type("Name", "Sari Virtanen");
    await click("Matti Virtanen");
    expect(field("Name").value).toBe("Matti Virtanen");
    expect(changes()).toContain("Nothing changed yet");
  });

  it("asks for a new owner when it is somebody else", async () => {
    onCheck = (body) => body.customerId === null ? body.answers.length ? none : { question: OWNER, offer: null } : { question: NAME, offer: null };
    await openEdit();
    await type("Name", "Sari Virtanen");
    await click("Somebody else");
    expect(checks.at(-1)).toEqual({ customerName: "Sari Virtanen", customerId: null, answers: [] });
    expect(changes()).toContain("CustomerBefore: Matti Virtanen Somebody else");
    await click("Sari, new owner of the number");
    await submit();
    expect(saves).toEqual([{ expectedVersion: 3, customerId: null, customerName: "Sari Virtanen", customerAnswers: [{ answer: "NEW_OWNER", field: "mobile", customerId: "matti", version: 3 }] }]);
  });

  it("moves the order to a customer from the list, with their name and contact details and nothing else", async () => {
    found = [anna];
    await openEdit();
    await type("Name", "anna");
    const option = document.querySelector<HTMLElement>('[role="option"]')!;
    await act(async () => { option.dispatchEvent(new MouseEvent("mousedown", { bubbles: true, cancelable: true })); option.click(); });
    await settle();
    expect([field("Name").value, field("Email").value, field("Facebook").value]).toEqual(["Anna Laine", "", "anna.laine"]);
    expect(changes()).toContain("Before: Matti Virtanen Anna Laine");
    expect([...document.querySelectorAll("button")].map((item) => clean(shownText(item)))).not.toContain("Not this customer");
    await submit();
    expect(saves).toEqual([{ expectedVersion: 3, customerId: "anna", customerName: "Anna Laine", mobile: "+358407654321", email: null, facebookProfile: "anna.laine" }]);
  });

  const chooseFound = async () => { const option = document.querySelector<HTMLElement>('[role="option"]')!; await act(async () => { option.dispatchEvent(new MouseEvent("mousedown", { bubbles: true, cancelable: true })); option.click(); }); await settle(); };

  it.each([
    ["no number", { email: "anna@example.com" }, { customerName: "Anna Laine", email: "anna@example.com" }],
    ["nothing", {}, { customerName: "Anna Laine" }],
  ])("keeps what the order needs when the chosen customer has %s", async (_title, details, sent) => {
    found = [{ ...anna, mobile: null, facebookProfile: null, ...details }];
    await openEdit();
    await type("Name", "anna");
    await chooseFound();
    expect(field("Phone").value).toContain("40 123 4567");
    await submit();
    expect(saves).toEqual([{ expectedVersion: 3, customerId: "anna", ...sent }]);
  });

  it("changes no other detail for somebody who may not see the customer", async () => {
    onCheck = ({ customerId }) => customerId ? none : { question: { kind: "OTHER_OWNER", field: "mobile", customer: asked, owner: { ...asked, id: "anna", name: "Anna Laine" }, saved: null }, offer: null };
    await openEdit({}, {});
    await type("Phone", "040 765 4321");
    await click("Use Anna Laine");
    await submit();
    expect(saves).toEqual([{ expectedVersion: 3, customerId: "anna", customerName: "Anna Laine", mobile: "+358407654321" }]);
  });

  it("forgets the tick for the profile when the customer changes", async () => {
    found = [anna];
    await openEdit();
    const tick = () => [...document.querySelectorAll("label")].find((label) => label.textContent === "Save to customer profile")!.querySelector("input")!;
    await act(async () => tick().click());
    expect(tick().checked).toBe(true);
    await type("Name", "anna");
    await chooseFound();
    expect(tick().checked).toBe(false);
    await submit();
    expect(saves[0]).not.toHaveProperty("profileSaveIntent");
  });

  it("shows the server's question when the check could not run", async () => {
    onCheck = () => null;
    onSave = () => Response.json({ code: "CUSTOMER_QUESTION_OPEN", message: "Answer", detail: { question: NAME } }, { status: 409 });
    await openEdit();
    await type("Name", "Sari Virtanen");
    await submit();
    expect(saves).toHaveLength(1);
    expect(question()).toContain("Who is ordering?");
    expect(banner()).toContain("Answer the question about the customer first.");
  });

  it("does not leave the first step on a phone before the answer", async () => {
    onAPhone();
    onCheck = asksName;
    await openEdit();
    await act(async () => { const input = field("Name"); Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, "Sari Virtanen"); input.dispatchEvent(new Event("input", { bubbles: true })); });
    await click("Next");
    expect(clean(shownText(document.body))).toContain("Who is it for?");
    expect(banner()).toContain("Answer the question about the customer first.");
  });

  it("asks nothing on a website order that waits, until somebody chooses a customer", async () => {
    await openEdit({ customerId: null, status: "NEW" });
    await type("Name", "Sari Lehto");
    expect(checks).toEqual([]);
    await submit();
    expect(saves).toEqual([{ expectedVersion: 3, customerName: "Sari Lehto" }]);
  });

  it("offers no saved customers and no change of them without the rights", async () => {
    onCheck = asksName;
    found = [anna];
    await openEdit({}, {});
    await type("Name", "Sari Virtanen");
    expect(document.querySelector('[role="option"]')).toBeNull();
    expect(answers()).toEqual(["Matti Virtanen", "Somebody else"]);
  });

  it("says who got the berries of a past order", async () => {
    loaded = () => Response.json({ data: { customer: { ...matti, secondNames: ["Sari Virtanen"] }, metrics: { totalOrders: 14 } } });
    await openEdit({ historicalEntry: true, status: "PICKED_UP" });
    expect(clean(document.querySelector(".ui-entry-who")?.textContent)).toContain("Who got them?");
  });
});
