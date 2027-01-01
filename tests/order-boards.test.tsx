// @vitest-environment happy-dom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// Like Next, useSearchParams follows pushState, replaceState and Back.
vi.mock("next/navigation", async () => {
  const { useSyncExternalStore } = await import("react");
  const subscribe = (notify: () => void) => { window.addEventListener("popstate", notify); return () => window.removeEventListener("popstate", notify); };
  return {
    useRouter: () => ({ push: vi.fn(), replace: vi.fn(), refresh: vi.fn() }),
    useSearchParams: () => new URLSearchParams(useSyncExternalStore(subscribe, () => window.location.search)),
    usePathname: () => "/admin/orders",
  };
});

import { OrdersListing } from "@/app/admin/orders/list/orders-listing";
import { setShopLocation, shopToday } from "@/app/admin/shared/shop-location";
import { AdminToastRegion } from "@/app/admin/ui/admin-messages";
import { PORI } from "./shop-location-setup";
import { shownText } from "./shown-text";

type Order = Record<string, unknown> & { id: string; status: string; version: number };
const order = (id: string, status: string, values: Record<string, unknown> = {}): Order => ({
  id, publicReference: `R-${id}`, status, version: 3, customerName: `Customer ${id}`, mobile: "+358409992015", fulfillmentMethod: "PICKUP", fulfillmentDate: shopToday(), productId: "blue", productNameEn: "Blueberry", packageLabelEn: "5 litres", quantity: 1, volumeMl: 5000,
  itemSubtotalCents: 4000, deliveryFeeCents: 0, finalTotalCents: 4000, paidCents: 0, refundedCents: 0, outstandingCents: 4000, paymentStatus: "UNPAID", orderSource: "WEBSITE", archived: false, completedAt: null, ...values,
});
const paid = { paidCents: 4000, outstandingCents: 0, paymentStatus: "PAID" };
const delivery = { fulfillmentMethod: "DELIVERY", streetAddress: "Test street 4", postalCode: "28100", city: "Pori" };
const products = [{ id: "blue", nameFi: "Mustikka", nameEn: "Blueberry", color: "blue" }, { id: "red", nameFi: "Puolukka", nameEn: "Lingonberry", color: "red" }];

let container: HTMLDivElement;
let root: Root;
let orders: Order[];
let pageSize: number;
let posts: Array<{ path: string; body: Record<string, unknown> }>;
/** Answers for the next writes, first to last; without one the write succeeds. */
let answers: Array<Response | Error | Promise<Response> | "SAVED_BUT_LOST">;
let listFails: boolean;

async function server(input: RequestInfo | URL, init?: RequestInit) {
  const url = new URL(String(input), "http://localhost");
  if (init?.method === "POST") {
    const body = JSON.parse(String(init.body));
    const [, id, action] = /orders\/([^/]+)\/(.+)$/.exec(url.pathname)!;
    posts.push({ path: `${id}/${action}`, body });
    const answer = await answers.shift();
    if (answer instanceof Response) return answer;
    if (answer instanceof Error) throw answer;
    if (action !== "delivery-exception") orders = orders.map((item) => item.id !== id ? item : { ...item, version: item.version + 1, status: action === "status" ? String(body.status) : item.fulfillmentMethod === "PICKUP" ? "PICKED_UP" : "DELIVERED" });
    if (answer === "SAVED_BUT_LOST") throw new TypeError("Failed to fetch");
    return Response.json({ data: {} });
  }
  if (url.pathname === "/api/admin/orders") {
    if (listFails) throw new TypeError("Failed to fetch");
    const page = Number(url.searchParams.get("page"));
    return Response.json({ data: { items: orders.slice((page - 1) * pageSize, page * pageSize), total: orders.length, hasNextPage: page * pageSize < orders.length } });
  }
  return Response.json({ data: url.pathname.endsWith("/filters") ? { seasons: [] } : [] });
}

