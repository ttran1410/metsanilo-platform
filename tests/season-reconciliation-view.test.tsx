// @vitest-environment happy-dom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
vi.mock("next/navigation", async () => {
  const { useSyncExternalStore } = await import("react");
  // As Next does: the hook follows pushState, replaceState and Back.
  const subscribe = (notify: () => void) => {
    const { pushState, replaceState } = window.history;
    window.history.pushState = (...args) => { pushState.apply(window.history, args); notify(); };
    window.history.replaceState = (...args) => { replaceState.apply(window.history, args); notify(); };
    window.addEventListener("popstate", notify);
    return () => { Object.assign(window.history, { pushState, replaceState }); window.removeEventListener("popstate", notify); };
  };
  return { useSearchParams: () => new URLSearchParams(useSyncExternalStore(subscribe, () => window.location.search)) };
});
import { ReconciliationView } from "@/app/admin/seasons/reconciliation/reconciliation-view";

type Sent = { path: string; method: string; body?: Record<string, unknown> };
let container: HTMLDivElement;
let root: Root;
let sent: Sent[];
let orders: Record<string, unknown[]>;
let applyAnswer: { status: number; body: unknown };

const option = (assignmentId: string, version = 1) => ({ assignmentId, version, startDate: "2027-07-01", endDate: "2027-07-31", season: { id: "s", nameFi: assignmentId, nameEn: assignmentId }, archived: false });
const order = (id: string, values: object = {}) => ({ id, version: 3, publicReference: id, productId: "blue", productNameEn: "Blueberry", productNameFi: "Mustikka", fulfillmentDate: "2027-07-10", volumeMl: 2500, status: "PICKED_UP", historicalEntry: true, reason: null, finishFirst: false, originalAssignmentId: null, linkedAssignmentId: null, current: null, options: [option("july", 7)], ...values });

beforeEach(async () => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  sent = [];
  window.history.replaceState(null, "", "/admin/seasons/reconciliation");
  orders = { SUGGESTED: [order("A"), order("B")] };
  applyAnswer = { status: 200, body: { data: { changed: 1, unchanged: 0 } } };
  vi.spyOn(globalThis, "fetch").mockImplementation(async (path, init) => {
    const request = { path: String(path), method: init?.method ?? "GET", body: init?.body ? JSON.parse(String(init.body)) : undefined };
    sent.push(request);
    if (request.method === "POST") return new Response(JSON.stringify(applyAnswer.body), { status: applyAnswer.status });
    const group = new URL(request.path, "http://localhost").searchParams.get("group")!;
    const rows = orders[group] ?? [];
    return new Response(JSON.stringify({ data: { group, counts: { SUGGESTED: 0, AMBIGUOUS: 0, CONFLICT: 0, MISSING: 0, LINKED: 0, [group]: rows.length }, page: 1, pageSize: 25, total: rows.length, totalVolumeMl: 7500, products: [{ id: "blue", nameFi: "Mustikka", nameEn: "Blueberry" }], orders: rows } }));
  });
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
  await act(async () => root.render(createElement(ReconciliationView, { canReadOrders: false, canReadSeasons: true })));
});
afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
  vi.restoreAllMocks();
});

const boxes = () => [...container.querySelectorAll<HTMLInputElement>("input[type=checkbox]")];
const dialog = () => container.querySelector<HTMLElement>("[role=dialog]");
const button = (label: string) => [...container.querySelectorAll("button")].find((candidate) => candidate.textContent?.startsWith(label));
const click = (label: string) => act(async () => { expect(button(label), label).toBeDefined(); button(label)!.click(); });
const posts = () => sent.filter((request) => request.method === "POST").map((request) => request.body);
function setValue(element: HTMLSelectElement | HTMLTextAreaElement | HTMLInputElement, value: string) {
  const prototype = Object.getPrototypeOf(element);
  return act(async () => {
    Object.getOwnPropertyDescriptor(prototype, "value")!.set!.call(element, value);
    element.dispatchEvent(new Event(element instanceof HTMLSelectElement ? "change" : "input", { bubbles: true }));
  });
}
async function saveWith(reason: string) {
  await click("Save ");
  await setValue(dialog()!.querySelector("textarea")!, reason);
  await act(async () => { dialog()!.querySelector("form")!.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })); });
}

