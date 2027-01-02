// @vitest-environment happy-dom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AdminDashboard } from "@/app/admin/dashboard/dashboard-workspace";
import type { DashboardCapabilities } from "@/app/admin/dashboard/dashboard-capabilities";
import type { NeedsActionItem } from "@/app/admin/dashboard/needs-you-now";
import { AdminToastRegion } from "@/app/admin/ui/admin-messages";
import type { Dashboard } from "@/domain/dashboard";
import { shownText } from "./shown-text";

const item = (orderId: string, more: Partial<NeedsActionItem> & Pick<NeedsActionItem, "reason">): NeedsActionItem =>
  ({ orderId, publicReference: `R-${orderId}`, customerName: `Customer ${orderId}`, productId: "blue", productNameEn: "Blueberry", volumeMl: 5000, version: 2, status: "NEW", fulfillmentDate: "2026-08-20", ...more });
const newItem = (orderId: string, waitingMinutes: number) => item(orderId, { reason: "NEW", waitingMinutes });
const stage = (count: number, volumeMl: number) => ({ count, volumeMl });

function dashboard(more: Partial<Dashboard> = {}, items: NeedsActionItem[] = [newItem("a", 42), newItem("b", 9)]): Dashboard {
  return {
    businessDate: "2026-08-20", asOf: "2026-08-20T08:32:00.000Z",
    needsAction: { total: items.length, items },
    funnel: { intake: stage(4, 25000), confirm: stage(9, 60000), packing: stage(6, 45000), ready: stage(7, 52500), done: stage(5, 50000) },
    financials: { outstandingCents: 111000, collectedCents: 99400, grossBookedCents: 210400, pendingFeeCount: 1 },
    volume: { configuredMl: 300000, reservedMl: 135000, remainingMl: 165000, byProduct: [{ productId: "red", productName: "Lingonberry", remainingMl: 60000, configuredMl: 100000 }, { productId: "blue", productName: "Blueberry", remainingMl: 105000, configuredMl: 200000 }] },
    lookahead: [20, 21, 22, 23, 24, 25, 26].map((day, index) => ({ date: `2026-08-${day}`, configuredMl: 300000, reservedMl: index * 10000, remainingMl: 0 })),
    ...more,
  };
}
const all: DashboardCapabilities = { canReadOrders: true, canReadAvailability: true, canPlanCapacity: true, canReadPaymentsReport: true, canTransitionOrders: true, canUpdateOrders: true, canRecordPayment: true, canReadWaitingList: true, canWriteWaitingList: true, canReplyInInbox: true };
const none = Object.fromEntries(Object.keys(all).map((name) => [name, false])) as DashboardCapabilities;
const products = [{ id: "blue", nameFi: "Mustikka", nameEn: "Blueberry", color: "blue" as const }, { id: "red", nameFi: "Puolukka", nameEn: "Lingonberry", color: "red" as const }];
const ok = (data: unknown) => new Response(JSON.stringify({ data }));

let container: HTMLDivElement;
let root: Root;
let phone = false;
type Pending = { url: string; body: unknown; signal?: AbortSignal | null; resolve: (response: Response) => void; reject: (error: unknown) => void };
let pending: Pending[];