const settle = () => act(async () => { await vi.advanceTimersByTimeAsync(0); });
async function open(mode: string, props: object = {}, extra = "") {
  window.history.replaceState(null, "", `/admin/orders?mode=${mode}${extra}`);
  await act(async () => root.render(createElement("div", null,
    createElement("div", { id: "ui-header-actions" }),
    createElement(OrdersListing, { key: `${mode}${extra}`, products, paymentMethods: ["CASH", "MOBILEPAY", "CARD"], canExport: false, canTransition: true, canRecordPayment: true, canUpdate: true, ...props } as never),
    createElement(AdminToastRegion))));
  await settle();
}
/** With plain spaces: money has a non-breaking one before €. */
const text = (scope: Element | null = container) => (shownText(scope!) ?? "").replace(/\u00a0/g, " ");
const nameOf = (item: Element) => item.getAttribute("aria-label") ?? text(item);
const buttons = (scope: ParentNode = container) => [...scope.querySelectorAll("button")].map(nameOf);
const button = (label: string, scope: ParentNode = container) => [...scope.querySelectorAll("button")].find((item) => nameOf(item) === label);
async function press(label: string, scope?: ParentNode) {
  const found = button(label, scope);
  expect(found, `${label} in ${buttons(scope)}`).toBeDefined();
  await act(async () => found!.click());
  await settle();
}
const pick = async (name: string) => {
  await act(async () => [...container.querySelectorAll<HTMLButtonElement>(".ui-desk-list li button")].find((row) => row.textContent!.includes(name))!.click());
  await settle();
};
const panel = () => container.querySelector(".ui-handover:not(.ui-handover-empty)");
const alertDialog = () => container.querySelector("[role=alertdialog]")!;
const toast = () => text(container.querySelector(".ui-toast"));
/** An answer that comes when the test says so. */
function slowAnswer() {
  let send!: (answer: Response) => void;
  answers.push(new Promise<Response>((resolve) => { send = resolve; }));
  return async (answer: Response) => { await act(async () => send(answer)); await settle(); };
}
const refusal = (code: string, message = code, status = 409) => Response.json({ code, message }, { status });

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "setInterval", "clearInterval"] });
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  for (const name of ["pushState", "replaceState"] as const) {
    const original = window.history[name].bind(window.history);
    vi.spyOn(window.history, name).mockImplementation((data, unused, url) => { original(data, unused, url); window.dispatchEvent(new Event("popstate")); });
  }
  // The test DOM has no popovers, which the tooltips use.
  Object.assign(HTMLElement.prototype, { showPopover: () => {}, hidePopover: () => {} });
  vi.spyOn(globalThis, "fetch").mockImplementation(server as typeof fetch);
  posts = []; answers = []; orders = []; pageSize = 100; listFails = false;
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
});
afterEach(async () => {
  await act(async () => root.unmount());
  setShopLocation(PORI);
  container.remove();
  vi.restoreAllMocks();
  vi.useRealTimers();
});

const usePhoneScreen = () => vi.spyOn(window, "matchMedia").mockImplementation((query) => ({ matches: query.includes("max-width: 639px"), media: query, addEventListener: () => {}, removeEventListener: () => {} }) as never);

