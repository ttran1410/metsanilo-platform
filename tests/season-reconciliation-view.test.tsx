// @vitest-environment happy-dom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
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
  orders = { SUGGESTED: [order("A"), order("B")] };
  applyAnswer = { status: 200, body: { data: { changed: 1, unchanged: 0 } } };
  vi.spyOn(globalThis, "fetch").mockImplementation(async (path, init) => {
    const request = { path: String(path), method: init?.method ?? "GET", body: init?.body ? JSON.parse(String(init.body)) : undefined };
    sent.push(request);
    if (request.method === "POST") return new Response(JSON.stringify(applyAnswer.body), { status: applyAnswer.status });
    const group = new URL(request.path, "http://localhost").searchParams.get("group")!;
    const rows = orders[group] ?? [];
    return new Response(JSON.stringify({ data: { group, counts: { SUGGESTED: 0, AMBIGUOUS: 0, CONFLICT: 0, MISSING: 0, LINKED: 0, [group]: rows.length }, page: 1, pageSize: 25, total: rows.length, orders: rows } }));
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
function setValue(element: HTMLSelectElement | HTMLTextAreaElement, value: string) {
  const prototype = element instanceof HTMLSelectElement ? HTMLSelectElement.prototype : HTMLTextAreaElement.prototype;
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
    expect(container.querySelector("li")!.textContent).toContain("Blueberry (Mustikka) · 10 Jul 2027 · 2.5 L · Entered afterwards");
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
    expect(count.textContent).toBe("2 selected of 2");
    expect(above()).toEqual(before);
    await act(async () => [...bar.querySelectorAll("button")].at(-1)!.click());
    expect(count.textContent).toBe("0 selected of 2");
    expect(above()).toEqual(before);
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
    expect(container.querySelector("select")!.value).toBe("");
    await setValue(container.querySelector("select")!, "late");
    await saveWith("Asked the picker");
    await click("Linked");
    await setValue(container.querySelector("select")!, "remove");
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
    expect(dialog()!.textContent).toContain("Someone else changed this");
    await click("Load latest version");
    expect(dialog()).toBeNull();
    expect(boxes().map((box) => box.checked)).toEqual([false, false]);
  });
});