beforeEach(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  vi.useFakeTimers({ toFake: ["Date"], now: new Date("2026-08-20T08:32:00Z") });
  phone = false;
  pending = [];
  vi.spyOn(window, "matchMedia").mockImplementation(() => ({ matches: phone, addEventListener: () => {}, removeEventListener: () => {} }) as unknown as MediaQueryList);
  vi.spyOn(globalThis, "fetch").mockImplementation((path, init) => new Promise<Response>((resolve, reject) => pending.push({ url: String(path), body: init?.body && JSON.parse(String(init.body)), signal: init?.signal, resolve, reject })));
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

let renders = 0;
/** Each time as a new page. */
const render = (initialData: Dashboard | undefined = dashboard(), capabilities = all) => act(async () => root.render(createElement("div", null,
  createElement("h1", { id: "ui-header-heading" }), createElement(AdminDashboard, { key: ++renders, initialData, products, capabilities }), createElement(AdminToastRegion))));
const text = () => shownText(container)!.replace(/ /g, " ");
const area = (name: string) => [...container.querySelectorAll("section, ul")].find((element) => (element.getAttribute("aria-label") ?? shownText(element.querySelector("h2") ?? element))!.startsWith(name))!;
const areaText = (name: string) => shownText(area(name))!.replace(/ /g, " ");
const control = (name: string) => [...container.querySelectorAll<HTMLElement>("button, a")].find((element) => (element.getAttribute("aria-label") ?? shownText(element)) === name)!;
const click = (name: string) => act(async () => control(name).click());
const question = () => container.querySelector<HTMLElement>("[role=alertdialog]");
const answerQuestion = (name: string) => act(async () => [...question()!.querySelectorAll("button")].find((button) => shownText(button) === name)!.click());
/** The button asks first; this goes on. */
const runAutomation = async () => {
  await click("Run automation");
  await answerQuestion("Run automation");
};
const answer = (request: Pending, response: Response) => act(async () => request.resolve(response));
const hrefs = () => [...container.querySelectorAll("a")].map((link) => link.getAttribute("href"));

describe("what the dashboard shows", () => {
  it("says the day, the stages, the litres per berry in the shop's order, the week and the money of today's orders", async () => {
    await render();
    expect(shownText(container.querySelector("h1")!)).toContain("Thursday 20 August");
    expect(text()).toContain("Updated 11.32");
    expect(areaText("Today's orders by stage")).toBe("To confirm4 25 LConfirmed9 60 LPicking6 45 LReady7 52,5 LHanded over5 50 L");
    expect(areaText("Left to sell today")).toContain("165 L of 300 LBlueberry105 L leftLingonberry60 L left");
    expect([...area("Reserved this week").querySelectorAll("li a")].map((day) => day.getAttribute("aria-label"))).toEqual([
      "Today: 0 L of 300 L reserved", "Friday: 10 L of 300 L reserved", "Saturday: 20 L of 300 L reserved", "Sunday: 30 L of 300 L reserved", "Monday: 40 L of 300 L reserved", "Tuesday: 50 L of 300 L reserved", "Wednesday: 60 L of 300 L reserved",
    ]);
    expect(areaText("Orders for today")).toMatch(/1\s?110 € still to collectCollected994 €Booked2\s?104 €1 order waits for a delivery fee\./);
    expect(text()).not.toContain("Money today");
  });

  it("never breaks the line between a number of litres and its unit in Needs you now", async () => {
    await render();
    expect(shownText(area("Needs you now"))).toContain("Blueberry 5\u00a0L");
  });

  it("puts the people on the waiting list who can get their berries now above the orders, with Write or Open (#1197)", async () => {
    const kaisa = { id: "w1", name: "Kaisa Esimerkki", productId: "blue", productNameEn: "Blueberry", wantedMl: 10000, fulfillmentDate: "2026-08-21" };
    const timo = { ...kaisa, id: "w2", name: "Timo Esimerkki", fulfillmentDate: "2026-08-25" };
    await render(dashboard({ waitingList: [kaisa, timo] }));
    expect(shownText(area("Needs you now").querySelector("h2")!)).toBe("Needs you now 4");
    const rows = [...container.querySelectorAll("tbody tr")].map((row) => [...row.querySelectorAll("td")].map((cell) => shownText(cell)!.replace(/\u00a0/g, " ")));
    expect(rows.slice(0, 2)).toEqual([["Free tomorrow", "Waiting list", "Kaisa Esimerkki", "Blueberry 10 L", "Write"], ["Free on 25 Aug", "Waiting list", "Timo Esimerkki", "Blueberry 10 L", "Write"]]);
    expect(rows[2][0]).toBe("New for 42 min");
    expect(control("Write, Kaisa Esimerkki").getAttribute("href")).toBe("/admin/waiting-list?view=to_contact&open=w1");

    // Somebody who may read the list but not orders still sees the names of those waiting.
    await render(dashboard({ waitingList: [kaisa] }), { ...none, canReadWaitingList: true });
    expect(control("Open, Kaisa Esimerkki").getAttribute("href")).toBe("/admin/waiting-list?view=to_contact&open=w1");
    expect([...container.querySelectorAll("tbody tr")].map((row) => row.querySelectorAll("td").length)).toEqual([5, 5, 5]);

    phone = true;
    await render(dashboard({ waitingList: [kaisa, timo] }, [newItem("a", 42), newItem("b", 9), newItem("c", 3)]));
    expect([...area("Needs you now").querySelectorAll("li")].map((row) => shownText(row))).toEqual(["Kaisa EsimerkkiFree tomorrowWrite", "Timo EsimerkkiFree on 25 AugWrite", "Customer aNew for 42 minConfirm", "Customer bNew, 9 min agoConfirm"]);
    expect(control("Show all 5")).toBeDefined();
  });

  it("says nothing needs you only when nobody waits either", async () => {
    await render(dashboard({ waitingList: [{ id: "w1", name: "Kaisa Esimerkki", productId: "blue", productNameEn: "Blueberry", wantedMl: 5000, fulfillmentDate: "2026-08-20" }] }, []));
    expect(areaText("Needs you now")).toContain("Free today");
    expect(areaText("Needs you now")).not.toContain("Nothing needs you now");
  });

  const mikko = { id: "c1", name: "Mikko Esimerkki", answerNotSeen: false, late: false };
  const nameless = { id: "c2", name: null, answerNotSeen: true, late: false };
  const cells = () => [...container.querySelectorAll("tbody tr")].map((row) => [...row.querySelectorAll("td")].map((cell) => shownText(cell)!));

  it("puts who wrote above the orders and the chat nobody watches last, with a step only for a person who may answer (#1203)", async () => {
    const inbox = { total: 2, items: [mikko, nameless], nobodyWatches: true };
    await render(dashboard({ inbox }, [newItem("a", 42)]));
    expect(shownText(area("Needs you now").querySelector("h2")!)).toBe("Needs you now 4");
    expect(cells().map((row) => [row[0], row[1], row[2], row[4]])).toEqual([
      ["Wrote to you", "Inbox", "Mikko Esimerkki", "Reply"], ["Answer not seen", "Inbox", "Website visitor", "Open"], ["New for 42 min", "R-a", "Customer a", "Confirm"], ["Nobody watches today", "Inbox", "Website chat", "I’m watching"],
    ]);
    expect(control("Reply, Mikko Esimerkki").getAttribute("href")).toBe("/admin/inbox?open=c1");

    // May read the inbox, but neither answer nor read orders.
    await render(dashboard({ inbox }, [newItem("a", 42)]), none);
    expect(cells().map((row) => row.length)).toEqual([5, 5, 5, 5]);
    expect([...container.querySelectorAll("[data-step]")].map((step) => [step.getAttribute("aria-label"), step.getAttribute("href")])).toEqual([["Open, Mikko Esimerkki", "/admin/inbox?open=c1"], ["Open, Website visitor", "/admin/inbox?open=c2"], ["Open, Inbox", "/admin/inbox"]]);

    phone = true;
    await render(dashboard({ inbox }, [newItem("a", 42), newItem("b", 9)]));
    const rows = () => [...area("Needs you now").querySelectorAll("li")].map((row) => shownText(row));
    expect(rows()).toEqual(["Mikko EsimerkkiWrote to youReply", "Website visitorAnswer not seenOpen", "Customer aNew for 42 minConfirm", "Customer bNew, 9 min agoConfirm"]);
    await click("Show all 5");
    expect(rows().at(-1)).toBe("Website chatNobody watches todayI’m watching");
  });

  it("says in words who has waited over 2 hours, and keeps an answer that was not seen apart (#1438)", async () => {
    await render(dashboard({ inbox: { total: 2, items: [{ ...mikko, late: true }, nameless], nobodyWatches: false } }, []));
    expect(cells().map((row) => row[0])).toEqual(["Waiting over 2 hours", "Answer not seen"]);
    await render(dashboard({ waitingList: [], inbox: { total: 1, items: [{ ...mikko, late: true, free: { productId: "blue", productNameEn: "Blueberry", wantedMl: 10000 } }], nobodyWatches: false } }, []));
    expect(cells().map((row) => row[0])).toEqual(["Waiting over 2 hours, and berries are free"]);
  });

  it("says in one row that somebody wrote and that their berries are free (#1207)", async () => {
    await render(dashboard({ waitingList: [], inbox: { total: 2, items: [{ ...mikko, free: { productId: "blue", productNameEn: "Blueberry", wantedMl: 10000 } }, nameless], nobodyWatches: false } }, []));
    expect(cells().map((row) => row.map((cell) => cell.replace(/\u00a0/g, " ")))).toEqual([["Wrote, and berries are free", "Inbox", "Mikko Esimerkki", "Blueberry 10 L", "Reply"], ["Answer not seen", "Inbox", "Website visitor", "", "Open"]]);
  });

  it("starts watching from the list, says when a colleague was first, and puts the focus on the step that is left (#1203)", async () => {
    const waits = dashboard({ inbox: { total: 1, items: [mikko], nobodyWatches: true } }, []);
    const watched = dashboard({ inbox: { total: 1, items: [mikko], nobodyWatches: false } }, []);
    await render(waits);
    control("I’m watching").focus();
    await click("I’m watching");
    expect(pending.at(-1)).toMatchObject({ url: "/api/admin/inbox/watch", body: { shown: null } });
    expect(container.querySelectorAll("[data-step][aria-busy=true]")).toHaveLength(1);
    await answer(pending.at(-1)!, ok({ userId: "me", name: "Me", since: "2026-08-20T08:32:00.000Z" }));
    expect(text()).toContain("You watch the chat today");
    await answer(pending.at(-1)!, ok(watched));
    expect(text()).not.toContain("Nobody watches today");
    expect(document.activeElement).toBe(control("Reply, Mikko Esimerkki"));

    await render(waits);
    await click("I’m watching");
    await answer(pending.at(-1)!, new Response(JSON.stringify({ code: "WATCH_CHANGED", message: "Somebody else changed who watches today" }), { status: 409 }));
    expect(text()).toContain("Somebody else was first.");
    await answer(pending.at(-1)!, ok(watched));
    expect(text()).not.toContain("Nobody watches today");

    await render(waits);
    await click("I’m watching");
    await answer(pending.at(-1)!, new Response("Bad gateway", { status: 502 }));
    await answer(pending.at(-1)!, ok(waits));
    expect(text()).toContain("It is not known if it was saved.");
    expect(control("I’m watching").getAttribute("aria-busy")).toBeNull();
  });

  it.each<[string, NeedsActionItem, string, string, string | null]>([
    ["new for a while", newItem("x", 42), "New for 42 min", "Confirm, R-x", null],
    ["new from the chat", item("x", { reason: "NEW", waitingMinutes: 3, fromChat: true }), "New, 3 min ago, from the chat", "Confirm, R-x", null],
    ["new for hours", newItem("x", 200), "New for 3 hours", "Confirm, R-x", null],
    ["new at the limit", newItem("x", 15), "New for 15 min", "Confirm, R-x", null],
    ["just new", newItem("x", 14), "New, 14 min ago", "Confirm, R-x", null],
    ["fee", item("x", { reason: "FEE_MISSING", status: "CONFIRMED" }), "Delivery fee missing", "Set fee, R-x", "/admin/orders/x"],
    ["address", item("x", { reason: "ADDRESS_MISSING", status: "CONFIRMED" }), "Address missing", "Add address, R-x", "/admin/orders/x/edit"],
    ["unpaid", item("x", { reason: "READY_UNPAID", status: "READY", outstandingCents: 4800 }), "Ready, 48 € unpaid", "Take payment, R-x", "/admin/orders/x"],
    ["unpaid and gone", item("x", { reason: "READY_UNPAID", status: "DELIVERED", outstandingCents: 4850 }), "Handed over, 48,50 € unpaid", "Take payment, R-x", "/admin/orders/x"],
    ["customer", item("x", { reason: "IDENTITY_REVIEW" }), "Customer not clear", "Choose customer, R-x", "/admin/orders/x"],
    ["asked to be cancelled", item("x", { reason: "CANCEL_REQUEST", status: "NEW" }), "Asks to cancel", "Open, R-x", "/admin/orders/x"],
    ["late", item("x", { reason: "OVERDUE", status: "PICKING", fulfillmentDate: "2026-08-18" }), "Was due 18 Aug", "Open, R-x", "/admin/orders/x"],
    ["ended", item("x", { reason: "EXCEPTION", status: "NO_SHOW" }), "No-show, check it", "Open, R-x", "/admin/orders/x"],
  ])("gives an order that is %s its reason and one step", async (_case, row, reason, step, href) => {
    await render(dashboard({}, [row]));
    expect(shownText(container.querySelector("tbody td")!)!.replace(/ /g, " ")).toBe(reason);
    expect(control(step).getAttribute("href")).toBe(href);
    expect(Boolean(container.querySelector("[data-fresh]"))).toBe(reason.startsWith("New, "));

    await render(dashboard({}, [row]), { ...none, canReadOrders: true });
    expect([...container.querySelectorAll("[data-step]")].map((button) => [button.getAttribute("aria-label"), button.getAttribute("href")])).toEqual([["Open, R-x", "/admin/orders/x"]]);
    expect(control("Run automation")).toBeUndefined();
  });

  it("links only to what the person may open, and leaves the money out without payment access", async () => {
    await render();
    expect(hrefs()).toEqual(expect.arrayContaining(["/admin/orders?view=TODAY&status=NEW", "/admin/orders?view=TODAY&status=FULFILLED&archive=ALL", "/admin/orders?view=TODAY", "/admin/availability", "/admin/availability?view=WEEK&startDate=2026-08-21", "/admin/reports?report=payments&from=2026-08-20&to=2026-08-20"]));
    await render(dashboard({ financials: undefined }, [item("a", { reason: "NEW", waitingMinutes: 42, customerName: null })]), none);
    expect(hrefs()).toEqual([]);
    expect(text()).toContain("R-a");
    expect(text()).toContain("To confirm4 25 L");
    expect(text()).not.toMatch(/€|Orders for today/);
  });

  it("offers the rest in Orders when not every order is listed", async () => {
    await render();
    expect(control("Show the rest in Orders")).toBeUndefined();
    await render(dashboard({ needsAction: { total: 60, items: [newItem("a", 42)] } }));
    expect(control("Show the rest in Orders").getAttribute("href")).toBe("/admin/orders?view=TRIAGE");
  });

  it("shows four orders on a phone until asked for all, with the amount on the button", async () => {
    phone = true;
    await render(dashboard({}, [item("pay", { reason: "READY_UNPAID", status: "READY", outstandingCents: 4000 }), ...["b", "c", "d", "e", "f"].map((id) => newItem(id, 20))]));
    expect(shownText(container.querySelector("h1")!)).toBe("Today");
    expect(areaText("Today's orders by stage")).toBe("To confirm4 25 LTo pack9 60 LPicking6 45 LReady7 52,5 L");
    expect(shownText(container.querySelector("[data-step]")!)!.replace(/ /g, " ")).toBe("Take 40 €");
    expect(container.querySelectorAll("[data-step]")).toHaveLength(4);
    await click("Show all 6");
    expect(container.querySelectorAll("[data-step]")).toHaveLength(6);
  });
});

describe('[ALERT-10] "Everything is handled" needs: nothing waiting, no open order today, and no money to collect', () => {
  const nobody = stage(0, 0);
  const handedOver = { intake: nobody, confirm: nobody, packing: nobody, ready: nobody, done: stage(31, 230000) };
  const settled = { outstandingCents: 0, collectedCents: 222000, grossBookedCents: 222000, pendingFeeCount: 0 };
  const finished = (more: Partial<Dashboard> = {}) => dashboard({ funnel: handedOver, financials: settled, ...more }, []);
  const nextSteps = () => [...container.querySelectorAll(".ui-dash-needs .ui-list-state a")].map((link) => [shownText(link), link.getAttribute("href")]);
  const tomorrow = ["See tomorrow", "/admin/orders?view=ALL&preset=TOMORROW"];
  const plan = ["Plan capacity", "/admin/availability?plan=1"];

  it.each([["computer", false], ["phone", true]])("looks finished on a %s and offers the next steps", async (_name, small) => {
    phone = small;
    await render(finished());
    expect(areaText("Needs you now")).toContain("Everything is handledAll 31 orders of today are handed over and paid.");
    expect(nextSteps()).toEqual([tomorrow, plan]);
    await render(finished({ funnel: { ...handedOver, done: stage(1, 5000) } }));
    expect(areaText("Needs you now")).toContain("The only order of today is handed over and paid.");
  });

  it.each([["computer", false], ["phone", true]])("says on a %s when the waiting list did not load, keeps the orders, and never looks finished (#1197)", async (_name, small) => {
    phone = small;
    await render(finished({ waitingList: null }));
    expect(areaText("Needs you now")).toContain("This did not load.");
    expect(areaText("Needs you now")).not.toContain("Everything is handled");
    expect(areaText("Needs you now")).not.toContain("Nothing needs you now");
    await click("Try again");
    expect(pending.some(({ url }) => url === "/api/admin/dashboard")).toBe(true);

    await render(dashboard({ waitingList: null }));
    expect(areaText("Needs you now")).toContain("This did not load.");
    expect(areaText("Needs you now")).toContain("New for 42 min");

    // Without the right to read it the list is left out, and nothing changes.
    await render(finished());
    expect(areaText("Needs you now")).not.toContain("This did not load.");
  });

  it.each<[string, Partial<Dashboard>, string]>([
    ["the inbox did not load", { inbox: null }, "This did not load."],
    ["somebody on the waiting list can get berries", { waitingList: [{ id: "w1", name: "Kaisa Esimerkki", productId: "blue", productNameEn: "Blueberry", wantedMl: 5000, fulfillmentDate: "2026-08-20" }] }, "Free today"],
    ["somebody waits in the inbox", { inbox: { total: 1, items: [{ id: "c1", name: "Mikko Esimerkki", answerNotSeen: false, late: false }], nobodyWatches: false } }, "Wrote to you"],
    ["nobody watches the chat", { inbox: { total: 0, items: [], nobodyWatches: true } }, "Nobody watches today"],
  ])("never looks finished while %s (#1203)", async (_case, more, says) => {
    for (const small of [false, true]) {
      phone = small;
      await render(finished(more));
      expect(areaText("Needs you now")).toContain(says);
      expect(areaText("Needs you now")).not.toMatch(/Everything is handled|Nothing needs you now/);
    }
    await render(finished({ inbox: { total: 0, items: [], nobodyWatches: false } }));
    expect(areaText("Needs you now")).toContain("Everything is handled");
  });

  it("offers each step only with its permission, and says nothing about payments to a person who may not see them", async () => {
    await render(finished(), { ...all, canPlanCapacity: false });
    expect(nextSteps()).toEqual([tomorrow]);
    await render(finished(), { ...all, canReadOrders: false });
    expect(nextSteps()).toEqual([plan]);
    await render(finished(), { ...all, canReadAvailability: false });
    expect(nextSteps()).toEqual([tomorrow]);
    await render(finished({ financials: undefined }), none);
    expect(nextSteps()).toEqual([]);
    expect(areaText("Needs you now")).toContain("All 31 orders of today are handed over.");
  });

  it("keeps an order of an earlier day in sight when today is finished", async () => {
    await render({ ...finished(), needsAction: { total: 1, items: [item("late", { reason: "OVERDUE", status: "READY", fulfillmentDate: "2026-08-19" })] } });
    expect(control("Open, R-late")).toBeDefined();
    expect(text()).not.toContain("Everything is handled");
  });

  it.each<[string, Partial<Dashboard>]>([
    ["has no orders", { funnel: { ...handedOver, done: nobody } }],
    ["still has a new order", { funnel: { ...handedOver, intake: stage(1, 5000) } }],
    ["still has an order to confirm", { funnel: { ...handedOver, confirm: stage(1, 5000) } }],
    ["still has an order to pack", { funnel: { ...handedOver, packing: stage(1, 5000) } }],
    ["still has an order to hand over", { funnel: { ...handedOver, ready: stage(1, 5000) } }],
    ["still has money to collect", { financials: { ...settled, outstandingCents: 4000 } }],
    ["did not load its orders", { funnel: null, financials: null }],
  ])("does not claim that everything is handled when the day %s", async (_case, more) => {
    await render(finished(more));
    expect(areaText("Needs you now")).toContain("Nothing needs you now.");
    expect(text()).not.toContain("Everything is handled");
  });
});

describe("confirming from the list", () => {
  const loaded = (id: string, more: object = {}) => ok({ order: { id, status: "NEW", version: 2, customerName: `Customer-${id}`, mobile: "+358401234567", email: null, facebookProfile: null, locale: "fi", productNameFi: "Mustikka", productNameEn: "Blueberry", volumeMl: 5000, fulfillmentDate: "2026-08-20", fulfillmentMethod: "PICKUP", pickupName: null, pickupTime: null, itemSubtotalCents: 4000, finalTotalCents: 4000, ...more } });
  const windowOpen = () => container.querySelector("[role=dialog]");
  const contacted = (way: string) => act(async () => [...windowOpen()!.querySelectorAll("label")].find((label) => shownText(label) === way)!.querySelector("input")!.click());
  /** Loads the order, answers how the customer was contacted, and confirms (#925). */
  async function confirm(id: string, way = "Phone") {
    await click(`Confirm, R-${id}`);
    const request = pending.at(-1)!;
    expect(request.url).toBe(`/api/admin/orders/${id}`);
    await answer(request, loaded(id));
    await contacted(way);
    await click("Confirm order");
    return pending.at(-1)!;
  }

  it("sends the version, says so, and puts the focus on the next order when the row leaves", async () => {
    await render();
    control("Confirm, R-a").focus();
    const first = await confirm("a", "Text message");
    expect(first).toMatchObject({ url: "/api/admin/orders/a/status", body: { status: "CONFIRMED", expectedVersion: 2, contactChannel: "SMS" } });
    expect(control("Confirm, R-a").getAttribute("aria-busy")).toBe("true");
    await click("Confirm, R-a");
    expect(pending.at(-1)).toBe(first);

    await answer(first, ok({}));
    expect(text()).toContain("R-a confirmed");
    // Until the list is new, the button must not invite a second click.
    expect(control("Confirm, R-a").getAttribute("aria-busy")).toBe("true");
    await answer(pending.at(-1)!, ok(dashboard({}, [newItem("b", 9)])));
    expect(document.activeElement).toBe(control("Confirm, R-b"));

    await answer(await confirm("b"), ok({}));
    await answer(pending.at(-1)!, ok(dashboard({}, [])));
    expect(text()).toContain("Nothing needs you now.");
    expect(shownText(document.activeElement!)).toBe("Needs you now 0");
  });

  it("names the order that somebody else changed, and loads the list again", async () => {
    await render();
    await answer(await confirm("a"), new Response(JSON.stringify({ code: "STALE_VERSION", message: "Order changed" }), { status: 409 }));
    expect(text()).toContain("The order was not confirmed.");
    expect(text()).toContain("R-a, Customer a: changed by someone else while you were working.");
    expect(control("Confirm, R-a").getAttribute("aria-busy")).toBeNull();
    expect(pending.at(-1)!.url).toBe("/api/admin/dashboard");
  });

  it("warns in the window when the customer asked to cancel after the list loaded (#1401)", async () => {
    await render();
    await click("Confirm, R-a");
    await answer(pending[0], loaded("a", { cancelAskedAt: "2026-08-20T07:50:00.000Z" }));
    expect(shownText(windowOpen()!)).toContain("Customer-a can’t come. Asked on the order’s page to cancel.");
    await contacted("Phone");
    await click("Confirm order");
    expect(pending[1]).toMatchObject({ url: "/api/admin/orders/a/status", body: { status: "CONFIRMED" } });
  });

  it("confirms nothing when the order did not load or the window was closed (#925)", async () => {
    await render();
    await click("Confirm, R-a");
    await answer(pending[0], new Response("Bad gateway", { status: 502 }));
    expect(text()).toContain("R-a, Customer a: the order did not load.");
    expect(windowOpen()).toBeNull();

    await click("Confirm, R-a");
    await answer(pending[1], loaded("a"));
    await click("Cancel");
    expect(windowOpen()).toBeNull();
    expect(control("Confirm, R-a").getAttribute("aria-busy")).toBeNull();
    expect(pending).toHaveLength(2);
  });

  it("keeps the open window when the order of another row loads later (#925)", async () => {
    await render();
    await click("Confirm, R-a");
    await click("Confirm, R-b");
    await answer(pending[0], loaded("a"));
    await contacted("WhatsApp");
    await answer(pending[2], new Response(JSON.stringify({ code: "ORDER_PAGE_OFF", message: "Off" }), { status: 409 }));
    await answer(pending[1], loaded("b"));
    expect(shownText(windowOpen()!)).toContain("How did you contact Customer-a?");
    expect(windowOpen()!.querySelector("textarea")!.value).toContain("Hei Customer-a!");
    await click("Confirm order");
    expect(pending[3]).toMatchObject({ url: "/api/admin/orders/a/status", body: { contactChannel: "WHATSAPP" } });
  });

  it.each([
    ["was cancelled", loaded("a", { status: "CANCELLED" })],
    ["waits for somebody to choose the customer", loaded("a")],
  ])("offers no message when the order %s after the list loaded (#925)", async (_case, response) => {
    const { order } = (await response.json()).data;
    await render();
    await click("Confirm, R-a");
    await answer(pending[0], ok({ order, ...(order.status === "NEW" && { identityReview: { reason: "CONFLICTING_IDENTIFIERS", candidateIdsJson: "[]" } }) }));
    expect(windowOpen()).toBeNull();
    expect(text()).toContain("R-a, Customer a: changed by someone else while you were working.");
    expect(pending[1].url).toBe("/api/admin/dashboard");
  });
});

it("says what Run automation will do, and starts only when staff go on (#938)", async () => {
  await render();
  await click("Run automation");
  expect(shownText(question()!)).toContain("From 10.00, today’s confirmed orders move to Picking. An order whose customer asked to cancel stays.");
  expect(shownText(question()!)).toContain("new orders older than 15 minutes, and from 19.00 about orders still in Picking.");
  await answerQuestion("Cancel");
  expect(question()).toBeNull();
  expect(pending).toHaveLength(0);
});

it("runs the automation and says what it did, or that it failed", async () => {
  await render();
  await runAutomation();
  expect(pending[0].url).toBe("/api/admin/automation/run");
  await answer(pending[0], ok({ picking: 3, overdueReminders: 1 }));
  expect(text()).toContain("Moved to picking: 3. Reminders: 1.");
  expect(pending[1].url).toBe("/api/admin/dashboard");
  await runAutomation();
  await answer(pending[2], new Response("Bad gateway", { status: 502 }));
  expect(text()).toContain("Automation did not finish.");
});

it("names the orders that the automation could not move, and why (#816)", async () => {
  const stale = { id: "a", publicReference: "R-a", code: "STALE_VERSION", reason: "Order changed" };
  await render();
  await runAutomation();
  await answer(pending[0], ok({ picking: 2, overdueReminders: 1, notMoved: [stale] }));
  expect(text()).toContain("2 being picked, 1 not. R-a: changed by someone else while you were working. Reminders: 1.");
  expect(text()).not.toContain("Moved to picking: 2.");
  expect(control("Open the order").getAttribute("href")).toBe("/admin/orders/a");
  expect(pending[1].url).toBe("/api/admin/dashboard");

  await render(dashboard(), { ...none, canTransitionOrders: true });
  await runAutomation();
  await answer(pending.at(-1)!, ok({ picking: 0, overdueReminders: 0, notMoved: [stale, { id: "b", publicReference: "R-b", code: "INVALID_TRANSITION", reason: "READY cannot transition to PICKING" }] }));
  expect(text()).toContain("0 being picked, 2 not. R-a: changed by someone else while you were working; R-b: READY cannot transition to PICKING. Reminders: 0.");
  expect(control("Open the order")).toBeUndefined();
});

it("says how many orders the automation left because the customer asked to cancel (#1505)", async () => {
  await render();
  await runAutomation();
  await answer(pending[0], ok({ picking: 3, overdueReminders: 1, askedToCancel: 2 }));
  expect(text()).toContain("Moved to picking: 3. Left, because the customer asked to cancel: 2. Reminders: 1.");

  const stale = { id: "a", publicReference: "R-a", code: "STALE_VERSION", reason: "Order changed" };
  await runAutomation();
  await answer(pending.at(-1)!, ok({ picking: 2, overdueReminders: 1, askedToCancel: 1, notMoved: [stale] }));
  expect(text()).toContain("2 being picked, 1 not. R-a: changed by someone else while you were working. Left, because the customer asked to cancel: 1. Reminders: 1.");
});

describe("loading and failures", () => {
  it("keeps the other cards when one part failed, and loads again", async () => {
    await render(dashboard({ volume: null, lookahead: null }));
    expect(areaText("Left to sell today")).toContain("This did not load.");
    expect(areaText("Reserved this week")).toContain("This did not load.");
    expect(text()).toContain("New for 42 min");
    expect(areaText("Orders for today")).toContain("still to collect");
    await click("Try again");
    await answer(pending[0], ok(dashboard()));
    expect(text()).not.toContain("This did not load.");
  });

  it("offers to try again when nothing loaded", async () => {
    vi.useFakeTimers();
    await act(async () => root.render(createElement(AdminDashboard, { products, capabilities: all })));
    await act(async () => { await vi.advanceTimersByTimeAsync(1); });
    expect(text()).toContain("Loading the dashboard");
    await answer(pending[0], new Response("Not Found", { status: 404 }));
    expect(text()).toContain("The dashboard did not load");
    await click("Try again");
    await answer(pending[1], ok(dashboard()));
    expect(text()).toContain("Needs you now");
  });

  it("keeps the numbers and says that they may be old when a reload fails", async () => {
    await render();
    await click("Refresh");
    await answer(pending[0], new Response(JSON.stringify({ message: "Store offline" }), { status: 503 }));
    expect(text()).toContain("This may be out of date.");
    expect(text()).toContain("New for 42 min");
  });

  it("lets only the latest of two overlapping reloads change the page", async () => {
    await render();
    await click("Refresh");
    await click("Refresh");
    const [older, newer] = pending;
    expect(older.signal?.aborted).toBe(true);
    await act(async () => older.reject(new DOMException("Aborted", "AbortError")));
    expect(control("Refresh").getAttribute("aria-busy")).toBe("true");
    await answer(newer, ok(dashboard({ businessDate: "2026-08-21" })));
    expect(text()).toContain("Friday 21 August");
    expect(text()).not.toContain("out of date");
    expect(control("Refresh").getAttribute("aria-busy")).toBeNull();
  });

  it("loads again every 30 seconds only while it is seen, and stops when it is left", async () => {
    vi.useFakeTimers();
    await render();
    const hidden = vi.spyOn(document, "hidden", "get").mockReturnValue(true);
    await act(async () => { await vi.advanceTimersByTimeAsync(60_000); });
    expect(pending).toHaveLength(0);
    hidden.mockReturnValue(false);
    await act(async () => { await vi.advanceTimersByTimeAsync(30_000); });
    expect(pending).toHaveLength(1);
    await act(async () => root.render(null));
    expect(pending[0].signal?.aborted).toBe(true);
    await act(async () => { await vi.advanceTimersByTimeAsync(60_000); });
    expect(pending).toHaveLength(1);
  });
});