describe("packing", () => {
  const column = (title: string) => container.querySelector(`section[aria-label="${title}"]`)!;

  it("adds up the litres to pick per berry over every page of the day", async () => {
    pageSize = 2;
    orders = [order("1", "CONFIRMED"), order("2", "CONFIRMED", { quantity: 2, volumeMl: 10000 }), order("3", "PICKING", { productId: "red", productNameEn: "Lingonberry" }), order("4", "READY"), order("5", "NEW"), order("6", "OUT_FOR_DELIVERY", delivery)];
    await open("KANBAN");
    expect(text(container.querySelector(".ui-board-pick"))).toBe("To pick todayBlueberry 15 LLingonberry 5 L");
    expect(["Confirmed", "Picking", "Ready"].map((title) => text(column(title).querySelector("header")))).toEqual(["Confirmed215 L", "Picking15 L", "Ready15 L"]);
    expect(text(column("Confirmed"))).toContain("Blueberry 2 × 5 L");
    expect(text()).not.toContain("Customer 5");
  });

  it("moves an order on, and says why when somebody else was first", async () => {
    orders = [order("1", "CONFIRMED"), order("2", "PICKING")];
    await open("KANBAN");
    await press("Start picking");
    expect(posts).toEqual([{ path: "1/status", body: { status: "PICKING", expectedVersion: 3 } }]);
    expect(toast()).toContain("R-1 being picked");
    expect(text(column("Picking"))).toContain("Customer 1");
    orders = [order("1", "PICKING"), order("2", "PICKING", { version: 4, customerName: "New name" })];
    answers = [refusal("STALE_VERSION")];
    await act(async () => [...column("Picking").querySelectorAll("li")].find((card) => card.textContent!.includes("Customer 2"))!.querySelector<HTMLButtonElement>(".ui-button-small:not(.ui-button-icon)")!.click());
    await settle();
    expect(text(container.querySelector("[role=alert]"))).toContain("changed by someone else");
    expect(text(column("Picking"))).toContain("New name");
    await press("Mark ready", column("Picking"));
    expect(container.querySelector("[role=alert]")).toBeNull();
  });

  it("moves an order once on a repeated click", async () => {
    orders = [order("1", "CONFIRMED")];
    await open("KANBAN");
    const answer = slowAnswer();
    const start = button("Start picking")!;
    await act(async () => { start.click(); start.click(); });
    await act(async () => start.click());
    await answer(Response.json({ data: {} }));
    expect(posts).toHaveLength(1);
  });

  it("moves the focus to the next card when the focused one leaves, and to the heading after the last (#948)", async () => {
    orders = [order("1", "CONFIRMED"), order("2", "CONFIRMED"), order("3", "CONFIRMED"), order("4", "PICKING")];
    await open("KANBAN");
    const focused = () => document.activeElement!.closest("li") ? text(document.activeElement!.closest("li")) : text(document.activeElement);
    const start = async (customer: string) => {
      const card = [...column("Confirmed").querySelectorAll("li")].find((item) => text(item).includes(customer))!;
      button("Start picking", card)!.focus();
      await press("Start picking", card);
    };
    await start("Customer 2");
    expect(focused()).toContain("Customer 3");
    expect(nameOf(document.activeElement!)).toBe("Start picking");
    await start("Customer 3");
    expect(focused()).toContain("Customer 1");
    await start("Customer 1");
    expect(focused()).toBe("Confirmed");
  });

  it("moves the focus the same way on a phone, and leaves it alone when it is elsewhere (#948)", async () => {
    usePhoneScreen();
    orders = [order("1", "CONFIRMED"), order("2", "CONFIRMED")];
    await open("KANBAN");
    button("Start picking")!.focus();
    await press("Start picking");
    expect(text(document.activeElement!.closest("li"))).toContain("Customer 2");
    (document.activeElement as HTMLElement).blur();
    await press("Start picking");
    expect(document.activeElement).toBe(document.body);
  });

  it("keeps the focus on the card that was not moved (#948)", async () => {
    orders = [order("1", "CONFIRMED"), order("2", "CONFIRMED")];
    await open("KANBAN");
    answers = [refusal("STALE_VERSION")];
    button("Start picking")!.focus();
    await press("Start picking");
    expect(text(document.activeElement!.closest("li"))).toContain("Customer 1");
  });

  it("sends pickups to the desk, asks before a delivery leaves, and asks for a missing fee first", async () => {
    orders = [order("1", "READY"), order("2", "READY", delivery), order("3", "READY", { ...delivery, finalTotalCents: null, outstandingCents: null, paymentStatus: "PENDING_FEE" })];
    await open("KANBAN");
    expect([...column("Ready").querySelectorAll("a")].map((link) => [link.textContent, link.getAttribute("href")])).toEqual([["Hand over", "/admin/orders?mode=TERMINAL&open=1"], ["Set the fee", "/admin/orders/3"]]);
    await press("Send out");
    expect(posts).toEqual([]);
    await press("Send out", alertDialog());
    expect(posts).toEqual([{ path: "2/status", body: { status: "OUT_FOR_DELIVERY", expectedVersion: 3 } }]);
    expect(button("Write to Customer", container.querySelector(".ui-toast")!)).toBeDefined();
  });

  it("shows one step at a time on a phone", async () => {
    usePhoneScreen();
    orders = [order("1", "CONFIRMED", { quantity: 2, volumeMl: 10000 }), order("2", "PICKING")];
    await open("KANBAN");
    expect(text()).toContain("1 order, 10 L2 × 5 L blueberryCustomer 1");
    expect(text()).not.toContain("Customer 2");
    await press("Picking 1");
    expect(text()).toContain("Customer 2");
  });

  it("prints every open order of today with its date, and gives the focus back", async () => {
    orders = [order("1", "CONFIRMED"), order("2", "READY", delivery), order("3", "PICKED_UP")];
    await open("KANBAN");
    button("Print all slips")!.focus();
    await press("Print all slips");
    const slip = container.querySelector(".ui-slip")!;
    expect(text(slip)).toContain("2 orders, 10 L");
    expect(text(slip.querySelector("h2"))).toContain(String(Number(shopToday().slice(8))));
    expect(text(slip.querySelector("h2"))).not.toContain("today");
    await press("Close", slip);
    expect(document.activeElement).toBe(button("Print all slips"));
  });

  it("keeps the board in view when a reload fails", async () => {
    orders = [order("1", "CONFIRMED")];
    await open("KANBAN");
    listFails = true;
    await act(async () => { window.dispatchEvent(new Event("metsanilo:orders-refreshed")); });
    await settle();
    expect(text()).toContain("This may be out of date.");
    expect(text()).toContain("Customer 1");
    listFails = false;
    await press("Try again");
    expect(text()).not.toContain("out of date");
  });
});