describe("order season review (#486)", () => {
  it("preselects nothing and saves only the ticked orders with the versions that were reviewed", async () => {
    expect(boxes().map((box) => box.checked)).toEqual([false, false]);
    expect(button("Save ")).toBeUndefined();
    expect(container.querySelector("li")!.textContent).toContain("Blueberry (Mustikka) · 10 Jul 2027 · 2,5 L · Entered afterwards");
    await act(async () => boxes()[1].click());
    await saveWith("Delivery list");
    expect(posts()).toEqual([{ reason: "Delivery list", choices: [{ orderId: "B", expectedVersion: 3, assignmentId: "july", assignmentVersion: 7 }] }]);
    expect(dialog()).toBeNull();
    expect(container.textContent).toContain("Saved 1 order.");
    expect(sent.at(-1)!.method).toBe("GET");
  });

  it("announces the selected count in a bar after the list, and moves nothing above the list (#823)", async () => {
    await act(async () => boxes()[0].click());
    await saveWith("Delivery list");
    const list = () => container.querySelector("ul")!;
    const above = () => [...list().parentElement!.children].slice(0, [...list().parentElement!.children].indexOf(list())).map((element) => element.textContent);
    const bar = container.querySelector("[aria-label='Selected records actions']")!;
    const count = bar.querySelector("[role=status]")!;
    const before = above();
    expect(before.join()).toContain("Saved 1 order.");
    expect(count.textContent).toBe("0 selected of 2");
    expect(list().compareDocumentPosition(bar) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    await click("Select all on this page");
    expect(count.isConnected).toBe(true);
    expect(count.textContent).toBe("2 selected of 2 · 5 L");
    expect(above()).toEqual(before);
    await act(async () => [...bar.querySelectorAll("button")].at(-1)!.click());
    expect(count.textContent).toBe("0 selected of 2");
    expect(above()).toEqual(before);
  });

  const field = (label: string) => container.querySelector<HTMLInputElement | HTMLSelectElement>(`[id="${[...container.querySelectorAll("label")].find((candidate) => candidate.textContent === label)!.htmlFor}"]`)!;
  const asked = () => Object.fromEntries(new URL(sent.at(-1)!.path, "http://localhost").searchParams);

  it("keeps the filters in the URL for every group, returns to page 1 and drops the selection (#789)", async () => {
    await act(async () => window.history.pushState(null, "", "?group=SUGGESTED&page=2&from=2027-07-01"));
    expect(field("First day").value).toBe("2027-07-01");
    expect(asked()).toEqual({ group: "SUGGESTED", page: "2", from: "2027-07-01" });
    await click("Select all on this page");
    await setValue(field("Product"), "blue");
    expect(asked()).toEqual({ group: "SUGGESTED", page: "1", productId: "blue", from: "2027-07-01" });
    expect(boxes().map((box) => box.checked)).toEqual([false, false]);
    expect(container.textContent).toContain("2 orders · 7,5 L");
    await click("Linked");
    expect(asked()).toEqual({ group: "LINKED", page: "1", productId: "blue", from: "2027-07-01" });
    expect(Object.fromEntries(new URLSearchParams(window.location.search))).toEqual(asked());
    expect(container.textContent).toContain("Change or clear the filters");
    await click("Clear filters");
    expect(asked()).toEqual({ group: "LINKED", page: "1" });
  });

  it("shows a wrong order of days at the last day and loads nothing until it is corrected (#789)", async () => {
    await setValue(field("First day"), "2027-07-10");
    const before = sent.length;
    await setValue(field("Last day"), "0002-07-20");
    expect(field("Last day").value).toBe("0002-07-20");
    expect(window.location.search).not.toContain("to=");
    await setValue(field("Last day"), "2027-07-09");
    expect(container.querySelector("[role=alert]")!.textContent).toBe("The last day cannot be before the first day");
    expect(sent).toHaveLength(before);
    await setValue(field("Last day"), "2027-07-10");
    expect(asked()).toMatchObject({ from: "2027-07-10", to: "2027-07-10" });
    expect(boxes()).toHaveLength(2);
  });

  const leave = (element: HTMLElement) => act(async () => { element.dispatchEvent(new FocusEvent("focusout", { bubbles: true })); });
  /** The browser reports a half-typed date, such as dd/07/2027, as an empty value with badInput. */
  const setHalfTyped = async (element: HTMLElement, half: boolean) => Object.defineProperty(element, "validity", { configurable: true, value: { badInput: half } });

  it("keeps a day filter while its date is half typed, and shows it again when the field is left (#789)", async () => {
    await setValue(field("Last day"), "2027-07-20");
    const before = sent.length;
    const last = field("Last day");
    await setHalfTyped(last, true);
    await setValue(last, "");
    expect(window.location.search).toContain("to=2027-07-20");
    expect(sent).toHaveLength(before);
    await leave(last);
    expect(last.value).toBe("2027-07-20");
    await setHalfTyped(last, false);
    await setValue(last, "0002-07-20");
    await leave(last);
    expect(last.value).toBe("2027-07-20");
    expect(sent).toHaveLength(before);
  });

  it("removes a day filter that was cleared part by part when the field is left (#789)", async () => {
    await setValue(field("Last day"), "2027-07-20");
    const last = field("Last day");
    await setHalfTyped(last, true);
    await setValue(last, "");
    // The value stays empty while the other parts are deleted, so there is no further change event.
    await setHalfTyped(last, false);
    await leave(last);
    expect(window.location.search).not.toContain("to=");
    expect(asked()).toEqual({ group: "SUGGESTED", page: "1" });
  });

  it("offers every product when the page opens with the days in the wrong order (#789)", async () => {
    await act(async () => root.unmount());
    window.history.replaceState(null, "", "?group=SUGGESTED&page=1&productId=blue&from=2027-07-10&to=2027-07-09");
    root = createRoot(container);
    await act(async () => root.render(createElement(ReconciliationView, { canReadOrders: false, canReadSeasons: true })));
    expect([...field("Product").querySelectorAll("option")].map((item) => item.textContent)).toEqual(["All products", "Blueberry (Mustikka)"]);
    expect(container.querySelector("[role=alert]")!.textContent).toBe("The last day cannot be before the first day");
    expect(boxes()).toHaveLength(0);
  });

  it("names the litres of the selection before saving (#789)", async () => {
    await act(async () => boxes()[0].click());
    await click("Save ");
    expect(dialog()!.textContent).toContain("2,5 L in total.");
  });

  it("says an unfinished order must be finished before it can join a closed harvest, and offers no choice (#778)", async () => {
    orders.MISSING = [order("E", { status: "READY", finishFirst: true, options: [] })];
    orders.CONFLICT = [order("F", { status: "READY", finishFirst: true, reason: "OUTSIDE_HARVEST_DATES", options: [] })];
    for (const group of ["No match", "Date conflict"]) {
      await click(group);
      expect(container.textContent).toContain("Finish or cancel the order first, then link it.");
      expect(container.querySelectorAll("li select, li input")).toHaveLength(0);
    }
  });

  it("asks for a harvest per order when several match, and can remove a link", async () => {
    orders.AMBIGUOUS = [order("C", { options: [option("july"), option("late", 2)] })];
    orders.LINKED = [order("D", { linkedAssignmentId: "july", current: option("july") })];
    await click("Several matches");
    expect(button("Select all")).toBeUndefined();
    expect(container.querySelector<HTMLSelectElement>("li select")!.value).toBe("");
    await setValue(container.querySelector<HTMLSelectElement>("li select")!, "late");
    await saveWith("Asked the picker");
    await click("Linked");
    await setValue(container.querySelector<HTMLSelectElement>("li select")!, "remove");
    await saveWith("Wrong season");
    expect(posts().map((body) => body!.choices)).toEqual([
      [{ orderId: "C", expectedVersion: 3, assignmentId: "late", assignmentVersion: 2 }],
      [{ orderId: "D", expectedVersion: 3, assignmentId: null }],
    ]);
  });

  it("drops choices made against old data after someone else's change", async () => {
    applyAnswer = { status: 409, body: { code: "STALE_VERSION", message: "Changed" } };
    await click("Select all on this page");
    await saveWith("Delivery list");
    expect(dialog()!.textContent).toContain("Somebody else changed this");
    await click("Load latest version");
    expect(dialog()).toBeNull();
    expect(boxes().map((box) => box.checked)).toEqual([false, false]);
  });
});
