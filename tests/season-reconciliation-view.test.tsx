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
import { shownText } from "./shown-text";
import { AdminToastRegion } from "@/app/admin/ui/admin-messages";
import { ReconciliationView } from "@/app/admin/seasons/reconciliation/reconciliation-view";

type Sent = { path: string; method: string; body?: Record<string, unknown> };
let container: HTMLDivElement;
let root: Root;
let sent: Sent[];
let orders: Record<string, unknown[]>;
let applyAnswer: { status: number; body: unknown };
let page: { page: number; total?: number };
let failing: boolean;
let phone: boolean;

const option = (assignmentId: string, version = 1) => ({ assignmentId, version, startDate: "2027-07-01", endDate: "2027-07-31", season: { id: "s", nameFi: assignmentId, nameEn: assignmentId }, archived: false });
const order = (id: string, values: object = {}) => ({ id, version: 3, publicReference: id, productId: "blue", productNameEn: "Blueberry", productNameFi: "Mustikka", fulfillmentDate: "2027-07-10", volumeMl: 2500, status: "PICKED_UP", historicalEntry: true, reason: null, finishFirst: false, originalAssignmentId: null, linkedAssignmentId: null, current: null, options: [option("july", 7)], ...values });

beforeEach(async () => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  sent = [];
  window.history.replaceState(null, "", "/admin/seasons/reconciliation");
  orders = { SUGGESTED: [order("A"), order("B")] };
  page = { page: 1 };
  failing = false;
  phone = false;
  window.localStorage.clear();
  // happy-dom has no popovers, which the tooltips use.
  Object.assign(HTMLElement.prototype, { showPopover() {}, hidePopover() {} });
  vi.spyOn(window, "matchMedia").mockImplementation((query) => ({ matches: phone && query.includes("639"), addEventListener() {}, removeEventListener() {} }) as unknown as MediaQueryList);
  applyAnswer = { status: 200, body: { data: { changed: 1, unchanged: 0 } } };
  vi.spyOn(globalThis, "fetch").mockImplementation(async (path, init) => {
    const request = { path: String(path), method: init?.method ?? "GET", body: init?.body ? JSON.parse(String(init.body)) : undefined };
    sent.push(request);
    if (request.method === "POST") return new Response(JSON.stringify(applyAnswer.body), { status: applyAnswer.status });
    if (failing) return new Response(JSON.stringify({ code: "INTERNAL_ERROR", message: "No", correlationId: "support-1" }), { status: 500 });
    const group = new URL(request.path, "http://localhost").searchParams.get("group")!;
    const rows = orders[group] ?? [];
    return new Response(JSON.stringify({ data: { group, counts: Object.fromEntries(["SUGGESTED", "AMBIGUOUS", "CONFLICT", "MISSING", "LINKED"].map((name) => [name, orders[name]?.length ?? 0])), pageSize: 25, total: rows.length, ...page, totalVolumeMl: 7500, products: [{ id: "blue", nameFi: "Mustikka", nameEn: "Blueberry" }], orders: rows } }));
  });
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
  await show();
});
afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
  vi.restoreAllMocks();
});

const show = (canReadOrders = false) => act(async () => root.render(createElement("div", null, createElement(ReconciliationView, { canReadOrders }), createElement(AdminToastRegion))));
/** Opens the page again at an address, as a reload or a link does. */
async function openAt(search: string, canReadOrders = false) {
  await act(async () => root.unmount());
  window.history.replaceState(null, "", `/admin/seasons/reconciliation${search}`);
  root = createRoot(container);
  await show(canReadOrders);
}
const text = () => shownText(container) ?? "";
const rows = () => [...container.querySelectorAll("tbody tr:not([aria-hidden])")];
const boxes = () => [...container.querySelectorAll<HTMLInputElement>("tbody input[type=checkbox]")];
const allBox = () => container.querySelector<HTMLInputElement>("thead input[type=checkbox]")!;
const harvests = () => [...container.querySelectorAll<HTMLSelectElement>("tbody select")];
const bar = () => container.querySelector<HTMLElement>("[aria-label='Selected rows']");
const preview = () => container.querySelector<HTMLElement>("aside");
const dialog = () => container.querySelector<HTMLElement>("[role=dialog]");
const button = (label: string, within: Element = container) => [...within.querySelectorAll("button")].find((candidate) => (candidate.getAttribute("aria-label") ?? shownText(candidate) ?? "").startsWith(label));
const click = (label: string, within?: Element) => act(async () => { expect(button(label, within), label).toBeDefined(); button(label, within)!.click(); });
const tick = (box: HTMLInputElement) => act(async () => box.click());
const posts = () => sent.filter((request) => request.method === "POST").map((request) => request.body);
const asked = () => Object.fromEntries(new URL(sent.at(-1)!.path, "http://localhost").searchParams);
const address = () => Object.fromEntries(new URLSearchParams(window.location.search));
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
  await click("Save changes", dialog()!);
}
const field = (label: string) => container.querySelector<HTMLInputElement | HTMLSelectElement>(`[id="${[...container.querySelectorAll("label")].find((candidate) => candidate.textContent === label)!.htmlFor}"]`)!;
const product = () => container.querySelector<HTMLSelectElement>("select[aria-label=Product]")!;