describe("pickup desk", () => {
  it("takes the payment and hands over in one request", async () => {
    orders = [order("1", "READY"), order("2", "READY", paid), order("3", "PICKING")];
    await open("TERMINAL");
    expect(text()).toContain("Ready to hand over, 2");
    expect(text()).toContain("Customer 1+358 40 999 2015");
    expect(text()).not.toContain("Customer 3");
    await pick("Customer 1");
    expect(text(panel())).toContain("1 × 5 L blueberry");
    await act(async () => container.querySelector<HTMLInputElement>('input[value="CASH"]')!.click());
    await press("Take 40 € and hand over");
    expect(posts).toEqual([{ path: "1/handover", body: { expectedVersion: 3, idempotencyKey: expect.stringMatching(/^[0-9a-f-]{36}$/), payment: { amountCents: 4000, method: "CASH" } } }]);
    expect(toast()).toContain("40 € recorded. Handed over.");
    expect(panel()).toBeNull();
    expect(text()).toContain("Ready to hand over, 1");
    expect(document.activeElement?.getAttribute("aria-label")).toBe("Find a pickup");
  });

  it("says what stays open before it hands over without a payment", async () => {
    orders = [order("1", "READY", { paidCents: 1000, outstandingCents: 3000 })];
    await open("TERMINAL", {}, "&open=1");
    await press("Hand over, pay later");
    expect(posts).toEqual([]);
    const question = () => container.querySelector("[role=dialog]")!;
    expect(text(question())).toContain("Customer 1 still owes 30 €.");
    // Taking the money is the main answer; leaving without it is the second (#1113).
    expect(button("Take payment first", question())!.className).toContain("ui-button-main");
    expect(button("Hand over, pay later", question())!.className).toContain("ui-button-second");
    expect(document.activeElement).toBe(button("Take payment first", question()));
    await press("Take payment first", question());
    expect(question()).toBeNull();
    expect(posts).toEqual([]);
    await press("Hand over, pay later");
    await press("Hand over, pay later", question());
    expect(posts[0].body).not.toHaveProperty("payment");
    expect(toast()).toContain("Handed over. 30 € is on Unpaid.");
  });

  it("sends one request for a repeated click", async () => {
    orders = [order("1", "READY")];
    await open("TERMINAL", {}, "&open=1");
    const answer = slowAnswer();
    const take = button("Take 40 € and hand over")!;
    await act(async () => { take.click(); take.click(); });
    await act(async () => { take.click(); button("Hand over, pay later")!.click(); });
    expect(container.querySelector("[role=alertdialog]")).toBeNull();
    await answer(Response.json({ data: {} }));
    expect(posts).toHaveLength(1);
  });

  it("keeps the customer in view until the answer is there, so a refusal is never missed", async () => {
    orders = [order("1", "READY"), order("2", "READY")];
    await open("TERMINAL", {}, "&open=1");
    const answer = slowAnswer();
    await act(async () => button("Take 40 € and hand over")!.click());
    await pick("Customer 2");
    expect(text(panel())).toContain("Customer 1");
    await answer(refusal("PAYMENT_METHOD_DISABLED"));
    expect(text(panel())).toContain("Customer 1");
    expect(text(panel())).toContain("Nothing was saved.");
    await pick("Customer 2");
    expect(text(panel())).toContain("Customer 2");
  });

  it("shows a refusal also when Back was pressed meanwhile", async () => {
    orders = [order("1", "READY")];
    await open("TERMINAL", {}, "&open=1");
    const answer = slowAnswer();
    await act(async () => button("Take 40 € and hand over")!.click());
    await act(async () => window.history.replaceState(null, "", "/admin/orders?mode=TERMINAL"));
    await answer(refusal("PAYMENT_METHOD_DISABLED"));
    expect(text(panel())).toContain("Nothing was saved.");
  });

  it("does not say that nothing was saved when an earlier try was", async () => {
    orders = [order("1", "READY")];
    await open("TERMINAL", {}, "&open=1");
    answers = [new TypeError("Failed to fetch"), refusal("IDEMPOTENCY_CONFLICT")];
    await press("Take 40 € and hand over");
    await act(async () => container.querySelector<HTMLInputElement>('input[value="CASH"]')!.click());
    await press("Take 40 € and hand over");
    expect(text(panel())).toContain("An earlier try was saved.");
    expect(text(panel())).not.toContain("Nothing was saved");
  });

  it("asks no payment for a no-show (#718)", async () => {
    orders = [order("1", "NO_SHOW")];
    await open("TERMINAL", {}, "&open=1");
    expect(text(panel())).not.toMatch(/To collect|Take/);
    expect(button("Hand over, pay later")).toBeUndefined();
  });

  it("puts the focus on the heading after a handover on a phone", async () => {
    usePhoneScreen();
    orders = [order("1", "READY"), order("2", "READY")];
    await open("TERMINAL");
    container.querySelector<HTMLElement>(".ui-desk-list li button")!.focus();
    await pick("Customer 1");
    await press("Take 40 € and hand over");
    expect(document.activeElement?.id).toBe("ui-desk-title");
  });

  it("uses one retry key per order, so a lost answer is safe to try again", async () => {
    orders = [order("1", "READY"), order("2", "READY")];
    await open("TERMINAL", {}, "&open=1");
    answers = [new TypeError("Failed to fetch"), new Response("<html>Bad gateway</html>", { status: 502 })];
    await press("Take 40 € and hand over");
    expect(text(panel())).toContain("nothing is recorded twice");
    await press("Take 40 € and hand over");
    expect(text(panel())).toContain("nothing is recorded twice");
    await press("Take 40 € and hand over");
    await pick("Customer 2");
    await press("Take 40 € and hand over");
    const keys = posts.map(({ body }) => body.idempotencyKey);
    expect(new Set(keys.slice(0, 3)).size).toBe(1);
    expect(keys[3]).not.toBe(keys[0]);
  });

  it("shows that an order is gone when the lost answer was a yes", async () => {
    orders = [order("1", "READY")];
    await open("TERMINAL", {}, "&open=1");
    answers = ["SAVED_BUT_LOST"];
    await press("Take 40 € and hand over");
    await act(async () => { window.dispatchEvent(new Event("metsanilo:orders-refreshed")); });
    await settle();
    expect(text(panel())).toContain("Picked up");
    expect(button("Take 40 € and hand over")).toBeUndefined();
  });

  it("keeps the order open after a refusal, and loads it again when somebody changed it", async () => {
    orders = [order("1", "READY")];
    await open("TERMINAL", {}, "&open=1");
    answers = [refusal("PAYMENT_METHOD_DISABLED", "Payment method is disabled")];
    await press("Take 40 € and hand over");
    expect(text(panel())).toContain("Nothing was saved. Payment method is disabled");
    orders = [order("1", "READY", { version: 4, paidCents: 1000, outstandingCents: 3000 })];
    answers = [refusal("STALE_VERSION")];
    await press("Take 40 € and hand over");
    expect(text(panel())).toContain("Someone else changed this order");
    await press("Take 30 € and hand over");
    expect(posts.at(-1)!.body).toMatchObject({ expectedVersion: 4, payment: { amountCents: 3000 } });
  });

  it("offers only the methods that are turned on (#926)", async () => {
    orders = [order("1", "READY")];
    const offered = () => [...container.querySelectorAll<HTMLInputElement>(".ui-segmented input")].map(({ value }) => value);
    await open("TERMINAL", { paymentMethods: ["CASH", "BANK_TRANSFER", "MOBILEPAY"] }, "&open=1");
    expect(offered()).toEqual(["MOBILEPAY", "CASH"]);
    await open("TERMINAL", { paymentMethods: ["BANK_TRANSFER"] }, "&open=1&only=bank");
    expect(offered()).toEqual(["BANK_TRANSFER"]);
  });

  it("finds today's pickups in any state, by name, number or phone", async () => {
    orders = [order("1", "READY", { customerName: "Olli" }), order("2", "PICKING", { customerName: "Timo", mobile: "+358401112222" }), order("3", "READY", { ...delivery, customerName: "Olga" })];
    await open("TERMINAL");
    const find = async (value: string) => {
      const input = container.querySelector<HTMLInputElement>('input[aria-label="Find a pickup"]')!;
      await act(async () => { Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, value); input.dispatchEvent(new Event("input", { bubbles: true })); });
      return [...container.querySelectorAll(".ui-desk-list li strong:first-child")].map((name) => name.textContent).filter((name) => /^[OT]/.test(name!));
    };
    expect(await find("2222")).toEqual(["Timo"]);
    for (const typed of ["040 111", "40 111", "+358 (0)40 111", "00358 40 111", "22", "22 22"]) expect(await find(typed), typed).toEqual(["Timo"]);
    // The same digits belong to another number where the shop is in another country (#1172).
    setShopLocation({ ...PORI, country: "SE" });
    expect([await find("040 111"), await find("+358 40 111")]).toEqual([[], ["Timo"]]);
    setShopLocation(PORI);
    expect(await find("ol")).toEqual(["Olli"]);
    expect(await find("r-1")).toEqual(["Olli"]);
    expect(await find("nobody")).toEqual([]);
    expect(text()).toContain("No pickup matches");
    await find("timo");
    await pick("Timo");
    expect(text(panel())).toContain("cannot be handed over now");
    expect(button("Hand over, pay later")).toBeUndefined();
  });
});

describe("deliveries", () => {
  const out = (id: string, values = {}) => order(id, "OUT_FOR_DELIVERY", { ...delivery, outstandingCents: 4800, finalTotalCents: 4800, ...values });

  it("shows what is on its way first, with call, map and one step", async () => {
    orders = [order("1", "READY", delivery), out("2"), order("3", "READY"), order("4", "PICKING", delivery)];
    await open("DELIVERIES");
    const cards = [...container.querySelectorAll(".ui-board-card")];
    expect(cards.map((card) => /Customer \d/.exec(card.textContent!)![0])).toEqual(["Customer 2", "Customer 1"]);
    expect(text(cards[0])).toContain("Test street 4, 28100 Pori");
    expect(text(cards[0])).toContain("48 € due");
    expect([...cards[0].querySelectorAll("a")].map((link) => link.getAttribute("href"))).toEqual(["tel:+358409992015", "https://www.google.com/maps/search/?api=1&query=Test%20street%204%2C%2028100%20Pori"]);
    expect(cards.map((card) => buttons(card))).toEqual([["Mark delivered"], ["Send out"]]);
  });

  it("takes the money at the door", async () => {
    orders = [out("1")];
    await open("DELIVERIES");
    button("Mark delivered")!.focus();
    await press("Mark delivered");
    await press("Take 48 € and mark delivered");
    expect(posts[0]).toMatchObject({ path: "1/handover", body: { payment: { amountCents: 4800, method: "MOBILEPAY" } } });
    expect(toast()).toContain("48 € recorded. Delivered.");
    expect(text()).toContain("No deliveries waiting");
    expect(document.activeElement?.getAttribute("aria-label")).toBe("Deliveries today");
  });

  it("records that nobody was home and leaves the order on its way", async () => {
    orders = [out("1")];
    await open("DELIVERIES", {}, "&open=1");
    await press("Nobody home");
    expect(posts).toEqual([{ path: "1/delivery-exception", body: { type: "CUSTOMER_UNAVAILABLE", nextAction: "Try again or call the customer" } }]);
    expect(panel()).toBeNull();
    expect(buttons(container.querySelector(".ui-board-card")!)).toEqual(["Mark delivered"]);
  });

  it("does not call a lost note safe to repeat", async () => {
    orders = [out("1")];
    await open("DELIVERIES", {}, "&open=1");
    answers = [new TypeError("Failed to fetch")];
    await press("Nobody home");
    expect(text(panel())).toContain("before you record it again");
  });
});