describe("order season review (#486)", () => {
  it("preselects nothing and saves only the ticked orders with the versions that were reviewed", async () => {
    expect(boxes().map((box) => box.checked)).toEqual([false, false]);
    expect(bar()).toBeNull();
    for (const words of ["Blueberry (Mustikka)", "10 Jul 2027", "2,5 L", "Entered afterwards", "july, 1 Jul 2027"]) expect(rows()[0].textContent).toContain(words);
    await tick(boxes()[1]);
    await saveWith("Delivery list");
    expect(posts()).toEqual([{ reason: "Delivery list", choices: [{ orderId: "B", expectedVersion: 3, assignmentId: "july", assignmentVersion: 7 }] }]);
    expect(dialog()).toBeNull();
    expect(bar()).toBeNull();
    expect(text()).toContain("1 order saved");
    expect(sent.at(-1)!.method).toBe("GET");
  });

  it("shows the views, rows and pages of the shared list (#1119)", async () => {
    page = { page: 1, total: 60 };
    await openAt("");
    expect([...container.querySelectorAll(".ui-list-views button")].map((view) => view.textContent)).toEqual(["Clear match2", "Several matches0", "Date conflict0", "No match0", "Linked0"]);
    expect(text()).toContain("1–2 of 60 orders");
    expect(text()).toContain("Page 1 of 3");
    // The server decides both: it cannot search, and one save takes one page of 25.
    expect(container.querySelector("input[type=search]")).toBeNull();
    expect(container.querySelector("[aria-label='Rows per page']")).toBeNull();
    await click("Next page");
    expect(asked()).toEqual({ group: "SUGGESTED", page: "2" });
    expect(address()).toEqual({ page: "2" });
  });

  it("shows the page the server answered with, after the last order of the last page was saved (#1119)", async () => {
    page = { page: 2, total: 27 };
    await openAt("?page=3");
    expect(text()).toContain("Page 2 of 2");
    await click("Previous page");
    expect(asked().page).toBe("1");
  });

  it("announces the selection and its litres, and moves nothing above the rows (#823)", async () => {
    const above = () => [container.querySelector(".ui-list-views"), container.querySelector(".ui-list-tools"), container.querySelector(".ui-list-notice")].map((element) => element!.textContent);
    const before = above();
    const count = container.querySelector("p.sr-only[role=status]")!;
    expect(count.textContent).toBe("");
    await tick(allBox());
    expect(count.isConnected).toBe(true);
    expect(count.textContent).toBe("2 selected of 2, 5 L");
    expect(bar()!.textContent).toContain("2 selected5 L");
    expect(above()).toEqual(before);
    await click("Clear", bar()!);
    expect(count.textContent).toBe("");
    expect(bar()).toBeNull();
  });

  it("keeps the filters in the address for every view, returns to page 1 and drops the selection (#789)", async () => {
    await openAt("?group=SUGGESTED&page=2&from=2027-07-01");
    expect(asked()).toEqual({ group: "SUGGESTED", page: "2", from: "2027-07-01" });
    await tick(allBox());
    await setValue(product(), "blue");
    expect(asked()).toEqual({ group: "SUGGESTED", page: "1", productId: "blue", from: "2027-07-01" });
    expect(boxes().map((box) => box.checked)).toEqual([false, false]);
    expect(text()).toContain("7,5 L in all");
    await click("Linked");
    expect(asked()).toEqual({ group: "LINKED", page: "1", productId: "blue", from: "2027-07-01" });
    expect(address()).toEqual({ group: "LINKED", productId: "blue", from: "2027-07-01" });
    expect(text()).toContain("You are looking at Linked, Blueberry (Mustikka), first day 1 Jul 2027 only.");
    await click("Clear filters");
    expect(asked()).toEqual({ group: "LINKED", page: "1" });
  });

  it("ignores a day in the address that does not exist (#1119)", async () => {
    await openAt("?from=2027-02-31&to=2027-07-20");
    expect(asked()).toEqual({ group: "SUGGESTED", page: "1", to: "2027-07-20" });
  });

  it("shows a wrong order of days at the last day and loads nothing until it is corrected (#789)", async () => {
    await click("More");
    await setValue(field("First day"), "2027-07-10");
    const before = sent.length;
    await setValue(field("Last day"), "0002-07-20");
    expect(field("Last day").value).toBe("0002-07-20");
    expect(window.location.search).not.toContain("to=");
    await setValue(field("Last day"), "2027-07-09");
    expect(dialog()!.querySelector("[role=alert]")!.textContent).toBe("The last day cannot be before the first day");
    expect(container.querySelector(".ui-list-rows")!.textContent).toContain("The last day cannot be before the first day.");
    expect(sent).toHaveLength(before);
    await setValue(field("Last day"), "2027-07-10");
    expect(asked()).toMatchObject({ from: "2027-07-10", to: "2027-07-10" });
    expect(boxes()).toHaveLength(2);
  });

  const leave = (element: HTMLElement) => act(async () => { element.dispatchEvent(new FocusEvent("focusout", { bubbles: true })); });
  /** The browser reports a half-typed date, such as dd/07/2027, as an empty value with badInput. */
  const setHalfTyped = async (element: HTMLElement, half: boolean) => Object.defineProperty(element, "validity", { configurable: true, value: { badInput: half } });

  it("keeps a day filter while its date is half typed, and shows it again when the field is left (#789)", async () => {
    await click("More");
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
    await click("More");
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
    await openAt("?group=SUGGESTED&page=1&productId=blue&from=2027-07-10&to=2027-07-09");
    expect([...product().options].map((item) => item.textContent)).toEqual(["Product", "Blueberry (Mustikka)"]);
    expect(text()).toContain("The last day cannot be before the first day.");
    expect(rows()).toHaveLength(0);
  });

  it("names a chosen product that the shop no longer has (#1119)", async () => {
    await openAt("?productId=gone");
    expect(product().selectedOptions[0].textContent).toBe("Product not available");
  });

  it("names the litres of the selection before saving (#789)", async () => {
    await tick(boxes()[0]);
    await click("Save ");
    expect(dialog()!.textContent).toContain("2,5 L in total.");
  });

  it("says an unfinished order must be finished before it can join a closed harvest, and offers no choice (#778)", async () => {
    orders.MISSING = [order("E", { status: "READY", finishFirst: true, options: [] })];
    orders.CONFLICT = [order("F", { status: "READY", finishFirst: true, reason: "OUTSIDE_HARVEST_DATES", options: [] })];
    for (const view of ["No match", "Date conflict"]) {
      await click(view);
      expect(rows()[0].textContent).toContain("Finish or cancel the order first, then link it.");
      expect(container.querySelectorAll("tbody select, tbody input")).toHaveLength(0);
    }
  });

  it("asks for a harvest per order when several match, and can remove a link", async () => {
    orders.AMBIGUOUS = [order("C", { options: [option("july"), option("late", 2)] })];
    orders.LINKED = [order("D", { linkedAssignmentId: "july", current: option("july") })];
    await click("Several matches");
    expect(container.querySelectorAll("input[type=checkbox]")).toHaveLength(0);
    expect(harvests()[0].value).toBe("");
    expect(harvests()[0].closest("label")!.textContent).toContain("Harvest for C");
    await setValue(harvests()[0], "late");
    await saveWith("Asked the picker");
    await click("Linked");
    await setValue(harvests()[0], "remove");
    await saveWith("Wrong season");
    expect(posts().map((body) => body!.choices)).toEqual([
      [{ orderId: "C", expectedVersion: 3, assignmentId: "late", assignmentVersion: 2 }],
      [{ orderId: "D", expectedVersion: 3, assignmentId: null }],
    ]);
  });

  it("takes a choice back (#1119)", async () => {
    orders.AMBIGUOUS = [order("C", { options: [option("july"), option("late", 2)] })];
    await click("Several matches");
    await setValue(harvests()[0], "late");
    expect(bar()).not.toBeNull();
    await setValue(harvests()[0], "");
    expect(bar()).toBeNull();
  });

  it("drops choices made against old data after someone else's change", async () => {
    applyAnswer = { status: 409, body: { code: "STALE_VERSION", message: "Changed" } };
    await tick(allBox());
    await saveWith("Delivery list");
    expect(dialog()!.textContent).toContain("Somebody else changed this");
    await click("Load the latest version");
    expect(dialog()).toBeNull();
    expect(boxes().map((box) => box.checked)).toEqual([false, false]);
  });

  it("asks for a reason, and keeps it with the choice when the save is refused (#1119)", async () => {
    applyAnswer = { status: 409, body: { code: "SEASON_MISMATCH", message: "The order's date is outside this harvest" } };
    await tick(boxes()[0]);
    await saveWith(" ");
    expect(posts()).toEqual([]);
    expect(dialog()!.querySelector("textarea")!.getAttribute("aria-invalid")).toBe("true");
    await setValue(dialog()!.querySelector("textarea")!, "Delivery list");
    await click("Save changes", dialog()!);
    expect(dialog()!.textContent).toContain("The order's date is outside this harvest");
    expect(dialog()!.querySelector("textarea")!.value).toBe("Delivery list");
    await click("Cancel", dialog()!);
    expect(boxes().map((box) => box.checked)).toEqual([true, false]);
  });

  it("offers no second save while the rows load again (#1119)", async () => {
    await tick(allBox());
    await click("Save ");
    await setValue(dialog()!.querySelector("textarea")!, "Delivery list");
    const answered = vi.mocked(fetch).getMockImplementation()!;
    vi.mocked(fetch).mockImplementation((path, init) => init?.method === "POST" ? answered(path, init) : new Promise(() => {}));
    await click("Save changes", dialog()!);
    await act(async () => { await new Promise((resolve) => setTimeout(resolve)); });
    expect(rows()).toHaveLength(2);
    expect(bar()).toBeNull();
    expect(boxes().map((box) => box.checked)).toEqual([false, false]);
  });

  it("returns the keyboard to the rows after a save (#1119)", async () => {
    await tick(boxes()[1]);
    await act(async () => button("Save ", bar()!)!.focus());
    await saveWith("Delivery list");
    expect(document.activeElement).toBe(rows()[1].querySelector("button"));
  });

  it("opens an order beside the list, and links to its page only for people who may read orders (#1119)", async () => {
    orders.CONFLICT = [order("F", { reason: "OUTSIDE_HARVEST_DATES", current: option("june") })];
    await openAt("?group=CONFLICT");
    await click("F");
    expect(address()).toEqual({ group: "CONFLICT", open: "F" });
    expect(preview()!.textContent).toContain("The order's date is outside its harvest.");
    expect(preview()!.textContent).toContain("Harvest nowjune, 1 Jul 2027");
    expect(preview()!.querySelector("a")).toBeNull();
    // The row and the preview show one choice, not two.
    await setValue(preview()!.querySelector("select")!, "july");
    expect(harvests()[0].value).toBe("july");
    await openAt("?group=CONFLICT&open=F", true);
    expect(preview()!.querySelector("a")!.getAttribute("href")).toBe("/admin/orders/F");
  });

  it("does not open the order when somebody uses the harvest field in its row (#1119)", async () => {
    orders.AMBIGUOUS = [order("C", { options: [option("july"), option("late", 2)] })];
    await click("Several matches");
    await act(async () => harvests()[0].click());
    expect(preview()).toBeNull();
  });

  it("says why a view is empty and names one with orders (#1119)", async () => {
    await click("Linked");
    expect(text()).toContain("No linked orders yet");
    orders = { MISSING: [order("E", { options: [], reason: "NO_HARVEST" })] };
    await click("Clear match");
    expect(text()).toContain("No orders with a clear match");
    await click("See “No match”");
    expect(address()).toEqual({ group: "MISSING" });
    expect(rows()[0].textContent).toContain("No harvest of this product covers the date.");
  });

  it("keeps the page working when the orders do not load (#1119)", async () => {
    failing = true;
    await openAt("");
    expect(container.querySelector("[role=alert]")!.textContent).toContain("Orders did not load");
    failing = false;
    await click("Try again");
    expect(rows()).toHaveLength(2);
  });

  describe("on a phone (#1119)", () => {
    beforeEach(() => { phone = true; });

    it("links one order from its preview, then goes back to the list", async () => {
      await openAt("");
      expect(container.querySelector("table")).toBeNull();
      await act(async () => container.querySelector<HTMLElement>("[data-row=B]")!.click());
      expect(preview()!.textContent).toContain("Matching harvestjuly, 1 Jul 2027");
      await saveWith("Delivery list");
      expect(posts()).toEqual([{ reason: "Delivery list", choices: [{ orderId: "B", expectedVersion: 3, assignmentId: "july", assignmentVersion: 7 }] }]);
      expect(preview()).toBeNull();
      expect(window.location.search).toBe("");
    });

    it("saves a chosen harvest, and nothing before one is chosen", async () => {
      orders.AMBIGUOUS = [order("C", { options: [option("july"), option("late", 2)] })];
      await openAt("?group=AMBIGUOUS&open=C");
      expect(button("Save order")!.disabled).toBe(true);
      await setValue(preview()!.querySelector("select")!, "late");
      await saveWith("Asked the picker");
      expect(posts()[0]!.choices).toEqual([{ orderId: "C", expectedVersion: 3, assignmentId: "late", assignmentVersion: 2 }]);
    });

    it("offers no save for an order without a match", async () => {
      orders.MISSING = [order("E", { options: [], reason: "NO_HARVEST" })];
      await openAt("?group=MISSING&open=E");
      expect(preview()!.textContent).toContain("No harvest of this product covers the date.");
      expect(button("Save")).toBeUndefined();
    });
  });
});