it.each([
  ["KANBAN", ".ui-board-card", {}],
  ["TERMINAL", ".ui-desk-list li", {}],
  ["DELIVERIES", ".ui-board-card", delivery],
  ["LIST", "tbody tr", {}],
])("marks an order that the customer asked to cancel in %s (#1221)", async (mode, card, values) => {
  orders = [order("1", "READY", { ...values, cancelAskedAt: "2026-12-20T07:50:00.000Z" }), order("2", "READY", values), order("3", "OUT_FOR_DELIVERY", { ...delivery, cancelAskedAt: "2026-12-20T07:50:00.000Z" })];
  await open(mode);
  const marked = [...container.querySelectorAll(card)].filter((item) => text(item).includes("Asks to cancel") || item.querySelector("[aria-label='Asks to cancel']"));
  expect(marked).toHaveLength(1);
  expect(text(marked[0])).toContain("Customer 1");
});

describe("the customer's message (#1156)", () => {
  const notes = "I will come at 17.30.";
  /** The test DOM has no layout: every text is as tall as this says, and shortened it shows 40 px of that. */
  function textHeight(height: number) {
    vi.stubGlobal("ResizeObserver", class { constructor(private measure: () => void) {} observe() { this.measure(); } disconnect() {} });
    vi.spyOn(HTMLElement.prototype, "scrollHeight", "get").mockReturnValue(height);
    vi.spyOn(HTMLElement.prototype, "clientHeight", "get").mockImplementation(function (this: HTMLElement) { return this.hasAttribute("data-short") ? 40 : height; });
  }
  afterEach(() => vi.unstubAllGlobals());

  it.each([
    ["KANBAN", ".ui-board-card", {}],
    ["TERMINAL", ".ui-desk-list li", {}],
    ["DELIVERIES", ".ui-board-card", delivery],
  ])("is on the order's card in %s, and nothing extra without one", async (mode, card, values) => {
    orders = [order("1", "READY", { ...values, notes }), order("2", "READY", { ...values, notes: " " })];
    await open(mode);
    const cards = [...container.querySelectorAll(card)].map((item) => text(item));
    expect(cards).toHaveLength(2);
    expect(cards[0]).toContain(`Message from the customer: ${notes}`);
    expect(cards[1]).not.toContain("Message");
    expect(button("Show all of the message from Customer 1")).toBeUndefined();
  });

  it("opens and closes a long one without choosing the order", async () => {
    textHeight(90);
    orders = [order("1", "READY", { notes })];
    await open("TERMINAL");
    await press("Show all of the message from Customer 1");
    expect(panel()).toBeNull();
    const less = button("Show less of the message from Customer 1")!;
    expect(less.getAttribute("aria-expanded")).toBe("true");
    await press("Show less of the message from Customer 1");
    expect(button("Show all of the message from Customer 1")).toBeDefined();
  });

  it.each(["a computer", "a phone"])("moves the focus to the step of the next card, not to its long message, on %s", async (screen) => {
    if (screen === "a phone") usePhoneScreen();
    textHeight(90);
    orders = [order("1", "CONFIRMED"), order("2", "CONFIRMED", { notes })];
    await open("KANBAN");
    button("Start picking")!.focus();
    await press("Start picking");
    expect(document.activeElement!.closest(".ui-board-card")!.textContent).toContain("Customer 2");
    expect(text(document.activeElement)).toBe("Start picking");
  });
});

describe("rights", () => {
  const all = [order("1", "CONFIRMED"), order("2", "READY"), order("3", "OUT_FOR_DELIVERY", delivery)];

  it("shows the orders but no step without orders.transition", async () => {
    orders = all;
    for (const [mode, customer] of [["KANBAN", "Customer 1"], ["TERMINAL", "Customer 2"], ["DELIVERIES", "Customer 3"]]) {
      await open(mode, { canTransition: false, canRecordPayment: false, canUpdate: false, paymentMethods: [] }, "&open=2");
      expect(text()).toContain(customer);
      expect(buttons().join(), mode).not.toMatch(/Start picking|Hand over|hand over|delivered|Send out|Nobody home/);
    }
  });

  it("shows extra money to return and still hands the order over (#600)", async () => {
    orders = [order("1", "READY", { ...paid, paidCents: 7000, toReturnCents: 3000 })];
    await open("TERMINAL", {}, "&open=1");
    const board = text(container.querySelector(".ui-board"));
    expect(board).toContain("30 € to return");
    expect(board).not.toContain("To collect");
    await press("Hand over");
    expect(posts[0].body).not.toHaveProperty("payment");
    expect(toast()).toContain("Handed over.");
  });

  it("lets somebody without orders.payment.write hand over unpaid only", async () => {
    orders = [order("1", "READY")];
    await open("TERMINAL", { canRecordPayment: false, paymentMethods: [] }, "&open=1");
    expect(container.querySelector(".ui-segmented")).toBeNull();
    await press("Hand over, pay later");
    await press("Hand over, pay later", alertDialog());
    expect(posts[0].body).not.toHaveProperty("payment");
  });

  it("shows totals and no paid or unpaid state without payment access (#455)", async () => {
    orders = [order("1", "READY", { paidCents: undefined, outstandingCents: undefined, paymentStatus: undefined })];
    await open("TERMINAL", { canRecordPayment: false, canReadPayments: false, paymentMethods: [] }, "&open=1");
    const board = text(container.querySelector(".ui-board"));
    expect(board).toContain("Total40 €");
    expect(board).not.toMatch(/due|Paid|To collect|collect/);
    await press("Hand over");
    expect(toast()).toContain("Handed over.");
  });

  it("warns somebody without payment access about an unpaid order, without the amount owed (#924)", async () => {
    const hidden = { paidCents: undefined, outstandingCents: undefined, paymentStatus: undefined, handoverUnpaid: true };
    for (const [mode, item, act, done] of [["TERMINAL", order("1", "READY", hidden), "Hand over", "Handed over."], ["DELIVERIES", order("1", "OUT_FOR_DELIVERY", { ...delivery, ...hidden }), "Mark delivered", "Delivered."]] as const) {
      orders = [item];
      posts = [];
      await open(mode, { canRecordPayment: false, canReadPayments: false, paymentMethods: [] }, "&open=1");
      expect(text(panel())).toContain("Total40 €");
      expect(text(panel())).not.toContain("To collect");
      await press(`${act}, pay later`, panel()!);
      expect(posts).toEqual([]);
      expect(text(alertDialog())).toContain("The order is not paid.");
      expect(text(alertDialog())).not.toContain("€");
      await press(`${act}, pay later`, alertDialog());
      expect(posts).toEqual([{ path: "1/handover", body: { expectedVersion: 3, idempotencyKey: expect.any(String) } }]);
      expect(toast()).toContain(`${done} The order is still unpaid.`);
    }
  });
});
